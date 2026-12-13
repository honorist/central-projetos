//! Rotas do sistema (server/rotas/sistema.mjs e a da configuração pública em server/server.mjs):
//!
//!   GET  /api/config                 o que a tela pode ver da configuração, mais `noPc` e `sapPelaPonte`
//!   GET  /api/versoes                o contador de cada coleção e o mtime em ms do ultimo.json de cada fonte
//!   GET  /api/saude                  por fonte: última coleta boa, duração, taxa de falha e tamanho dos dados
//!   GET  /api/sessoes                aviso de sessão caída (o vigia só roda no Windows: aqui, sempre `[]`)
//!   POST /api/sessoes/zeev/entrar    o login manual do Zeev numa janela (na nuvem não há tela: nada sobe)
//!   GET  /api/series/greendocs|sap   as séries da Hoje
//!   GET  /api/pcs                    os registros dos PCs em `_pcs`, o deste primeiro
//!   GET  /api/diagnostico            o que este PC tem e o que falta (só leitura)
//!   POST /api/sap/abrir              na nuvem, pede ao PC pela ponte (ação `sap:abrir`)
//!
//! Como no Node, cada rota vale para o primeiro pedaço do caminho e o que vem depois é ignorado (`GET /api/pcs/x`
//! é a lista); o método ou pedaço que não é dela segue para o roteador das coleções. A configuração pública, a
//! saúde, as séries e o diagnóstico rodam no código de server/ pelo ajudante `sistema` (ver ajudante/sistema.mjs):
//! nada de segredo sai, só o que o `configPublica` e o `diagnosticar` do Node mostram.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use axum::extract::{Request, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::Router;
use serde_json::{json, Map, Value};

use crate::acesso::Usuario;
use crate::ajudante;
use crate::app::Estado;
use crate::erro::{bloqueando, json as responder, Erro};
use crate::integracoes::{Snapshots, FONTES};
use crate::js;
use crate::log::Log;
use crate::orientacoes::zeev::na_nuvem;
use crate::pcs::Pcs;
use crate::ponte::Ponte;
use crate::rotas::colecoes::{despachar, pedacos_do_caminho};

/// `ESPERA_SAP_MS` de server/sap-abrir.mjs: quanto a nuvem espera o PC abrir o SAP.
pub const ESPERA_SAP: Duration = Duration::from_millis(150_000);
const PC_NAO_ABRIU_SAP: &str = "O PC do trabalho não respondeu a tempo: confira se o SAP abriu lá";
const SEM_PONTE: &str = "A ponte com o PC não está configurada: o SAP só abre no PC do trabalho";
/// O diagnóstico roda reg, tasklist e schtasks: segundos.
const PRAZO_DIAGNOSTICO: Duration = Duration::from_secs(60);
/// A configuração, a saúde e as séries só leem arquivos.
const PRAZO_AJUDANTE: Duration = Duration::from_secs(60);
/// Quanto o mtime dos snapshots vale em memória no `/api/versoes` (a tela pergunta a cada 10 s).
const CACHE_VERSOES: Duration = Duration::from_secs(2);

/// O estado das rotas do sistema: a configuração pública (montada uma vez), o cache das versões das integrações e
/// os PCs.
pub struct Sistema {
    config: tokio::sync::OnceCell<Value>,
    versoes: Mutex<Option<(Instant, Map<String, Value>)>>,
    pub pcs: Arc<Pcs>,
}

impl Sistema {
    pub fn novo(pcs: Arc<Pcs>) -> Arc<Sistema> {
        Arc::new(Sistema {
            config: tokio::sync::OnceCell::new(),
            versoes: Mutex::new(None),
            pcs,
        })
    }

