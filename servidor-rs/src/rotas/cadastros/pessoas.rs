//! De onde o cadastro de pessoas é semeado (server/pessoas-importar.mjs), só leitura: a equipe do app Organograma
//! (os registros `{"id":...}` embutidos no HTML), a lista da Status Engenharia (`dados/equipe-status.json`), os
//! apelidos do GreenDocs (`equipe_apelidos.json` do MCP) e o pré-cadastro (`dados/pre-cadastro-orgchart.json`).

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

use axum::extract::State;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use serde_json::{json, Map, Value};

use super::interno;
use crate::acesso::Usuario;
use crate::arquivos::{ler_json_em, Arquivos};
use crate::config_central;
use crate::erro::{bloqueando, json as responder, Erro};
use crate::js;

/// `CENTRAL_ORGANOGRAMA`, senão `Organograma/organograma.html` ao lado da pasta do app.
pub(crate) fn arq_organograma() -> PathBuf {
    std::env::var("CENTRAL_ORGANOGRAMA")
        .map(PathBuf::from)
        .unwrap_or_else(|_| {
            let raiz = config_central::raiz_app();
            raiz.parent()
                .unwrap_or(&raiz)
                .join("Organograma")
                .join("organograma.html")
        })
}

/// `equipe_apelidos.json` na pasta do MCP do GreenDocs (`GD_MCP_DIR` ou `mcps.greendocs`).
fn arq_apelidos() -> Result<PathBuf, String> {
    let pasta = match std::env::var("GD_MCP_DIR") {
        Ok(p) => PathBuf::from(p),
        Err(_) => config_central::pasta_mcp("greendocs")?,
    };
    Ok(pasta.join("equipe_apelidos.json"))
}

fn pular_espacos(s: &str) -> &str {
    s.trim_start_matches(js::espaco)
}

/// `s.replace(/,\s*"carteira"\s*:\s*\[[^\]]*\]/, "")`: a primeira carteira sai (é lista de nomes de projeto).
fn sem_carteira(s: &str) -> String {
    for (i, _) in s.match_indices(',') {
        let resto = pular_espacos(&s[i + 1..]);
        let Some(resto) = resto.strip_prefix("\"carteira\"") else {
            continue;
        };
        let Some(resto) = pular_espacos(resto).strip_prefix(':') else {
            continue;
        };
        let Some(resto) = pular_espacos(resto).strip_prefix('[') else {
            continue;
        };
        if let Some(f) = resto.find(']') {
            let fim = s.len() - resto.len() + f + 1;
            return format!("{}{}", &s[..i], &s[fim..]); // texto
        }
    }
    s.to_string() // texto
}

/// Cada `{"id":"...}` do HTML (até o primeiro `}`) que é JSON.
fn registros(texto: &str) -> Vec<Value> {
    const INICIO: &str = "{\"id\":\"";
    let mut out = Vec::new();
    let mut i = 0;
    while let Some(p) = texto[i..].find(INICIO) {
        let ini = i + p;
        let Some(f) = texto[ini + INICIO.len()..].find('}') else {
            break;
        };
        let fim = ini + INICIO.len() + f + 1;
        if let Ok(v) = serde_json::from_str::<Value>(&sem_carteira(&texto[ini..fim])) {
            out.push(v);
        }
        i = fim;
    }
    out
}

/// As raízes da moldura "Equipe de obras": `titulo:\s*'Equipe de obras',\s*raizes:\s*\[([^\]]*)\]`.
fn raizes_de_obras(texto: &str) -> Vec<String> {
    for (i, _) in texto.match_indices("titulo:") {
        let resto = pular_espacos(&texto[i + "titulo:".len()..]);
        let Some(resto) = resto.strip_prefix("'Equipe de obras',") else {
            continue;
        };
        let Some(resto) = pular_espacos(resto).strip_prefix("raizes:") else {
            continue;
        };
        let Some(resto) = pular_espacos(resto).strip_prefix('[') else {
            continue;
        };
        let Some(f) = resto.find(']') else {
            continue;
        };
        // cada '...' não vazio
        let dentro = &resto[..f];
        let mut nomes = Vec::new();
        let mut j = 0;
        while let Some(a) = dentro[j..].find('\'') {
            let a = j + a;
            match dentro[a + 1..].find('\'') {
                Some(0) => j = a + 1,
                Some(b) => {
                    nomes.push(dentro[a + 1..a + 1 + b].to_string()); // texto
                    j = a + 1 + b + 1;
                }
                None => break,
            }
        }
        return nomes;
    }
    Vec::new()
}

const SEM_TITULAR: [&str; 4] = ["a definir", "vaga", "vaga aberta", "-"];

/// A chave de um valor num `Map` do JS (texto "5" e número 5 são chaves diferentes).
fn chave(v: &Value) -> String {
    crate::json_js::texto(v)
}

