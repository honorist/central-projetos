//! Orquestrador das coletas (porte de server/atualizacao.mjs: `estado`, `iniciar`, `tirarDaFila`, `interromper`,
//! `seguirFila`, `fecharRodada`, `executar`, `limparOrfaos`). Um coletor por sistema, todos em Node: o Rust sobe
//! `node scripts/<coletor>.mjs` e `node scripts/gravar-snapshot.mjs` com os argumentos, o ambiente e a pasta de
//! trabalho do Node. Cada sistema tem a sua trava: sistemas diferentes rodam juntos, o mesmo sistema clicado de novo
//! entra na fila (com `CENTRAL_COLETA_SERIAL=1`, uma fila só). "tudo" dispara todas as fontes; no fim da rodada os
//! alertas de todas vão juntos para o rotina.json.
//!
//! Estado, filas e rodada ficam sob um `Mutex` só, sem E/S dentro dele: quem muda o estado devolve o que fazer em
//! disco e nos processos, e isso roda depois de soltar o `Mutex`. Cada execução tem um condutor (uma tarefa do
//! tokio) que sobe os passos em ordem, lê a saída, vigia o tempo máximo e atende o pedido de parar.

pub mod equipe;
pub mod execucoes;
pub mod linhas;
pub mod memoria;
pub mod rotas;
pub mod tarefas;
#[cfg(test)]
mod testes;

use std::collections::{HashMap, HashSet};
use std::future::Future;
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::sync::{Arc, Mutex, MutexGuard, OnceLock, Weak};
use std::time::Duration;

use axum::http::StatusCode;
use chrono::{SecondsFormat, Utc};
use serde_json::{json, Map, Value};
use tokio::sync::{mpsc, oneshot};

use crate::arquivos::{self, Arquivos, Formato};
use crate::banco::Banco;
use crate::config_central;
use crate::js;
use crate::log::Log;
use crate::outlook_nuvem::NuvemOutlook;
use crate::ponte::Ponte;
use crate::processo;
use linhas::Saida;
use memoria::Medicao;
use tarefas::{Contexto, Def, Passo, FONTES};

pub type Futuro<T> = Pin<Box<dyn Future<Output = T> + Send>>;

/// Quem quer saber do fim bom de uma tarefa (recebe o nome dela).
type Ouvinte = Arc<dyn Fn(String) + Send + Sync>;

/// O que o coletor precisa antes de subir: o ambiente inteiro dele e o que falta neste PC ("" quando pode rodar).
#[derive(Clone, Default)]
pub struct Preparo {
    pub env: HashMap<String, String>,
    pub motivo: String,
}

/// O ambiente leva as senhas do cofre: o `Debug` mostra só os nomes das variáveis.
impl std::fmt::Debug for Preparo {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let mut nomes: Vec<&String> = self.env.keys().collect();
        nomes.sort();
        f.debug_struct("Preparo")
            .field("env", &nomes)
            .field("motivo", &self.motivo)
            .finish()
    }
}

/// `(tarefa, trava) -> Preparo`; o erro é o da credencial. O real roda `ajudante/coleta.mjs`.
pub type Preparar = Arc<dyn Fn(String, String) -> Futuro<Result<Preparo, String>> + Send + Sync>;

/// Encerra a árvore de um pid (o real é `processo::matar_arvore` com a graça de sempre; o teste troca por um que falha).
pub type Matar = Arc<dyn Fn(u32) -> Futuro<()> + Send + Sync>;

fn matar_de_verdade() -> Matar {
    Arc::new(|pid| Box::pin(processo::matar_arvore(pid, processo::GRACA)))
}

/// Pastas e regras do orquestrador.
#[derive(Clone)]
pub struct Opcoes {
    /// `scripts/` dos coletores.
    pub scripts: PathBuf,
    /// Pasta de trabalho: saídas dos coletores, travas, execucoes.json, duracoes.json e rotina.json.
    pub tmp: PathBuf,
    /// `CENTRAL_LOGS`: o log de cada execução e o histórico do mês.
    pub logs: PathBuf,
    /// `CENTRAL_DADOS`.
    pub dados: PathBuf,
    /// A raiz do app: pasta de trabalho dos coletores.
    pub raiz: PathBuf,
    /// Tempo máximo de uma tarefa (`CENTRAL_TEMPO_MAX_MIN`, 30 min); a tarefa pode ter o próprio.
    pub tempo_max: Duration,
    /// Espera da nova tentativa depois de uma falha (`CENTRAL_RETENTATIVA_MIN`, 10 min).
    pub retentativa: Duration,
    /// `CENTRAL_COLETA_SERIAL=1`: uma fila só, um coletor por vez.
    pub serial: bool,
    /// `CENTRAL_FORCAR_COLETORES`: roda mesmo sem o pré-requisito.
    pub forcar: bool,
    pub preparar: Preparar,
    pub matar: Matar,
}

/// O ajudante tem prazo; o cofre do Windows passa pelo PowerShell.
const PRAZO_PREPARO: Duration = Duration::from_secs(120);
/// O `setTimeout` do Node: atraso fora de 1 ms a 2^31-1 ms vira 1 ms.
const TIMEOUT_MAX_MS: f64 = 2_147_483_647.0;
/// Fila de uma só (`CENTRAL_COLETA_SERIAL=1`).
const FILA_UNICA: &str = "*";
/// A fonte que a tarefa na nuvem pode ler no lugar do PC.
const OUTLOOK: &str = "outlook";
/// Órfão com mais de 1 dia não é encerrado (o pid já foi de outro).
const UM_DIA_MS: i64 = 86_400_000;

/// Pedido da consulta do Rainbow com mais de 1 h no tmp já não tem tarefa (o coletor ou o `iniciar` falhou antes do
/// gravar, que o apaga) e pode ter um CPF: sai na limpeza da subida.
const PEDIDO_VELHO_MS: i64 = 3_600_000;

/// Apaga de `pasta` os `rainbow-consulta-*.pedido.json` mais velhos que [`PEDIDO_VELHO_MS`].
fn apagar_pedidos_velhos(pasta: &Path) {
    let Ok(lista) = std::fs::read_dir(pasta) else {
        return;
    };
    let agora = Utc::now().timestamp_millis();
    for e in lista.flatten() {
        let nome = e.file_name();
        let nome = nome.to_string_lossy();
        if !(nome.starts_with("rainbow-consulta-") && nome.ends_with(".pedido.json")) {
            continue;
        }
        let ms = e
            .metadata()
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as i64);
        if ms.is_some_and(|ms| agora - ms > PEDIDO_VELHO_MS) {
            let _ = std::fs::remove_file(e.path());
        }
    }
}

/// `Number(process.env[nome] ?? padrao) * 60000`, com a regra do `setTimeout`.
fn minutos(nome: &str, padrao: f64) -> Duration {
    let n = match std::env::var(nome) {
        Ok(v) => js::numero(Some(&Value::String(v))),
        Err(_) => padrao,
    };
    let ms = n * 60_000.0;
    if !(1.0..=TIMEOUT_MAX_MS).contains(&ms) {
        return Duration::from_millis(1);
    }
    Duration::from_millis(ms as u64)
}

/// O `preparar` de verdade: `ajudante/coleta.mjs`.
fn preparar_pelo_ajudante() -> Preparar {
    Arc::new(|tarefa, trava| {
        Box::pin(async move {
            let r = crate::ajudante::rodar(
                "coleta",
                &json!({ "tarefa": tarefa, "trava": trava }),
                PRAZO_PREPARO,
            )
            .await
            .map_err(|f| f.mensagem)?;
            let env = r
                .get("env")
                .and_then(Value::as_object)
                .map(|m| {
                    m.iter()
                        .filter_map(|(k, v)| v.as_str().map(|s| (k.clone(), s.to_string()))) // texto
                        .collect()
                })
                .unwrap_or_default();
            let motivo = js::texto_ou_vazio(r.get("motivo"));
            Ok(Preparo { env, motivo })
        })
    })
}

