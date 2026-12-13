//! Erro de API: vira `{ "erro": mensagem, ...extra }` com o status dele, como `responder(res, status, { erro, ... })`
//! do Node. Os campos extras do Node (`atual` no 409, `login`, `trocarSenha`, `soLeitura`) vão em [`Erro::com`].
//! Toda rota devolve `Result<_, Erro>` e usa [`bloqueando`] para o trabalho que bloqueia (SQLite, scrypt).

use axum::http::{header, StatusCode};
use axum::response::{IntoResponse, Response};
use serde_json::{Map, Value};

use crate::banco::{ErroBanco, MSG_CONFLITO};

#[derive(Debug, Clone)]
pub struct Erro {
    pub status: StatusCode,
    pub mensagem: String,
    /// Campos que vão no corpo depois do `erro`, na ordem em que entraram.
    pub extra: Option<Map<String, Value>>,
}

impl Erro {
    pub fn novo(status: StatusCode, mensagem: impl Into<String>) -> Self {
        Self {
            status,
            mensagem: mensagem.into(),
            extra: None,
        }
    }

    /// Acrescenta um campo ao corpo (`{erro, chave: valor}`).
    pub fn com(mut self, chave: &str, valor: Value) -> Self {
        self.extra
            .get_or_insert_with(Map::new)
            .insert(chave.to_string(), valor); // texto
        self
    }

    /// O corpo JSON: `erro` primeiro, depois os extras.
    pub fn corpo(&self) -> Value {
        let mut m = Map::new();
        m.insert("erro".into(), Value::String(self.mensagem.clone()));
        if let Some(extra) = &self.extra {
            for (k, v) in extra {
                m.insert(k.clone(), v.clone());
            }
        }
        Value::Object(m)
    }
}

impl IntoResponse for Erro {
    fn into_response(self) -> Response {
        json(self.status, &self.corpo())
    }
}

/// Erro do banco como o `tratar` do Node responde: validação 400, conflito 409 com o registro atual
/// (`{erro, atual}`) e falha interna 500, sempre com a mensagem.
impl From<ErroBanco> for Erro {
    fn from(e: ErroBanco) -> Self {
        match e {
            ErroBanco::Validacao(m) => Erro::novo(StatusCode::BAD_REQUEST, m),
            ErroBanco::Interno(m) => Erro::novo(StatusCode::INTERNAL_SERVER_ERROR, m),
            ErroBanco::Conflito(atual) => {
                Erro::novo(StatusCode::CONFLICT, MSG_CONFLITO).com("atual", atual)
            }
        }
    }
}

/// Roda trabalho bloqueante (SQLite, scrypt) fora das threads do tokio. O erro da tarefa vira [`Erro`]
/// (o do banco pelo `From` acima); a tarefa que morre vira 500.
pub async fn bloqueando<T, E>(f: impl FnOnce() -> Result<T, E> + Send + 'static) -> Result<T, Erro>
where
    T: Send + 'static,
    E: Into<Erro> + Send + 'static,
{
    match tokio::task::spawn_blocking(f).await {
        Ok(r) => r.map_err(Into::into),
        Err(e) => Err(Erro::novo(
            StatusCode::INTERNAL_SERVER_ERROR,
            format!("tarefa interrompida: {e}"), // texto
        )),
    }
}

/// Resposta JSON como a `responder(res, status, corpo)` do Node: mesmos cabeçalhos e, no 204, sem corpo.
pub fn json(status: StatusCode, corpo: &Value) -> Response {
    let texto = if status == StatusCode::NO_CONTENT {
        String::new()
    } else {
        crate::json_js::texto(corpo)
    };
    (
        status,
        [
            (header::CONTENT_TYPE, "application/json; charset=utf-8"),
            (header::CACHE_CONTROL, "no-store"),
        ],
        texto,
    )
        .into_response()
}

#[cfg(test)]
mod testes {
    use super::*;
    use serde_json::json;

    async fn texto(r: Response) -> String {
        let b = axum::body::to_bytes(r.into_body(), usize::MAX)
            .await
            .unwrap();
        String::from_utf8(b.to_vec()).unwrap()
    }

    #[tokio::test]
    async fn extras_vem_depois_do_erro() {
        let r = Erro::novo(StatusCode::UNAUTHORIZED, "Entre com seu usuário")
            .com("login", json!(true))
            .into_response();
        assert_eq!(r.status(), StatusCode::UNAUTHORIZED);
        assert_eq!(
            texto(r).await,
            r#"{"erro":"Entre com seu usuário","login":true}"#
        );
    }

    #[tokio::test]
    async fn conflito_do_banco_leva_o_atual() {
        let atual = json!({ "id": "p_um", "nome": "do outro PC" });
        let r = Erro::from(ErroBanco::Conflito(atual.clone())).into_response();
        assert_eq!(r.status(), StatusCode::CONFLICT);
        assert_eq!(
            texto(r).await,
            crate::json_js::texto(&json!({ "erro": MSG_CONFLITO, "atual": atual }))
        );
    }
}
