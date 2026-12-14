//! Ponte PC e nuvem, lado da nuvem (porte de `criarPonte` de server/ponte.mjs). As fontes que só rodam no PC (SAP
//! GUI, Outlook, cronogramas, arquivos e, de reserva, as demandas) viram um pedido numa fila em disco
//! (`ponte-fila.json` em `CENTRAL_LOCAL`); a Central do PC pega o pedido, roda a coleta de sempre e manda o
//! ultimo.json da fonte para cá,
//! que grava pelos mesmos [`Snapshots`] do gravar-snapshot.
//!
//! A chave é gerada aqui pelo master e mostrada uma vez; no disco (`ponte-chave.json`) fica só o sha256 dela, nunca
//! a chave. Junto nasce o tópico secreto da campainha (ntfy): a cada pedido novo a nuvem toca a campainha (corpo
//! "pedido", nada mais) e o PC, se ligado, vem buscar. Pedido que o PC não pega em 60 s é cancelado ("Sem conexão
//! com o PC"); o que ele pegou e não terminou em 2 h expira com mensagem. A chave e o tópico nunca vão para o log.
//!
//! Os pedidos ficam como objetos JSON (a ordem das chaves é a do Node, que é a do arquivo) sob um `Mutex` só; as
//! gravações da fila e das falhas vão, na ordem em que aconteceram, para uma tarefa só, que grava uma de cada vez.

pub mod campainha;
pub mod cloudflare;
pub mod demandas_nuvem;
pub mod limite;
pub mod rotas;
#[cfg(test)]
mod testes;

use std::collections::HashSet;
use std::ffi::OsString;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

use axum::http::StatusCode;
use base64::Engine;
use chrono::{DateTime, Local, NaiveDate, SecondsFormat, TimeZone, Utc};
use rand::RngCore;
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use tokio::sync::{mpsc, oneshot};

use crate::arquivos::Arquivos;
use crate::coleta::Futuro;
use crate::integracoes::{self, Snapshots};
use crate::js;
use crate::log::Log;
use limite::LimitePonte;

pub use crate::limite::Relogio;

/// Toca a campainha no endereço dado (`<ntfy>/<tópico>`); o erro só vai ao log.
pub type Tocar = Arc<dyn Fn(String) -> Futuro<Result<(), String>> + Send + Sync>;

/// Fontes que vão pela ponte: as que não rodam fora do Windows ou dependem do PC. Zeev, Rainbow e GreenDocs rodam
/// direto na nuvem. SAP: o SAP GUI; Outlook: o do PC até a tarefa do Outlook na nuvem assumir; cronogramas: a
/// pasta da carteira só abre na rede interna; arquivos: a lista sai do OneDrive do PC.
pub const FONTES_PONTE: [&str; 4] = ["sap", "outlook", "cronogramas", "arquivos"];
/// Fontes que a nuvem coleta sozinha quando pode, com o PC de reserva (etapa 10): as demandas vão ao PC enquanto
/// a nuvem não tem o cliente do MCP ou a sessão da Cloudflare em dia ([`demandas_nuvem::pronta`]).
pub const FONTES_RESERVA: [&str; 1] = ["demandas"];
/// Ações que a nuvem pede ao PC com dados e resposta. A nuvem manda os campos, o PC faz pelo código de sempre e
/// devolve o resultado. Demandas: só a reserva (sem a sessão na nuvem); GreenDocs: baixar para a pasta do OneDrive;
/// Zeev: preencher abre o Chrome visível no PC (validar roda na nuvem); SAP: abrir no SAP GUI.
pub const ACOES_PONTE: [&str; 8] = [
    "demandas:sessao",
    "demandas:criar",
    "demandas:detalhe",
    "demandas:editar",
    "greendocs:baixar",
    "zeev:preencher",
    "zeev:visita-preencher",
    "sap:abrir",
];
pub const PRAZO_PEDIDO_MS: i64 = 2 * 3_600_000;
pub const PRAZO_PEGAR_MS: i64 = 60_000;
pub const LIMITE_PEDIDOS_VIVOS: usize = 30;
pub const SEM_CONEXAO_PC: &str = "Sem conexão com o PC: ele está desligado ou sem internet";
pub const PC_PAROU: &str = "O PC parou de coletar (reiniciou ou perdeu a conexão)";
pub const NAO_TERMINOU: &str = "o PC não terminou a coleta em 2 h (desligado no meio?)";
pub const LIMITE_CARGA: usize = 64 * 1024;
/// Resposta de uma ação: a prévia do GreenDocs de um projeto grande passa de 400 KB; 8 MB cobre milhares de
/// documentos.
pub const LIMITE_RESULTADO: usize = 8 * 1024 * 1024;
pub const RESPOSTA_GRANDE: &str = "a resposta do PC passou do limite da ponte (8 MB)";
pub const MUITOS_PEDIDOS: &str = "Muitos pedidos na fila";
pub const MAIS_VELHO: &str = "Snapshot mais velho que o atual da fonte";
const FOLGA_RODANDO_MS: i64 = 30_000;
const MAX_PEDIDOS: usize = 50;
/// Só o "visto em": a fila é gravada no máximo uma vez por minuto.
const GRAVAR_VISTO_MS: i64 = 60_000;
const DIA_MS: i64 = 86_400_000;
/// Prazo do ajudante que monta o snapshot do Outlook a partir do bruto da nuvem.
const PRAZO_BRUTO: Duration = Duration::from_secs(30);
/// A espera entre as olhadas do `aguardar` (o `passo` do Node).
const PASSO_AGUARDAR: Duration = Duration::from_millis(400);
const ARQ_CHAVE: &str = "ponte-chave.json";
const ARQ_FILA: &str = "ponte-fila.json";

/// Rodadas não são tarefa da ponte (cada fonte vira o seu pedido).
fn eh_rodada(t: &str) -> bool {
    matches!(t, "tudo" | "rapido" | "web" | "sap-rodada")
}

fn eh_sap(t: &str) -> bool {
    t == "sap" || t.starts_with("sap-") || t.starts_with("rc:") || t.starts_with("pedido:")
}

pub fn eh_acao(tarefa: &str) -> bool {
    ACOES_PONTE.contains(&tarefa)
}