impl Opcoes {
    /// As do servidor: scripts na raiz do app, pasta de trabalho `<temp>/central-entrada` (a mesma do Node: na nuvem
    /// só o Rust roda, e o coletor do Rainbow lê o pedido da consulta nessa pasta) e as variáveis do Node.
    pub fn do_ambiente(dados: PathBuf, logs: PathBuf) -> Opcoes {
        let raiz = config_central::raiz_app();
        let verdade = |n: &str| std::env::var(n).is_ok_and(|v| !v.is_empty());
        Opcoes {
            scripts: raiz.join("scripts"),
            tmp: std::env::temp_dir().join("central-entrada"),
            logs,
            dados,
            raiz,
            tempo_max: minutos("CENTRAL_TEMPO_MAX_MIN", 30.0),
            retentativa: minutos("CENTRAL_RETENTATIVA_MIN", 10.0),
            serial: std::env::var("CENTRAL_COLETA_SERIAL").is_ok_and(|v| v == "1"),
            forcar: verdade("CENTRAL_FORCAR_COLETORES"),
            preparar: preparar_pelo_ajudante(),
            matar: matar_de_verdade(),
        }
    }
}

/// Por que o `iniciar` recusou.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ErroIniciar {
    /// 409 `Tarefa desconhecida: x`.
    Desconhecida(String),
    /// 429 `Muitos pedidos na fila`: a fila da ponte está cheia.
    FilaCheia(String),
}

impl ErroIniciar {
    pub fn status(&self) -> StatusCode {
        match self {
            ErroIniciar::Desconhecida(_) => StatusCode::CONFLICT,
            ErroIniciar::FilaCheia(_) => StatusCode::TOO_MANY_REQUESTS,
        }
    }

    pub fn mensagem(&self) -> &str {
        match self {
            ErroIniciar::Desconhecida(m) | ErroIniciar::FilaCheia(m) => m,
        }
    }
}

/// Pedido ao condutor de uma execução: parar (responde quando terminou).
enum Pedido {
    Parar(oneshot::Sender<()>),
}

/// Uma execução (o `e` do Node): na fila ou rodando, depois o fim.
struct Execucao {
    id: u64,
    def: Arc<Def>,
    estado: &'static str,
    inicio: String,
    fim: Option<String>,
    saida: Saida,
    codigo: Option<i32>,
    nova_tentativa_em: Option<String>,
    motivo: Option<String>,
    arquivo_log: Option<PathBuf>,
    retentativa: bool,
    interrompida: bool,
    passo: Option<usize>,
    passo_snapshot: Option<usize>,
    controle: Option<mpsc::UnboundedSender<Pedido>>,
    pid: Option<u32>,
    medicao: Option<Medicao>,
}

impl Execucao {
    fn nova(id: u64, def: Arc<Def>, estado: &'static str) -> Self {
        Self {
            id,
            def,
            estado,
            inicio: agora_iso(),
            fim: None,
            saida: Saida::default(),
            codigo: None,
            nova_tentativa_em: None,
            motivo: None,
            arquivo_log: None,
            retentativa: false,
            interrompida: false,
            passo: None,
            passo_snapshot: None,
            controle: None,
            pid: None,
            medicao: None,
        }
    }
}

/// A rodada do "tudo": quando a última fonte termina, os alertas vão juntos para o rotina.json.
struct Rodada {
    fontes: HashSet<String>,
    lista: Vec<String>,
}

/// O estado sob o `Mutex`. `execucoes` guarda a ordem de entrada (a do `Map` do JS).
#[derive(Default)]
struct Interno {
    execucoes: Vec<(String, Execucao)>,
    filas: HashMap<String, Vec<String>>,
    rodada: Option<Rodada>,
    duracoes: Map<String, Value>,
    proximo_id: u64,
}

impl Interno {
    fn get(&self, tarefa: &str) -> Option<&Execucao> {
        self.execucoes
            .iter()
            .find(|(k, _)| k == tarefa)
            .map(|(_, e)| e)
    }

    fn get_mut(&mut self, tarefa: &str) -> Option<&mut Execucao> {
        self.execucoes
            .iter_mut()
            .find(|(k, _)| k == tarefa)
            .map(|(_, e)| e)
    }

    /// A execução `id` da tarefa (a de agora; uma nova tentativa ou outra rodada é outra).
    fn desta(&mut self, tarefa: &str, id: u64) -> Option<&mut Execucao> {
        self.get_mut(tarefa).filter(|e| e.id == id)
    }

    /// `Map.set`: chave nova vai para o fim, chave que já existe fica no lugar.
    fn set(&mut self, tarefa: &str, e: Execucao) {
        match self.execucoes.iter_mut().find(|(k, _)| k == tarefa) {
            Some((_, atual)) => *atual = e,
            None => self.execucoes.push((tarefa.to_string(), e)), // texto
        }
    }

    fn delete(&mut self, tarefa: &str) {
        self.execucoes.retain(|(k, _)| k != tarefa);
    }

    fn novo_id(&mut self) -> u64 {
        self.proximo_id += 1;
        self.proximo_id
    }
}

/// O que o condutor de uma execução precisa saber dela.
#[derive(Clone)]
struct Conducao {
    tarefa: String,
    id: u64,
    def: Arc<Def>,
    inicio: String,
}

/// Uma execução recém-criada, à espera do condutor.
struct Disparo {
    conducao: Conducao,
    controle: (
        mpsc::UnboundedSender<Pedido>,
        mpsc::UnboundedReceiver<Pedido>,
    ),
}

/// O que fazer fora do `Mutex` depois de um fim.
struct Fim {
    tarefa: String,
    trava: String,
    final_: &'static str,
    medicao: Option<Medicao>,
    pid: Option<u32>,
    registro: Map<String, Value>,
    log: Option<(&'static str, String, Value)>,
    duracoes: bool,
    falha: Option<String>,
    retentar: Option<u64>,
    proximo: Option<Disparo>,
    rotina: Option<Map<String, Value>>,
}

fn agora_iso() -> String {
    Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true)
}

/// `path.basename` (fora do Windows só a barra; no Windows as duas).
fn nome_base(s: &str) -> &str {
    let seps: &[char] = if cfg!(windows) { &['/', '\\'] } else { &['/'] };
    s.trim_end_matches(seps).rsplit(seps).next().unwrap_or(s)
}

/// `tarefa.replace(/[^\w-]/g, "_")`.
fn nome_de_arquivo(tarefa: &str) -> String {
    tarefa
        .encode_utf16()
        .map(|u| match char::from_u32(u32::from(u)) {
            Some(c) if c.is_ascii_alphanumeric() || c == '_' || c == '-' => c,
            _ => '_',
        })
        .collect()
}

/// `Math.round(ms / 60000 * 100) / 100` como texto do JS.
fn minutos_texto(d: Duration) -> String {
    let min = js::arredondar(d.as_millis() as f64 / 60_000.0 * 100.0) / 100.0;
    js::texto(Some(&js::numero_json(min)))
}

pub struct Orquestrador {
    op: Opcoes,
    banco: Banco,
    log: Log,
    tmp: Arquivos,
    logs: Arquivos,
    rotulo_alocados: String,
    rotulo_demandas: String,
    interno: Mutex<Interno>,
    nomes_projeto: Mutex<HashMap<String, String>>,
    ao_terminar_ok: Mutex<Vec<Ouvinte>>,
    /// A ponte com o PC (só na nuvem): a tarefa do PC vira pedido em vez de rodar aqui.
    ponte: OnceLock<Arc<Ponte>>,
    /// A tarefa do Outlook na nuvem (só com o gatilho configurado): o Outlook dispara a nuvem em vez da ponte.
    outlook_nuvem: OnceLock<Arc<NuvemOutlook>>,
    eu: Weak<Orquestrador>,
}

