//! Cadastros em arquivo solto na pasta de dados: divisões e paradas (server/rotas/sistema.mjs), contratos
//! acompanhados (server/rotas/integracoes.mjs), importação de pessoas, cronogramas da carteira e pastas dos
//! projetos (server/rotas/projetos-arquivos.mjs).
//!
//! No Node essas rotas só olham o primeiro pedaço do caminho (ou os dois primeiros) e o método; o resto do caminho
//! não importa, e o método que elas não atendem segue para o roteador das coleções. Aqui cada rota é registrada
//! com e sem o resto (`/{*resto}`), e o método sem tratador cai no mesmo `despachar` das coleções.

pub(crate) mod contratos;
pub(crate) mod cronogramas;
pub(crate) mod divisoes;
mod paradas;
pub(crate) mod pastas;
pub(crate) mod pessoas;

use axum::body::Body;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, MethodRouter};
use axum::Router;
use serde_json::Value;

use crate::app::Estado;
use crate::corpo::{falha, ler_json};
use crate::erro::Erro;
use crate::rotas::colecoes::despachar;

pub fn rotas() -> Router<Estado> {
    let mut r = Router::new();
    let rotas: [(&str, MethodRouter<Estado>); 7] = [
        ("/api/divisoes", get(divisoes::ler).put(divisoes::gravar)),
        ("/api/paradas", get(paradas::ler).put(paradas::gravar)),
        (
            "/api/contratos-acompanhados",
            get(contratos::ler).put(contratos::gravar),
        ),
        ("/api/pessoas/importar", get(pessoas::importar)),
        ("/api/cronogramas/arquivos", get(cronogramas::arquivos)),
        ("/api/cronogramas/resumos", get(cronogramas::resumos)),
        ("/api/projetos-pastas", get(pastas::listar)),
    ];
    for (caminho, metodo) in rotas {
        let metodo = metodo.fallback(despachar);
        r = r
            .route(caminho, metodo.clone())
            .route(&format!("{caminho}/{{*resto}}"), metodo);
    }
    r
}

/// O `catch (e) { responder(res, 400, { erro: e.message }) }` das gravações.
fn recusa(mensagem: impl Into<String>) -> Response {
    Erro::novo(StatusCode::BAD_REQUEST, mensagem).into_response()
}

/// `await lerCorpo(req)` dentro do `try` da rota: o JSON inválido também vira 400 com a mensagem.
async fn corpo(body: Body) -> Result<Value, Response> {
    ler_json(body, None).await.map_err(falha)
}

/// Falha interna (configuração ausente, tarefa interrompida): 500 com a mensagem, como o `tratar` do Node.
fn interno(mensagem: impl Into<String>) -> Erro {
    Erro::novo(StatusCode::INTERNAL_SERVER_ERROR, mensagem)
}
