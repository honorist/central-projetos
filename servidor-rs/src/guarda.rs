//! Guardas de entrada, na ordem do `tratar` do Node: caminho decodificável (400) e pedido da Central (403).
//! O Host e o Origin (server/origem.mjs) são checados antes, em `origem::guarda`.

use axum::extract::Request;
use axum::http::{header, Method, StatusCode};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};

use crate::erro::Erro;

/// Equivale a `decodeURIComponent` não lançar: escapes `%XX` completos e o resultado em UTF-8 válido.
pub fn caminho_decodificavel(caminho: &str) -> bool {
    let b = caminho.as_bytes();
    let mut bytes = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            let par = caminho
                .get(i + 1..i + 3)
                .and_then(|h| u8::from_str_radix(h, 16).ok());
            match par {
                Some(v)
                    if b.get(i + 1).is_some_and(|c| c.is_ascii_hexdigit())
                        && b.get(i + 2).is_some_and(|c| c.is_ascii_hexdigit()) =>
                {
                    bytes.push(v);
                    i += 3;
                }
                _ => return false,
            }
        } else {
            bytes.push(b[i]);
            i += 1;
        }
    }
    std::str::from_utf8(&bytes).is_ok()
}

fn pedido_da_central(req: &Request) -> bool {
    let tipo = req
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();
    let x = req.headers().get("x-central").and_then(|v| v.to_str().ok());
    tipo.starts_with("application/json") && x == Some("1")
}

pub async fn guarda(req: Request, next: Next) -> Response {
    let caminho = req.uri().path();
    if !caminho_decodificavel(caminho) {
        return Erro::novo(StatusCode::BAD_REQUEST, "Endereço inválido").into_response();
    }
    if caminho.starts_with("/api/") && req.method() != Method::GET && !pedido_da_central(&req) {
        return Erro::novo(
            StatusCode::FORBIDDEN,
            "Pedido fora da Central (falta Content-Type application/json ou X-Central: 1)",
        )
        .into_response();
    }
    next.run(req).await
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn decodifica_como_o_node() {
        assert!(caminho_decodificavel("/api/a%20b"));
        assert!(caminho_decodificavel("/api/%C3%A1"));
        assert!(!caminho_decodificavel("/api/%E0%A4%A"));
        assert!(!caminho_decodificavel("/api/%"));
        assert!(!caminho_decodificavel("/api/%zz"));
        assert!(!caminho_decodificavel("/api/%FF"));
    }
}