/// A tarefa vai pela ponte? (SAP e as partes dele, e as outras fontes do PC, as de reserva também; nunca uma
/// rodada.)
pub fn eh_da_ponte(tarefa: &str) -> bool {
    !eh_rodada(tarefa) && (eh_sap(tarefa) || eh_fonte_da_ponte(tarefa))
}

/// Fonte cujo snapshot o PC pode mandar: as do PC e as de reserva.
pub fn eh_fonte_da_ponte(fonte: &str) -> bool {
    FONTES_PONTE.contains(&fonte) || FONTES_RESERVA.contains(&fonte)
}

/// Erro com o status HTTP que a rota devolve.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ErroPonte {
    pub status: StatusCode,
    pub mensagem: String,
}

impl ErroPonte {
    fn novo(status: StatusCode, mensagem: &str) -> ErroPonte {
        ErroPonte {
            status,
            mensagem: mensagem.into(),
        }
    }
}

// ------------------------------------------------------------------------------------------------ apoio

/// `new Date(ms).toISOString()`.
fn iso(ms: i64) -> String {
    DateTime::<Utc>::from_timestamp_millis(ms)
        .unwrap_or_default()
        .to_rfc3339_opts(SecondsFormat::Millis, true)
}

/// `Date.parse` de um texto ISO; `None` é o NaN (toda comparação com ele é falsa).
fn ms_de(v: Option<&Value>) -> Option<i64> {
    let t = v?.as_str()?;
    DateTime::parse_from_rfc3339(t)
        .ok()
        .map(|d| d.timestamp_millis())
}

/// Data local (fuso do servidor) do instante, em AAAA-MM-DD.
fn data_local(ms: i64) -> String {
    Local
        .timestamp_millis_opt(ms)
        .single()
        .map(|d| d.format("%Y-%m-%d").to_string()) // texto
        .unwrap_or_default()
}

/// Data de calendário de verdade, no formato AAAA-MM-DD (sem 30/02 nem mês 13; o `Date.UTC` do JS leva os anos
/// 0 a 99 para 1900, que nunca conferem).
fn data_real(texto: &str) -> bool {
    let b = texto.as_bytes();
    let forma = b.len() == 10
        && b[4] == b'-'
        && b[7] == b'-'
        && b.iter()
            .enumerate()
            .all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit());
    if !forma {
        return false;
    }
    let n = |a: usize, z: usize| texto[a..z].parse::<u32>().unwrap_or(0);
    n(0, 4) >= 100 && NaiveDate::from_ymd_opt(n(0, 4) as i32, n(5, 7), n(8, 10)).is_some()
}

/// `crypto.randomBytes(n)`.
fn aleatorio(n: usize) -> Vec<u8> {
    let mut b = vec![0u8; n];
    rand::thread_rng().fill_bytes(&mut b);
    b
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect() // texto
}

/// O hash gravado, se tiver o formato (64 hexadecimais minúsculos).
fn hash_da_chave(chave: &Value) -> Option<[u8; 32]> {
    let h = chave.get("hash")?.as_str()?;
    if h.len() != 64
        || !h
            .bytes()
            .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
    {
        return None;
    }
    let mut out = [0u8; 32];
    for (i, o) in out.iter_mut().enumerate() {
        *o = u8::from_str_radix(&h[2 * i..2 * i + 2], 16).ok()?;
    }
    Some(out)
}

/// Compara sem parar na primeira diferença (`crypto.timingSafeEqual`, sempre com 32 bytes).
fn iguais_tempo_constante(a: &[u8; 32], b: &[u8; 32]) -> bool {
    let mut d = 0u8;
    for i in 0..32 {
        d |= a[i] ^ b[i];
    }
    std::hint::black_box(d) == 0
}

/// 43 caracteres base64url (os 32 bytes da chave).
fn formato_de_chave(t: &str) -> bool {
    t.len() == 43
        && t.bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-')
}

fn situacao(p: &Map<String, Value>) -> &str {
    p.get("situacao").and_then(Value::as_str).unwrap_or("")
}

fn vivo(p: &Map<String, Value>) -> bool {
    matches!(situacao(p), "pendente" | "rodando")
}

fn texto_de<'a>(p: &'a Map<String, Value>, k: &str) -> Option<&'a str> {
    p.get(k).and_then(Value::as_str)
}

/// `JSON.stringify(v).length` (em unidades UTF-16, como o JS conta).
pub(crate) fn tamanho_json(v: &Value) -> usize {
    crate::json_js::texto(v).encode_utf16().count()
}

/// `v ?? alternativa`: undefined e null caem na alternativa.
fn ou<'a>(v: Option<&'a Value>, alternativa: Option<&'a Value>) -> Option<&'a Value> {
    match v {
        None | Some(Value::Null) => alternativa,
        outro => outro,
    }
}

// ------------------------------------------------------------------------------------------------ a ponte

/// Uma gravação em disco, feita fora do `Mutex`, na ordem em que entrou; ou a marca que o `gravado()` espera.
enum Trabalho {
    Gravar(Box<dyn FnOnce() -> Result<(), String> + Send>),
    Marca(oneshot::Sender<()>),
}

struct Interno {
    /// O `ponte-chave.json` como foi lido (`Null` sem arquivo).
    chave: Value,
    pc_visto_em: Option<String>,
    pedidos: Vec<Map<String, Value>>,
    gravado_pc_em: i64,
}

pub struct Ponte {
    local: Arquivos,
    snapshots: Snapshots,
    ntfy: String,
    agora: Relogio,
    tocar: Tocar,
    log: Log,
    interno: Mutex<Interno>,
    campainha_falhando: Arc<AtomicBool>,
    gravacoes: mpsc::UnboundedSender<Trabalho>,
    /// As tentativas erradas da chave por endereço (a rota confere).
    pub limite: LimitePonte,
}

/// A tarefa que grava a fila e as falhas, uma de cada vez; o erro de uma não para as outras.
async fn gravador(mut rx: mpsc::UnboundedReceiver<Trabalho>, log: Log) {
    while let Some(t) = rx.recv().await {
        match t {
            Trabalho::Gravar(f) => {
                let r = tokio::task::spawn_blocking(f)
                    .await
                    .unwrap_or_else(|e| Err(e.to_string())); // texto
                if let Err(e) = r {
                    log.logar(
                        "aviso",
                        "ponte",
                        &format!("não gravou: {e}"), // texto
                        Value::Null,
                    );
                }
            }
            Trabalho::Marca(tx) => {
                let _ = tx.send(());
            }
        }
    }
}

