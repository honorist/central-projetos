//! `central importar <pasta> [--substituir]`: carrega o formato em disco do Node (server/armazem.mjs) no SQLite.
//!   <pasta>/<colecao>/<id>.json
//!   <pasta>/_versoes/<colecao>/<id>/<versao>.json
//!   <pasta>/_lixeira/<colecao>/<id>[.<ISO com hifens>].json
//!   <pasta>/acesso/usuarios.json            { "usuarios": [ { "id": ... } ] }
//! Pastas de coleção desconhecidas e arquivos fora desse layout são ignorados. Arquivo de dados com JSON
//! inválido vai para `invalidos` e a importação segue. O usuarios.json é a exceção: se existe e não entra (JSON
//! inválido ou fora do formato), a importação falha, porque sem ele ninguém entra na Central (no Railway o
//! master não se cria pela rede). Sem o arquivo, importa sem usuários. Tudo numa transação só: se algo falhar,
//! nada entra.

use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::time::SystemTime;

use chrono::{DateTime, Utc};
use serde_json::{json, Map, Value};

use crate::banco::colecoes::{id_valido, versao_valida, COLECOES};
use crate::banco::{iso, Banco, ErroBanco, Importador};
use crate::config::Ambiente;

pub const MSG_BANCO_COM_DADOS: &str =
    "O banco já tem dados; use --substituir para importar por cima";

/// O que foi importado. `invalidos` leva caminhos relativos à pasta, com barras normais.
#[derive(Debug, Default)]
pub struct Relatorio {
    pub colecoes: Vec<(String, u64)>,
    pub versoes: u64,
    pub lixeira: u64,
    pub usuarios: u64,
    pub invalidos: Vec<String>,
    /// Arquivos e pastas dentro do layout que não puderam virar linha (nome fora do padrão); caminhos relativos.
    pub ignorados: Vec<String>,
}

impl Relatorio {
    pub fn para_json(&self) -> Value {
        let mut colecoes = Map::new();
        for (c, n) in &self.colecoes {
            colecoes.insert(c.clone(), json!(n));
        }
        json!({
            "colecoes": colecoes,
            "versoes": self.versoes,
            "lixeira": self.lixeira,
            "usuarios": self.usuarios,
            "invalidos": self.invalidos,
            "ignorados": self.ignorados,
        })
    }
}

#[derive(Debug)]
pub enum ErroImportar {
    /// Uso errado ou pedido que não dá para atender (sai com 2).
    Recusado(String),
    /// Falha do banco ou do disco (sai com 1).
    Interno(String),
}

impl From<ErroBanco> for ErroImportar {
    fn from(e: ErroBanco) -> Self {
        match e {
            ErroBanco::Interno(m) | ErroBanco::Validacao(m) => ErroImportar::Interno(m),
            outro => ErroImportar::Interno(outro.to_string()), // texto
        }
    }
}

/// Subcomando completo: lê o ambiente, abre o banco, importa e imprime o relatório.
pub fn executar(args: &[String]) -> ExitCode {
    let mut pasta: Option<&str> = None;
    let mut substituir = false;
    for a in args {
        match a.as_str() {
            "--substituir" => substituir = true,
            outro if outro.starts_with("--") => {
                eprintln!(
                    // texto
                    "opção desconhecida: {outro}. Uso: central importar <pasta> [--substituir]"
                );
                return ExitCode::from(2);
            }
            outro if pasta.is_none() => pasta = Some(outro),
            _ => {
                eprintln!("Uso: central importar <pasta> [--substituir]");
                return ExitCode::from(2);
            }
        }
    }
    let Some(pasta) = pasta else {
        eprintln!("Uso: central importar <pasta> [--substituir]");
        return ExitCode::from(2);
    };
    let amb = match Ambiente::do_processo() {
        Ok(a) => a,
        Err(e) => {
            eprintln!("{e}"); // texto
            return ExitCode::from(1);
        }
    };
    match importar_pasta(Path::new(pasta), &amb.banco, substituir) {
        Ok(r) => {
            for i in &r.invalidos {
                eprintln!("JSON inválido, ignorado: {i}"); // texto
            }
            for i in &r.ignorados {
                eprintln!("Fora do padrão, ignorado: {i}"); // texto
            }
            println!("{}", crate::json_js::texto(&r.para_json())); // texto
            ExitCode::SUCCESS
        }
        Err(ErroImportar::Recusado(m)) => {
            eprintln!("{m}"); // texto
            ExitCode::from(2)
        }
        Err(ErroImportar::Interno(m)) => {
            eprintln!("erro ao importar: {m}"); // texto
            ExitCode::from(1)
        }
    }
}

