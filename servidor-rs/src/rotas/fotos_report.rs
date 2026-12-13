//! Fotos do report mensal de cada projeto (server/reports-fotos.mjs e o bloco das fotos de
//! server/rotas/reports-apps.mjs): `dados/reports-fotos/<reportId>/<nome>`. A tela manda a foto em base64 dentro
//! de um JSON; só jpg e png, até 8 MB, nome limpo (sem pasta no meio).
//!
//!   POST   /api/reports/fotos/<id>         salva a foto (`{ nome, base64 }`) e responde 201 `{ nome }`
//!   GET    /api/reports/fotos/<id>/<nome>  a foto, inline
//!   DELETE /api/reports/fotos/<id>/<nome>  apaga a foto (ausente também é 204)
//!
//! Como no Node, todo erro dentro da rota é 400 com a mensagem e o arquivo ausente é 404; o método ou a forma que
//! a rota não atende segue para o roteador das coleções (`reports` é coleção).

use std::io::{self, Write};

use axum::body::Body;
use axum::extract::{Request, State};
use axum::http::{Method, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::any;
use axum::Router;
use serde_json::{json, Value};
use unicode_normalization::UnicodeNormalization;

use crate::acesso::Usuario;
use crate::app::Estado;
use crate::arquivos::Arquivos;
use crate::corpo::{falha as falha_do_corpo, ler_json};
use crate::erro::{bloqueando, json as responder, Erro};
use crate::js;
use crate::relatorios::enviar_arquivo;
use crate::rotas::colecoes::{despachar, pedacos_do_caminho};

/// Tamanho máximo da foto já decodificada (o `LIMITE` do Node).
pub const LIMITE_FOTO: usize = 8 * 1024 * 1024;
/// Teto do corpo lido, conferido durante a leitura: a foto de 8 MB em base64 (11.184.812 bytes) com folga para o
/// nome e para quebras de linha no base64 (o Node as ignora). O Node não tem teto; passou dele, 413.
const LIMITE_CORPO: usize = 16 * 1024 * 1024;
const PASTA: &str = "reports-fotos";

const PRECISA_JPG_PNG: &str = "A foto precisa ser JPG ou PNG";
const FOTO_VAZIA: &str = "Foto vazia";
const FOTO_GRANDE: &str = "Foto maior que 8 MB";
const REPORT_INVALIDO: &str = "Report inválido";
const FOTO_INVALIDA: &str = "Foto inválida";
const FOTO_AUSENTE: &str = "Foto não encontrada";
const CORPO_NULO: &str = "Cannot destructure property 'nome' of 'object null' as it is null.";

pub fn rotas() -> Router<Estado> {
    Router::new()
        .route("/api/reports/fotos/{id}", any(atender))
        .route("/api/reports/fotos/{id}/", any(atender))
        .route("/api/reports/fotos/{id}/{*resto}", any(atender))
}

// ------------------------------------------------------------------ path.posix do Node

/// `path.posix.basename(p)`: o último pedaço, sem as barras do fim.
fn basename(p: &str) -> &str {
    let sem_barras = p.trim_end_matches('/');
    match sem_barras.rfind('/') {
        Some(i) => &sem_barras[i + 1..],
        None => sem_barras,
    }
}

/// `path.posix.extname(p)`: do último ponto do último pedaço até o fim; vazio se não há ponto, se o último ponto é
/// o primeiro caractere (`.png`) ou se o pedaço é `..`.
fn extname(p: &str) -> &str {
    let nome = basename(p);
    match nome.rfind('.') {
        Some(ponto) if ponto > 0 && nome != ".." => &nome[ponto..],
        _ => "",
    }
}

/// O `TIPO` do Node pela extensão já em minúsculas.
fn tipo_da_extensao(ext: &str) -> Option<&'static str> {
    match ext {
        ".jpg" | ".jpeg" => Some("image/jpeg"),
        ".png" => Some("image/png"),
        _ => None,
    }
}

/// `TIPO[path.extname(nome).toLowerCase()]`.
pub fn tipo_foto(nome: &str) -> Option<&'static str> {
    tipo_da_extensao(&extname(nome).to_lowercase())
}

/// `nomeFoto`: nome seguro e único na pasta, só letras, números, `-` e `_`, extensão jpg ou png.
pub fn nome_foto(original: &str, existentes: &[String]) -> Result<String, &'static str> {
    let ext_original = extname(original);
    let ext = ext_original.to_lowercase();
    if tipo_da_extensao(&ext).is_none() {
        return Err(PRECISA_JPG_PNG);
    }
    // basename(original, extname(original)): a extensão é sufixo do último pedaço e há algo antes dela
    let pedaco = basename(original);
    let sem_ext = &pedaco[..pedaco.len() - ext_original.len()];
    let mut base = String::new();
    let mut trocando = false;
    for c in sem_ext
        .nfd()
        .filter(|c| !('\u{300}'..='\u{36f}').contains(c))
    {
        if c.is_ascii_alphanumeric() || c == '_' || c == '-' {
            base.push(c);
            trocando = false;
        } else if !trocando {
            base.push('_');
            trocando = true;
        }
    }
    // só ASCII sobrou: 60 bytes são as 60 unidades do slice do JS
    base.truncate(60);
    if base.is_empty() {
        base.push_str("foto");
    }
    let ext = if ext == ".jpeg" { ".jpg" } else { ext.as_str() };
    let mut nome = format!("{base}{ext}"); // texto
    let mut i = 2;
    while existentes.contains(&nome) {
        nome = format!("{base}_{i}{ext}"); // texto
        i += 1;
    }
    Ok(nome)
}