impl Ponte {
    /// Lê a chave e a fila de `local` (`CENTRAL_LOCAL`). Precisa de um runtime do tokio (a tarefa das gravações).
    pub fn novo(
        local: Arquivos,
        snapshots: Snapshots,
        ntfy: String,
        agora: Relogio,
        tocar: Tocar,
        log: Log,
    ) -> Arc<Ponte> {
        let chave = local.ler_json(ARQ_CHAVE).unwrap_or(Value::Null);
        let fila = local.ler_json(ARQ_FILA).unwrap_or(Value::Null);
        let pc_visto_em = fila
            .get("pcVistoEm")
            .and_then(Value::as_str)
            .map(String::from);
        let pedidos = fila
            .get("pedidos")
            .and_then(Value::as_array)
            .map(|l| {
                l.iter()
                    .filter_map(Value::as_object)
                    .filter(|p| texto_de(p, "id").is_some() && texto_de(p, "tarefa").is_some())
                    .cloned()
                    .collect()
            })
            .unwrap_or_default();
        let (tx, rx) = mpsc::unbounded_channel();
        tokio::spawn(gravador(rx, log.clone()));
        Arc::new(Ponte {
            limite: LimitePonte::novo(agora.clone()),
            local,
            snapshots,
            ntfy,
            agora,
            tocar,
            log,
            interno: Mutex::new(Interno {
                chave,
                pc_visto_em,
                pedidos,
                gravado_pc_em: 0,
            }),
            campainha_falhando: Arc::new(AtomicBool::new(false)),
            gravacoes: tx,
        })
    }

    fn trava(&self) -> MutexGuard<'_, Interno> {
        self.interno.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn agora(&self) -> i64 {
        (self.agora)()
    }

    fn iso(&self) -> String {
        iso(self.agora())
    }

    fn em_sequencia(&self, f: impl FnOnce() -> Result<(), String> + Send + 'static) {
        let _ = self.gravacoes.send(Trabalho::Gravar(Box::new(f)));
    }

    /// Grava a cópia da fila de agora (na vez dela, depois das gravações que já esperam).
    fn salvar_fila(&self, int: &mut Interno) {
        int.gravado_pc_em = self.agora();
        let copia = json!({ "pcVistoEm": int.pc_visto_em, "pedidos": int.pedidos });
        let local = self.local.clone();
        self.em_sequencia(move || {
            local
                .com_trava(ARQ_FILA, || local.gravar_json(ARQ_FILA, &copia))
                .and_then(|r| r)
                .map_err(|e| e.to_string()) // texto
        });
    }

    /// Pendente que o PC não pegou em 60 s, ou rodando há mais de 2 h: erro com mensagem.
    fn expirar(&self, int: &mut Interno) {
        let agora = self.agora();
        let mut mudou = false;
        for p in int.pedidos.iter_mut() {
            let msg = match situacao(p) {
                "pendente"
                    if ms_de(p.get("pedidoEm")).is_some_and(|t| agora - t > PRAZO_PEGAR_MS) =>
                {
                    SEM_CONEXAO_PC
                }
                "rodando" if ms_de(p.get("prazoEm")).is_some_and(|t| agora > t) => NAO_TERMINOU,
                _ => continue,
            };
            p.insert("situacao".into(), json!("erro"));
            p.insert("fimEm".into(), json!(iso(agora)));
            p.insert("erro".into(), json!(msg));
            mudou = true;
        }
        if mudou {
            self.salvar_fila(int);
        }
    }

    fn visto(&self, int: &mut Interno) {
        int.pc_visto_em = Some(self.iso());
    }

    /// Fica só o histórico recente; pedido vivo nunca sai.
    fn podar(int: &mut Interno) {
        while int.pedidos.len() > MAX_PEDIDOS {
            let Some(i) = int.pedidos.iter().position(|x| !vivo(x)) else {
                break;
            };
            int.pedidos.remove(i);
        }
    }

    fn vivos(int: &Interno) -> usize {
        int.pedidos.iter().filter(|p| vivo(p)).count()
    }

    fn topico(int: &Interno) -> Option<String> {
        int.chave
            .get("topico")
            .and_then(Value::as_str)
            .filter(|t| !t.is_empty())
            .map(String::from)
    }

    /// Chave nova (só o hash fica) e tópico novo da campainha (fica: a nuvem precisa dele para tocar). A chave
    /// anterior deixa de valer.
    pub async fn gerar_chave(&self) -> Result<(String, String), ErroPonte> {
        let b64 = base64::engine::general_purpose::URL_SAFE_NO_PAD;
        let nova = b64.encode(aleatorio(32));
        let topico = b64.encode(aleatorio(32));
        let registro = json!({
            "hash": hex(&Sha256::digest(nova.as_bytes())),
            "criadaEm": self.iso(),
            "topico": topico,
        });
        let (local, copia) = (self.local.clone(), registro.clone());
        tokio::task::spawn_blocking(move || {
            local
                .com_trava(ARQ_CHAVE, || local.gravar_json(ARQ_CHAVE, &copia))
                .and_then(|r| r)
        })
        .await
        .map_err(|e| e.to_string()) // texto
        .and_then(|r| r.map_err(|e| e.to_string())) // texto
        .map_err(|m| ErroPonte {
            status: StatusCode::INTERNAL_SERVER_ERROR,
            mensagem: m,
        })?;
        self.trava().chave = registro;
        Ok((nova, topico))
    }

    /// Toca a campainha do PC; falha só vai ao log, uma vez até voltar a funcionar.
    fn tocar_pc(&self, topico: Option<String>) {
        let Some(t) = topico else {
            return;
        };
        let url = String::from(self.ntfy.trim_end_matches('/')) + "/" + &t;
        let toque = (self.tocar)(url);
        let falhando = self.campainha_falhando.clone();
        let log = self.log.clone();
        tokio::spawn(async move {
            if toque.await.is_ok() {
                if falhando.swap(false, Ordering::SeqCst) {
                    log.logar(
                        "info",
                        "ponte",
                        "campainha do PC voltou a tocar",
                        Value::Null,
                    );
                }
            } else if !falhando.swap(true, Ordering::SeqCst) {
                log.logar(
                    "aviso",
                    "ponte",
                    "não deu para tocar a campainha do PC (serviço da campainha fora?); o pedido fica na fila",
                    Value::Null,
                );
            }
        });
    }

