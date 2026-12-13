//! Leitura do índice das pastas dos projetos (server/arquivos-indice.mjs, parte "nuvem"): sem a pasta
//! "01 - Projetos" aqui, a aba Arquivos responde pela lista que o PC do trabalho mandou
//! (`integracoes/arquivos/ultimo.json`). Os caminhos relativos usam "\" (o separador do Windows) em qualquer sistema.
//!
//! Cada função devolve a mensagem que o Node lança; a rota responde 400 com ela.

use std::cmp::Ordering;

use serde_json::{json, Map, Value};

use crate::js;
use crate::orientacoes::anexos::encode_uri_component;

const OFFICE: [&str; 7] = [".docx", ".doc", ".xlsx", ".xls", ".xlsm", ".pptx", ".ppt"];
pub const ARQUIVO_INVALIDO: &str = "Arquivo inválido.";
const SEM_LINK: &str =
    "Esta pasta não está sincronizada com o SharePoint: abra pela Central do PC.";

/// `normalizarRel`: "a/b\\c" vira "a\\b\\c", sem barras nas pontas; recusa "." e ".." (nada fora da pasta).
pub fn normalizar_rel(rel: &str) -> Result<String, String> {
    let r = rel.replace('/', "\\");
    let r = r.trim_matches('\\');
    if r.split('\\').any(|t| t == ".." || t == ".") {
        return Err(ARQUIVO_INVALIDO.into());
    }
    Ok(r.to_string()) // texto
}

fn nome_de(rel: &str) -> &str {
    rel.rsplit('\\').next().unwrap_or(rel)
}

fn pai_de(rel: &str) -> &str {
    rel.rfind('\\').map_or("", |i| &rel[..i])
}

fn dentro(rel: &str, base: &str) -> bool {
    base.is_empty() || rel.starts_with(&format!("{base}\\")) // texto
}

/// `a > b` do JS entre textos (unidades UTF-16); outra coisa que não seja texto nunca é maior.
fn maior(a: &Value, b: &str) -> bool {
    a.as_str()
        .is_some_and(|a| a.encode_utf16().cmp(b.encode_utf16()) == Ordering::Greater)
}

/// Um item `[rel, tamanho, modificado]` da lista: o rel como texto e os outros dois como vieram.
fn item(a: &Value) -> (String, Value, Value) {
    let pos = |i: usize| a.get(i).cloned().unwrap_or(Value::Null);
    (js::texto_ou_vazio(a.get(0)), pos(1), pos(2))
}

fn lista<'a>(p: &'a Value, campo: &str) -> &'a [Value] {
    p.get(campo)
        .and_then(Value::as_array)
        .map_or(&[], Vec::as_slice)
}

/// `pastaNoIndice`: a entrada da pasta do projeto, ou a mensagem para a tela.
fn pasta_no_indice<'a>(idx: &'a Value, pasta: &str) -> Result<&'a Value, String> {
    idx.get("pastas")
        .and_then(|p| p.get(pasta))
        .filter(|p| js::verdadeiro(Some(p)))
        .ok_or_else(|| {
            format!("A pasta \"{pasta}\" não está na última lista enviada pelo PC do trabalho.")
            // texto
        })
}

/// `arquivosDoIndice`: todos os arquivos, com a subpasta de cada um.
pub fn arquivos(idx: &Value, pasta: &str) -> Result<Value, String> {
    let p = pasta_no_indice(idx, pasta)?;
    let arquivos: Vec<Value> = lista(p, "arquivos")
        .iter()
        .map(|a| {
            let (rel, tamanho, modificado) = item(a);
            json!({ "rel": rel, "nome": nome_de(&rel), "dir": pai_de(&rel), "tamanho": tamanho, "modificado": modificado })
        })
        .collect();
    Ok(json!({ "pasta": pasta, "cortado": js::verdadeiro(p.get("cortado")), "arquivos": arquivos }))
}