/// `/^r_[a-z0-9]+$/`
fn id_valido(id: &str) -> bool {
    id.strip_prefix("r_")
        .is_some_and(|r| !r.is_empty() && r.bytes().all(|b| matches!(b, b'a'..=b'z' | b'0'..=b'9')))
}

// ------------------------------------------------------------------ rota

fn recusa(mensagem: impl Into<String>) -> Response {
    Erro::novo(StatusCode::BAD_REQUEST, mensagem).into_response()
}

async fn atender(State(estado): State<Estado>, eu: Usuario, req: Request) -> Response {
    let Some(p) = pedacos_do_caminho(req.uri().path()) else {
        return recusa("Endereço inválido");
    };
    let id = p.get(4).cloned().unwrap_or_default();
    // o `split("/")[5]` do Node: ausente e vazio são o mesmo `!nome`
    let nome = p.get(5).cloned().unwrap_or_default();
    let arquivos = Arquivos::novo(estado.dados.clone());
    let m = req.method().clone();
    if m == Method::POST && nome.is_empty() {
        salvar(arquivos, id, req.into_body()).await
    } else if m == Method::GET && !nome.is_empty() {
        ler(arquivos, &id, &nome).await
    } else if m == Method::DELETE && !nome.is_empty() {
        apagar(arquivos, id, nome).await
    } else {
        despachar(
            State(estado.banco.clone()),
            State(estado.auditoria.clone()),
            eu,
            req,
        )
        .await
    }
}

/// `salvar(reportId, { nome, base64 })` na ordem do Node: corpo, foto vazia, tamanho, id, extensão.
async fn salvar(arquivos: Arquivos, id: String, body: Body) -> Response {
    let corpo = match ler_json(body, Some(LIMITE_CORPO)).await {
        Ok(c) => c,
        Err(e) if e.status == StatusCode::PAYLOAD_TOO_LARGE => return falha_do_corpo(e),
        Err(e) => return recusa(e.mensagem),
    };
    if corpo.is_null() {
        return recusa(CORPO_NULO);
    }
    let original = js::texto_ou_vazio(corpo.get("nome"));
    let base64 = js::texto_ou_vazio(corpo.get("base64"));
    drop(corpo);
    let r = bloqueando(move || -> Result<Value, Erro> {
        let dados = js::base64_do_node(&base64);
        drop(base64);
        if dados.is_empty() {
            return Err(Erro::novo(StatusCode::BAD_REQUEST, FOTO_VAZIA));
        }
        if dados.len() > LIMITE_FOTO {
            return Err(Erro::novo(StatusCode::BAD_REQUEST, FOTO_GRANDE));
        }
        if !id_valido(&id) {
            return Err(Erro::novo(StatusCode::BAD_REQUEST, REPORT_INVALIDO));
        }
        let rel = format!("{PASTA}/{id}"); // texto
        let pasta = arquivos.caminho(&rel).map_err(erro_de_disco)?;
        arquivos
            .com_trava(&rel, || -> Result<Value, Erro> {
                std::fs::create_dir_all(&pasta).map_err(erro_de_disco)?;
                let existentes: Vec<String> = std::fs::read_dir(&pasta)
                    .map(|l| {
                        l.filter_map(Result::ok)
                            .map(|e| e.file_name().to_string_lossy().into_owned())
                            .collect()
                    })
                    .unwrap_or_default();
                let final_ = nome_foto(&original, &existentes)
                    .map_err(|m| Erro::novo(StatusCode::BAD_REQUEST, m))?;
                let mut f = std::fs::OpenOptions::new()
                    .write(true)
                    .create_new(true)
                    .open(pasta.join(&final_))
                    .map_err(erro_de_disco)?;
                f.write_all(&dados).map_err(erro_de_disco)?;
                Ok(json!({ "nome": final_ }))
            })
            .map_err(erro_de_disco)?
    })
    .await;
    match r {
        Ok(v) => responder(StatusCode::CREATED, &v),
        Err(e) => e.into_response(),
    }
}

/// O catch da rota: `ENOENT` é 404 "Foto não encontrada", o resto 400 com a mensagem.
fn erro_de_disco(e: io::Error) -> Erro {
    if e.kind() == io::ErrorKind::NotFound {
        Erro::novo(StatusCode::NOT_FOUND, FOTO_AUSENTE)
    } else {
        Erro::novo(StatusCode::BAD_REQUEST, e.to_string()) // texto
    }
}