    pub fn tem_chave(&self) -> bool {
        hash_da_chave(&self.trava().chave).is_some()
    }

    /// Confere em tempo constante (compara os hashes, sempre com 32 bytes).
    pub fn conferir_chave(&self, texto: &str) -> bool {
        let Some(hash) = hash_da_chave(&self.trava().chave) else {
            return false;
        };
        if !formato_de_chave(texto) {
            return false;
        }
        let meu: [u8; 32] = Sha256::digest(texto.as_bytes()).into();
        iguais_tempo_constante(&meu, &hash)
    }

    /// Na nuvem, a tarefa vai para o PC? Só com a chave gerada (sem ela, nada muda: roda onde está). As fontes de
    /// reserva só vão enquanto a nuvem não atende sozinha.
    pub fn desviar(&self, tarefa: &str) -> bool {
        self.tem_chave()
            && eh_da_ponte(tarefa)
            && !(FONTES_RESERVA.contains(&tarefa) && self.demandas_na_nuvem())
    }

    /// As demandas rodam na nuvem agora? (cliente do MCP no volume e a sessão da Cloudflare em dia.)
    pub fn demandas_na_nuvem(&self) -> bool {
        self.pasta_local()
            .is_some_and(|l| demandas_nuvem::pronta(&l, (self.agora)()))
    }

    /// A pasta de `CENTRAL_LOCAL` (a da fila).
    pub fn pasta_local(&self) -> Option<std::path::PathBuf> {
        self.local
            .caminho(ARQ_FILA)
            .ok()
            .and_then(|c| c.parent().map(Path::to_path_buf))
    }

    /// Pedido novo; se a mesma tarefa já está pendente ou rodando no PC, devolve esse (dois cliques = um pedido).
    pub fn enfileirar(&self, tarefa: &str, rotulo: &str) -> Result<Value, ErroPonte> {
        let (pedido, tocar) = {
            let mut int = self.trava();
            self.expirar(&mut int);
            if let Some(atual) = int
                .pedidos
                .iter()
                .find(|p| texto_de(p, "tarefa") == Some(tarefa) && vivo(p))
            {
                // já rodando: toca de novo para o PC conferir o que roda de fato (solta pedido preso se ele reiniciou)
                let tocar = (situacao(atual) == "rodando")
                    .then(|| Self::topico(&int))
                    .flatten();
                (Value::Object(atual.clone()), tocar)
            } else {
                if Self::vivos(&int) >= LIMITE_PEDIDOS_VIVOS {
                    return Err(ErroPonte::novo(
                        StatusCode::TOO_MANY_REQUESTS,
                        MUITOS_PEDIDOS,
                    ));
                }
                let mut p = Map::new();
                p.insert("id".into(), json!(hex(&aleatorio(8))));
                p.insert("tarefa".into(), json!(tarefa));
                if !rotulo.is_empty() {
                    p.insert("rotulo".into(), json!(rotulo));
                }
                p.insert("situacao".into(), json!("pendente"));
                p.insert("pedidoEm".into(), json!(self.iso()));
                int.pedidos.push(p.clone());
                Self::podar(&mut int);
                self.salvar_fila(&mut int);
                (Value::Object(p), Self::topico(&int))
            }
        };
        self.tocar_pc(tocar);
        Ok(pedido)
    }

    /// Ação para o PC ([`ACOES_PONTE`]), com os campos em `carga`. Nunca junta com outra (cada demanda é uma).
    /// Devolve o id; a resposta vem por [`Ponte::aguardar`].
    pub fn pedir_acao(&self, tarefa: &str, carga: Value) -> Result<String, ErroPonte> {
        if !eh_acao(tarefa) {
            return Err(ErroPonte::novo(
                StatusCode::BAD_REQUEST,
                "Ação fora da ponte",
            ));
        }
        if !carga.is_object() || tamanho_json(&carga) > LIMITE_CARGA {
            return Err(ErroPonte::novo(
                StatusCode::BAD_REQUEST,
                "Dados da ação inválidos",
            ));
        }
        let (id, topico) = {
            let mut int = self.trava();
            self.expirar(&mut int);
            if Self::vivos(&int) >= LIMITE_PEDIDOS_VIVOS {
                return Err(ErroPonte::novo(
                    StatusCode::TOO_MANY_REQUESTS,
                    MUITOS_PEDIDOS,
                ));
            }
            // de que projeto é (a barra de andamento da aba Arquivos acha o download do projeto por aqui)
            let projeto_id = carga
                .get("projeto")
                .and_then(|p| p.get("id"))
                .and_then(Value::as_str)
                .map(String::from);
            let total = carga.get("docIds").and_then(Value::as_array).map(Vec::len);
            let id = hex(&aleatorio(8));
            let mut p = Map::new();
            p.insert("id".into(), json!(id));
            p.insert("tarefa".into(), json!(tarefa));
            p.insert("carga".into(), carga);
            if let Some(pid) = projeto_id {
                p.insert("projetoId".into(), json!(pid));
            }
            if let Some(n) = total {
                p.insert("total".into(), json!(n));
            }
            p.insert("situacao".into(), json!("pendente"));
            p.insert("pedidoEm".into(), json!(self.iso()));
            int.pedidos.push(p);
            Self::podar(&mut int);
            self.salvar_fila(&mut int);
            (id, Self::topico(&int))
        };
        self.tocar_pc(topico);
        Ok(id)
    }

