//! Contratos que a aba Contratos mostra (server/contratos-acompanhados.mjs): `dados/contratos-acompanhados.json`,
//! `[{ contrato, valor?, fornecedorCodigo?, fornecedor? }]`. Sem arquivo a lista é null (a tela mostra todos).

use std::collections::HashSet;

use axum::extract::{Request, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use serde_json::{json, Map, Value};

use super::corpo;
use crate::acesso::Usuario;
use crate::arquivos::{Arquivos, Formato};
use crate::erro::{bloqueando, json as responder, Erro};
use crate::js;

const ARQUIVO: &str = "contratos-acompanhados.json";

fn so_digitos(s: &str) -> String {
    s.chars().filter(char::is_ascii_digit).collect()
}

/// Sem repetidos e sem linhas vazias; números só com dígitos; valor só se for positivo.
pub fn normalizar(lista: &Value) -> Result<Vec<Value>, String> {
    let Value::Array(lista) = lista else {
        return Err("A lista de contratos precisa ser uma lista".into());
    };
    let mut vistos = HashSet::new();
    let mut saida = Vec::new();
    for c in lista {
        let campo = |k: &str| c.as_object().and_then(|m| m.get(k));
        let contrato = so_digitos(&js::texto_ou_vazio(campo("contrato")));
        let valor = js::numero(campo("valor"));
        let codigo = so_digitos(&js::texto_ou_vazio(campo("fornecedorCodigo")));
        let fornecedor = js::texto_ou_vazio(campo("fornecedor"))
            .trim_matches(js::espaco)
            .to_string(); // texto
        if contrato.is_empty() || !vistos.insert(contrato.clone()) {
            continue;
        }
        let mut m = Map::new();
        m.insert("contrato".into(), Value::String(contrato));
        if valor.is_finite() && valor > 0.0 {
            m.insert("valor".into(), js::numero_json(valor));
        }
        if !codigo.is_empty() {
            m.insert("fornecedorCodigo".into(), Value::String(codigo));
        }
        if !fornecedor.is_empty() {
            m.insert("fornecedor".into(), Value::String(fornecedor));
        }
        saida.push(Value::Object(m));
    }
    Ok(saida)
}

/// A lista gravada como está; null quando o arquivo não existe ou não é lista.
pub fn ler_lista(arquivos: &Arquivos, arquivo: &str) -> Value {
    match arquivos.ler_json(arquivo) {
        Some(l @ Value::Array(_)) => l,
        _ => Value::Null,
    }
}

pub async fn ler(State(arquivos): State<Arquivos>, _eu: Usuario) -> Response {
    match bloqueando(move || Ok::<_, Erro>(ler_lista(&arquivos, ARQUIVO))).await {
        Ok(lista) => responder(StatusCode::OK, &json!({ "lista": lista })),
        Err(e) => e.into_response(),
    }
}

pub async fn gravar(State(arquivos): State<Arquivos>, _eu: Usuario, req: Request) -> Response {
    let corpo = match corpo(req.into_body()).await {
        Ok(c) => c,
        Err(r) => return r,
    };
    let r = bloqueando(move || {
        let limpa = normalizar(&corpo).map_err(|m| Erro::novo(StatusCode::BAD_REQUEST, m))?;
        let valor = Value::Array(limpa);
        arquivos
            .com_trava(ARQUIVO, || {
                arquivos.gravar_json_com(ARQUIVO, &valor, Formato::Solto)
            })
            .and_then(|r| r)
            .map_err(|e| Erro::novo(StatusCode::BAD_REQUEST, e.to_string()))?; // texto
        Ok::<_, Erro>(valor)
    })
    .await;
    match r {
        Ok(lista) => responder(StatusCode::OK, &json!({ "lista": lista })),
        Err(e) => e.into_response(),
    }
}
