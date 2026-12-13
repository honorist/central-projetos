//! Cronogramas da carteira (server/cronogramas.mjs e scripts/cronograma-ler.mjs). A pasta dos .mpp fica na rede
//! interna da empresa: onde ela abre, a lista é a de agora; nos outros lugares vale a última coleta do PC do
//! trabalho (`integracoes/cronogramas/ultimo.json`).
//!
//! O resumo de um .mpp é lido pelo MPXJ (Java) no coletor do PC; este servidor não roda o MPXJ, então o resumo
//! vem sempre da coleta (o Node, sem o leitor instalado, responde igual: "não instalado" vira o aviso da rede).

use std::path::{Component, Path, PathBuf};

use axum::extract::State;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use serde_json::{json, Map, Value};

use crate::acesso::Usuario;
use crate::arquivos::Arquivos;
use crate::banco::Banco;
use crate::config_central;
use crate::erro::{bloqueando, json as responder, Erro};
use crate::js;

pub const AVISO_REDE: &str = "A pasta dos cronogramas fica na rede interna da empresa e não abre neste computador. Abra a Central no PC do trabalho e clique em Atualizar > Cronogramas para trazer a lista e o avanço.";
const SEM_LEITOR: &str =
    "Leitor de cronogramas não instalado neste PC: rode node scripts/instalar-mpxj.mjs";
const CAMPOS_RESUMO: [&str; 6] = [
    "previsto",
    "realizado",
    "desvio",
    "dataStatus",
    "curvaPrevista",
    "curvaRealizada",
];

/// `CENTRAL_CRONOGRAMAS`, senão `empresa.pastaCronogramas` da configuração; sem nenhuma, vazio.
fn pasta() -> String {
    std::env::var("CENTRAL_CRONOGRAMAS").unwrap_or_else(|_| {
        config_central::campo("empresa.pastaCronogramas")
            .ok()
            .flatten()
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string() // texto
    })
}

/// `path.resolve(base, rel)`: absoluto e sem `.`/`..`, sem olhar o disco.
pub(crate) fn resolver(base: &Path, rel: &str) -> PathBuf {
    let junto = if Path::new(rel).is_absolute() {
        PathBuf::from(rel)
    } else {
        std::path::absolute(base)
            .unwrap_or_else(|_| base.to_path_buf())
            .join(rel)
    };
    let mut limpo = PathBuf::new();
    for c in junto.components() {
        match c {
            Component::ParentDir => {
                limpo.pop();
            }
            Component::CurDir => {}
            outro => limpo.push(outro),
        }
    }
    limpo
}

/// Os nomes dos .mpp da pasta; subpastas do primeiro nível entram com o caminho (`ENCERRADOS\x.mpp`).
fn listar(pasta: &str) -> std::io::Result<Vec<String>> {
    fn andar(dir: &Path, rel: &str, out: &mut Vec<String>) -> std::io::Result<()> {
        for e in std::fs::read_dir(dir)? {
            let e = e?;
            let nome = e.file_name().to_string_lossy().into_owned();
            if e.file_type()?.is_dir() {
                if rel.is_empty() && !nome.starts_with('.') {
                    andar(&dir.join(&nome), &nome, out)?;
                }
                continue;
            }
            if nome.to_lowercase().ends_with(".mpp") && !nome.starts_with("~$") {
                out.push(if rel.is_empty() {
                    nome
                } else {
                    format!("{rel}\\{nome}") // texto
                });
            }
        }
        Ok(())
    }
    let mut out = Vec::new();
    andar(Path::new(pasta), "", &mut out)?;
    out.sort_by(|a, b| js::comparar_pt(a, b));
    Ok(out)
}

/// `{ coletadoEm, pc }` da coleta (o que faltar não entra; null fica null).
fn da_coleta(snap: &Value) -> Value {
    let mut m = Map::new();
    for k in ["coletadoEm", "pc"] {
        if let Some(v) = snap.get(k) {
            m.insert(k.into(), v.clone());
        }
    }
    Value::Object(m)
}

/// `listaComReserva`: a pasta, se abrir; senão a última coleta; sem ela, o aviso (502).
fn lista_com_reserva(arquivos: &Arquivos) -> Result<Value, Erro> {
    let pasta = pasta();
    if let Ok(lista) = listar(&pasta) {
        return Ok(json!({ "pasta": pasta, "arquivos": lista }));
    }
    let snap = arquivos.snapshot("cronogramas").unwrap_or(Value::Null);
    let lista = snap.get("arquivos");
    if !js::verdadeiro(lista) {
        return Err(Erro::novo(StatusCode::BAD_GATEWAY, AVISO_REDE));
    }
    let pasta_snap = match snap.get("pasta") {
        None | Some(Value::Null) => Value::String(pasta),
        Some(p) => p.clone(),
    };
    Ok(json!({ "pasta": pasta_snap, "arquivos": lista, "daColeta": da_coleta(&snap) }))
}

/// `lerCronograma` até onde ele vai sem o MPXJ: o caminho dentro da pasta da carteira e o arquivo existir.
fn ler_agora(pasta: &str, relativo: &Value) -> Result<Value, String> {
    let base = resolver(Path::new(pasta), "");
    let alvo = resolver(&base, &js::texto_ou_vazio(Some(relativo)));
    let dentro = alvo.to_string_lossy().to_lowercase().starts_with(&format!(
        // texto
        "{}{}",
        base.to_string_lossy().to_lowercase(),
        std::path::MAIN_SEPARATOR
    ));
    if !alvo.to_string_lossy().to_lowercase().ends_with(".mpp") || !dentro {
        return Err("Cronograma fora da pasta da carteira".into());
    }
    match std::fs::metadata(&alvo) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Err(format!(
            // texto
            "ENOENT: no such file or directory, stat '{}'",
            alvo.display()
        )),
        Err(e) => Err(e.to_string()), // texto
        Ok(_) => Err(SEM_LEITOR.into()),
    }
}