    /// Espera a ação terminar (ok ou erro) por até `espera`. Devolve `{ situacao, erro?, resultado? }` e tira da
    /// fila os dados e o resultado (não ficam no disco); `None` se o tempo acabou (o pedido segue e o PC ainda pode
    /// terminar). O prazo conta no relógio do processo, não no da ponte.
    pub async fn aguardar(&self, id: &str, espera: Duration) -> Option<Value> {
        let fim = tokio::time::Instant::now() + espera;
        loop {
            {
                let mut int = self.trava();
                self.expirar(&mut int);
                let Some(i) = int
                    .pedidos
                    .iter()
                    .position(|x| texto_de(x, "id") == Some(id))
                else {
                    return Some(json!({ "situacao": "erro", "erro": "o pedido sumiu da fila" }));
                };
                if !vivo(&int.pedidos[i]) {
                    let p = &mut int.pedidos[i];
                    let mut out = Map::new();
                    out.insert(
                        "situacao".into(),
                        p.get("situacao").cloned().unwrap_or(Value::Null),
                    );
                    if js::verdadeiro(p.get("erro")) {
                        out.insert("erro".into(), p["erro"].clone());
                    }
                    if let Some(r) = p.get("resultado") {
                        out.insert("resultado".into(), r.clone());
                    }
                    p.shift_remove("carga");
                    p.shift_remove("resultado");
                    self.salvar_fila(&mut int);
                    return Some(Value::Object(out));
                }
            }
            if tokio::time::Instant::now() >= fim {
                return None;
            }
            tokio::time::sleep(PASSO_AGUARDAR).await;
        }
    }

    /// O PC conta como vai a ação (ex.: 332 de 1.167 baixados). Só números; pedido que não está rodando, ou que
    /// não é ação, é ignorado (`false`).
    pub fn progresso(&self, id: &str, corpo: &Value) -> bool {
        let mut int = self.trava();
        let Some(i) = int.pedidos.iter().position(|x| {
            texto_de(x, "id") == Some(id)
                && situacao(x) == "rodando"
                && texto_de(x, "tarefa").is_some_and(eh_acao)
        }) else {
            return false;
        };
        // `Number(v)` finito e não negativo, sem a parte decimal; o resto vira 0
        let campo = |k: &str| {
            let v = match corpo {
                Value::Object(m) => m.get(k),
                _ => None,
            };
            let n = js::numero(v);
            js::numero_json(if n.is_finite() && n >= 0.0 {
                n.floor()
            } else {
                0.0
            })
        };
        let progresso = json!({
            "feitos": campo("feitos"),
            "falhas": campo("falhas"),
            "total": campo("total"),
            "em": self.iso(),
        });
        int.pedidos[i].insert("progresso".into(), progresso);
        self.visto(&mut int);
        self.salvar_fila(&mut int);
        true
    }

    /// Andamento da última ação deste tipo do projeto (a barra da aba Arquivos):
    /// `{ situacao, feitos, falhas, total, inicio, fim?, erro? }` ou `None`.
    pub fn andamento(&self, tarefa: &str, projeto_id: &str) -> Option<Value> {
        let mut int = self.trava();
        self.expirar(&mut int);
        let p = int.pedidos.iter().rev().find(|x| {
            texto_de(x, "tarefa") == Some(tarefa) && texto_de(x, "projetoId") == Some(projeto_id)
        })?;
        let vazio = Value::Object(Map::new());
        let pr = ou(p.get("resumo"), ou(p.get("progresso"), Some(&vazio))).unwrap_or(&vazio);
        let zero = json!(0);
        let mut out = Map::new();
        out.insert(
            "situacao".into(),
            p.get("situacao").cloned().unwrap_or(Value::Null),
        );
        for k in ["feitos", "falhas"] {
            out.insert(
                k.into(),
                ou(pr.get(k), Some(&zero)).cloned().unwrap_or(Value::Null),
            );
        }
        out.insert(
            "total".into(),
            ou(pr.get("total"), ou(p.get("total"), Some(&zero)))
                .cloned()
                .unwrap_or(Value::Null),
        );
        out.insert(
            "inicio".into(),
            ou(p.get("iniciadoEm"), p.get("pedidoEm"))
                .cloned()
                .unwrap_or(Value::Null),
        );
        if js::verdadeiro(p.get("fimEm")) {
            out.insert("fim".into(), p["fimEm"].clone());
        }
        if js::verdadeiro(p.get("erro")) {
            out.insert("erro".into(), p["erro"].clone());
        }
        Some(Value::Object(out))
    }

    /// O PC pergunta: o pedido pendente mais antigo vai para ele (rodando, com prazo); `None` sem nada. `rodando`
    /// são os ids que o PC diz estar rodando (`None`: ele não disse, nada cai).
    pub fn proximo(&self, rodando: Option<Vec<String>>) -> Option<Value> {
        let mut int = self.trava();
        self.expirar(&mut int);
        self.visto(&mut int);
        let agora = self.agora();
        // o "rodando" que o PC não tem mais (reiniciou, ou a resposta do GET se perdeu) e que foi entregue há mais
        // de 30 s (folga para a corrida entre a entrega e a próxima consulta) cai na hora
        if let Some(r) = rodando {
            let tem: HashSet<String> = r.into_iter().collect();
            let mut caiu = false;
            for x in int.pedidos.iter_mut() {
                let sumiu = situacao(x) == "rodando"
                    && !texto_de(x, "id").is_some_and(|id| tem.contains(id))
                    && ms_de(x.get("iniciadoEm")).is_some_and(|t| agora - t > FOLGA_RODANDO_MS);
                if sumiu {
                    x.insert("situacao".into(), json!("erro"));
                    x.insert("fimEm".into(), json!(iso(agora)));
                    x.insert("erro".into(), json!(PC_PAROU));
                    caiu = true;
                }
            }
            if caiu {
                self.salvar_fila(&mut int);
            }
        }
        let Some(i) = int.pedidos.iter().position(|x| situacao(x) == "pendente") else {
            if agora - int.gravado_pc_em > GRAVAR_VISTO_MS {
                self.salvar_fila(&mut int);
            }
            return None;
        };
        let p = &mut int.pedidos[i];
        p.insert("situacao".into(), json!("rodando"));
        p.insert("iniciadoEm".into(), json!(iso(agora)));
        p.insert("prazoEm".into(), json!(iso(agora + PRAZO_PEDIDO_MS)));
        let mut out = Map::new();
        out.insert("id".into(), p.get("id").cloned().unwrap_or(Value::Null));
        out.insert(
            "tarefa".into(),
            p.get("tarefa").cloned().unwrap_or(Value::Null),
        );
        if texto_de(p, "tarefa").is_some_and(eh_acao) {
            let carga = ou(p.get("carga"), None)
                .cloned()
                .unwrap_or_else(|| Value::Object(Map::new()));
            out.insert("carga".into(), carga);
        }
        self.salvar_fila(&mut int);
        Some(Value::Object(out))
    }