    /// `CONFIG_PUBLICA` do Node: `{ ...configPublica(obterConfig()), noPc: !NUVEM, sapPelaPonte: NUVEM }`, pelo
    /// ajudante uma vez só (a subida chama logo; se falhar, o próximo pedido tenta de novo).
    pub async fn config_publica(&self) -> Result<Value, ajudante::Falha> {
        self.config
            .get_or_try_init(|| async {
                let r = ajudante::rodar("sistema", &json!({ "acao": "config" }), PRAZO_AJUDANTE)
                    .await?;
                let mut m = match r {
                    Value::Object(m) => m,
                    _ => Map::new(),
                };
                let nuvem = na_nuvem();
                m.insert("noPc".into(), json!(!nuvem));
                m.insert("sapPelaPonte".into(), json!(nuvem));
                Ok(Value::Object(m))
            })
            .await
            .cloned()
    }

    /// `integracoes:<fonte>` (mtime do ultimo.json) e `integracoes` (a maior delas e do rotina.json), guardados
    /// por 2 s.
    fn versoes_integracoes(&self, dados: &Path) -> Map<String, Value> {
        {
            let c = self.versoes.lock().unwrap_or_else(|e| e.into_inner());
            if let Some((t, v)) = c.as_ref() {
                if t.elapsed() < CACHE_VERSOES {
                    return v.clone();
                }
            }
        }
        let v = calcular_versoes_integracoes(dados);
        *self.versoes.lock().unwrap_or_else(|e| e.into_inner()) = Some((Instant::now(), v.clone()));
        v
    }
}

/// `Math.round(stat.mtimeMs)`; 0 se não existe.
fn mtime_ms(arq: &Path) -> i64 {
    std::fs::metadata(arq)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| js::arredondar(d.as_nanos() as f64 / 1e6) as i64)
        .unwrap_or(0)
}

fn calcular_versoes_integracoes(dados: &Path) -> Map<String, Value> {
    let arquivos = crate::arquivos::Arquivos::novo(dados.to_path_buf());
    let ms = |rel: &str| arquivos.caminho(rel).map(|c| mtime_ms(&c)).unwrap_or(0);
    let mut out = Map::new();
    let mut maior = ms("integracoes/rotina.json");
    for f in FONTES {
        let v = ms(&format!("integracoes/{f}/ultimo.json")); // texto
        out.insert(format!("integracoes:{f}"), json!(v)); // texto
        maior = maior.max(v);
    }
    out.insert("integracoes".into(), json!(maior));
    out
}

pub fn rotas() -> Router<Estado> {
    let mut r = Router::new();
    let variantes = |a: &str| {
        [
            format!("/api/{a}"),            // texto
            format!("/api/{a}/"),           // texto
            format!("/api/{a}/{{*resto}}"), // texto
        ]
    };
    for c in variantes("config") {
        r = r.route(&c, get(config).fallback(despachar));
    }
    for c in variantes("versoes") {
        r = r.route(&c, get(versoes).fallback(despachar));
    }
    for c in variantes("saude") {
        r = r.route(&c, get(saude).fallback(despachar));
    }
    for c in variantes("pcs") {
        r = r.route(&c, get(pcs).fallback(despachar));
    }
    for c in variantes("diagnostico") {
        r = r.route(&c, get(diagnostico).fallback(despachar));
    }
    for c in variantes("sessoes") {
        r = r.route(&c, get(sessoes).post(entrar_zeev).fallback(despachar));
    }
    for c in variantes("series") {
        r = r.route(&c, get(series).fallback(despachar));
    }
    for c in variantes("sap") {
        r = r.route(&c, post(abrir).fallback(despachar));
    }
    r
}

/// O pedaço `i` do caminho já decodificado (`a` é o 2, `b` o 3, `c` o 4), ou vazio.
fn pedaco(req: &Request, i: usize) -> String {
    pedacos_do_caminho(req.uri().path())
        .and_then(|p| p.get(i).cloned())
        .unwrap_or_default()
}

/// O pedido não é desta rota: segue para as coleções, como o `return false` do Node.
async fn adiante(estado: Estado, eu: Usuario, req: Request) -> Response {
    despachar(
        State(estado.banco.clone()),
        State(estado.auditoria.clone()),
        eu,
        req,
    )
    .await
}

