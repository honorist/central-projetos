//! `/api/integracoes/...` (o bloco `a === "integracoes"` de server/rotas/sistema.mjs): `status`, o snapshot de uma
//! fonte (`?data=` ou o "ultimo") e o `historico` dela. Como no Node, o método não importa e o que vem depois do
//! terceiro pedaço é ignorado; fonte e data são conferidas antes de virar caminho (400 com a mensagem do Node).

use axum::extract::{Request, State};
use axum::http::StatusCode;
use axum::response::Response;
use axum::routing::any;
use axum::Router;
use serde_json::Value;

use super::Snapshots;
use crate::acesso::Usuario;
use crate::app::Estado;
use crate::arquivos::Arquivos;
use crate::corpo::falha;
use crate::erro::{bloqueando, json as responder, Erro};
use crate::rotas::colecoes::pedacos_do_caminho;
use crate::rotas::projetos::parametro;

pub fn rotas() -> Router<Estado> {
    Router::new()
        .route("/api/integracoes", any(atender))
        .route("/api/integracoes/", any(atender))
        .route("/api/integracoes/{*resto}", any(atender))
}

async fn atender(State(arquivos): State<Arquivos>, _eu: Usuario, req: Request) -> Response {
    let Some(pedacos) = pedacos_do_caminho(req.uri().path()) else {
        return falha(Erro::novo(StatusCode::BAD_REQUEST, "Endereço inválido"));
    };
    // `const [, , a, b, c] = ...`: sem o pedaço, o `b` do Node é undefined (e vira esse texto na mensagem)
    let b = pedacos.get(3).cloned();
    let c = pedacos.get(4).cloned();
    let data =
        parametro(req.uri().query().unwrap_or(""), "data").unwrap_or_else(|| "ultimo".into());
    let snapshots = Snapshots::de(arquivos);
    let r = bloqueando(move || -> Result<Value, Erro> {
        if b.as_deref() == Some("status") {
            return Ok(snapshots.status());
        }
        let fonte = b.unwrap_or_else(|| "undefined".into());
        if c.as_deref() == Some("historico") {
            let datas = snapshots.historico(&fonte)?;
            return Ok(Value::Array(datas.into_iter().map(Value::String).collect()));
        }
        Ok(snapshots.snapshot(&fonte, &data)?.unwrap_or(Value::Null))
    })
    .await;
    match r {
        Ok(v) => responder(StatusCode::OK, &v),
        Err(e) => falha(e),
    }
}
