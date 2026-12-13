//! Divisões das pessoas (server/divisoes.mjs): `dados/divisoes.json` é uma lista de textos; sem arquivo (ou ilegível,
//! ou vazia) vale `empresa.divisoes` da configuração.

use std::collections::HashSet;

use axum::extract::{Request, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use serde_json::{json, Value};

use super::{corpo, interno, recusa};
use crate::acesso::Usuario;
use crate::arquivos::{Arquivos, Formato};
use crate::auditoria::{self, Auditoria};
use crate::config_central;
use crate::erro::{bloqueando, json as responder, Erro};
use crate::js;

const ARQUIVO: &str = "divisoes.json";
/// O traço entre a sigla e o nome da divisão (U+2013), o mesmo que já está gravado nos dados.
const TRACO: char = '\u{2013}';

/// A lista padrão: `empresa.divisoes` da configuração, como está.
fn padrao() -> Result<Vec<Value>, String> {
    config_central::lista("empresa.divisoes").cloned()
}

/// `^<sigla>\s*[-\u2013]\s*` sem diferenciar caixa: o resto do texto depois do prefixo, se ele estiver lá.
fn depois_da_sigla<'a>(d: &'a str, sigla: &str) -> Option<&'a str> {
    let mut resto = d;
    for s in sigla.chars() {
        let c = resto.chars().next()?;
        if c.to_lowercase().ne(s.to_lowercase()) {
            return None;
        }
        resto = &resto[c.len_utf8()..];
    }
    resto = resto.trim_start_matches(js::espaco);
    let resto = resto
        .strip_prefix('-')
        .or_else(|| resto.strip_prefix(TRACO))?;
    Some(resto.trim_start_matches(js::espaco))
}

/// Sem repetidas (sem acento e caixa) e sem vazias; o hífen entre a sigla da empresa e o nome vira o traço longo.
pub fn normalizar(lista: Option<&Value>) -> Result<Vec<String>, String> {
    let Some(Value::Array(lista)) = lista else {
        return Err("As divisões precisam ser uma lista".into());
    };
    let sigla = config_central::texto("empresa.sigla")?;
    let mut vistas = HashSet::new();
    let mut saida = Vec::new();
    for d in lista {
        let bruto = js::texto_ou_vazio(Some(d));
        let junto = bruto
            .split(js::espaco)
            .filter(|p| !p.is_empty())
            .collect::<Vec<_>>()
            .join(" ");
        // o split acima já tira as pontas; espaço no começo ou no fim vira o " " que o trim do Node tira
        let d = match depois_da_sigla(&junto, sigla) {
            Some(resto) => format!("{sigla} {TRACO} {resto}"), // texto
            None => junto,
        };
        let k = js::chave_sem_acento(&d);
        if !d.is_empty() && d.encode_utf16().count() <= 60 && vistas.insert(k) {
            saida.push(d);
        }
    }
    Ok(saida)
}

/// A lista gravada; sem arquivo (ou ilegível, ou vazia), a padrão.
pub fn ler_lista(arquivos: &Arquivos) -> Result<Vec<Value>, String> {
    if let Some(bruto) = arquivos.ler_json(ARQUIVO) {
        if let Ok(l) = normalizar(Some(&bruto)) {
            if !l.is_empty() {
                return Ok(l.into_iter().map(Value::String).collect());
            }
        }
    }
    padrao()
}

pub async fn ler(State(arquivos): State<Arquivos>, _eu: Usuario) -> Response {
    match bloqueando(move || ler_lista(&arquivos).map_err(interno)).await {
        Ok(lista) => responder(StatusCode::OK, &json!({ "lista": lista })),
        Err(e) => e.into_response(),
    }
}

pub async fn gravar(
    State(arquivos): State<Arquivos>,
    State(aud): State<Auditoria>,
    eu: Usuario,
    req: Request,
) -> Response {
    let corpo = match corpo(req.into_body()).await {
        Ok(c) => c,
        Err(r) => return r,
    };
    if corpo.is_null() {
        return recusa("Cannot read properties of null (reading 'lista')");
    }
    let r = bloqueando(move || {
        let limpa =
            normalizar(corpo.get("lista")).map_err(|m| Erro::novo(StatusCode::BAD_REQUEST, m))?;
        if limpa.is_empty() {
            return Err(Erro::novo(
                StatusCode::BAD_REQUEST,
                "Deixe pelo menos uma divisão",
            ));
        }
        let valor = Value::from(limpa);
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
        Ok(lista) => {
            let d = json!({ "lista": lista });
            aud.registrar("divisoes", d.clone(), auditoria::por(&eu))
                .await;
            responder(StatusCode::OK, &d)
        }
        Err(e) => e.into_response(),
    }
}