/// `caminho(reportId, nome)` do Node e a conferência da pasta de dados: nome que não é de foto ou tem pasta no
/// meio é "Foto inválida" antes do id; depois o id; por fim o caminho que a pasta de dados recusa (barra
/// invertida, `:`, NUL), também "Foto inválida".
fn caminho_da_foto(arquivos: &Arquivos, id: &str, nome: &str) -> Result<std::path::PathBuf, Erro> {
    if tipo_foto(nome).is_none() || basename(nome) != nome {
        return Err(Erro::novo(StatusCode::BAD_REQUEST, FOTO_INVALIDA));
    }
    if !id_valido(id) {
        return Err(Erro::novo(StatusCode::BAD_REQUEST, REPORT_INVALIDO));
    }
    let rel = format!("{PASTA}/{id}/{nome}"); // texto
    arquivos
        .caminho(&rel)
        .map_err(|_| Erro::novo(StatusCode::BAD_REQUEST, FOTO_INVALIDA))
}

async fn ler(arquivos: Arquivos, id: &str, nome: &str) -> Response {
    let arquivo = match caminho_da_foto(&arquivos, id, nome) {
        Ok(a) => a,
        Err(e) => return e.into_response(),
    };
    let tipo = tipo_foto(nome).unwrap_or_default();
    match enviar_arquivo(&arquivo, tipo, true, false).await {
        Ok(r) => r,
        Err(e) => erro_de_disco(e).into_response(),
    }
}

/// `remover`: `fs.rm(c, { force: true })`, ausente não é erro.
async fn apagar(arquivos: Arquivos, id: String, nome: String) -> Response {
    let r = bloqueando(move || -> Result<(), Erro> {
        let arquivo = caminho_da_foto(&arquivos, &id, &nome)?;
        let rel = format!("{PASTA}/{id}"); // texto
        arquivos
            .com_trava(&rel, || match std::fs::remove_file(&arquivo) {
                Err(e) if e.kind() != io::ErrorKind::NotFound => Err(erro_de_disco(e)),
                _ => Ok(()),
            })
            .map_err(erro_de_disco)?
    })
    .await;
    match r {
        Ok(()) => responder(StatusCode::NO_CONTENT, &Value::Null),
        Err(e) => e.into_response(),
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    fn nome(original: &str, existentes: &[&str]) -> Result<String, &'static str> {
        let e: Vec<String> = existentes.iter().map(|s| s.to_string()).collect(); // texto
        nome_foto(original, &e)
    }

    #[test]
    fn nome_foto_como_o_node_no_linux() {
        assert_eq!(nome("Foto Ã.jpeg", &[]), Ok("Foto_A.jpg".into()));
        assert_eq!(nome("a.PNG", &[]), Ok("a.png".into()));
        assert_eq!(nome("dir/x.png", &[]), Ok("x.png".into()));
        assert_eq!(nome("a\\b.png", &[]), Ok("a_b.png".into()));
        assert_eq!(nome("..png", &[]), Ok("_.png".into()));
        assert_eq!(nome("😀.png", &[]), Ok("_.png".into()));
        assert_eq!(nome("ç-ã_b.jpg", &[]), Ok("c-a_b.jpg".into()));
        let longo = format!("{}.png", "x".repeat(70)); // texto
        assert_eq!(nome(&longo, &[]), Ok(format!("{}.png", "x".repeat(60)))); // texto
        for ruim in [".png", "a.gif", "foto.", "", "..", "a.png.txt"] {
            assert_eq!(nome(ruim, &[]), Err(PRECISA_JPG_PNG), "{ruim:?}");
        }
        assert_eq!(nome("a.png", &["a.png", "a_2.png"]), Ok("a_3.png".into()));
        assert_eq!(nome("a.png/", &[]), Ok("a.png".into()));
        assert_eq!(nome("x.y.JPG", &[]), Ok("x_y.jpg".into()));
    }

    #[test]
    fn extname_e_basename_do_posix() {
        for (p, ext) in [
            ("a.png", ".png"),
            (".png", ""),
            ("..png", ".png"),
            ("..", ""),
            ("...", "."),
            ("foto.", "."),
            ("a/.png", ""),
            ("a.b/c", ""),
            ("a.png/", ".png"),
        ] {
            assert_eq!(extname(p), ext, "{p:?}");
        }
        assert_eq!(basename("a/b.png"), "b.png");
        assert_eq!(basename("a\\b.png"), "a\\b.png");
        assert_eq!(basename("/etc/x.png"), "x.png");
        assert_eq!(tipo_foto("A.JPEG"), Some("image/jpeg"));
        assert_eq!(tipo_foto("a.txt"), None);
    }

    #[test]
    fn id_do_report() {
        assert!(id_valido("r_teste1"));
        for ruim in ["xx", "r_", "r_A", "r_a\n", "r_a-b", "s_a"] {
            assert!(!id_valido(ruim), "{ruim:?}");
        }
    }
}
