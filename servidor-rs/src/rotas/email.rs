//! E-mail completo, anexo e rascunho do Outlook (o bloco de server/rotas/integracoes.mjs e server/email.mjs):
//!
//!   GET  /api/email/<id>          o e-mail completo: só existe na Central do PC (502 com o aviso)
//!   GET  /api/email/<id>/anexo    o anexo do e-mail: idem (qualquer pedaço depois do id também)
//!   POST /api/rascunho            confere o pedido como o `rascunhoCobranca` e então 502 com o aviso
//!
//! A nuvem não vê o Outlook do PC: nada é lido, criado nem enviado. O rascunho guarda as conferências do Node, na
//! mesma ordem (todo erro é 502 `{ erro }`, o `catch` da rota): corpo que não é JSON, assunto e corpo, anexos só da
//! pasta dos reports. O front tem o botão "Outlook na web" (src/lib/outlookWeb.ts), que só abre a janela de
//! escrever do Outlook na web. Outro método segue para as coleções; 401 e 403 vêm do portão.
//!
//! O que o Node não tem: anexos que não são lista de textos dão "Anexos inválidos." (o Node quebraria no `map`).

use std::path::{Component, Path, PathBuf, MAIN_SEPARATOR};

use axum::extract::Request;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::Router;
use serde_json::Value;

use crate::acesso::Usuario;
use crate::app::Estado;
use crate::config_central;
use crate::corpo::ler_json;
use crate::erro::Erro;
use crate::js;
use crate::rotas::colecoes::despachar;

pub const OBRIGATORIOS: &str = "Assunto e corpo são obrigatórios.";
pub const EMAIL_SO_NO_PC: &str = "O email completo só abre na Central do PC. Abra pelo Outlook.";
pub const RASCUNHO_SO_NO_PC: &str =
    "O rascunho no Outlook só existe na Central do PC. Use o botão Outlook na web.";
const ANEXOS_INVALIDOS: &str = "Anexos inválidos.";
/// `rascunhoCobranca(null)`: o destructuring do parâmetro no Node.
const CORPO_NULL: &str = "Cannot destructure property 'para' of 'object null' as it is null.";

pub fn rotas() -> Router<Estado> {
    let mut r = Router::new();
    // o Node olha `a === "email" && b` e o `c` só decide entre o e-mail e o anexo
    for caminho in [
        "/api/email/{id}",
        "/api/email/{id}/",
        "/api/email/{id}/{*resto}",
    ] {
        r = r.route(caminho, get(email).fallback(despachar));
    }
    // o Node olha só o primeiro pedaço depois de /api
    for caminho in ["/api/rascunho", "/api/rascunho/", "/api/rascunho/{*resto}"] {
        r = r.route(caminho, post(rascunho).fallback(despachar));
    }
    r
}

/// O `catch (e) { responder(res, 502, { erro: e.message }) }` das rotas.
fn queda(mensagem: impl Into<String>) -> Response {
    Erro::novo(StatusCode::BAD_GATEWAY, mensagem).into_response()
}

async fn email(_eu: Usuario) -> Response {
    queda(EMAIL_SO_NO_PC)
}

async fn rascunho(_eu: Usuario, req: Request) -> Response {
    match conferir(req.into_body()).await {
        Ok(()) => queda(RASCUNHO_SO_NO_PC),
        Err(m) => queda(m),
    }
}

/// As conferências do `rascunhoCobranca`, antes do Outlook (que aqui não existe).
async fn conferir(body: axum::body::Body) -> Result<(), String> {
    let c = ler_json(body, None).await.map_err(|e| e.mensagem)?;
    if c.is_null() {
        return Err(CORPO_NULL.into());
    }
    // `{ assunto, html } = corpo`: lista, número ou texto não têm os campos
    let campo = |k: &str| c.as_object().and_then(|m| m.get(k));
    if !js::verdadeiro(campo("assunto")) || !js::verdadeiro(campo("html")) {
        return Err(OBRIGATORIOS.into());
    }
    let anexos = campo("anexos").unwrap_or(&Value::Null);
    if tem_anexos(anexos) {
        let raiz = pasta_reports()?;
        let cwd = std::env::current_dir().map_err(|e| e.to_string())?; // texto
        anexos_permitidos(anexos, &raiz, &cwd)?;
    }
    // o Node audita "rascunho-outlook" só depois do rascunho criado; aqui o rascunho nunca é criado
    Ok(())
}