impl Orquestrador {
    pub fn novo(op: Opcoes, banco: Banco) -> Arc<Orquestrador> {
        let tmp = Arquivos::novo(op.tmp.clone());
        let logs = Arquivos::novo(op.logs.clone());
        // quanto levou a última execução boa (vale depois de reiniciar o servidor)
        let duracoes = execucoes::ler_duracoes(&tmp);
        // os rótulos da configuração, lidos uma vez como no Node; sem ela fica o nome genérico
        let rotulo = |campo: &str, padrao: &str| {
            config_central::texto(campo)
                .map(str::to_string) // texto
                .unwrap_or_else(|_| padrao.to_string()) // texto
        };
        Arc::new_cyclic(|eu| Orquestrador {
            log: Log::novo(op.logs.clone()),
            rotulo_alocados: rotulo("contratada.nome", "da contratada"),
            rotulo_demandas: rotulo("demandas.nome", "Demandas"),
            op,
            banco,
            tmp,
            logs,
            interno: Mutex::new(Interno {
                duracoes,
                ..Interno::default()
            }),
            nomes_projeto: Mutex::new(HashMap::new()),
            ao_terminar_ok: Mutex::new(Vec::new()),
            ponte: OnceLock::new(),
            outlook_nuvem: OnceLock::new(),
            eu: eu.clone(),
        })
    }

    /// A pasta de trabalho (o `TMP` de server/atualizacao.mjs): quem pede a consulta do Rainbow grava aqui o arquivo
    /// do pedido que a tarefa `rainbow-consulta:<id>` lê.
    pub fn pasta_tmp(&self) -> &Path {
        &self.op.tmp
    }

    fn trava(&self) -> MutexGuard<'_, Interno> {
        self.interno.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Nome do projeto para o rótulo (lido do banco uma vez; sem o registro, fica o id).
    fn nome_projeto(&self, id: &str) -> String {
        if let Some(n) = self
            .nomes_projeto
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(id)
        {
            return n.clone();
        }
        let nome = self
            .banco
            .obter("projetos", id)
            .ok()
            .flatten()
            .and_then(|p| {
                let n = p.get("nome");
                js::verdadeiro(n).then(|| js::texto(n))
            })
            .unwrap_or_else(|| id.to_string()); // texto
        self.nomes_projeto
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .entry(id.to_string()) // texto
            .or_insert(nome)
            .clone()
    }

    fn definicao(&self, tarefa: &str) -> Option<Def> {
        let nome = |id: &str| self.nome_projeto(id);
        tarefas::definicao(
            tarefa,
            &Contexto {
                tmp: &self.op.tmp,
                rotulo_alocados: &self.rotulo_alocados,
                rotulo_demandas: &self.rotulo_demandas,
                nome_projeto: &nome,
            },
        )
    }

    /// A definição de uma fonte (sem banco: as fontes não dependem de projeto).
    fn def_da_fonte(&self, fonte: &str) -> Option<Def> {
        let nada = |id: &str| id.to_string(); // texto
        tarefas::definicao(
            fonte,
            &Contexto {
                tmp: &self.op.tmp,
                rotulo_alocados: &self.rotulo_alocados,
                rotulo_demandas: &self.rotulo_demandas,
                nome_projeto: &nada,
            },
        )
    }

    fn fila_da(&self, def: &Def) -> String {
        if self.op.serial {
            FILA_UNICA.into()
        } else {
            def.trava.clone()
        }
    }

    fn ocupado(&self, int: &Interno, def: &Def) -> bool {
        let fila = self.fila_da(def);
        int.execucoes
            .iter()
            .any(|(_, e)| e.estado == "rodando" && self.fila_da(&e.def) == fila)
    }

    /// `usarPonte`: liga a ponte da nuvem (`desviar`, `enfileirar`, `cancelar`, `estadosDasTarefas`). O fim de cada
    /// tarefa (`quandoTarefaTerminar`) só interessa ao laço do PC, que continua no Node: aqui não há esse gancho.
    pub fn usar_ponte(&self, ponte: Arc<Ponte>) {
        let _ = self.ponte.set(ponte);
    }

    /// Liga a tarefa do Outlook na nuvem: o botão e as rodadas do clique disparam o gatilho dela, e o Outlook não
    /// vira pedido da ponte nem roda aqui.
    pub fn usar_outlook_nuvem(&self, nuvem: Arc<NuvemOutlook>) {
        let _ = self.outlook_nuvem.set(nuvem);
    }

    pub fn outlook_nuvem(&self) -> Option<Arc<NuvemOutlook>> {
        self.outlook_nuvem.get().cloned()
    }

    /// Quem quer saber que uma tarefa terminou bem (a equipe pelo GreenDocs).
    pub fn quando_fonte_terminar_ok(&self, f: Box<dyn Fn(String) + Send + Sync>) {
        self.ao_terminar_ok
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .push(Arc::from(f));
    }

    fn quantos_rodando(&self) -> usize {
        self.trava()
            .execucoes
            .iter()
            .filter(|(_, e)| e.estado == "rodando")
            .count()
    }

    // ---------------------------------------------------------------------------------------------------- estado