pub fn importar_pasta(
    pasta: &Path,
    banco: &Path,
    substituir: bool,
) -> Result<Relatorio, ErroImportar> {
    if !pasta.is_dir() {
        return Err(ErroImportar::Recusado(format!(
            // texto
            "A pasta de dados não existe: {}",
            pasta.display()
        )));
    }
    let banco = Banco::abrir(banco)?;
    // qualquer erro dentro da transação a desfaz: a recusa vira Validacao e o resto Interno
    banco
        .importar(|imp| {
            if imp.tem_dados()? {
                if !substituir {
                    return Err(ErroBanco::Validacao(MSG_BANCO_COM_DADOS.into()));
                }
                imp.limpar()?;
            }
            ler_e_gravar(pasta, imp).map_err(|e| match e {
                ErroImportar::Recusado(m) => ErroBanco::Validacao(m),
                ErroImportar::Interno(m) => ErroBanco::Interno(m),
            })
        })
        .map_err(|e| match e {
            ErroBanco::Validacao(m) => ErroImportar::Recusado(m),
            outro => ErroImportar::from(outro),
        })
}

fn ler_e_gravar(pasta: &Path, imp: &Importador<'_>) -> Result<Relatorio, ErroImportar> {
    let mut r = Relatorio::default();
    for colecao in COLECOES {
        let mut n = 0;
        for (nome, caminho) in arquivos(&pasta.join(colecao))? {
            let id = nome.strip_suffix(".json").unwrap_or("");
            if !id_valido(id) {
                r.ignorados.push(relativo(pasta, &caminho));
                continue;
            }
            if let Some(doc) = ler_json(pasta, &caminho, &mut r.invalidos) {
                imp.registro(colecao, id, &doc)?;
                n += 1;
            }
        }
        if n > 0 {
            r.colecoes.push((colecao.to_string(), n)); // texto
        }
    }
    for colecao in COLECOES {
        let base = pasta.join("_versoes").join(colecao);
        for (_, solto) in arquivos(&base)? {
            r.ignorados.push(relativo(pasta, &solto));
        }
        for (id, dir) in subpastas(&base)? {
            if !id_valido(&id) {
                r.ignorados.push(relativo(pasta, &dir));
                continue;
            }
            for (nome, caminho) in arquivos(&dir)? {
                let versao = nome.strip_suffix(".json").unwrap_or("");
                if !versao_valida(versao) {
                    r.ignorados.push(relativo(pasta, &caminho));
                    continue;
                }
                let Some(doc) = ler_json(pasta, &caminho, &mut r.invalidos) else {
                    continue;
                };
                let (tamanho, mtime) = estatistica(&caminho)?;
                imp.versao(colecao, &id, versao, &doc, tamanho, &mtime)?;
                r.versoes += 1;
            }
        }
    }
    for colecao in COLECOES {
        for (nome, caminho) in arquivos(&pasta.join("_lixeira").join(colecao))? {
            let Some((id, data)) = nome_da_lixeira(&nome) else {
                r.ignorados.push(relativo(pasta, &caminho));
                continue;
            };
            let Some(doc) = ler_json(pasta, &caminho, &mut r.invalidos) else {
                continue;
            };
            let removido = match data {
                Some(d) => d,
                None => estatistica(&caminho)?.1,
            };
            imp.lixeira(colecao, &nome, &id, &doc, &removido)?;
            r.lixeira += 1;
        }
    }
    let arquivo = pasta.join("acesso").join("usuarios.json");
    if arquivo.is_file() {
        r.usuarios = importar_usuarios(&arquivo, imp)?;
    }
    r.invalidos.sort();
    r.ignorados.sort();
    Ok(r)
}