/// `PASTA_REPORTS`: `CENTRAL_REPORTS_DIR`, senão a pasta do usuário mais `empresa.pastaReports`.
pub fn pasta_reports() -> Result<PathBuf, String> {
    // `??` do Node: a variável vazia também vale
    if let Some(p) = std::env::var_os("CENTRAL_REPORTS_DIR") {
        return Ok(PathBuf::from(p));
    }
    let casa = if cfg!(windows) { "USERPROFILE" } else { "HOME" };
    let casa = std::env::var(casa).unwrap_or_default();
    Ok(PathBuf::from(casa).join(config_central::texto("empresa.pastaReports")?))
}

/// `!!anexos?.length` do JS.
fn tem_anexos(v: &Value) -> bool {
    match v {
        Value::Array(l) => !l.is_empty(),
        Value::String(s) => !s.is_empty(),
        Value::Object(m) => js::verdadeiro(m.get("length")),
        _ => false,
    }
}

/// `path.resolve(base, p)` do Node: junta e resolve `.` e `..` só no texto, sem olhar o disco.
fn resolver(base: &Path, p: &Path) -> PathBuf {
    let mut saida = PathBuf::new();
    for c in base.join(p).components() {
        match c {
            Component::CurDir => {}
            Component::ParentDir => {
                saida.pop();
            }
            outro => saida.push(outro),
        }
    }
    saida
}

/// `path.basename(p)`.
fn nome(p: &Path) -> String {
    p.file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default()
}

/// O `anexosPermitidos` do Node: só anexa o PPTX que a Central gerou na pasta dos reports. `None` sem anexos;
/// cada um resolvido contra `cwd` tem de começar com a pasta dos reports mais o separador (sem diferença de
/// maiúsculas), terminar em `.pptx` e existir.
pub fn anexos_permitidos(
    anexos: &Value,
    raiz: &Path,
    cwd: &Path,
) -> Result<Option<Vec<PathBuf>>, String> {
    if !tem_anexos(anexos) {
        return Ok(None);
    }
    let Value::Array(lista) = anexos else {
        return Err(ANEXOS_INVALIDOS.into());
    };
    let raiz = resolver(cwd, raiz).to_string_lossy().to_lowercase();
    let base = format!("{raiz}{MAIN_SEPARATOR}"); // texto
    let mut saida = Vec::with_capacity(lista.len());
    for a in lista {
        let Value::String(a) = a else {
            return Err(ANEXOS_INVALIDOS.into());
        };
        let p = resolver(cwd, Path::new(a));
        let texto = p.to_string_lossy().to_lowercase();
        let n = nome(&p);
        if !texto.starts_with(&base) || !texto.ends_with(".pptx") {
            return Err(format!("Anexo fora da pasta dos reports: {n}")); // texto
        }
        if !p.exists() {
            return Err(format!("Anexo não encontrado: {n}")); // texto
        }
        saida.push(p);
    }
    Ok(Some(saida))
}

#[cfg(test)]
mod testes {
    use super::*;
    use serde_json::json;

    #[test]
    fn resolve_como_o_path_resolve() {
        let cwd = Path::new("/app");
        assert_eq!(resolver(cwd, Path::new("a.pptx")), Path::new("/app/a.pptx"));
        assert_eq!(
            resolver(cwd, Path::new("/r/./x/../b.pptx")),
            Path::new("/r/b.pptx")
        );
        assert_eq!(resolver(cwd, Path::new("../../../c")), Path::new("/c"));
        assert_eq!(resolver(cwd, Path::new("")), Path::new("/app"));
    }

    #[test]
    fn sem_anexos_e_none() {
        let raiz = Path::new("/r");
        for v in [json!(null), json!([]), json!(""), json!(0), json!({})] {
            assert_eq!(anexos_permitidos(&v, raiz, raiz), Ok(None), "{v}");
        }
    }

    #[test]
    fn raiz_relativa_e_maiusculas() {
        let t = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(t.path().join("Reports")).unwrap();
        std::fs::write(t.path().join("Reports/a.pptx"), "x").unwrap();
        // a raiz relativa resolve contra o cwd; o prefixo é comparado sem diferença de maiúsculas
        let r = anexos_permitidos(&json!(["Reports/a.pptx"]), Path::new("REPORTS"), t.path());
        assert_eq!(r, Ok(Some(vec![t.path().join("Reports/a.pptx")])));
    }
}