/// `resumoComReserva` com só os campos que a tela Hoje usa; a falha vira `{ erro }`.
fn resumo(pasta: &str, arquivo: &Value, snap: &Value) -> Value {
    let e = match ler_agora(pasta, arquivo) {
        Ok(r) => return r,
        Err(e) => e,
    };
    let chave = js::texto(Some(arquivo));
    let r = snap.get("resumos").and_then(|r| r.get(&chave));
    if js::verdadeiro(r) {
        let mut m = Map::new();
        for k in CAMPOS_RESUMO {
            if let Some(v) = r.and_then(|r| r.get(k)) {
                m.insert(k.into(), v.clone());
            }
        }
        return Value::Object(m);
    }
    let erro = match snap.get("erros").and_then(|x| x.get(&chave)) {
        Some(v) if !v.is_null() => js::texto(Some(v)),
        _ if e.contains("ENOENT") || e.contains("não instalado") => AVISO_REDE.into(),
        _ => e,
    };
    json!({ "erro": erro })
}

/// `resumoComReserva` do cronograma ligado a um projeto (rota `projetos/:id/cronograma`): o resumo inteiro da
/// última coleta com `daColeta`; sem ele, a mensagem que o Node responde com 502.
pub(crate) fn resumo_do_projeto(arquivos: &Arquivos, arquivo: &Value) -> Result<Value, String> {
    let e = match ler_agora(&pasta(), arquivo) {
        Ok(r) => return Ok(r),
        Err(e) => e,
    };
    let snap = arquivos.snapshot("cronogramas").unwrap_or(Value::Null);
    let chave = js::texto(Some(arquivo));
    let r = snap.get("resumos").and_then(|r| r.get(&chave));
    if js::verdadeiro(r) {
        // { ...r, daColeta }: r que não é objeto não espalha nada
        let mut m = r.and_then(Value::as_object).cloned().unwrap_or_default();
        m.insert("daColeta".into(), da_coleta(&snap));
        return Ok(Value::Object(m));
    }
    Err(match snap.get("erros").and_then(|x| x.get(&chave)) {
        Some(v) if !v.is_null() => js::texto(Some(v)),
        _ if e.contains("ENOENT") || e.contains("não instalado") => AVISO_REDE.into(),
        _ => e,
    })
}

/// Projeto com cronograma ligado que ainda conta (não arquivado, nem concluído, nem cancelado).
fn conta(p: &Value) -> bool {
    js::verdadeiro(p.get("cronograma"))
        && !js::verdadeiro(p.get("arquivado"))
        && !matches!(
            p.get("status").and_then(Value::as_str),
            Some("Concluído" | "Cancelado")
        )
}

pub async fn arquivos(State(arquivos): State<Arquivos>, _eu: Usuario) -> Response {
    match bloqueando(move || lista_com_reserva(&arquivos)).await {
        Ok(v) => responder(StatusCode::OK, &v),
        Err(e) => e.into_response(),
    }
}

pub async fn resumos(
    State(arquivos): State<Arquivos>,
    State(banco): State<Banco>,
    _eu: Usuario,
) -> Response {
    let r = bloqueando(move || {
        let projetos = banco.listar("projetos")?.registros;
        let pasta = pasta();
        let snap = arquivos.snapshot("cronogramas").unwrap_or(Value::Null);
        let mut saida = Map::new();
        for p in projetos.iter().filter(|p| conta(p)) {
            let id = js::texto(p.get("id"));
            let arquivo = p.get("cronograma").cloned().unwrap_or(Value::Null);
            saida.insert(id, resumo(&pasta, &arquivo, &snap));
        }
        Ok::<_, Erro>(Value::Object(saida))
    })
    .await;
    match r {
        Ok(v) => responder(StatusCode::OK, &v),
        Err(e) => e.into_response(),
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn lista_os_mpp_com_um_nivel_de_subpasta() {
        let t = tempfile::tempdir().unwrap();
        let p = t.path();
        for f in [
            "b.mpp",
            "A.MPP",
            "~$a.mpp",
            "x.txt",
            "SUB/c.mpp",
            "SUB/FUNDO/d.mpp",
            ".oculta/e.mpp",
        ] {
            let alvo = p.join(f);
            std::fs::create_dir_all(alvo.parent().unwrap()).unwrap();
            std::fs::write(alvo, "").unwrap();
        }
        let l = listar(&p.to_string_lossy()).unwrap();
        assert_eq!(l, ["A.MPP", "b.mpp", "SUB\\c.mpp"]);
        assert!(listar("").is_err());
    }

    #[test]
    fn caminho_fora_da_carteira_e_recusado() {
        let t = tempfile::tempdir().unwrap();
        let pasta = t.path().to_string_lossy().into_owned();
        let v = |s: &str| Value::String(s.into());
        assert_eq!(
            ler_agora(&pasta, &v("../fora.mpp")).unwrap_err(),
            "Cronograma fora da pasta da carteira"
        );
        assert_eq!(
            ler_agora(&pasta, &v("a.txt")).unwrap_err(),
            "Cronograma fora da pasta da carteira"
        );
        assert!(ler_agora(&pasta, &v("a.mpp"))
            .unwrap_err()
            .starts_with("ENOENT"));
        std::fs::write(t.path().join("a.mpp"), "").unwrap();
        assert_eq!(ler_agora(&pasta, &v("a.mpp")).unwrap_err(), SEM_LEITOR);
    }
}