    /// `estado()`: as fontes e toda tarefa que rodou, cada uma com rótulo, trava, estado e o resto da execução.
    pub fn estado(&self) -> Value {
        let fixas: Vec<(String, Option<Def>)> = FONTES
            .iter()
            .map(|f| (f.to_string(), self.def_da_fonte(f))) // texto
            .collect();
        // pedido da ponte (nuvem): o mais recente de cada tarefa vale no lugar da execução local (as definições
        // saem antes do lock, porque a de um projeto lê o banco)
        let da_ponte = self
            .ponte
            .get()
            .map(|p| p.estados_das_tarefas())
            .unwrap_or_default();
        let defs_da_ponte: Vec<(String, Def)> = da_ponte
            .keys()
            .filter_map(|k| self.definicao(k).map(|d| (k.clone(), d)))
            .collect();
        // a tarefa do Outlook na nuvem (o prazo de 3 min é conferido nesta leitura, fora do lock)
        let da_nuvem = self.outlook_nuvem.get().and_then(|n| n.estado_da_tarefa());
        let int = self.trava();
        let mut chaves: Vec<String> = FONTES.iter().map(|f| f.to_string()).collect(); // texto
        for k in int
            .execucoes
            .iter()
            .map(|(k, _)| k)
            .chain(defs_da_ponte.iter().map(|(k, _)| k))
        {
            if !chaves.contains(k) {
                chaves.push(k.clone());
            }
        }
        let mut out = Map::new();
        for k in chaves {
            let e = int.get(&k);
            let def = match e {
                Some(e) => (*e.def).clone(),
                None => match fixas
                    .iter()
                    .find(|(f, _)| *f == k)
                    .and_then(|(_, d)| d.clone())
                    .or_else(|| {
                        defs_da_ponte
                            .iter()
                            .find(|(f, _)| *f == k)
                            .map(|(_, d)| d.clone())
                    }) {
                    Some(d) => d,
                    None => continue,
                },
            };
            let mut m = Map::new();
            m.insert("rotulo".into(), json!(def.rotulo));
            m.insert("trava".into(), json!(def.trava));
            // o pedido da ponte vale só se for mais novo que a execução daqui (fonte que saiu da ponte ficava presa
            // no erro antigo do pedido mesmo depois de rodar certo na nuvem)
            if let Some(Value::Object(dp)) = da_ponte.get(&k) {
                let mais_nova = e.is_none_or(|e| {
                    e.estado != "rodando"
                        && e.estado != "fila"
                        && js::texto_ou_vazio(dp.get("inicio")) >= e.inicio
                });
                if mais_nova {
                    m.extend(dp.clone());
                    if let Some(d) = int.duracoes.get(&k) {
                        m.insert("ultimaDuracaoMs".into(), d.clone());
                    }
                    out.insert(k, Value::Object(m));
                    continue;
                }
            }
            match e {
                Some(e) => {
                    m.insert("estado".into(), json!(e.estado));
                    m.insert("inicio".into(), json!(e.inicio));
                    m.insert("fim".into(), json!(e.fim));
                    m.insert("codigo".into(), json!(e.codigo));
                    m.insert("log".into(), json!(linhas::fim_utf16(&e.saida.log, 4000)));
                    if let Some(p) = &e.saida.progresso {
                        m.insert("progresso".into(), p.clone());
                    }
                    m.insert("alertas".into(), json!(e.saida.alertas));
                    if let Some(n) = &e.nova_tentativa_em {
                        m.insert("novaTentativaEm".into(), json!(n));
                    }
                    if let Some(mo) = e.motivo.as_ref().filter(|m| !m.is_empty()) {
                        m.insert("motivo".into(), json!(mo));
                    }
                }
                None => {
                    m.insert("estado".into(), json!("parado"));
                }
            }
            let posicao = int
                .filas
                .get(&self.fila_da(&def))
                .and_then(|f| f.iter().position(|t| *t == k));
            if let Some(p) = posicao {
                m.insert("posicao".into(), json!(p + 1));
            }
            if let Some(d) = int.duracoes.get(&k) {
                m.insert("ultimaDuracaoMs".into(), d.clone());
            }
            out.insert(k, Value::Object(m));
        }
        // a tarefa na nuvem vale no lugar do pedido da ponte e da execução daqui quando é a mais nova
        if let Some(Value::Object(t)) = da_nuvem {
            let inicio = js::texto_ou_vazio(t.get("inicio"));
            let local = int
                .get(OUTLOOK)
                .is_none_or(|e| e.estado != "rodando" && e.estado != "fila" && inicio >= e.inicio);
            let ponte = da_ponte
                .get(OUTLOOK)
                .is_none_or(|p| inicio >= js::texto_ou_vazio(p.get("inicio")));
            let def = fixas
                .iter()
                .find(|(f, _)| f == OUTLOOK)
                .and_then(|(_, d)| d.as_ref());
            if let (true, true, Some(def)) = (local, ponte, def) {
                let mut m = Map::new();
                m.insert("rotulo".into(), json!(def.rotulo));
                m.insert("trava".into(), json!(def.trava));
                m.extend(t);
                out.insert(OUTLOOK.into(), Value::Object(m));
            }
        }
        Value::Object(out)
    }

    fn estado_de(&self, tarefa: &str) -> Value {
        self.estado().get(tarefa).cloned().unwrap_or(Value::Null)
    }

    // ---------------------------------------------------------------------------------------------------- iniciar

    /// `iniciar(tarefa, { semPonte })`: a rodada dispara as fontes dela e devolve o estado inteiro; a tarefa sozinha
    /// roda já, entra na fila do sistema ou devolve o estado de quem já roda ou espera.
    pub fn iniciar(&self, tarefa: &str, sem_ponte: bool) -> Result<Value, ErroIniciar> {
        self.iniciar_com(tarefa, sem_ponte, false)
    }

    /// `iniciar`, e a nova tentativa marca a execução no mesmo lock (como o Node, no mesmo turno): uma falha rápida do
    /// condutor novo não pode ver a execução sem a marca e agendar outra tentativa.
    fn iniciar_com(
        &self,
        tarefa: &str,
        sem_ponte: bool,
        retentativa: bool,
    ) -> Result<Value, ErroIniciar> {
        let ponte = self.ponte.get();
        let nuvem = self.outlook_nuvem.get();
        if tarefas::eh_rodada(tarefa) {
            // com a tarefa do Outlook na nuvem: o Outlook da rodada dispara a nuvem (só no clique; a rodada da agenda,
            // `sem_ponte`, não), e não vira pedido nem roda aqui
            let com_outlook = tarefas::fontes_da_rodada(tarefa, true).contains(&OUTLOOK);
            let pela_nuvem = |f: &&str| nuvem.is_some() && *f == OUTLOOK;
            // com a ponte (nuvem): as fontes do PC que a rodada teria no Windows viram pedido; as outras rodam aqui
            let do_pc: Vec<&str> = ponte
                .map(|p| {
                    tarefas::fontes_da_rodada(tarefa, true)
                        .into_iter()
                        .filter(|f| p.desviar(f) && !pela_nuvem(f))
                        .collect()
                })
                .unwrap_or_default();
            let fontes: Vec<&str> = tarefas::fontes_da_rodada(tarefa, cfg!(windows))
                .into_iter()
                .filter(|f| !do_pc.contains(f) && !pela_nuvem(f))
                .collect();
            if let Some(n) = nuvem.filter(|_| com_outlook && !sem_ponte) {
                n.disparar();
            }
            // `sem_ponte` (rodada da agenda da nuvem): as fontes do PC nem viram pedido nem rodam aqui (a rodada do
            // PC coleta); as de reserva viram pedido mesmo assim (etapa 10: a rodada do PC não as coleta mais)
            if let Some(p) = ponte {
                for f in do_pc
                    .iter()
                    .filter(|f| !sem_ponte || crate::ponte::FONTES_RESERVA.contains(*f))
                {
                    let rotulo = self.def_da_fonte(f).map(|d| d.rotulo).unwrap_or_default();
                    // fila da ponte cheia: a fonte fica de fora desta rodada, o resto segue
                    if let Err(e) = p.enfileirar(f, &rotulo) {
                        self.log.logar(
                            "aviso",
                            "coleta",
                            &format!("{f} não foi para o PC: {}", e.mensagem), // texto
                            Value::Null,
                        );
                    }
                }
            }
            self.trava().rodada = (!fontes.is_empty()).then(|| Rodada {
                fontes: fontes.iter().map(|f| f.to_string()).collect(), // texto
                lista: fontes.iter().map(|f| f.to_string()).collect(),  // texto
            });
            for f in fontes {
                let _ = self.iniciar(f, false);
            }
            return Ok(self.estado());
        }
        let def = self.definicao(tarefa).ok_or_else(|| {
            ErroIniciar::Desconhecida(format!("Tarefa desconhecida: {tarefa}")) // texto
        })?;
        if let Some(n) = nuvem.filter(|_| tarefa == OUTLOOK) {
            n.disparar();
            return Ok(self.estado_de(tarefa));
        }
        if let Some(p) = ponte.filter(|p| p.desviar(tarefa)) {
            p.enfileirar(tarefa, &def.rotulo)
                .map_err(|e| ErroIniciar::FilaCheia(e.mensagem))?;
            return Ok(self.estado_de(tarefa));
        }
        let def = Arc::new(def);
        let disparo = {
            let mut int = self.trava();
            let d = if int
                .get(tarefa)
                .is_some_and(|e| e.estado == "rodando" || e.estado == "fila")
            {
                None
            } else if self.ocupado(&int, &def) {
                let id = int.novo_id();
                let fila = self.fila_da(&def);
                int.set(tarefa, Execucao::nova(id, def, "fila"));
                int.filas.entry(fila).or_default().push(tarefa.to_string()); // texto
                None
            } else {
                Some(self.executar(&mut int, tarefa, def))
            };
            if retentativa {
                if let Some(n) = int.get_mut(tarefa) {
                    n.retentativa = true;
                }
            }
            d
        };
        if let Some(d) = disparo {
            self.disparar(d);
        }
        Ok(self.estado_de(tarefa))
    }