    /// O PC terminou: ok ou erro com mensagem. Fonte que falhou fica com a falha gravada (o ultimo.json fica).
    /// `None` se o pedido não está rodando (expirou, foi cancelado ou já foi concluído).
    pub fn concluir(
        &self,
        id: &str,
        ok: bool,
        erro: Option<String>,
        resultado: Option<Value>,
    ) -> Option<Value> {
        let (pedido, falha) = {
            let mut int = self.trava();
            self.expirar(&mut int);
            self.visto(&mut int);
            let Some(i) = int
                .pedidos
                .iter()
                .position(|x| texto_de(x, "id") == Some(id) && situacao(x) == "rodando")
            else {
                self.salvar_fila(&mut int);
                return None;
            };
            let fim = self.iso();
            let p = &mut int.pedidos[i];
            let tarefa = texto_de(p, "tarefa").unwrap_or("").to_string(); // texto
            let acao = eh_acao(&tarefa);
            // ação com resposta grande demais: erro na hora (senão a tela esperava até o fim)
            let grande = ok
                && acao
                && resultado
                    .as_ref()
                    .is_some_and(|r| tamanho_json(r) > LIMITE_RESULTADO);
            let msg = if grande {
                Some(String::from(RESPOSTA_GRANDE))
            } else if ok {
                None
            } else {
                let e = erro.filter(|e| !e.is_empty());
                Some(js::fatiar(
                    e.as_deref().unwrap_or("a coleta falhou no PC"),
                    300,
                ))
            };
            p.insert(
                "situacao".into(),
                json!(if msg.is_some() { "erro" } else { "ok" }),
            );
            p.insert("fimEm".into(), json!(fim));
            if let Some(m) = &msg {
                p.insert("erro".into(), json!(m));
            }
            // a resposta da ação (só de ação, e só se couber); quem pediu lê pelo aguardar
            if acao {
                p.shift_remove("carga");
                if let (None, Some(r)) = (&msg, resultado) {
                    // contagem final do download (a barra mostra "Concluído: N gravados")
                    if let Some(feitos) = r.get("feitos").and_then(Value::as_array) {
                        let falhas = match r.get("falhas") {
                            Some(Value::Array(a)) => a.len(),
                            Some(Value::String(s)) => s.encode_utf16().count(),
                            _ => 0,
                        };
                        let resumo = json!({ "feitos": feitos.len(), "falhas": falhas, "total": feitos.len() + falhas });
                        p.insert("resultado".into(), r);
                        p.insert("resumo".into(), resumo);
                    } else {
                        p.insert("resultado".into(), r);
                    }
                }
            }
            let copia = Value::Object(p.clone());
            self.salvar_fila(&mut int);
            let falha = msg
                .filter(|_| integracoes::FONTES.contains(&tarefa.as_str()))
                .map(|m| (tarefa, m));
            (copia, falha)
        };
        if let Some((fonte, msg)) = falha {
            let snap = self.snapshots.clone();
            self.em_sequencia(move || {
                snap.gravar_falha(&fonte, &msg, "PC pela ponte")
                    .map_err(|e| e.mensagem)
            });
        }
        Some(pedido)
    }

    /// Tira da fila o pedido que o PC ainda não pegou ("tudo" = todos os pendentes). Uma tarefa só tira também a
    /// que o PC já pegou (o PC reiniciado no meio não avisava e o Parar respondia "não está rodando" por até 2 h);
    /// se o PC ainda estiver coletando, ele termina lá e a resposta dele é ignorada.
    pub fn cancelar(&self, tarefa: &str) -> bool {
        let mut int = self.trava();
        let fim = self.iso();
        let tudo = tarefa == "tudo";
        let mut n = 0;
        for p in int.pedidos.iter_mut() {
            let s = situacao(p);
            let alvo = (s == "pendente" || (!tudo && s == "rodando"))
                && (tudo || texto_de(p, "tarefa") == Some(tarefa));
            if alvo {
                p.insert("situacao".into(), json!("cancelado"));
                p.insert("fimEm".into(), json!(fim));
                n += 1;
            }
        }
        if n > 0 {
            self.salvar_fila(&mut int);
        }
        n > 0
    }

    /// `{ configurada, chaveCriadaEm, pcVistoEm, pedidos }`: os 20 pedidos mais recentes primeiro, sem o prazo, os
    /// dados, o resultado e o andamento das ações.
    pub fn estado(&self) -> Value {
        let mut int = self.trava();
        self.expirar(&mut int);
        let configurada = hash_da_chave(&int.chave).is_some();
        let criada = int
            .chave
            .as_object()
            .and_then(|c| c.get("criadaEm"))
            .cloned()
            .unwrap_or(Value::Null);
        let inicio = int.pedidos.len().saturating_sub(20);
        let pedidos: Vec<Value> = int.pedidos[inicio..]
            .iter()
            .rev()
            .map(|p| {
                let mut p = p.clone();
                for k in ["prazoEm", "carga", "resultado", "progresso", "resumo"] {
                    p.shift_remove(k);
                }
                Value::Object(p)
            })
            .collect();
        json!({
            "configurada": configurada,
            "chaveCriadaEm": criada,
            "pcVistoEm": int.pc_visto_em,
            "pedidos": pedidos,
        })
    }

