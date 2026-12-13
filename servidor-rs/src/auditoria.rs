//! Auditoria (server/auditoria.mjs): o que a Central faz fora dela e nas senhas, e quem escreveu o quê. Uma linha
//! JSON por evento em `<dados>/auditoria/<AAAA-MM>.jsonl` (mês em UTC): `quando`, `acao`, as chaves do detalhe na
//! ordem dada e `por` (o e-mail de quem pediu; fora quando não há usuário). Gravar nunca derruba a rota: o erro
//! vira uma linha de aviso no log.

use std::fs::{create_dir_all, OpenOptions};
use std::io::Write;
use std::path::PathBuf;
use std::sync::Mutex;

use axum::extract::State;
use axum::http::StatusCode;
use axum::response::Response;
use axum::routing::get;
use axum::Router;
use chrono::{SecondsFormat, Utc};
use serde_json::{Map, Value};

use crate::acesso::Usuario;
use crate::app::Estado;
use crate::erro::json as responder;
use crate::log::Log;

/// Quantas linhas `GET /api/auditoria` devolve (o `listar()` sem argumento do Node).
pub const LIMITE_LISTA: usize = 200;

/// Uma gravação por vez no processo: duas linhas ao mesmo tempo nunca se misturam.
static TRAVA: Mutex<()> = Mutex::new(());

#[derive(Clone)]
pub struct Auditoria {
    pasta: PathBuf,
    log: Log,
}

/// Quem fez: o e-mail do usuário do pedido (o `usuarioAtual()?.email` do Node).
pub fn por(eu: &Usuario) -> Option<&str> {
    eu.0.get("email").and_then(Value::as_str)
}

/// O detalhe com as chaves na ordem dada; `None` some, como o `undefined` no `JSON.stringify`.
pub fn detalhe<const N: usize>(pares: [(&str, Option<Value>); N]) -> Value {
    let mut m = Map::new();
    for (k, v) in pares {
        if let Some(v) = v {
            m.insert(k.into(), v);
        }
    }
    Value::Object(m)
}

/// `obj.campo` para o detalhe: ausente vira `None` (undefined).
pub fn campo(v: &Value, k: &str) -> Option<Value> {
    v.get(k).cloned()
}

/// A linha como o `JSON.stringify({ quando, acao, ...detalhe, por })`: chave repetida do detalhe troca o valor no
/// lugar de origem, e `por` ausente (undefined) some mesmo que o detalhe tenha um.
fn linha(quando: &str, acao: &str, detalhe: Value, por: Option<&str>) -> Value {
    let mut m = Map::new();
    m.insert("quando".into(), Value::String(quando.into()));
    m.insert("acao".into(), Value::String(acao.into()));
    if let Value::Object(d) = detalhe {
        for (k, v) in d {
            m.insert(k, v);
        }
    }
    match por {
        Some(p) => {
            m.insert("por".into(), Value::String(p.into()));
        }
        None => {
            m.shift_remove("por");
        }
    }
    Value::Object(m)
}

/// Os registros de uma pasta, do arquivo mais novo ao mais velho e da última linha à primeira; linha quebrada
/// fica de fora; para em `limite`. Sem a pasta, nada.
fn ler(pasta: &std::path::Path, limite: usize) -> Vec<Value> {
    let Ok(entradas) = std::fs::read_dir(pasta) else {
        return Vec::new();
    };
    let mut nomes: Vec<String> = entradas
        .filter_map(|e| e.ok())
        .filter_map(|e| e.file_name().into_string().ok())
        .filter(|n| n.ends_with(".jsonl"))
        .collect();
    nomes.sort();
    nomes.reverse();
    let mut out = Vec::new();
    for n in nomes {
        let Ok(bruto) = std::fs::read(pasta.join(&n)) else {
            continue;
        };
        let texto = String::from_utf8_lossy(&bruto);
        for l in texto.split('\n').filter(|l| !l.is_empty()).rev() {
            if let Ok(v) = serde_json::from_str::<Value>(l) {
                out.push(v);
            }
            if out.len() >= limite {
                return out;
            }
        }
    }
    out
}

impl Auditoria {
    pub fn novo(dados: PathBuf, log: Log) -> Auditoria {
        Auditoria {
            pasta: dados.join("auditoria"),
            log,
        }
    }

    /// Grava o evento antes de voltar (a linha existe quando a resposta da rota chega). Nunca falha.
    pub async fn registrar(&self, acao: &str, detalhe: Value, por: Option<&str>) {
        let agora = Utc::now();
        let quando = agora.to_rfc3339_opts(SecondsFormat::Millis, true);
        let mes = agora.format("%Y-%m").to_string(); // texto
        let texto = crate::json_js::texto(&linha(&quando, acao, detalhe, por)) + "\n";
        let pasta = self.pasta.clone();
        let r = tokio::task::spawn_blocking(move || -> std::io::Result<()> {
            let _vez = TRAVA.lock().unwrap_or_else(|e| e.into_inner());
            create_dir_all(&pasta)?;
            let mut f = OpenOptions::new()
                .create(true)
                .append(true)
                .open(pasta.join(format!("{mes}.jsonl")))?; // texto
            f.write_all(texto.as_bytes())
        })
        .await;
        let erro = match r {
            Ok(Ok(())) => return,
            Ok(Err(e)) => e.to_string(), // texto
            Err(e) => e.to_string(),     // texto
        };
        self.log.logar(
            "aviso",
            "auditoria",
            &format!("não registrou {acao}: {erro}"), // texto
            Value::Null,
        );
    }

    /// Os mais recentes primeiro, até `limite`.
    pub async fn listar(&self, limite: usize) -> Vec<Value> {
        let pasta = self.pasta.clone();
        tokio::task::spawn_blocking(move || ler(&pasta, limite))
            .await
            .unwrap_or_default()
    }
}

pub fn rotas() -> Router<Estado> {
    Router::new().route("/api/auditoria", get(listar))
}

async fn listar(State(auditoria): State<Auditoria>, _eu: Usuario) -> Response {
    let l = auditoria.listar(LIMITE_LISTA).await;
    responder(StatusCode::OK, &Value::Array(l))
}

#[cfg(test)]
mod testes {
    use super::*;
    use serde_json::json;

    #[test]
    fn linha_na_ordem_do_spread_do_js() {
        let l = linha(
            "2026-12-12T00:00:00.000Z",
            "x",
            json!({ "b": 1, "acao": "y", "por": "z" }),
            None,
        );
        assert_eq!(
            crate::json_js::texto(&l),
            r#"{"quando":"2026-12-12T00:00:00.000Z","acao":"y","b":1}"#
        );
        let l = linha("q", "x", json!({ "a": 1 }), Some("p@t"));
        assert_eq!(
            crate::json_js::texto(&l),
            r#"{"quando":"q","acao":"x","a":1,"por":"p@t"}"#
        );
    }
}
