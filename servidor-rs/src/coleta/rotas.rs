//! `/api/atualizar` (o bloco `a === "atualizar"` de server/rotas/integracoes.mjs): GET devolve o estado das coletas,
//! POST `/:tarefa` dispara (202 com o estado da tarefa, ou o inteiro numa rodada; 409 tarefa desconhecida, 429 fila
//! da ponte cheia), DELETE `/:tarefa` tira da fila ou interrompe (200 com o estado, 409 se nada roda nem espera). O
//! resto (POST ou DELETE sem tarefa, outros métodos) segue para as coleções, como no Node.

use std::sync::Arc;

use axum::extract::{FromRef, Request, State};
use axum::http::{Method, StatusCode};
use axum::response::Response;
use axum::routing::any;
use axum::Router;
use serde_json::Value;

use super::Orquestrador;
use crate::acesso::Usuario;
use crate::app::Estado;
use crate::auditoria::Auditoria;
use crate::banco::Banco;
use crate::corpo::falha;
use crate::erro::{bloqueando, json as responder, Erro};
use crate::rotas::colecoes::{despachar, pedacos_do_caminho};

pub const NADA_RODANDO: &str = "Não está rodando nem na fila.";

impl FromRef<Estado> for Arc<Orquestrador> {
    fn from_ref(e: &Estado) -> Arc<Orquestrador> {
        e.coleta.clone()
    }
}

/// As rotas, para qualquer estado que tenha o orquestrador, o banco e a auditoria (o do servidor e o dos testes).
pub fn rotas<S>() -> Router<S>
where
    S: Clone + Send + Sync + 'static,
    Arc<Orquestrador>: FromRef<S>,
    Banco: FromRef<S>,
    Auditoria: FromRef<S>,
{
    Router::new()
        .route("/api/atualizar", any(atender))
        .route("/api/atualizar/", any(atender))
        .route("/api/atualizar/{*resto}", any(atender))
}

async fn atender(
    State(coleta): State<Arc<Orquestrador>>,
    State(banco): State<Banco>,
    State(aud): State<Auditoria>,
    eu: Usuario,
    req: Request,
) -> Response {
    let Some(pedacos) = pedacos_do_caminho(req.uri().path()) else {
        return falha(Erro::novo(StatusCode::BAD_REQUEST, "Endereço inválido"));
    };
    let b = pedacos.get(3).cloned().unwrap_or_default();
    let metodo = req.method().clone();
    if metodo == Method::GET {
        return responder(StatusCode::OK, &coleta.estado());
    }
    if metodo == Method::POST && !b.is_empty() {
        let r = bloqueando(move || -> Result<Value, Erro> {
            coleta
                .iniciar(&b, false)
                .map_err(|e| Erro::novo(e.status(), e.mensagem()))
        })
        .await;
        return match r {
            Ok(v) => responder(StatusCode::ACCEPTED, &v),
            Err(e) => falha(e),
        };
    }
    if metodo == Method::DELETE && !b.is_empty() {
        if coleta.interromper(&b).await {
            return responder(StatusCode::OK, &coleta.estado());
        }
        return falha(Erro::novo(StatusCode::CONFLICT, NADA_RODANDO));
    }
    despachar(State(banco), State(aud), eu, req).await
}
