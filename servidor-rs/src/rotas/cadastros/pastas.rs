//! Pastas dos projetos no OneDrive ("01 - Projetos"), só os nomes, para ligar na configuração do projeto
//! (rota `projetos-pastas` de server/rotas/projetos-arquivos.mjs e `listarPastas` de server/ata-implantacao.mjs).
//! Sem a pasta aqui (nuvem), vale a lista que o PC mandou (`integracoes/arquivos/ultimo.json`).

use std::path::PathBuf;

use axum::extract::State;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use serde_json::{json, Value};

use super::interno;
use crate::acesso::Usuario;
use crate::arquivos::Arquivos;
use crate::config_central;
use crate::erro::{bloqueando, json as responder, Erro};
use crate::js;

/// `CENTRAL_PROJETOS_DIR`, senão a pasta da configuração (`empresa.pastaProjetos`) dentro da pasta do usuário.
pub fn pasta_projetos() -> Result<PathBuf, String> {
    if let Ok(p) = std::env::var("CENTRAL_PROJETOS_DIR") {
        return Ok(PathBuf::from(p));
    }
    let casa = if cfg!(windows) { "USERPROFILE" } else { "HOME" };
    let casa = std::env::var(casa).unwrap_or_default();
    Ok(PathBuf::from(casa).join(config_central::texto("empresa.pastaProjetos")?))
}

/// `/^\d{4}\s*-/`: o nome de pasta de projeto.
pub fn nome_de_projeto(n: &str) -> bool {
    let b = n.as_bytes();
    b.len() > 4
        && b[..4].iter().all(u8::is_ascii_digit)
        && n[4..].trim_start_matches(js::espaco).starts_with('-')
}

fn decrescente(mut nomes: Vec<String>) -> Vec<String> {
    nomes.sort_by(|x, y| js::comparar_pt(y, x));
    nomes
}

/// Nomes das pastas de projeto (sem Encerrado, modelos e arquivos soltos); pasta que não abre é lista vazia.
pub fn listar_pastas(raiz: &std::path::Path) -> Vec<String> {
    let Ok(itens) = std::fs::read_dir(raiz) else {
        return Vec::new();
    };
    decrescente(
        itens
            .flatten()
            .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .filter(|n| nome_de_projeto(n))
            .collect(),
    )
}

/// `{ pc, em }` de quando e onde o índice foi coletado.
pub fn da_coleta(idx: &Value) -> Value {
    let valor = |k: &str| idx.get(k).filter(|v| !v.is_null()).cloned();
    json!({
        "pc": valor("pc").unwrap_or_else(|| json!("")),
        "em": valor("coletadoEm").or_else(|| valor("data")).unwrap_or(Value::Null),
    })
}

fn listar_agora(arquivos: &Arquivos) -> Result<Value, Erro> {
    let raiz = pasta_projetos().map_err(interno)?;
    if raiz.exists() {
        return Ok(json!({ "pasta": raiz.display().to_string(), "pastas": listar_pastas(&raiz) }));
        // texto
    }
    let idx = arquivos
        .snapshot("arquivos")
        .unwrap_or_else(|| json!({ "pastas": null }));
    let nomes = match idx.get("pastas") {
        Some(Value::Object(m)) => m.keys().filter(|n| nome_de_projeto(n)).cloned().collect(),
        _ => Vec::new(),
    };
    let pasta = match idx.get("pasta") {
        Some(p) if js::verdadeiro(Some(p)) => p.clone(),
        _ => Value::String(
            raiz.file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default(),
        ),
    };
    Ok(json!({ "pasta": pasta, "pastas": decrescente(nomes), "daColeta": da_coleta(&idx) }))
}

pub async fn listar(State(arquivos): State<Arquivos>, _eu: Usuario) -> Response {
    match bloqueando(move || listar_agora(&arquivos)).await {
        Ok(v) => responder(StatusCode::OK, &v),
        Err(e) => e.into_response(),
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn nome_de_pasta_de_projeto() {
        for bom in ["0001 - A", "0002-x", "1234   -", "0001\t- A"] {
            assert!(nome_de_projeto(bom), "{bom}");
        }
        for ruim in [
            "123 - A",
            "Modelos",
            "0001",
            "0001 A",
            "ab12 - x",
            "０００１ - A",
        ] {
            assert!(!nome_de_projeto(ruim), "{ruim}");
        }
    }
}