    /// A parte de `executar` que muda o estado: a execução entra como "rodando" (o condutor sobe depois).
    fn executar(&self, int: &mut Interno, tarefa: &str, def: Arc<Def>) -> Disparo {
        let id = int.novo_id();
        let mut e = Execucao::nova(id, def.clone(), "rodando");
        let carimbo: String = e
            .inicio
            .chars()
            .filter(|c| !matches!(c, '-' | ':' | '.'))
            .take(15)
            .collect();
        e.arquivo_log = self
            .logs
            .caminho(&format!("coleta-{}-{carimbo}.log", nome_de_arquivo(tarefa))) // texto
            .ok();
        // passo do gravar-snapshot: falha depois dele (rotinas de pasta) não é falha da coleta
        e.passo_snapshot = tarefas::passos_na_plataforma(def.passos.clone(), cfg!(windows))
            .iter()
            .position(|p| p.script == "gravar-snapshot.mjs");
        let (tx, rx) = mpsc::unbounded_channel();
        e.controle = Some(tx.clone());
        let inicio = e.inicio.clone();
        int.set(tarefa, e);
        Disparo {
            conducao: Conducao {
                tarefa: tarefa.to_string(), // texto
                id,
                def,
                inicio,
            },
            controle: (tx, rx),
        }
    }

    fn disparar(&self, d: Disparo) {
        if let Some(eu) = self.eu.upgrade() {
            tokio::spawn(eu.conduzir(d));
        }
    }

    // ---------------------------------------------------------------------------------------------------- parar

    /// `tirarDaFila`: tira uma tarefa que ainda não começou; `false` se não estava lá.
    fn tirar_da_fila(&self, int: &mut Interno, tarefa: &str) -> bool {
        let Some(def) = int.get(tarefa).map(|e| e.def.clone()) else {
            return false;
        };
        let fila = self.fila_da(&def);
        let Some(f) = int.filas.get_mut(&fila) else {
            return false;
        };
        let Some(i) = f.iter().position(|t| t == tarefa) else {
            return false;
        };
        f.remove(i);
        int.delete(tarefa);
        true
    }

    /// `interromper(tarefa)`: tira da fila ou encerra a árvore do coletor (fica o dado anterior, sem nova tentativa).
    /// "tudo" esvazia as filas e para todas. `false` se não havia nada rodando nem na fila.
    pub async fn interromper(&self, tarefa: &str) -> bool {
        if tarefa == "tudo" {
            let (na_fila, rodando) = {
                let mut int = self.trava();
                let na_fila: Vec<String> = int.filas.values().flatten().cloned().collect();
                for t in &na_fila {
                    self.tirar_da_fila(&mut int, t);
                }
                let rodando: Vec<String> = int
                    .execucoes
                    .iter()
                    .filter(|(_, e)| e.estado == "rodando")
                    .map(|(k, _)| k.clone())
                    .collect();
                int.rodada = None;
                (na_fila, rodando)
            };
            // pedidos que o PC ainda não pegou também saem (o que já está no PC termina lá)
            let pedidos_tirados = self.ponte.get().is_some_and(|p| p.cancelar("tudo"));
            let mut juntas = tokio::task::JoinSet::new();
            if let Some(eu) = self.eu.upgrade() {
                for t in rodando.clone() {
                    let eu = eu.clone();
                    juntas.spawn(async move { eu.interromper_execucao(&t).await });
                }
            }
            while juntas.join_next().await.is_some() {}
            return !na_fila.is_empty() || !rodando.is_empty() || pedidos_tirados;
        }
        // a tarefa na nuvem só muda de estado (a nuvem não é cancelada)
        if tarefa == OUTLOOK && self.outlook_nuvem.get().is_some_and(|n| n.interromper()) {
            return true;
        }
        if self.ponte.get().is_some_and(|p| p.cancelar(tarefa)) {
            return true;
        }
        if self.tirar_da_fila(&mut self.trava(), tarefa) {
            return true;
        }
        self.interromper_execucao(tarefa).await
    }

    /// `e.interromper()`: marca antes de matar (o fim do filho não vira "erro") e espera o condutor terminar.
    async fn interromper_execucao(&self, tarefa: &str) -> bool {
        const AVISO: &str = "\nInterrompida por você na Central; ficou o dado anterior.\n";
        let (controle, arquivo) = {
            let mut int = self.trava();
            let Some(e) = int.get_mut(tarefa) else {
                return false;
            };
            let Some(c) = e.controle.clone().filter(|_| e.estado == "rodando") else {
                return false;
            };
            e.interrompida = true;
            linhas::anexar(&mut e.saida, AVISO);
            (c, e.arquivo_log.clone())
        };
        anexar_arquivo(arquivo.as_deref(), AVISO);
        let (tx, rx) = oneshot::channel();
        if controle.send(Pedido::Parar(tx)).is_ok() {
            let _ = rx.await;
        }
        true
    }

    // ---------------------------------------------------------------------------------------------------- condutor

    /// `anexar(e, texto)`: o log em memória e as linhas, depois o arquivo da execução (fora do `Mutex`).
    fn anexar(&self, c: &Conducao, texto: &str) {
        let arquivo = {
            let mut int = self.trava();
            let Some(e) = int.desta(&c.tarefa, c.id) else {
                return;
            };
            linhas::anexar(&mut e.saida, texto);
            e.arquivo_log.clone()
        };
        anexar_arquivo(arquivo.as_deref(), texto);
    }

    fn rodando(&self, c: &Conducao) -> bool {
        self.trava()
            .desta(&c.tarefa, c.id)
            .is_some_and(|e| e.estado == "rodando")
    }

    fn interrompida(&self, c: &Conducao) -> bool {
        self.trava()
            .desta(&c.tarefa, c.id)
            .is_some_and(|e| e.interrompida)
    }

    /// O condutor de uma execução: preparo (credencial e pré-requisito), passos em ordem, tempo máximo e parar.
    async fn conduzir(self: Arc<Self>, d: Disparo) {
        let c = d.conducao;
        let (_guarda, mut controle) = d.controle;
        let _ = std::fs::create_dir_all(&self.op.tmp);
        // sem a pasta dos logs, fica só a memória
        if std::fs::create_dir_all(&self.op.logs).is_err() {
            if let Some(e) = self.trava().desta(&c.tarefa, c.id) {
                e.arquivo_log = None;
            }
        }
        // fora do Windows: pico de memória do contêiner durante esta coleta, no log
        if !cfg!(windows) {
            let eu = self.eu.clone();
            let m = memoria::iniciar_medicao(
                c.tarefa.clone(),
                Arc::new(move || eu.upgrade().map_or(0, |o| o.quantos_rodando())),
                self.log.clone(),
            );
            match self.trava().desta(&c.tarefa, c.id) {
                Some(e) => e.medicao = Some(m),
                None => drop(m),
            }
        }
        // tempo máximo da tarefa inteira: passou, encerra a árvore e marca erro
        let tempo_max = c
            .def
            .tempo_max_min
            .map(|m| Duration::from_millis((m * 60_000.0) as u64))
            .unwrap_or(self.op.tempo_max);
        let prazo = tokio::time::Instant::now() + tempo_max;
        // credencial do sistema e pré-requisito deste PC
        let preparo = tokio::select! {
            r = (self.op.preparar)(c.tarefa.clone(), c.def.trava.clone()) => r,
            Some(Pedido::Parar(resp)) = controle.recv() => {
                self.terminar(&c, "interrompido").await;
                let _ = resp.send(());
                return;
            }
            _ = tokio::time::sleep_until(prazo) => {
                self.passou_do_tempo(&c, tempo_max, None).await;
                return;
            }
        };
        let env = match preparo {
            Err(m) => {
                self.anexar(&c, &format!("\nCredencial: {m}\nALERTA: {m}\n")); // texto
                self.terminar(&c, "erro").await;
                return;
            }
            Ok(p) => {
                // sem o pré-requisito neste PC a coleta nem começa: alerta claro, snapshot anterior fica
                if !p.motivo.is_empty() && !self.op.forcar {
                    self.anexar(&c, &format!("\nALERTA: {}\n", p.motivo)); // texto
                    if let Some(e) = self.trava().desta(&c.tarefa, c.id) {
                        e.motivo = Some(p.motivo.clone());
                    }
                    self.terminar(&c, "pulado").await;
                    return;
                }
                p.env
            }
        };
        let passos = tarefas::passos_na_plataforma(c.def.passos.clone(), cfg!(windows));
        for (i, p) in passos.iter().enumerate() {
            if self.interrompida(&c) {
                self.terminar(&c, "interrompido").await;
                return;
            }
            if !self
                .rodar_passo(&c, i, p, &env, prazo, tempo_max, &mut controle)
                .await
            {
                return;
            }
        }
        // `proximo(i + 1)` do Node: a parada pedida depois do último passo ainda vale
        let final_ = if self.interrompida(&c) {
            "interrompido"
        } else {
            "ok"
        };
        self.terminar(&c, final_).await;
    }