fn falha_do_ajudante(f: ajudante::Falha) -> Response {
    f.erro_do_tratar().into_response()
}

async fn config(State(estado): State<Estado>, _eu: Usuario) -> Response {
    match estado.sistema.config_publica().await {
        Ok(v) => responder(StatusCode::OK, &v),
        Err(f) => falha_do_ajudante(f),
    }
}

async fn versoes(State(estado): State<Estado>, _eu: Usuario) -> Response {
    let banco = estado.banco.clone();
    let colecoes = match bloqueando(move || banco.versoes_colecoes()).await {
        Ok(v) => v,
        Err(e) => return e.into_response(),
    };
    let sistema = estado.sistema.clone();
    let dados = estado.dados.clone();
    let integracoes =
        match bloqueando(move || Ok::<_, Erro>(sistema.versoes_integracoes(&dados))).await {
            Ok(v) => v,
            Err(e) => return e.into_response(),
        };
    let mut out = colecoes;
    out.extend(integracoes);
    responder(StatusCode::OK, &Value::Object(out))
}

/// Roda uma ação do ajudante `sistema` e responde o que ele devolveu (erro: o status do `tratar` do Node).
async fn pelo_ajudante(pedido: Value, prazo: Duration) -> Response {
    match ajudante::rodar("sistema", &pedido, prazo).await {
        Ok(v) => responder(StatusCode::OK, &v),
        Err(f) => falha_do_ajudante(f),
    }
}

fn texto_do_caminho(p: &Path) -> String {
    p.to_string_lossy().into_owned()
}

async fn saude(State(estado): State<Estado>, _eu: Usuario) -> Response {
    let coleta = estado.coleta.clone();
    let dados = estado.dados.clone();
    let lido = bloqueando(move || {
        let status = Snapshots::novo(dados).status();
        Ok::<_, Erro>((
            coleta.historico_execucoes(),
            coleta.ultimas_duracoes(),
            status,
        ))
    })
    .await;
    let (historico, duracoes, status) = match lido {
        Ok(v) => v,
        Err(e) => return e.into_response(),
    };
    pelo_ajudante(
        json!({
            "acao": "saude",
            "dados": texto_do_caminho(&estado.dados),
            "historico": historico,
            "duracoes": duracoes,
            "status": status,
        }),
        PRAZO_AJUDANTE,
    )
    .await
}

/// O vigia de sessões do Node só liga no Windows; aqui a lista é sempre vazia.
async fn sessoes(_eu: Usuario) -> Response {
    responder(StatusCode::OK, &json!([]))
}

/// "Entrar" do aviso: no PC, `node login-manual.mjs` na pasta do MCP do Zeev, numa janela (quem digita é o
/// usuário); na nuvem não há tela e nada sobe. O erro de subir é engolido, como o `.on("error")` do Node.
async fn entrar_zeev(State(estado): State<Estado>, eu: Usuario, req: Request) -> Response {
    if pedaco(&req, 3) != "zeev" || pedaco(&req, 4) != "entrar" {
        return adiante(estado, eu, req).await;
    }
    if !na_nuvem() {
        let dir = std::env::var_os("ZEEV_MCP_DIR")
            .map(PathBuf::from)
            .or_else(|| crate::config_central::pasta_mcp("zeev").ok());
        if let Some(dir) = dir {
            let _ = std::process::Command::new("node")
                .arg(dir.join("login-manual.mjs"))
                .current_dir(&dir)
                .stdin(std::process::Stdio::null())
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .spawn();
        }
    }
    responder(StatusCode::OK, &json!({ "iniciado": true }))
}

