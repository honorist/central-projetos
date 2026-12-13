//! Senhas dos sistemas (o bloco `credenciais` de server/rotas/sistema.mjs), pelo cofre do Node (ajudante
//! `cofre`, ver ajudante/cofre.mjs):
//!
//!   GET    /api/credenciais              o resumo: o que está gravado, nunca a senha (todos)
//!   PUT    /api/credenciais/:id          grava os campos enviados e responde o resumo (só o master)
//!   DELETE /api/credenciais/:id          apaga o sistema e responde o resumo (só o master)
//!   POST   /api/credenciais/:id/testar   testa o login com o que está gravado (só o master)
//!   POST   /api/credenciais/exportar     o backup cifrado com a senha dada, `{ arquivo }` (só o master)
//!   POST   /api/credenciais/importar     restaura um backup e responde o resumo (só o master)
//!
//! Método que não é GET de quem não é master dá 403; todo erro do cofre (e o corpo que não é JSON) dá 400 `{erro}`.
//! Cada ajudante é um processo: a trava das gravações (`Estado.cofre`) fica aqui, e toda ação que grava (e o
//! exportar, que lê o cofre várias vezes) roda com ela. O backup semanal roda na subida e a cada 6 h, com a mesma
//! trava. As senhas vão ao ajudante só pelo stdin; nada daqui as põe em log, auditoria ou mensagem de erro.