    /// Um passo; `false` quando a execução acabou nele (falha, parada ou tempo).
    #[allow(clippy::too_many_arguments)]
    async fn rodar_passo(
        &self,
        c: &Conducao,
        i: usize,
        p: &Passo,
        env: &HashMap<String, String>,
        prazo: tokio::time::Instant,
        tempo_max: Duration,
        controle: &mut mpsc::UnboundedReceiver<Pedido>,
    ) -> bool {
        if let Some(e) = self.trava().desta(&c.tarefa, c.id) {
            e.passo = Some(i);
        }
        let args: Vec<&str> = p.args.iter().map(|a| nome_base(a)).collect();
        self.anexar(
            c,
            &format!(
                // texto
                "\n> {} {}\n",
                nome_base(&p.script),
                js::fatiar(&args.join(" "), 200)
            ),
        );
        let mut argv = vec![self.op.scripts.join(&p.script).into_os_string()];
        argv.extend(p.args.iter().map(Into::into));
        let cmd = processo::Comando {
            programa: "node".into(),
            args: argv,
            cwd: self.op.raiz.clone(),
            env: Some(env.clone()),
        };
        let mut filho = match processo::iniciar(&cmd) {
            Ok(f) => f,
            Err(e) => {
                self.anexar(c, &format!("\nFalhou ao iniciar: {e}\n")); // texto
                self.terminar(c, "erro").await;
                return false;
            }
        };
        let pid = filho.pid;
        if let Some(e) = self.trava().desta(&c.tarefa, c.id) {
            e.pid = Some(pid);
        }
        // a trava em disco: o servidor que sobe depois de uma queda acha o coletor órfão
        if pid != 0 {
            execucoes::gravar_trava(
                &self.tmp,
                &c.def.trava,
                pid,
                &c.tarefa,
                &c.inicio,
                filho.inicio_proc.as_deref(),
            );
        }
        enum Evento {
            Pedaco(Option<String>),
            Saiu(Option<i32>),
            Parar(oneshot::Sender<()>),
            Tempo,
        }
        let mut saida = filho.saida();
        let mut aberta = true;
        let mut saiu: Option<Option<i32>> = None;
        // o "close" do Node: o processo saiu e os canos fecharam (um neto que segura o cano segura o fim)
        while aberta || saiu.is_none() {
            let ev = tokio::select! {
                t = saida.recv(), if aberta => Evento::Pedaco(t),
                s = filho.esperar(), if saiu.is_none() => Evento::Saiu(s),
                Some(Pedido::Parar(r)) = controle.recv() => Evento::Parar(r),
                _ = tokio::time::sleep_until(prazo) => Evento::Tempo,
            };
            match ev {
                Evento::Pedaco(Some(t)) => self.anexar(c, &t),
                Evento::Pedaco(None) => aberta = false,
                Evento::Saiu(s) => saiu = Some(s),
                Evento::Parar(resp) => {
                    // parada pedida na tela: a marca veio antes, o fim é "interrompido"
                    let ja_saiu = saiu.is_some();
                    tokio::join!((self.op.matar)(pid), async {
                        if !ja_saiu {
                            esperar_com_prazo(&mut filho).await;
                        }
                    });
                    self.terminar(c, "interrompido").await;
                    let _ = resp.send(());
                    return false;
                }
                Evento::Tempo => {
                    let ja_saiu = saiu.is_some();
                    self.passou_do_tempo(c, tempo_max, Some((pid, &mut filho, ja_saiu)))
                        .await;
                    return false;
                }
            }
        }
        if !self.rodando(c) {
            return false;
        }
        if self.interrompida(c) {
            self.terminar(c, "interrompido").await;
            return false;
        }
        let codigo = saiu.flatten();
        if let Some(e) = self.trava().desta(&c.tarefa, c.id) {
            e.codigo = codigo;
        }
        if codigo != Some(0) {
            self.terminar(c, "erro").await;
            return false;
        }
        true
    }

    /// Passou do tempo máximo: alerta, log, a árvore do passo de agora morre e a execução é "erro".
    async fn passou_do_tempo(
        &self,
        c: &Conducao,
        tempo_max: Duration,
        filho: Option<(u32, &mut processo::Filho, bool)>,
    ) {
        if !self.rodando(c) {
            return;
        }
        let min = minutos_texto(tempo_max);
        self.anexar(
            c,
            &format!("\nALERTA: passou de {min} min sem terminar; encerrada pela Central\n"), // texto
        );
        let mut extra = Map::new();
        if let Some((pid, _, _)) = &filho {
            extra.insert("pid".into(), json!(pid));
        }
        self.log.logar(
            "aviso",
            "coleta",
            &format!("{} passou de {min} min e foi encerrada", c.tarefa), // texto
            Value::Object(extra),
        );
        if let Some((pid, f, ja_saiu)) = filho {
            tokio::join!((self.op.matar)(pid), async {
                if !ja_saiu {
                    esperar_com_prazo(f).await;
                }
            });
        }
        self.terminar(c, "erro").await;
    }

    // ---------------------------------------------------------------------------------------------------- fim

    /// `terminar(final)`: muda o estado sob o `Mutex` (fim, duração, nova tentativa, a próxima da fila e a rodada) e
    /// depois faz o resto (trava, log, histórico, falha, rotina, quem ouve).
    async fn terminar(&self, c: &Conducao, final_: &'static str) {
        let fim = {
            let mut int = self.trava();
            match self.fechar(&mut int, c, final_) {
                Some(f) => f,
                None => return,
            }
        };
        self.efeitos(fim).await;
    }

