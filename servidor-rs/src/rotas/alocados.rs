//! Portal dos Alocados ao vivo (o bloco dos Alocados em server/rotas/integracoes.mjs):
//!   GET  /api/alocados/opcoes        as listas do portal (status, disciplinas, projetistas)
//!   GET  /api/alocados/:os           a OS como está agora no portal
//!   POST /api/alocados/:os/campos    grava os campos que mudaram (auditoria `alocados-campos` quando mudou)
//!   POST /api/alocados/:os/status    muda o status (auditoria `alocados-status`)
//!
//! O portal é lido e escrito pelo código de server/alocados-portal.mjs, chamado pelo ajudante alocados.mjs. Leitura e
//! status tratam todo erro como falha do portal (502); nos campos, a mensagem de validação (`/inválid|AAAA|0 a
//! 100/`) é 400. O que não é destas rotas segue para as coleções genéricas, como no Node.

use std::time::Duration;

use axum::extract::{Request, State};
use axum::http::{Method, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::any;
use axum::Router;
use serde_json::{json, Value};

use crate::acesso::Usuario;
use crate::ajudante;
use crate::app::Estado;
use crate::auditoria::{self, detalhe};
use crate::corpo::ler_json;
use crate::erro::{json as responder, Erro};
use crate::js;
use crate::rotas::colecoes::{despachar, pedacos_do_caminho};

const AJUDANTE: &str = "alocados";
/// O Node dá 30 s a cada pedido ao portal; a escrita faz até três (ler, gravar, feed).
const PRAZO: Duration = Duration::from_secs(40);

pub fn rotas() -> Router<Estado> {
    Router::new()
        .route("/api/alocados", any(atender))
        .route("/api/alocados/", any(atender))
        .route("/api/alocados/{*resto}", any(atender))
}

fn pedaco(p: &[String], i: usize) -> &str {
    p.get(i).map(String::as_str).unwrap_or("")
}

/// A mensagem de validação do alocados-portal.mjs (status, data, avanço).
fn eh_validacao(m: &str) -> bool {
    m.contains("inválid") || m.contains("AAAA") || m.contains("0 a 100")
}

fn falha_portal(m: impl Into<String>) -> Response {
    Erro::novo(StatusCode::BAD_GATEWAY, m).into_response()
}

async fn portal(pedido: Value) -> Result<Value, String> {
    ajudante::rodar(AJUDANTE, &pedido, PRAZO)
        .await
        .map_err(|f| f.mensagem)
}

async fn atender(State(estado): State<Estado>, eu: Usuario, req: Request) -> Response {
    let Some(p) = pedacos_do_caminho(req.uri().path()) else {
        return Erro::novo(StatusCode::BAD_REQUEST, "Endereço inválido").into_response();
    };
    let (b, c) = (pedaco(&p, 3).to_string(), pedaco(&p, 4).to_string()); // texto
    let metodo = req.method().clone();
    if metodo == Method::GET && b == "opcoes" && c.is_empty() {
        return match portal(json!({ "acao": "opcoes" })).await {
            Ok(r) => responder(StatusCode::OK, &r),
            Err(m) => falha_portal(m),
        };
    }
    if metodo == Method::GET && !b.is_empty() && c.is_empty() {
        return match portal(json!({ "acao": "ler", "os": b })).await {
            Ok(r) => responder(StatusCode::OK, &r),
            Err(m) => falha_portal(m),
        };
    }
    if metodo == Method::POST && !b.is_empty() && c == "campos" {
        return campos(&estado, &eu, &b, req).await;
    }
    if metodo == Method::POST && !b.is_empty() && c == "status" {
        return status(&estado, &eu, &b, req).await;
    }
    despachar(
        State(estado.banco.clone()),
        State(estado.auditoria.clone()),
        eu,
        req,
    )
    .await
}

/// `alterarCampos(os, corpo)`: 400 na validação, 502 no resto (o JSON do corpo inclusive); auditoria só quando mudou.
async fn campos(estado: &Estado, eu: &Usuario, os: &str, req: Request) -> Response {
    let r = match ler_json(req.into_body(), None).await {
        Ok(corpo) => portal(json!({ "acao": "campos", "os": os, "campos": corpo })).await,
        Err(e) => Err(e.mensagem),
    };
    match r {
        Ok(r) => {
            if !js::verdadeiro(r.get("semMudanca")) {
                let d = detalhe([
                    ("os", Some(json!(os))),
                    ("mudancas", auditoria::campo(&r, "mudancas")),
                ]);
                estado
                    .auditoria
                    .registrar("alocados-campos", d, auditoria::por(eu))
                    .await;
            }
            responder(StatusCode::OK, &r)
        }
        Err(m) if eh_validacao(&m) => Erro::novo(StatusCode::BAD_REQUEST, m).into_response(),
        Err(m) => falha_portal(m),
    }
}

/// `const { status: para } = await lerCorpo(req)` e `alterarStatus(os, para)`: todo erro é 502, até o status inválido.
async fn status(estado: &Estado, eu: &Usuario, os: &str, req: Request) -> Response {
    let corpo = match ler_json(req.into_body(), None).await {
        Ok(c) => c,
        Err(e) => return falha_portal(e.mensagem),
    };
    if corpo.is_null() {
        return falha_portal(
            "Cannot destructure property 'status' of '(intermediate value)' as it is null.",
        );
    }
    let para = corpo.get("status").cloned();
    let mut pedido = json!({ "acao": "status", "os": os });
    if let Some(v) = &para {
        pedido["status"] = v.clone();
    }
    match portal(pedido).await {
        Ok(r) => {
            let d = detalhe([
                ("os", Some(json!(os))),
                ("de", auditoria::campo(&r, "de")),
                ("para", para),
            ]);
            estado
                .auditoria
                .registrar("alocados-status", d, auditoria::por(eu))
                .await;
            responder(StatusCode::OK, &r)
        }
        Err(m) => falha_portal(m),
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn validacao_pela_mensagem_do_portal() {
        assert!(eh_validacao("Status inválido: X"));
        assert!(eh_validacao("OS inválida"));
        assert!(eh_validacao("Previsão (SLA): use AAAA-MM-DD"));
        assert!(eh_validacao("Avanço deve ir de 0 a 100"));
        assert!(!eh_validacao(
            "Falta firebase.alocados.projeto em config/central.json"
        ));
        assert!(!eh_validacao("Portal dos Alocados respondeu 500: x"));
    }
}