/// `nivelDoIndice`: um nível, as subpastas (quantos arquivos têm dentro e quantos mudaram depois de `desde`) e
/// os arquivos, cada lista na ordem do nome.
pub fn nivel(idx: &Value, pasta: &str, rel: &str, desde: Option<&str>) -> Result<Value, String> {
    let p = pasta_no_indice(idx, pasta)?;
    let r = normalizar_rel(rel)?;
    let dirs = lista(p, "dirs");
    if !r.is_empty() && !dirs.iter().any(|d| d.as_str() == Some(r.as_str())) {
        return Err("Subpasta não encontrada.".into());
    }
    let todos: Vec<(String, Value, Value)> = lista(p, "arquivos").iter().map(item).collect();
    let mut pastas: Vec<Value> = dirs
        .iter()
        .map(|d| js::texto_ou_vazio(Some(d)))
        .filter(|d| pai_de(d) == r)
        .map(|d| {
            let de: Vec<&(String, Value, Value)> =
                todos.iter().filter(|(a, _, _)| dentro(a, &d)).collect();
            let mut modificado = Value::Null;
            for (_, _, q) in &de {
                let mais_novo = match modificado.as_str() {
                    None => true,
                    Some(m) => maior(q, m),
                };
                if js::verdadeiro(Some(q)) && mais_novo {
                    modificado = q.clone();
                }
            }
            let novos = desde.map_or(0, |ds| {
                de.iter()
                    .filter(|(_, _, q)| js::verdadeiro(Some(q)) && maior(q, ds))
                    .count()
            });
            json!({ "nome": nome_de(&d), "rel": d, "itens": de.len(), "novos": novos, "modificado": modificado })
        })
        .collect();
    let mut arquivos: Vec<Value> = todos
        .iter()
        .filter(|(a, _, _)| pai_de(a) == r)
        .map(|(a, tamanho, modificado)| {
            json!({ "nome": nome_de(a), "rel": a, "tamanho": tamanho, "modificado": modificado })
        })
        .collect();
    let ordem = |x: &Value, y: &Value| {
        js::comparar_pt_numerico(
            x["nome"].as_str().unwrap_or_default(),
            y["nome"].as_str().unwrap_or_default(),
        )
    };
    pastas.sort_by(ordem);
    arquivos.sort_by(ordem);
    Ok(json!({ "rel": r, "pastas": pastas, "arquivos": arquivos }))
}

/// `novidadesDoIndice`: quantos arquivos do projeto mudaram depois de `desde` (sem `desde`, 0).
pub fn novidades(idx: &Value, pasta: &str, desde: Option<&str>) -> Result<usize, String> {
    let p = pasta_no_indice(idx, pasta)?;
    Ok(desde.map_or(0, |ds| {
        lista(p, "arquivos")
            .iter()
            .map(item)
            .filter(|(_, _, q)| js::verdadeiro(Some(q)) && maior(q, ds))
            .count()
    }))
}

/// `linkDoIndice`: link do SharePoint de um arquivo ou subpasta (rel vazio = a pasta do projeto); arquivo do
/// Office abre no navegador (`?web=1`).
pub fn link(idx: &Value, pasta: &str, rel: &str) -> Result<Value, String> {
    let p = pasta_no_indice(idx, pasta)?;
    let link = p.get("link").filter(|l| js::verdadeiro(Some(l)));
    let Some(link) = link else {
        return Err(SEM_LINK.into());
    };
    let r = normalizar_rel(rel)?;
    if r.is_empty() {
        return Ok(link.clone());
    }
    let caminho: Vec<String> = r.split('\\').map(encode_uri_component).collect();
    let url = format!(
        // texto
        "{}/{}",
        js::texto(Some(link)).trim_end_matches('/'),
        caminho.join("/")
    );
    // /\.[^.\\]+$/
    let ext = r
        .rfind('.')
        .map(|i| &r[i..])
        .filter(|e| e.len() > 1 && !e.contains('\\'))
        .map(str::to_lowercase)
        .unwrap_or_default();
    Ok(Value::String(if OFFICE.contains(&ext.as_str()) {
        format!("{url}?web=1") // texto
    } else {
        url
    }))
}

/// `{ pc, em }` de quando e onde o índice foi coletado (o `daColeta` da rota).
pub fn com_coleta(mut corpo: Value, idx: &Value) -> Value {
    if let Value::Object(m) = &mut corpo {
        m.insert(
            "daColeta".into(),
            crate::rotas::cadastros::pastas::da_coleta(idx),
        );
    }
    corpo
}

/// A busca no conteúdo só existe no PC.
pub fn conteudo_so_no_pc() -> Value {
    let mut m = Map::new();
    for (k, v) in [
        ("achados", json!([])),
        ("montando", json!(false)),
        ("feitos", json!(0)),
        ("total", json!(0)),
        ("pulados", json!(0)),
        ("soNoPc", json!(true)),
    ] {
        m.insert(k.into(), v);
    }
    Value::Object(m)
}

#[cfg(test)]
mod testes {
    use super::*;

    fn idx() -> Value {
        json!({
            "pc": "PC-EXEMPLO",
            "coletadoEm": "2026-01-11T12:00:00.000Z",
            "pastas": {
                "0001 - A": {
                    "link": "https://exemplo.invalid/sites/p/0001/",
                    "dirs": ["Docs", "Docs\\Antigos", "Item 10", "Item 2", "Vazia"],
                    "arquivos": [
                        ["Docs\\b.pdf", 1, "2026-01-12T10:00:00.000Z"],
                        ["Docs\\A.docx", 2, "2026-01-05T10:00:00.000Z"],
                        ["Docs\\Antigos\\v.xlsx", 3, "2025-12-01T10:00:00.000Z"],
                        ["Item 10\\x.txt", 4, null],
                        ["Leia me.txt", 5, "2026-01-02T10:00:00.000Z"]
                    ],
                    "cortado": 1
                },
                "0002 - Sem": { "semLink": true, "dirs": [], "arquivos": [] }
            }
        })
    }