use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use axum::extract::{Request, State};
use axum::http::{Method, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::any;
use axum::Router;
use serde_json::{json, Map, Value};

use crate::acesso::Usuario;
use crate::ajudante;
use crate::app::Estado;
use crate::auditoria::{self, Auditoria};
use crate::corpo::ler_json;
use crate::erro::{json as responder, Erro};
use crate::log::Log;
use crate::rotas::colecoes::{despachar, pedacos_do_caminho};

/// A trava das gravações do cofre (uma por servidor).
pub type Trava = Arc<tokio::sync::Mutex<()>>;

const SO_MASTER: &str = "Só o master mexe nas senhas dos sistemas";
/// O corpo que não é JSON: o `JSON.parse` do Node citaria um trecho do corpo (e o corpo pode ter a senha).
const CORPO_INVALIDO: &str = "O corpo do pedido não é JSON válido.";
/// `const { senha, arquivo } = null` no Node.
const IMPORTAR_NULL: &str =
    "Cannot destructure property 'senha' of '(intermediate value)' as it is null.";
/// Ler, cifrar e gravar: segundos.
const PRAZO: Duration = Duration::from_secs(60);
/// O teste do login pode abrir um navegador escondido (Zeev).
const PRAZO_TESTE: Duration = Duration::from_secs(180);
/// De quanto em quanto o backup semanal confere (só grava se o último tiver mais de 7 dias).
pub const INTERVALO_BACKUP: Duration = Duration::from_secs(6 * 3600);

/// Onde o ajudante do cofre roda: a pasta dos scripts e o ambiente do servidor que ele precisa (o resto do ambiente,
/// como CENTRAL_COFRE e CENTRAL_CONFIG, vem do processo do servidor).
#[derive(Clone)]
pub struct Lugar {
    pub pasta: PathBuf,
    pub ambiente: ajudante::Ambiente,
}

impl Lugar {
    /// A pasta padrão dos ajudantes, com CENTRAL_LOCAL e CENTRAL_DADOS do servidor.
    pub fn do_servidor(local: &Path, dados: &Path) -> Lugar {
        Lugar {
            pasta: ajudante::pasta(),
            ambiente: vec![
                ("CENTRAL_LOCAL".into(), Some(OsString::from(local))),
                ("CENTRAL_DADOS".into(), Some(OsString::from(dados))),
            ],
        }
    }
}

/// Roda uma ação do ajudante do cofre; com `trava`, segura a trava o tempo todo.
pub async fn rodar(
    lugar: &Lugar,
    trava: Option<&Trava>,
    pedido: &Value,
    prazo: Duration,
) -> Result<Value, ajudante::Falha> {
    let _vez = match trava {
        Some(t) => Some(t.lock().await),
        None => None,
    };
    ajudante::rodar_com_uso(&lugar.pasta, "cofre", pedido, prazo, &lugar.ambiente)
        .await
        .resultado
}

/// O erro do cofre como o `catch` da rota do Node: 400 com a mensagem. A falha do próprio ajudante é 500.
fn falha(f: ajudante::Falha) -> Response {
    let status = if f.classes.is_empty() {
        StatusCode::INTERNAL_SERVER_ERROR
    } else {
        StatusCode::BAD_REQUEST
    };
    Erro::novo(status, f.mensagem).into_response()
}

fn recusa(mensagem: &str) -> Response {
    Erro::novo(StatusCode::BAD_REQUEST, mensagem).into_response()
}

pub fn rotas() -> Router<Estado> {
    Router::new()
        .route("/api/credenciais", any(atender))
        .route("/api/credenciais/", any(atender))
        .route("/api/credenciais/{*resto}", any(atender))
}

/// O pedaço `i` do caminho já decodificado (`b` é o 3, `c` o 4), ou vazio.
fn pedaco(req: &Request, i: usize) -> String {
    pedacos_do_caminho(req.uri().path())
        .and_then(|p| p.get(i).cloned())
        .unwrap_or_default()
}

/// O corpo em JSON; o que não é JSON vira 400 sem citar o corpo.
async fn corpo(req: Request) -> Result<Value, Response> {
    ler_json(req.into_body(), None)
        .await
        .map_err(|e| match e.status {
            StatusCode::BAD_REQUEST => recusa(CORPO_INVALIDO),
            _ => recusa(&e.mensagem),
        })
}

/// `corpo.campo` do JS: corpo null lança; outro valor que não é objeto não tem o campo (undefined).
fn ler_campo(corpo: &Value, campo: &str) -> Result<Option<Value>, Response> {
    match corpo {
        Value::Null => {
            let msg = format!("Cannot read properties of null (reading '{campo}')"); // texto
            Err(recusa(&msg))
        }
        Value::Object(m) => Ok(m.get(campo).cloned()),
        _ => Ok(None),
    }
}

/// O pedido ao ajudante: `acao` e os campos dados; `None` fica fora (undefined no Node).
fn pedido<const N: usize>(acao: &str, campos: [(&str, Option<Value>); N]) -> Value {
    let mut m = Map::new();
    m.insert("acao".into(), Value::String(acao.into()));
    for (k, v) in campos {
        if let Some(v) = v {
            m.insert(k.into(), v);
        }
    }
    Value::Object(m)
}

async fn atender(State(estado): State<Estado>, eu: Usuario, req: Request) -> Response {
    let metodo = req.method().clone();
    // ver o resumo é de todos; gravar, apagar, testar e o backup do cofre são só do master
    if metodo != Method::GET && eu.papel() != Some("master") {
        return Erro::novo(StatusCode::FORBIDDEN, SO_MASTER).into_response();
    }
    let (b, c) = (pedaco(&req, 3), pedaco(&req, 4));
    let lugar = Lugar::do_servidor(&estado.local, &estado.dados);
    let trava = estado.cofre.clone();
    let quem = auditoria::por(&eu).map(str::to_string); // texto
    let registrar = |acao: &'static str, detalhe: Value| {
        let a = estado.auditoria.clone();
        let quem = quem.clone();
        async move { a.registrar(acao, detalhe, quem.as_deref()).await }
    };

    if metodo == Method::GET && b.is_empty() {
        return match rodar(&lugar, None, &json!({ "acao": "resumo" }), PRAZO).await {
            Ok(r) => responder(StatusCode::OK, &r),
            Err(f) => falha(f),
        };
    }
    if metodo == Method::POST && b == "exportar" {
        let senha = match corpo(req).await.and_then(|c| ler_campo(&c, "senha")) {
            Ok(s) => s,
            Err(r) => return r,
        };
        let p = pedido("exportar", [("senha", senha)]);
        return match rodar(&lugar, Some(&trava), &p, PRAZO).await {
            Ok(arquivo) => {
                registrar("cofre-backup", json!({})).await;
                responder(StatusCode::OK, &json!({ "arquivo": arquivo }))
            }
            Err(f) => falha(f),
        };
    }
    if metodo == Method::POST && b == "importar" {
        let c = match corpo(req).await {
            Ok(c) => c,
            Err(r) => return r,
        };
        // `const { senha, arquivo } = corpo`
        let (senha, arquivo) = match &c {
            Value::Null => return recusa(IMPORTAR_NULL),
            Value::Object(m) => (m.get("senha").cloned(), m.get("arquivo").cloned()),
            _ => (None, None),
        };
        let p = pedido("importar", [("senha", senha), ("arquivo", arquivo)]);
        return match rodar(&lugar, Some(&trava), &p, PRAZO).await {
            Ok(r) => {
                registrar("cofre-restaurado", json!({})).await;
                responder(StatusCode::OK, &r)
            }
            Err(f) => falha(f),
        };
    }
    if metodo == Method::POST && !b.is_empty() && c == "testar" {
        let p = pedido("testar", [("id", Some(json!(b)))]);
        return match rodar(&lugar, None, &p, PRAZO_TESTE).await {
            Ok(r) => {
                let ok = r.get("ok").cloned();
                let detalhe = auditoria::detalhe([("sistema", Some(json!(b))), ("ok", ok)]);
                registrar("credencial-teste", detalhe).await;
                responder(StatusCode::OK, &r)
            }
            Err(f) => falha(f),
        };
    }
    if metodo == Method::PUT && !b.is_empty() {
        let valores = match corpo(req).await.and_then(|c| ler_campo(&c, "valores")) {
            Ok(v) => v,
            Err(r) => return r,
        };
        let p = pedido("gravar", [("id", Some(json!(b))), ("valores", valores)]);
        return match rodar(&lugar, Some(&trava), &p, PRAZO).await {
            Ok(r) => {
                registrar("credencial-gravada", json!({ "sistema": b })).await;
                responder(StatusCode::OK, &r)
            }
            Err(f) => falha(f),
        };
    }
    if metodo == Method::DELETE && !b.is_empty() {
        let p = pedido("apagar", [("id", Some(json!(b)))]);
        return match rodar(&lugar, Some(&trava), &p, PRAZO).await {
            Ok(r) => {
                registrar("credencial-apagada", json!({ "sistema": b })).await;
                responder(StatusCode::OK, &r)
            }
            Err(f) => falha(f),
        };
    }
    // nada do cofre: segue para as coleções, como o Node
    despachar(
        State(estado.banco.clone()),
        State(estado.auditoria.clone()),
        eu,
        req,
    )
    .await
}