async fn series(State(estado): State<Estado>, eu: Usuario, req: Request) -> Response {
    let fonte = pedaco(&req, 3);
    if fonte != "greendocs" && fonte != "sap" {
        return adiante(estado, eu, req).await;
    }
    // sem snapshot da fonte a série é vazia (o `if (!datas.length) return []` do Node), sem subir o ajudante
    let dados = estado.dados.clone();
    let f = fonte.clone();
    let historico = match bloqueando(move || Snapshots::novo(dados).historico(&f)).await {
        Ok(h) => h,
        Err(e) => return e.into_response(),
    };
    if historico.is_empty() {
        return responder(StatusCode::OK, &json!([]));
    }
    let dados = texto_do_caminho(&estado.dados);
    let pedido = if fonte == "sap" {
        json!({ "acao": "series-sap", "dados": dados })
    } else {
        let banco = estado.banco.clone();
        let projetos = match bloqueando(move || banco.listar("projetos")).await {
            Ok(l) => l.registros,
            Err(e) => return e.into_response(),
        };
        json!({ "acao": "series-greendocs", "dados": dados, "projetos": projetos })
    };
    pelo_ajudante(pedido, PRAZO_AJUDANTE).await
}

async fn pcs(State(estado): State<Estado>, _eu: Usuario) -> Response {
    let p = estado.sistema.pcs.clone();
    match bloqueando(move || Ok::<_, Erro>(p.listar())).await {
        Ok(l) => responder(StatusCode::OK, &Value::Array(l)),
        Err(e) => e.into_response(),
    }
}

/// `Number(process.env.PORT ?? 4310)`.
fn porta() -> Value {
    match std::env::var("PORT") {
        Ok(p) => js::numero_json(js::numero(Some(&Value::String(p)))),
        Err(_) => json!(4310),
    }
}

async fn diagnostico(State(estado): State<Estado>, _eu: Usuario) -> Response {
    pelo_ajudante(
        json!({ "acao": "diagnostico", "dados": texto_do_caminho(&estado.dados), "porta": porta() }),
        PRAZO_DIAGNOSTICO,
    )
    .await
}

async fn abrir(State(estado): State<Estado>, eu: Usuario, req: Request) -> Response {
    if pedaco(&req, 3) != "abrir" {
        return adiante(estado, eu, req).await;
    }
    let (status, corpo) = abrir_sap(estado.ponte.as_deref(), ESPERA_SAP, &estado.log).await;
    responder(status, &corpo)
}

/// `abrirSap`: na nuvem pede ao PC pela ponte e espera até `espera`. Fora da nuvem (o PC com Windows) o Rust não
/// sobe o SAP: responde como o PC sem SAP GUI. O 500 da fila vai para `log` (o `tratar` do Node loga o erro).
pub async fn abrir_sap(ponte: Option<&Ponte>, espera: Duration, log: &Log) -> (StatusCode, Value) {
    let Some(ponte) = ponte else {
        return (
            StatusCode::NOT_FOUND,
            json!({ "erro": "O SAP GUI não está instalado neste PC" }),
        );
    };
    if !ponte.tem_chave() {
        return (StatusCode::CONFLICT, json!({ "erro": SEM_PONTE }));
    }
    // o erro da fila (cheia, por exemplo) vira 500 com a mensagem, como o `tratar` do Node
    let id = match ponte.pedir_acao("sap:abrir", json!({})) {
        Ok(id) => id,
        Err(e) => {
            // só a mensagem da fila: nada do pedido nem da chave
            log.logar(
                "erro",
                "api",
                &format!(
                    // texto
                    "POST /api/sap/abrir: sap:abrir não entrou na fila: {}",
                    e.mensagem
                ),
                Value::Null,
            );
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                json!({ "erro": e.mensagem }),
            );
        }
    };
    let Some(r) = ponte.aguardar(&id, espera).await else {
        return (
            StatusCode::GATEWAY_TIMEOUT,
            json!({ "erro": PC_NAO_ABRIU_SAP }),
        );
    };
    if r.get("situacao").and_then(Value::as_str) != Some("ok") {
        let erro = if js::verdadeiro(r.get("erro")) {
            r["erro"].clone()
        } else {
            json!("não deu para abrir o SAP no PC")
        };
        return (StatusCode::BAD_GATEWAY, json!({ "erro": erro }));
    }
    let ja_estava = js::verdadeiro(r.get("resultado").and_then(|x| x.get("jaEstava")));
    (StatusCode::OK, json!({ "ok": true, "jaEstava": ja_estava }))
}