    fn fechar(&self, int: &mut Interno, c: &Conducao, final_: &'static str) -> Option<Fim> {
        let windows = cfg!(windows);
        let retentativa = self.op.retentativa;
        let e = int.desta(&c.tarefa, c.id)?;
        if e.estado != "rodando" {
            return None;
        }
        linhas::fechar(&mut e.saida);
        // depois do resto do log: o aviso de memória fica por último e vira o motivo da falha (só fora do Windows)
        if final_ == "erro" && !windows {
            let aviso = tarefas::alerta_de_memoria(&linhas::fim_utf16(&e.saida.log, 3000));
            if !aviso.is_empty() && !e.saida.alertas.iter().any(|a| a == aviso) {
                e.saida.alertas.push(aviso.into());
            }
        }
        e.estado = final_;
        let fim = agora_iso();
        e.fim = Some(fim.clone());
        e.controle = None;
        let medicao = e.medicao.take();
        let pid = e.pid;
        let fonte = FONTES.contains(&c.tarefa.as_str());
        let mut log = None;
        let mut duracao = None;
        let arquivo_log = e.arquivo_log.as_ref().map(|a| json!(a.to_string_lossy()));
        if final_ == "ok" {
            duracao = execucoes::ms_de(&fim)
                .zip(execucoes::ms_de(&e.inicio))
                .map(|(f, i)| f - i);
        } else if final_ == "interrompido" {
            let mut x = Map::new();
            if let Some(a) = &arquivo_log {
                x.insert("arquivoLog".into(), a.clone());
            }
            log = Some((
                "aviso",
                format!("{} interrompida pelo usuário", c.tarefa), // texto
                Value::Object(x),
            ));
        } else if final_ == "pulado" {
            log = Some((
                "aviso",
                format!(
                    // texto
                    "{} pulada: {}",
                    c.tarefa,
                    e.motivo.clone().unwrap_or_default()
                ),
                Value::Null,
            ));
        } else {
            let mut x = Map::new();
            x.insert("codigo".into(), json!(e.codigo));
            x.insert(
                "alertas".into(),
                json!(e.saida.alertas.iter().take(5).collect::<Vec<_>>()),
            );
            x.insert("fim".into(), json!(linhas::fim_utf16(&e.saida.log, 600)));
            if let Some(a) = &arquivo_log {
                x.insert("arquivoLog".into(), a.clone());
            }
            log = Some((
                "erro",
                format!("{} falhou", c.tarefa), // texto
                Value::Object(x),
            ));
        }
        let mut registro = Map::new();
        registro.insert("tarefa".into(), json!(c.tarefa));
        registro.insert("inicio".into(), json!(e.inicio));
        registro.insert("fim".into(), json!(fim));
        registro.insert("estado".into(), json!(final_));
        registro.insert("codigo".into(), json!(e.codigo));
        registro.insert("alertas".into(), json!(e.saida.alertas));
        if let Some(et) = &e.saida.etapas {
            registro.insert("etapas".into(), Value::Object(et.clone()));
        }
        if let Some(a) = arquivo_log {
            registro.insert("arquivoLog".into(), a);
        }
        // toda fonte que falha fica vermelha: vai para o falha.json da fonte (o ultimo.json não é tocado); falha
        // depois do gravar-snapshot (rotinas de pasta) não é falha da coleta
        let falha_da_coleta = match e.passo_snapshot {
            None => true,
            Some(s) => e.passo.unwrap_or(0) <= s,
        };
        let falha = (final_ == "erro" && fonte && falha_da_coleta).then(|| {
            let ultimo = e.saida.alertas.last().map(String::as_str);
            js::fatiar(ultimo.unwrap_or("a coleta falhou"), 120)
        });
        // falha que não é de login: uma nova tentativa sozinha depois da espera (as gravações parciais ficam)
        let retentar = (final_ == "erro"
            && !e.retentativa
            && !tarefas::falta_login(&linhas::fim_utf16(&e.saida.log, 1500))
            && fonte)
            .then(|| {
                let quando = Utc::now()
                    + chrono::Duration::from_std(retentativa).unwrap_or(chrono::Duration::zero());
                e.nova_tentativa_em = Some(quando.to_rfc3339_opts(SecondsFormat::Millis, true));
                e.id
            });
        if let Some(d) = duracao {
            int.duracoes.insert(c.tarefa.clone(), json!(d));
        }
        // seguirFila
        let fila = self.fila_da(&c.def);
        let prox = int
            .filas
            .get_mut(&fila)
            .and_then(|f| (!f.is_empty()).then(|| f.remove(0)));
        let proximo = prox.and_then(|t| {
            let def = int.get(&t).map(|e| e.def.clone())?;
            Some(self.executar(int, &t, def))
        });
        // fecharRodada
        let rotina = self.fechar_rodada(int, &c.tarefa);
        Some(Fim {
            tarefa: c.tarefa.clone(),
            trava: c.def.trava.clone(),
            final_,
            medicao,
            pid,
            registro,
            log,
            duracoes: duracao.is_some(),
            falha,
            retentar,
            proximo,
            rotina,
        })
    }

    /// `fecharRodada`: a fonte sai da rodada; a última grava os alertas de todas. Fonte fora da rodada troca só os
    /// avisos dela.
    fn fechar_rodada(&self, int: &mut Interno, tarefa: &str) -> Option<Map<String, Value>> {
        let na_rodada = int
            .rodada
            .as_ref()
            .is_some_and(|r| r.fontes.contains(tarefa));
        if !na_rodada {
            if FONTES.contains(&tarefa) {
                let mut m = Map::new();
                m.insert(tarefa.into(), json!(self.alertas_de(int, tarefa)));
                return Some(m);
            }
            return None;
        }
        let r = int.rodada.as_mut()?;
        r.fontes.remove(tarefa);
        if !r.fontes.is_empty() {
            return None;
        }
        let lista = int.rodada.take().map(|r| r.lista).unwrap_or_default();
        let mut m = Map::new();
        for f in lista {
            let a = self.alertas_de(int, &f);
            m.insert(f, json!(a));
        }
        Some(m)
    }

    async fn efeitos(&self, f: Fim) {
        if let Some(m) = f.medicao {
            tokio::spawn(m.parar());
        }
        if let Some(pid) = f.pid {
            execucoes::soltar_trava(&self.tmp, &f.trava, pid);
        }
        if f.duracoes {
            execucoes::gravar_duracoes(&self.tmp, || self.trava().duracoes.clone());
        }
        if f.final_ == "ok" {
            let ouvintes = self
                .ao_terminar_ok
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .clone();
            for o in ouvintes {
                let t = f.tarefa.clone();
                // em tarefa própria: quem ouve não derruba o condutor
                tokio::spawn(async move { o(t) });
            }
        }
        if let Some((nivel, msg, extra)) = f.log {
            self.log.logar(nivel, "coleta", &msg, extra);
        }
        execucoes::registrar(&self.tmp, &self.logs, &f.registro);
        if let Some(motivo) = f.falha {
            self.gravar_snapshot(vec![f.tarefa.clone(), "--erro".into(), motivo]);
        }
        if let Some(id) = f.retentar {
            let eu = self.eu.clone();
            let espera = self.op.retentativa;
            let tarefa = f.tarefa.clone();
            tokio::spawn(async move {
                tokio::time::sleep(espera).await;
                let Some(o) = eu.upgrade() else {
                    return;
                };
                if o.trava().get(&tarefa).map(|e| e.id) != Some(id) {
                    return;
                }
                let _ = o.iniciar_com(&tarefa, false, true);
            });
        }
        if let Some(d) = f.proximo {
            self.disparar(d);
        }
        if let Some(por_fonte) = f.rotina {
            self.gravar_alertas_rotina(por_fonte);
        }
    }