/// Uma rodada do backup semanal (`backupSemanal` do Node): com a trava; gravou, deixa `cofre-backup-automatico`
/// com o nome do arquivo na auditoria (sem autor); falhou, uma linha de aviso no log.
pub async fn backup_semanal(lugar: &Lugar, trava: &Trava, auditoria: &Auditoria, log: &Log) {
    let p = json!({ "acao": "backup-semanal" });
    match rodar(lugar, Some(trava), &p, PRAZO).await {
        Ok(Value::String(arquivo)) => {
            auditoria
                .registrar(
                    "cofre-backup-automatico",
                    json!({ "arquivo": arquivo }),
                    None,
                )
                .await
        }
        Ok(_) => {}
        Err(f) => log.logar(
            "aviso",
            "cofre",
            &format!("backup automático falhou: {}", f.mensagem), // texto
            Value::Null,
        ),
    }
}

/// O backup semanal na subida e a cada [`INTERVALO_BACKUP`].
pub fn agendar_backup(lugar: Lugar, trava: Trava, auditoria: Auditoria, log: Log) {
    tokio::spawn(async move {
        let mut vez = tokio::time::interval(INTERVALO_BACKUP);
        loop {
            vez.tick().await;
            backup_semanal(&lugar, &trava, &auditoria, &log).await;
        }
    });
}