/// Grava os usuários de acesso/usuarios.json (`{"usuarios": [{"id": ...}, ...]}`) e devolve quantas linhas
/// entraram. Arquivo ilegível, JSON inválido, sem a lista ou com usuário sem id: recusa (a transação desfaz tudo).
fn importar_usuarios(arquivo: &Path, imp: &Importador<'_>) -> Result<u64, ErroImportar> {
    let recusa = |motivo: &str| {
        ErroImportar::Recusado(format!( // texto
            "acesso/usuarios.json não pôde ser importado ({motivo}); sem ele ninguém entra na Central. \
             Corrija o arquivo (ou tire-o da pasta para importar sem usuários) e rode de novo."
        ))
    };
    let bytes = fs::read(arquivo).map_err(|e| recusa(&format!("não deu para ler: {e}")))?; // texto
    let bytes = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(&bytes);
    let doc: Value =
        serde_json::from_slice(bytes).map_err(|e| recusa(&format!("JSON inválido: {e}")))?; // texto
    let lista = doc
        .get("usuarios")
        .and_then(Value::as_array)
        .ok_or_else(|| recusa("falta a lista \"usuarios\""))?;
    let mut vistos = HashSet::new();
    for (i, u) in lista.iter().enumerate() {
        let id = u
            .get("id")
            .and_then(Value::as_str)
            .ok_or_else(|| recusa(&format!("o usuário {} não tem id", i + 1)))?; // texto
        imp.usuario(id, u)?;
        vistos.insert(id);
    }
    // id repetido vira uma linha só (a última): a contagem é de linhas gravadas
    Ok(vistos.len() as u64)
}

/// `<id>.json` ou `<id>.<AAAA-MM-DD>T<HH>-<MM>-<SS>-<mmm>Z.json`: devolve o id e, se houver, o instante ISO.
fn nome_da_lixeira(nome: &str) -> Option<(String, Option<String>)> {
    let miolo = nome.strip_suffix(".json")?;
    let (id, data) = match miolo.split_once('.') {
        None => (miolo, None),
        Some((id, d)) => (id, Some(d)),
    };
    if !id_valido(id) {
        return None;
    }
    let Some(d) = data else {
        return Some((id.to_string(), None)); // texto
    };
    // 2026-02-03T04-05-06-789Z
    let b = d.as_bytes();
    let formato_ok = b.len() == 24
        && b[23] == b'Z'
        && b[10] == b'T'
        && [4, 7, 13, 16, 19].iter().all(|&i| b[i] == b'-')
        && b.iter()
            .enumerate()
            .all(|(i, c)| [4, 7, 10, 13, 16, 19, 23].contains(&i) || c.is_ascii_digit());
    if !formato_ok {
        return None;
    }
    let iso = format!("{}:{}:{}.{}Z", &d[..13], &d[14..16], &d[17..19], &d[20..23]); // texto
    Some((id.to_string(), Some(iso))) // texto
}

/// Entradas da pasta, em ordem de nome, separadas por tipo. Pasta que não existe é pasta vazia; qualquer
/// outra falha de leitura aborta (e desfaz) a importação em vez de sumir com arquivos.
fn entradas(dir: &Path, pastas: bool) -> Result<Vec<(String, PathBuf)>, ErroImportar> {
    let lista = match fs::read_dir(dir) {
        Ok(l) => l,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(ErroImportar::Interno(format!("{}: {e}", dir.display()))), // texto
    };
    let mut v = Vec::new();
    for e in lista {
        let e = e.map_err(|e| ErroImportar::Interno(format!("{}: {e}", dir.display())))?; // texto
        if e.path().is_dir() == pastas {
            v.push((e.file_name().to_string_lossy().into_owned(), e.path()));
        }
    }
    v.sort();
    Ok(v)
}

fn arquivos(dir: &Path) -> Result<Vec<(String, PathBuf)>, ErroImportar> {
    entradas(dir, false)
}

fn subpastas(dir: &Path) -> Result<Vec<(String, PathBuf)>, ErroImportar> {
    entradas(dir, true)
}

/// Caminho relativo à pasta importada, com barras normais.
fn relativo(raiz: &Path, caminho: &Path) -> String {
    caminho
        .strip_prefix(raiz)
        .unwrap_or(caminho)
        .components()
        .map(|c| c.as_os_str().to_string_lossy().into_owned())
        .collect::<Vec<_>>()
        .join("/")
}

/// Lê e interpreta o arquivo; se não der, anota o caminho relativo em `invalidos` e devolve `None`.
fn ler_json(raiz: &Path, caminho: &Path, invalidos: &mut Vec<String>) -> Option<Value> {
    let doc = fs::read(caminho).ok().and_then(|b| {
        let b = b.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(&b);
        serde_json::from_slice::<Value>(b).ok()
    });
    if doc.is_none() {
        invalidos.push(relativo(raiz, caminho));
    }
    doc
}

/// Bytes do arquivo e a data de modificação em ISO.
fn estatistica(caminho: &Path) -> Result<(u64, String), ErroImportar> {
    let m = fs::metadata(caminho)
        .map_err(|e| ErroImportar::Interno(format!("{}: {e}", caminho.display())))?; // texto
    let t = m.modified().unwrap_or(SystemTime::UNIX_EPOCH);
    Ok((m.len(), iso(DateTime::<Utc>::from(t))))
}