/// Pessoas do Organograma: Compras vai para Suprimentos da empresa; abaixo da moldura "Equipe de obras" (ou papel
/// implantacao), Implantação; o resto, Engenharia. Vaga, temporário e nome repetido ficam de fora.
fn pessoas_do_organograma(html: &str, sigla: &str) -> Vec<Map<String, Value>> {
    let regs = registros(html);
    let obras = raizes_de_obras(html);
    let chefe_de: HashMap<String, Option<Value>> = regs
        .iter()
        .map(|p| {
            (
                chave(p.get("id").unwrap_or(&Value::Null)),
                p.get("reportaA").cloned(),
            )
        })
        .collect();
    let abaixo_de_obras = |id: Option<&Value>| {
        let mut a = id.cloned();
        let mut n = 0;
        while let Some(v) = a.filter(|v| js::verdadeiro(Some(v))) {
            if n >= 50 {
                break;
            }
            if v.as_str().is_some_and(|s| obras.iter().any(|o| o == s)) {
                return true;
            }
            a = chefe_de.get(&chave(&v)).cloned().flatten();
            n += 1;
        }
        false
    };
    let mut vistos = HashSet::new();
    let mut out = Vec::new();
    for p in &regs {
        let campo = |k: &str| p.get(k);
        let nome = js::texto_ou_vazio(campo("nome"))
            .trim_matches(js::espaco)
            .to_string(); // texto
        if nome.is_empty()
            || SEM_TITULAR.contains(&nome.to_lowercase().as_str())
            || js::verdadeiro(campo("temporario"))
            || vistos.contains(&nome)
        {
            continue;
        }
        vistos.insert(nome.clone());
        let grupo_cargo = format!(
            // texto
            "{} {}",
            js::texto_ou_vazio(campo("grupo")),
            js::texto_ou_vazio(campo("cargo"))
        );
        let divisao = if grupo_cargo.to_lowercase().contains("compra") {
            format!("{sigla} \u{2013} Suprimentos") // texto
        } else if abaixo_de_obras(campo("id"))
            || campo("papel").and_then(Value::as_str) == Some("implantacao")
        {
            "Implantação".into()
        } else {
            "Engenharia".into()
        };
        let mut m = Map::new();
        m.insert("nome".into(), Value::String(nome));
        opcional(&mut m, "cargo", campo("cargo"));
        opcional(&mut m, "empresa", campo("empresa"));
        m.insert("divisao".into(), Value::String(divisao));
        m.insert("origem".into(), json!("organograma"));
        out.push(m);
    }
    out
}

/// `campo: v || undefined`: só entra se for verdadeiro.
fn opcional(m: &mut Map<String, Value>, k: &str, v: Option<&Value>) {
    if let Some(v) = v.filter(|v| js::verdadeiro(Some(v))) {
        m.insert(k.into(), v.clone());
    }
}

/// `[...new Set([...a, ...b])]`.
fn unir(a: Option<&Value>, b: &[Value]) -> Value {
    let mut out: Vec<Value> = Vec::new();
    let atuais = match a {
        Some(Value::Array(l)) => l.clone(),
        _ => Vec::new(),
    };
    for v in atuais.into_iter().chain(b.iter().cloned()) {
        if !out.contains(&v) {
            out.push(v);
        }
    }
    Value::Array(out)
}

/// Os itens de `for (const x of v)` e o `length` de `v`; o que não é iterável lança como no Node.
fn iteravel(v: &Value, nome: &str) -> Result<(Vec<Value>, usize), Erro> {
    match v {
        Value::Array(l) => Ok((l.clone(), l.len())),
        Value::String(s) => Ok((
            s.chars().map(|c| Value::String(c.to_string())).collect(), // texto
            s.encode_utf16().count(),
        )),
        _ => Err(interno(format!("{nome} is not iterable"))), // texto
    }
}

fn mesmo_nome(p: &Map<String, Value>, nome: &str) -> bool {
    js::texto(p.get("nome")).to_lowercase() == nome.to_lowercase()
}

pub(crate) fn mensagem_de_leitura(arq: &Path, e: &std::io::Error) -> String {
    if e.kind() == std::io::ErrorKind::NotFound {
        format!(
            // texto
            "ENOENT: no such file or directory, open '{}'",
            arq.display()
        )
    } else {
        e.to_string() // texto
    }
}