    /// Para os botões: o pedido mais recente de cada tarefa, no formato do estado das coletas.
    pub fn estados_das_tarefas(&self) -> Map<String, Value> {
        let mut int = self.trava();
        self.expirar(&mut int);
        let mut out = Map::new();
        // o SAP completo ok mais recente, mesmo com outro rodando agora
        let mut sap_ok: Option<&Map<String, Value>> = None;
        for p in &int.pedidos {
            let Some(tarefa) = texto_de(p, "tarefa") else {
                continue;
            };
            if eh_acao(tarefa) {
                continue;
            }
            if tarefa == "sap" && situacao(p) == "ok" {
                if let Some(f) = texto_de(p, "fimEm").filter(|f| !f.is_empty()) {
                    if sap_ok
                        .and_then(|s| texto_de(s, "fimEm"))
                        .is_none_or(|s| f > s)
                    {
                        sap_ok = Some(p);
                    }
                }
            }
            if situacao(p) == "cancelado" {
                out.shift_remove(tarefa);
                continue;
            }
            let inicio = ou(p.get("iniciadoEm"), p.get("pedidoEm")).cloned();
            let mut e = Map::new();
            if vivo(p) {
                let mut ponte = Map::new();
                ponte.insert("situacao".into(), p["situacao"].clone());
                if let Some(v) = p.get("pedidoEm") {
                    ponte.insert("pedidoEm".into(), v.clone());
                }
                if js::verdadeiro(p.get("iniciadoEm")) {
                    ponte.insert("iniciadoEm".into(), p["iniciadoEm"].clone());
                }
                ponte.insert("pcVistoEm".into(), json!(int.pc_visto_em));
                e.insert("estado".into(), json!("ponte"));
                if let Some(v) = p.get("pedidoEm") {
                    e.insert("inicio".into(), v.clone());
                }
                e.insert("ponte".into(), Value::Object(ponte));
            } else if situacao(p) == "ok" {
                e.insert("estado".into(), json!("ok"));
                if let Some(v) = inicio {
                    e.insert("inicio".into(), v);
                }
                if let Some(v) = p.get("fimEm") {
                    e.insert("fim".into(), v.clone());
                }
                e.insert("alertas".into(), json!([]));
            } else {
                e.insert("estado".into(), json!("erro"));
                if let Some(v) = inicio {
                    e.insert("inicio".into(), v);
                }
                if let Some(v) = p.get("fimEm") {
                    e.insert("fim".into(), v.clone());
                }
                if let Some(v) = p.get("erro") {
                    e.insert("motivo".into(), v.clone());
                }
                e.insert(
                    "alertas".into(),
                    json!([p.get("erro").cloned().unwrap_or(Value::Null)]),
                );
            }
            // `out[tarefa] = e`: a tarefa que já estava fica no mesmo lugar
            out.insert(tarefa.into(), Value::Object(e));
        }
        // erro de uma parte do SAP (sap-rcs...) que veio antes de um SAP completo ok fica superado (o SAP completo
        // relê as partes); vale o último SAP ok da fila, mesmo com um SAP novo rodando
        if let Some(s) = sap_ok {
            let fim_ok = texto_de(s, "fimEm").unwrap_or("");
            let inicio = ou(s.get("iniciadoEm"), s.get("pedidoEm")).cloned();
            for (t, e) in out.iter_mut() {
                let superado = t.starts_with("sap-")
                    && e.get("estado").and_then(Value::as_str) == Some("erro")
                    && (!js::verdadeiro(e.get("fim"))
                        || e.get("fim")
                            .and_then(Value::as_str)
                            .is_some_and(|f| f < fim_ok));
                if superado {
                    let mut ok = Map::new();
                    ok.insert("estado".into(), json!("ok"));
                    if let Some(v) = &inicio {
                        ok.insert("inicio".into(), v.clone());
                    }
                    ok.insert("fim".into(), s["fimEm"].clone());
                    ok.insert("alertas".into(), json!([]));
                    *e = Value::Object(ok);
                }
            }
        }
        out
    }

    /// Snapshot que o PC coletou: `{ snapshot: <ultimo.json da fonte>, alertas?: [texto] }`. Tudo conferido antes de
    /// gravar; grava pelos [`Snapshots`] (dia e ultimo, como o gravar-snapshot) e, com alertas, a parte da fonte no
    /// rotina.json. Devolve `{ gravado }`. `do_pc == false` é a entrega da tarefa do Outlook na nuvem: grava igual,
    /// mas não marca o PC como visto.
    pub async fn receber_snapshot(
        &self,
        fonte: &str,
        corpo: &Value,
        do_pc: bool,
    ) -> Result<Value, ErroPonte> {
        let ruim = |m: &str| ErroPonte::novo(StatusCode::BAD_REQUEST, m);
        if !eh_fonte_da_ponte(fonte) {
            return Err(ErroPonte::novo(
                StatusCode::NOT_FOUND,
                "Fonte fora da ponte",
            ));
        }
        let Some(snapshot) = corpo
            .get("snapshot")
            .filter(|s| corpo.is_object() && s.is_object())
        else {
            return Err(ruim("Corpo sem o snapshot"));
        };
        // data de calendário de verdade, de 2 dias atrás a amanhã no fuso do servidor (o PC não escolhe o dia)
        let data = match snapshot.get("data").and_then(Value::as_str) {
            Some(d) if data_real(d) => d.to_string(), // texto
            _ => return Err(ruim("Snapshot sem data válida")),
        };
        let agora = self.agora();
        if data < data_local(agora - 2 * DIA_MS) || data > data_local(agora + DIA_MS) {
            return Err(ruim("Snapshot com data longe de hoje"));
        }
        let alertas: Option<Vec<Value>> = match corpo.get("alertas") {
            None => None,
            Some(Value::Array(a)) if a.len() <= 100 && a.iter().all(Value::is_string) => Some(
                a.iter()
                    .map(|x| json!(js::fatiar(x.as_str().unwrap_or(""), 500)))
                    .collect(),
            ),
            Some(_) => return Err(ruim("Alertas inválidos")),
        };
        if do_pc {
            let mut int = self.trava();
            self.visto(&mut int);
            self.salvar_fila(&mut int);
        }
        let (snap, fonte, snapshot) = (
            self.snapshots.clone(),
            String::from(fonte),
            snapshot.clone(),
        );
        tokio::task::spawn_blocking(move || {
            let interno = |e: crate::erro::Erro| ErroPonte {
                status: e.status,
                mensagem: e.mensagem,
            };
            // mais velho que o que já está aqui (envio atrasado, outro PC com o relógio errado): não volta o dado.
            // Conferido sob a trava do ultimo.json, a mesma da gravação: dois envios juntos não passam os dois.
            let gravado = snap
                .gravar_snapshot_se(&fonte, &data, &snapshot, |atual| {
                    let a = atual.and_then(|a| a.get("data")).and_then(Value::as_str);
                    if a.is_some_and(|a| data.as_str() < a) {
                        Err(crate::erro::Erro::novo(StatusCode::CONFLICT, MAIS_VELHO))
                    } else {
                        Ok(())
                    }
                })
                .map_err(interno)?;
            if let Some(a) = alertas {
                let mut novos = Map::new();
                novos.insert(fonte, Value::Array(a));
                snap.gravar_rotina_por_fonte(&novos).map_err(interno)?;
            }
            Ok(json!({ "gravado": gravado }))
        })
        .await
        .unwrap_or_else(|e| {
            Err(ErroPonte {
                status: StatusCode::INTERNAL_SERVER_ERROR,
                mensagem: e.to_string(), // texto
            })
        })
    }