#[cfg(test)]
mod testes {
    use super::*;

    const COMUM: &str = include_str!("../../ajudante/comum.mjs");
    const SEGREDO: &str = "segredo-inventado-do-stderr-41";

    /// Pasta com o comum.mjs de verdade e um `cofre.mjs` falso.
    fn lugar_falso(corpo: &str) -> (tempfile::TempDir, Lugar) {
        let t = tempfile::tempdir().unwrap();
        std::fs::write(t.path().join("comum.mjs"), COMUM).unwrap();
        std::fs::write(t.path().join("cofre.mjs"), corpo).unwrap();
        let lugar = Lugar {
            pasta: t.path().to_path_buf(),
            ambiente: Vec::new(),
        };
        (t, lugar)
    }

    #[tokio::test]
    async fn ajudante_que_quebra_nao_mostra_o_stderr() {
        // o ajudante escreve o que recebeu no stderr e sai sem responder
        let (_t, lugar) = lugar_falso(
            r#"let t = ""
for await (const p of process.stdin) t += p
process.stderr.write("Error: " + t + "\n")
process.exit(3)
"#,
        );
        let p = json!({ "acao": "gravar", "id": "sap", "valores": { "senha": SEGREDO } });
        let f = rodar(&lugar, None, &p, Duration::from_secs(30))
            .await
            .unwrap_err();
        assert!(!f.mensagem.contains(SEGREDO), "{}", f.mensagem);
        assert!(
            f.mensagem.starts_with("O ajudante cofre não respondeu ("),
            "{}",
            f.mensagem
        );
        let r = falha(f);
        assert_eq!(r.status(), StatusCode::INTERNAL_SERVER_ERROR);
    }

    #[tokio::test]
    async fn erro_do_cofre_passa_com_400() {
        let (_t, lugar) = lugar_falso(
            r#"import { atender } from "./comum.mjs"
await atender(async p => { throw new Error(`Sistema sem credencial: ${p.id}`) })
"#,
        );
        let p = json!({ "acao": "apagar", "id": "naoexiste" });
        let f = rodar(&lugar, None, &p, Duration::from_secs(30))
            .await
            .unwrap_err();
        assert_eq!(f.mensagem, "Sistema sem credencial: naoexiste");
        assert_eq!(falha(f).status(), StatusCode::BAD_REQUEST);
    }

    #[tokio::test]
    async fn trava_segura_a_gravacao() {
        // o ajudante falso conta quantos estão rodando ao mesmo tempo num arquivo; com a trava, nunca passa de 1
        let (t, lugar) = lugar_falso(
            r#"import fs from "node:fs"
import { atender } from "./comum.mjs"
const arq = new URL("./rodando.txt", import.meta.url)
const ler = () => Number(fs.existsSync(arq) ? fs.readFileSync(arq, "utf8") : 0)
await atender(async () => {
  const agora = ler() + 1
  fs.writeFileSync(arq, String(agora))
  await new Promise(ok => setTimeout(ok, 150))
  fs.writeFileSync(arq, String(ler() - 1))
  return agora
})
"#,
        );
        let trava: Trava = Arc::new(tokio::sync::Mutex::new(()));
        let tarefas: Vec<_> = (0..4)
            .map(|_| {
                let (lugar, trava) = (lugar.clone(), trava.clone());
                tokio::spawn(async move {
                    let p = json!({ "acao": "gravar" });
                    rodar(&lugar, Some(&trava), &p, Duration::from_secs(30)).await
                })
            })
            .collect();
        for tarefa in tarefas {
            assert_eq!(tarefa.await.unwrap(), Ok(json!(1)));
        }
        drop(t);
    }
}