/// `candidatosImportacao`: tudo o que pode semear o cadastro, já com os outros nomes (GreenDocs) de cada um.
fn candidatos(arquivos: &Arquivos) -> Result<Value, Erro> {
    let organograma = arq_organograma();
    let apelidos = arq_apelidos().map_err(interno)?;
    let equipe_status = arquivos
        .caminho("equipe-status.json")
        .map_err(|e| interno(e.to_string()))?; // texto
    let pre_cadastro = arquivos
        .caminho("pre-cadastro-orgchart.json")
        .map_err(|e| interno(e.to_string()))?; // texto
    let fonte = |p: &Path| Value::String(p.display().to_string()); // texto
    let mut fontes = Vec::new();
    let mut lista: Vec<Map<String, Value>> = Vec::new();

    match std::fs::read(&organograma) {
        Ok(b) => {
            let sigla = config_central::texto("empresa.sigla").map_err(interno)?;
            lista = pessoas_do_organograma(&String::from_utf8_lossy(&b), sigla);
            fontes.push(json!({ "fonte": fonte(&organograma), "pessoas": lista.len() }));
        }
        Err(e) => fontes.push(
            json!({ "fonte": fonte(&organograma), "erro": mensagem_de_leitura(&organograma, &e) }),
        ),
    }

    let status = ler_json_em(&equipe_status)
        .filter(|v| js::verdadeiro(Some(v)))
        .unwrap_or_else(|| json!([]));
    let (itens, total) = iteravel(&status, "status")?;
    for s in &itens {
        let nome = s.get("nome");
        if !js::verdadeiro(nome) {
            continue;
        }
        let nome_txt = js::texto(nome);
        let outros: Vec<Value> = match s.get("nomesGreenDocs") {
            Some(Value::Array(l)) => l
                .iter()
                .filter(|v| js::verdadeiro(Some(v)))
                .cloned()
                .collect(),
            _ => Vec::new(),
        };
        if let Some(ja) = lista.iter_mut().find(|p| mesmo_nome(p, &nome_txt)) {
            let unidos = unir(ja.get("outrosNomes"), &outros);
            ja.insert("outrosNomes".into(), unidos);
        } else {
            let mut m = Map::new();
            m.insert("nome".into(), nome.cloned().unwrap_or(Value::Null));
            opcional(&mut m, "cargo", s.get("cargo"));
            m.insert("outrosNomes".into(), Value::Array(outros));
            m.insert("origem".into(), json!("greendocs"));
            lista.push(m);
        }
    }
    fontes.push(json!({ "fonte": fonte(&equipe_status), "pessoas": total }));

    let ap = ler_json_em(&apelidos)
        .filter(|v| !v.is_null())
        .unwrap_or_else(|| json!({}));
    let entradas: Vec<(String, Value)> = match &ap {
        Value::Object(m) => m.iter().map(|(k, v)| (k.clone(), v.clone())).collect(),
        Value::Array(l) => l
            .iter()
            .enumerate()
            .map(|(i, v)| (i.to_string(), v.clone())) // texto
            .collect(),
        _ => Vec::new(),
    };
    for (nome, outros) in &entradas {
        let outros = match outros {
            Value::Array(l) => l.clone(),
            _ => Vec::new(),
        };
        if let Some(ja) = lista.iter_mut().find(|p| mesmo_nome(p, nome)) {
            let unidos = unir(ja.get("outrosNomes"), &outros);
            ja.insert("outrosNomes".into(), unidos);
        }
    }
    fontes.push(json!({ "fonte": fonte(&apelidos), "pessoas": entradas.len() }));

    // pré-cadastro tirado do organograma do sistema da empresa (nome completo, cargo e divisão já classificados)
    let pre = ler_json_em(&pre_cadastro)
        .filter(|v| js::verdadeiro(Some(v)))
        .unwrap_or_else(|| json!([]));
    let (itens, total) = iteravel(&pre, "pre")?;
    for p in &itens {
        let nome = p.get("nome");
        if !js::verdadeiro(nome) {
            continue;
        }
        let mut m = Map::new();
        m.insert("nome".into(), nome.cloned().unwrap_or(Value::Null));
        opcional(&mut m, "cargo", p.get("cargo"));
        opcional(&mut m, "empresa", p.get("empresa"));
        opcional(&mut m, "divisao", p.get("divisao"));
        m.insert("origem".into(), json!("orgchart"));
        lista.push(m);
    }
    fontes.push(json!({ "fonte": fonte(&pre_cadastro), "pessoas": total }));

    Ok(json!({ "fontes": fontes, "pessoas": lista }))
}

pub async fn importar(State(arquivos): State<Arquivos>, _eu: Usuario) -> Response {
    match bloqueando(move || candidatos(&arquivos)).await {
        Ok(v) => responder(StatusCode::OK, &v),
        Err(e) => e.into_response(),
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn carteira_sai_e_registro_quebrado_fica_de_fora() {
        assert_eq!(
            sem_carteira(r#"{"id":"a","carteira" : ["x"],"nome":"N"}"#),
            r#"{"id":"a","nome":"N"}"#
        );
        let html = r#"x {"id":"a","nome":"A"} {"id":"b",{ruim} {"id":"c","nome":"C"}"#;
        let ids: Vec<_> = registros(html).iter().map(|v| v["id"].clone()).collect();
        assert_eq!(ids, [json!("a"), json!("c")]);
    }

    #[test]
    fn raizes_da_moldura_de_obras() {
        let html =
            "titulo: 'Outra', raizes: ['z'] titulo:  'Equipe de obras',\n raizes: ['o1', 'o2']";
        assert_eq!(raizes_de_obras(html), ["o1", "o2"]);
        // o '([^']+)' global do Node: aspas vazias não casam e o trecho entre elas casa
        assert_eq!(
            raizes_de_obras("titulo: 'Equipe de obras', raizes: ['', 'o1']"),
            [", "]
        );
        assert!(raizes_de_obras("nada").is_empty());
    }
}