    /// O `{ bruto }` da tarefa do Outlook na nuvem (as respostas do conector, nos campos dele) vira o corpo que o
    /// [`Ponte::receber_snapshot`] grava: `{ snapshot, alertas? }`. O ajudante `outlook-nuvem` converte os campos e
    /// seleciona os e-mails como o coletor do PC, com a configuração do servidor, e põe a data de hoje (relógio da
    /// ponte). Bruto malformado é 400 antes do ajudante; falha do ajudante é 500 com mensagem fixa (o detalhe, que
    /// poderia trazer conteúdo de e-mail, não sai daqui).
    pub async fn snapshot_do_bruto(
        &self,
        fonte: &str,
        corpo: &Value,
        pasta_ajudante: &Path,
        ambiente: &[(String, Option<OsString>)],
    ) -> Result<Value, ErroPonte> {
        let ruim = |m: &str| ErroPonte::novo(StatusCode::BAD_REQUEST, m);
        if !FONTES_PONTE.contains(&fonte) {
            return Err(ErroPonte::novo(
                StatusCode::NOT_FOUND,
                "Fonte fora da ponte",
            ));
        }
        if fonte != "outlook" {
            return Err(ruim("Só o Outlook aceita o bruto"));
        }
        let Some(bruto) = corpo.get("bruto").and_then(Value::as_object) else {
            return Err(ruim("Bruto do Outlook inválido"));
        };
        if !matches!(
            bruto.get("conta"),
            None | Some(Value::Null | Value::String(_))
        ) {
            return Err(ruim("Bruto do Outlook inválido: conta precisa ser texto"));
        }
        for k in ["emails", "enviados", "agenda"] {
            let ok = match bruto.get(k) {
                None | Some(Value::Null) => true,
                Some(Value::Array(a)) => a.iter().all(Value::is_object),
                Some(_) => false,
            };
            if !ok {
                return Err(ruim(&format!(
                    // texto
                    "Bruto do Outlook inválido: {k} precisa ser uma lista de objetos"
                )));
            }
        }
        let pedido = json!({ "bruto": bruto, "hoje": data_local(self.agora()) });
        let r = crate::ajudante::rodar_com_uso(
            pasta_ajudante,
            "outlook-nuvem",
            &pedido,
            PRAZO_BRUTO,
            ambiente,
        )
        .await
        .resultado;
        let snapshot = match r {
            Ok(v) if v.is_object() => v,
            r => {
                let motivo = r
                    .err()
                    .map(|f| js::fatiar(&f.mensagem, 200))
                    .unwrap_or_else(|| "resposta sem objeto".into());
                self.log.logar(
                    "erro",
                    "ponte",
                    &format!("o ajudante do Outlook da nuvem falhou: {motivo}"), // texto
                    Value::Null,
                );
                return Err(ErroPonte::novo(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "Não deu para montar o snapshot do Outlook",
                ));
            }
        };
        let mut pronto = Map::new();
        pronto.insert("snapshot".into(), snapshot);
        if let Some(a) = corpo.get("alertas") {
            pronto.insert("alertas".into(), a.clone());
        }
        Ok(Value::Object(pronto))
    }

    /// O `pedir` das ações pela ponte do Node (demandas, GreenDocs, Zeev): pede, espera até `espera` e devolve o
    /// resultado do PC; `Ok(None)` se o PC não terminou a tempo. O erro é a mensagem do `new Error` do Node: a da
    /// fila (ação inválida, fila cheia), a do PC, ou "a ação falhou no PC" quando acabou sem ok e sem mensagem.
    pub async fn acao(
        &self,
        tarefa: &str,
        carga: Value,
        espera: Duration,
    ) -> Result<Option<Value>, String> {
        let id = self.pedir_acao(tarefa, carga).map_err(|e| e.mensagem)?;
        let Some(r) = self.aguardar(&id, espera).await else {
            return Ok(None);
        };
        if r.get("situacao").and_then(Value::as_str) != Some("ok") {
            return Err(if js::verdadeiro(r.get("erro")) {
                js::texto(r.get("erro"))
            } else {
                String::from("a ação falhou no PC")
            });
        }
        Ok(Some(r.get("resultado").cloned().unwrap_or(Value::Null)))
    }

    /// Uma ponte em `raiz` para os testes de quem a usa, com a chave gerada ou não; a campainha não sai da máquina
    /// (a chave gerada aqui tem tópico, mas o toque só anota).
    #[cfg(test)]
    pub async fn de_teste(raiz: &std::path::Path, com_chave: bool) -> Arc<Ponte> {
        let tocar: Tocar = Arc::new(|_| Box::pin(async { Ok(()) }));
        let p = Ponte::novo(
            Arquivos::novo(raiz.join("local")),
            Snapshots::novo(raiz.join("dados")),
            "http://127.0.0.1:9".into(),
            Arc::new(|| chrono::Utc::now().timestamp_millis()),
            tocar,
            Log::novo(raiz.join("logs")),
        );
        if com_chave {
            p.gerar_chave().await.expect("gerar a chave de teste");
        }
        p
    }

    /// Espera as gravações da fila e das falhas que já entraram (os testes conferem o disco depois dela).
    #[cfg_attr(not(test), allow(dead_code))]
    pub async fn gravado(&self) {
        let (tx, rx) = oneshot::channel();
        if self.gravacoes.send(Trabalho::Marca(tx)).is_ok() {
            let _ = rx.await;
        }
    }
}