    /// `node scripts/gravar-snapshot.mjs ...args` solto (o ambiente e a pasta do servidor; a saída não importa).
    fn gravar_snapshot(&self, args: Vec<String>) {
        let mut cmd = tokio::process::Command::new("node");
        cmd.arg(self.op.scripts.join("gravar-snapshot.mjs"))
            .args(args)
            .current_dir(&self.op.raiz)
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null());
        processo::preparar(&mut cmd);
        // sem tratador, um erro ao iniciar não pode derrubar nada: só se perde o aviso
        if let Ok(mut filho) = cmd.spawn() {
            tokio::spawn(async move {
                let _ = filho.wait().await;
            });
        }
    }

    /// `gravarAlertasRotina`: `<tmp>/rotina.json` (`{ porFonte }`, recuo 1) e o gravar-snapshot da rotina.
    fn gravar_alertas_rotina(&self, por_fonte: Map<String, Value>) {
        const ROTINA: &str = "rotina.json";
        let texto = arquivos::serializar(&json!({ "porFonte": por_fonte }), Formato::Solto);
        let gravou = self
            .tmp
            .com_trava(ROTINA, || self.tmp.gravar_bytes(ROTINA, texto.as_bytes()))
            .and_then(|r| r);
        if let (Ok(()), Ok(arq)) = (gravou, self.tmp.caminho(ROTINA)) {
            self.gravar_snapshot(vec!["rotina".into(), arq.to_string_lossy().into_owned()]);
        }
    }

    fn alertas_de(&self, int: &Interno, f: &str) -> Vec<String> {
        let Some(e) = int.get(f) else {
            return Vec::new();
        };
        let rotulo = &e.def.rotulo;
        let mut out = Vec::new();
        match e.estado {
            "erro" => out.push(format!(
                // texto
                "{rotulo}: a coleta falhou (veja o log em Configurar)"
            )),
            "interrompido" => out.push(format!(
                // texto
                "{rotulo}: coleta interrompida por você; ficou o dado anterior"
            )),
            "pulado" => out.push(format!(
                // texto
                "{rotulo}: pulada neste PC ({})",
                e.motivo.as_deref().unwrap_or("sem pré-requisito")
            )),
            _ => {}
        }
        out.extend(e.saida.alertas.iter().map(|a| format!("{rotulo}: {a}"))); // texto
        out
    }

    /// `alertasDaExecucao(f)`: as linhas do rotina.json de uma tarefa (o rótulo na frente de cada alerta); vazio se
    /// ela não rodou aqui.
    #[cfg_attr(not(test), allow(dead_code))] // só o laço do PC da ponte usa, e ele fica no Node
    pub fn alertas_da_execucao(&self, f: &str) -> Vec<String> {
        self.alertas_de(&self.trava(), f)
    }

    /// As 300 últimas execuções (painel de saúde).
    pub fn historico_execucoes(&self) -> Vec<Value> {
        execucoes::historico(&self.tmp)
    }

    /// Quanto levou a última execução boa de cada tarefa.
    pub fn ultimas_duracoes(&self) -> Map<String, Value> {
        self.trava().duracoes.clone()
    }

    // ---------------------------------------------------------------------------------------------------- órfãos

    /// `limparOrfaos`: ao subir, o coletor deixado para trás por um servidor Rust que caiu é encerrado e entra no
    /// histórico como erro; a trava sai. Só o mesmo processo (pid e início do processo iguais aos da trava, com
    /// menos de 1 dia) recebe sinal; trava do Node (sem a marca) nunca é tocada.
    pub async fn limpar_orfaos(&self) -> Vec<Value> {
        let mut encerrados = Vec::new();
        for (nome, t) in execucoes::travas_do_rust(&self.tmp, &self.op.tmp) {
            let pid = t
                .get("pid")
                .and_then(Value::as_u64)
                .and_then(|p| u32::try_from(p).ok());
            let inicio = js::texto_ou_vazio(t.get("inicio"));
            let recente = execucoes::ms_de(&inicio)
                .is_some_and(|i| Utc::now().timestamp_millis() - i < UM_DIA_MS);
            let valido = pid.is_some_and(|p| p > 1 && p != std::process::id());
            if let (Some(pid), true, true) = (pid, valido, recente) {
                if mesmo_processo(pid, &t) {
                    processo::matar_arvore(pid, processo::GRACA).await;
                    self.log.logar(
                        "aviso",
                        "coleta",
                        &format!(
                            // texto
                            "coletor órfão encerrado ({}, pid {}, iniciado {})",
                            js::texto(t.get("tarefa")),
                            js::texto(t.get("pid")),
                            js::texto(t.get("inicio"))
                        ),
                        Value::Null,
                    );
                    let mut r = Map::new();
                    r.insert(
                        "tarefa".into(),
                        t.get("tarefa").cloned().unwrap_or(Value::Null),
                    );
                    r.insert(
                        "inicio".into(),
                        t.get("inicio").cloned().unwrap_or(Value::Null),
                    );
                    r.insert("fim".into(), json!(agora_iso()));
                    r.insert("estado".into(), json!("erro"));
                    r.insert("motivo".into(), json!("órfão de um servidor que caiu"));
                    execucoes::registrar(&self.tmp, &self.logs, &r);
                    encerrados.push(t);
                }
            }
            execucoes::apagar(&self.tmp, &nome);
        }
        apagar_pedidos_velhos(&self.op.tmp);
        encerrados
    }
}

/// Colhe o filho depois do kill, com prazo: o processo que sobrevive ao kill (taskkill que falha, estado D) não pode
/// prender a execução, a trava e a fila. O Node chama `terminar` logo depois do `matarArvore`, sem esperar o "close".
async fn esperar_com_prazo(f: &mut processo::Filho) {
    let _ = tokio::time::timeout(processo::GRACA + FOLGA_MORTE, f.esperar()).await;
}

/// Além da graça do kill, o tempo de o sistema colher o processo (o mesmo do ajudante).
const FOLGA_MORTE: Duration = Duration::from_millis(500);

/// O processo da trava é o mesmo que o servidor caído abriu? Fora do Windows, pelo início do processo no /proc (pid
/// reaproveitado depois de um reinício seria outro). No Windows, como o Node: basta o pid estar vivo (o mesmo risco de
/// pid reaproveitado que o Node aceita).
fn mesmo_processo(pid: u32, t: &Value) -> bool {
    confere_orfao(cfg!(windows), pid, t, vivo_no_windows, |p| {
        processo::inicio_do_processo(p, Path::new("/proc"))
    })
}

/// A regra do `limparOrfaos` do Node, com a plataforma, o `vivo` e o início do processo de fora (para o teste).
fn confere_orfao(
    windows: bool,
    pid: u32,
    t: &Value,
    vivo: impl Fn(u32) -> bool,
    inicio_de: impl Fn(u32) -> Option<String>,
) -> bool {
    if windows {
        return vivo(pid);
    }
    let gravado = t.get("inicioProc").and_then(Value::as_str).unwrap_or("");
    !gravado.is_empty() && inicio_de(pid).as_deref() == Some(gravado)
}

/// O `vivo(pid)` do Node (`process.kill(pid, 0)`) no Windows: o pid aparece no `tasklist`. Só compila no PC.
#[cfg(windows)]
fn vivo_no_windows(pid: u32) -> bool {
    use std::os::windows::process::CommandExt;
    let filtro = format!("PID eq {pid}"); // texto
    let procurado = format!("\"{pid}\""); // texto
    std::process::Command::new("tasklist")
        .args(["/FI", filtro.as_str(), "/NH", "/FO", "CSV"])
        .creation_flags(0x0800_0000)
        .output()
        .is_ok_and(|o| String::from_utf8_lossy(&o.stdout).contains(procurado.as_str()))
}

#[cfg(not(windows))]
fn vivo_no_windows(_pid: u32) -> bool {
    false
}

/// O log inteiro da execução fica em arquivo (o da memória é cortado); falhar não perde nada da memória.
fn anexar_arquivo(arquivo: Option<&Path>, texto: &str) {
    use std::io::Write;
    if let Some(a) = arquivo {
        if let Ok(mut f) = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(a)
        {
            let _ = f.write_all(texto.as_bytes());
        }
    }
}