#[cfg(test)]
mod testes {
    use super::*;

    #[tokio::test]
    async fn sap_abrir_sem_chave_409_e_pc_mudo_504() {
        let t = tempfile::tempdir().unwrap();
        let log = crate::log::Log::novo(t.path().join("logs"));
        let sem = Ponte::de_teste(&t.path().join("sem"), false).await;
        assert_eq!(
            abrir_sap(Some(&sem), Duration::from_millis(50), &log).await,
            (StatusCode::CONFLICT, json!({ "erro": SEM_PONTE }))
        );
        let com = Ponte::de_teste(&t.path().join("com"), true).await;
        assert_eq!(
            abrir_sap(Some(&com), Duration::from_millis(200), &log).await,
            (
                StatusCode::GATEWAY_TIMEOUT,
                json!({ "erro": PC_NAO_ABRIU_SAP })
            )
        );
        // o PC pega o pedido e responde: ok com jaEstava, e o erro dele vira 502
        for (ok, erro, resultado, esperado) in [
            (
                true,
                None,
                Some(json!({ "jaEstava": true })),
                (StatusCode::OK, json!({ "ok": true, "jaEstava": true })),
            ),
            (
                false,
                Some("SAP Logon travou".to_string()),
                None,
                (
                    StatusCode::BAD_GATEWAY,
                    json!({ "erro": "SAP Logon travou" }),
                ),
            ),
        ] {
            // ponte nova por caso: o pedido que o PC não atendeu acima continua na fila
            let com = Ponte::de_teste(&t.path().join(format!("caso-{ok}")), true).await;
            let pc = com.clone();
            let atender = tokio::spawn(async move {
                for _ in 0..200 {
                    if let Some(p) = pc.proximo(None) {
                        if p["tarefa"] == json!("sap:abrir") {
                            pc.concluir(p["id"].as_str().unwrap(), ok, erro, resultado);
                            return;
                        }
                    }
                    tokio::time::sleep(Duration::from_millis(10)).await;
                }
            });
            assert_eq!(
                abrir_sap(Some(&com), Duration::from_secs(10), &log).await,
                esperado
            );
            atender.await.unwrap();
        }
        // fora da nuvem não há ponte
        assert_eq!(
            abrir_sap(None, Duration::from_millis(1), &log).await.0,
            StatusCode::NOT_FOUND
        );
    }

    /// Pendência da Task 3: o 500 da fila (cheia, por exemplo) vai para o log do servidor, só com a mensagem da
    /// fila (nada do corpo nem da chave).
    #[tokio::test]
    async fn sap_abrir_com_fila_cheia_500_vai_para_o_log() {
        let t = tempfile::tempdir().unwrap();
        let com = Ponte::de_teste(&t.path().join("cheia"), true).await;
        for _ in 0..crate::ponte::LIMITE_PEDIDOS_VIVOS {
            com.pedir_acao("sap:abrir", json!({})).unwrap();
        }
        let logs = t.path().join("logs");
        let log = crate::log::Log::novo(logs.clone());
        assert_eq!(
            abrir_sap(Some(&com), Duration::from_millis(1), &log).await,
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                json!({ "erro": crate::ponte::MUITOS_PEDIDOS })
            )
        );
        let mut texto = String::new();
        for e in std::fs::read_dir(&logs).unwrap().flatten() {
            texto += &std::fs::read_to_string(e.path()).unwrap();
        }
        let linha: Value = serde_json::from_str(texto.lines().next().unwrap()).unwrap();
        assert_eq!(linha["nivel"], "erro");
        assert!(
            linha["msg"].as_str().is_some_and(
                |m| m.contains("sap:abrir") && m.contains(crate::ponte::MUITOS_PEDIDOS)
            ),
            "{linha}"
        );
    }
}