    #[test]
    fn rel_normalizado_e_recusado() {
        assert_eq!(normalizar_rel("/a/b\\c\\").unwrap(), "a\\b\\c");
        assert_eq!(normalizar_rel("").unwrap(), "");
        for ruim in ["..", "a/../b", "a\\.\\b", "../X", ".", "a/."] {
            assert_eq!(
                normalizar_rel(ruim).unwrap_err(),
                ARQUIVO_INVALIDO,
                "{ruim}"
            );
        }
        assert_eq!(normalizar_rel("a..b/.c").unwrap(), "a..b\\.c");
    }

    #[test]
    fn lista_inteira_e_um_nivel() {
        let i = idx();
        let a = arquivos(&i, "0001 - A").unwrap();
        assert_eq!(a["cortado"], true);
        assert_eq!(
            a["arquivos"][2],
            json!({ "rel": "Docs\\Antigos\\v.xlsx", "nome": "v.xlsx", "dir": "Docs\\Antigos", "tamanho": 3, "modificado": "2025-12-01T10:00:00.000Z" })
        );
        assert_eq!(a["arquivos"][4]["dir"], "");

        let n = nivel(&i, "0001 - A", "", Some("2026-01-03T00:00:00.000Z")).unwrap();
        let nomes: Vec<&str> = n["pastas"]
            .as_array()
            .unwrap()
            .iter()
            .map(|p| p["nome"].as_str().unwrap())
            .collect();
        assert_eq!(nomes, ["Docs", "Item 2", "Item 10", "Vazia"]);
        assert_eq!(
            n["pastas"][0],
            json!({ "nome": "Docs", "rel": "Docs", "itens": 3, "novos": 2, "modificado": "2026-01-12T10:00:00.000Z" })
        );
        // só arquivo sem data: modificado null
        assert_eq!(n["pastas"][2]["modificado"], Value::Null);
        assert_eq!(n["pastas"][2]["itens"], 1);
        assert_eq!(n["arquivos"][0]["nome"], "Leia me.txt");

        let sub = nivel(&i, "0001 - A", "Docs/", None).unwrap();
        assert_eq!(sub["rel"], "Docs");
        let nomes: Vec<&str> = sub["arquivos"]
            .as_array()
            .unwrap()
            .iter()
            .map(|p| p["nome"].as_str().unwrap())
            .collect();
        assert_eq!(nomes, ["A.docx", "b.pdf"]);
        assert_eq!(sub["pastas"][0]["novos"], 0);
        assert_eq!(
            nivel(&i, "0001 - A", "Nada", None).unwrap_err(),
            "Subpasta não encontrada."
        );
        assert_eq!(
            nivel(&i, "9 - X", "", None).unwrap_err(),
            "A pasta \"9 - X\" não está na última lista enviada pelo PC do trabalho."
        );
        assert_eq!(
            arquivos(&json!({ "pastas": null }), "0001 - A").unwrap_err(),
            "A pasta \"0001 - A\" não está na última lista enviada pelo PC do trabalho."
        );
    }

    #[test]
    fn novidades_e_links() {
        let i = idx();
        assert_eq!(
            novidades(&i, "0001 - A", Some("2026-01-03T00:00:00.000Z")).unwrap(),
            2
        );
        assert_eq!(novidades(&i, "0001 - A", None).unwrap(), 0);
        assert_eq!(
            link(&i, "0001 - A", "").unwrap(),
            "https://exemplo.invalid/sites/p/0001/"
        );
        assert_eq!(
            link(&i, "0001 - A", "Docs\\A.DOCX").unwrap(),
            "https://exemplo.invalid/sites/p/0001/Docs/A.DOCX?web=1"
        );
        assert_eq!(
            link(&i, "0001 - A", "Leia me.txt").unwrap(),
            "https://exemplo.invalid/sites/p/0001/Leia%20me.txt"
        );
        assert_eq!(
            link(&i, "0001 - A", "Docs.x\\sem").unwrap(),
            "https://exemplo.invalid/sites/p/0001/Docs.x/sem"
        );
        assert_eq!(link(&i, "0002 - Sem", "").unwrap_err(), SEM_LINK);
        assert_eq!(link(&i, "0001 - A", "..\\X").unwrap_err(), ARQUIVO_INVALIDO);
    }
}
