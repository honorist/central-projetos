//! APPs e anexos da Gestão FEL (server/rotas/reports-apps.mjs e o `/fel-anexos/` de server/server.mjs):
//!   GET    /api/apps/<id>/xlsx[?formato=oficial|pasta]   Excel da APP (gerarAppXlsx, pelo ajudante app-xlsx)
//!   POST   /api/apps/<id>/anexo                           envia a evidência ({ nome, base64 })
//!   GET    /api/apps/<id>/anexo/<nome>                    a evidência
//!   DELETE /api/apps/<id>/anexo/<nome>                    manda a evidência para a lixeira
//!   GET    /api/gestaofel/<id>/anexos                     lista dos anexos do estudo
//!   POST   /api/gestaofel/<id>/anexo                      envia um anexo do estudo
//!   DELETE /api/gestaofel/<id>/anexo/<nome>               manda o anexo para a lixeira
//!   GET    /fel-anexos/<id>/<nome>                        o anexo do estudo aberto no navegador
//!
//! `/api/apps/ia/*` (etapa 7) fica antes, nas rotas da IA. O que não é destas rotas segue para as coleções
//! genéricas, como no Node. Os anexos ficam em `<CENTRAL_DADOS>/apps-anexos/<id>/` e `gestaofel-anexos/<id>/`
//! ([`anexos::APPS`] e [`anexos::FEL`]). Só PDF e imagem abrem no navegador; o resto (HTML inclusive, com o tipo da
//! tabela do Node) sai como download, sempre com `nosniff`.

use std::path::PathBuf;
use std::time::Duration;

use axum::body::Body;
use axum::extract::{Request, State};
use axum::http::{header, HeaderValue, Method, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::any;
use axum::Router;
use serde_json::{json, Value};

use crate::acesso::Usuario;
use crate::ajudante;
use crate::app::Estado;
use crate::arquivos::Arquivos;
use crate::auditoria::{self, campo, detalhe};
use crate::banco::Banco;
use crate::corpo::ler_json;
use crate::erro::{bloqueando, json as responder, Erro};
use crate::estatico;
use crate::js;
use crate::orientacoes::anexos::{self, encode_uri_component, FalhaRemover, Pasta, APPS, FEL};
use crate::rotas::colecoes::{despachar, pedacos_do_caminho};
use crate::rotas::projetos::parametro;

/// Corpo do anexo: 25 MB em base64 (4/3) com folga para o JSON; a validação de 25 MB é a do Node, depois.
const LIMITE_ANEXO: usize = 34 * 1024 * 1024;
const XLSX: &str = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
/// Montar o Excel da APP: segundos.
const PRAZO_XLSX: Duration = Duration::from_secs(60);
/// A pasta temporária que o ajudante app-xlsx cria (o Rust lê e apaga).
const PREFIXO_TEMP: &str = "central-app-xlsx-";
const APP_NAO_ENCONTRADA: &str = "APP não encontrada";
const ANEXO_NAO_ENCONTRADO: &str = "Anexo não encontrado";
const METODO: &str = "Método não suportado";
/// Abrem no navegador; o resto baixa.
const EXT_INLINE: [&str; 4] = [".pdf", ".png", ".jpg", ".jpeg"];

pub fn rotas() -> Router<Estado> {
    Router::new()
        .route("/api/apps/{b}/{*resto}", any(apps))
        .route("/api/gestaofel/{b}/{*resto}", any(gestaofel))
        .route("/fel-anexos/{id}/{nome}", any(fel_anexo))
}

fn pedaco(p: &[String], i: usize) -> &str {
    p.get(i).map(String::as_str).unwrap_or("")
}

fn recusa(status: StatusCode, mensagem: impl Into<String>) -> Response {
    Erro::novo(status, mensagem).into_response()
}

async fn para_colecoes(estado: Estado, eu: Usuario, req: Request) -> Response {
    despachar(
        State(estado.banco.clone()),
        State(estado.auditoria.clone()),
        eu,
        req,
    )
    .await
}

fn pedacos(req: &Request) -> Result<Vec<String>, Response> {
    pedacos_do_caminho(req.uri().path())
        .ok_or_else(|| recusa(StatusCode::BAD_REQUEST, "Endereço inválido"))
}

async fn apps(State(estado): State<Estado>, eu: Usuario, req: Request) -> Response {
    let p = match pedacos(&req) {
        Ok(p) => p,
        Err(r) => return r,
    };
    let (b, c, nome) = (
        pedaco(&p, 3).to_string(), // texto
        pedaco(&p, 4),
        pedaco(&p, 5).to_string(), // texto
    );
    if c == "xlsx" && req.method() == Method::GET {
        let consulta = req.uri().query().unwrap_or("");
        let formato = parametro(consulta, "formato").unwrap_or_else(|| "oficial".into());
        return xlsx(&estado, &eu, b, formato).await;
    }
    if c != "anexo" {
        return para_colecoes(estado, eu, req).await;
    }
    let arquivos = Arquivos::novo(estado.dados.clone());
    let m = req.method().clone();
    if m == Method::POST && nome.is_empty() {
        match obter(&estado.banco, "apps", b.clone()).await {
            Ok(Some(_)) => {}
            Ok(None) => return recusa(StatusCode::NOT_FOUND, APP_NAO_ENCONTRADA),
            Err(e) => return recusa(StatusCode::BAD_REQUEST, e.mensagem),
        }
        return enviar(&estado, &eu, &APPS, b, req.into_body()).await;
    }
    if m == Method::GET && !nome.is_empty() {
        let arq = match anexos::caminho(&arquivos, &APPS, &b, &nome) {
            Ok(a) => a,
            Err(m) => return recusa(StatusCode::BAD_REQUEST, m),
        };
        return match tokio::fs::read(&arq).await {
            Ok(conteudo) => resposta_anexo(&nome, conteudo),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                recusa(StatusCode::NOT_FOUND, ANEXO_NAO_ENCONTRADO)
            }
            Err(e) => recusa(StatusCode::BAD_REQUEST, e.to_string()), // texto
        };
    }
    if m == Method::DELETE && !nome.is_empty() {
        return remover(&estado, &eu, &APPS, b, nome).await;
    }
    recusa(StatusCode::METHOD_NOT_ALLOWED, METODO)
}

async fn gestaofel(State(estado): State<Estado>, eu: Usuario, req: Request) -> Response {
    let p = match pedacos(&req) {
        Ok(p) => p,
        Err(r) => return r,
    };
    let (b, c, nome) = (
        pedaco(&p, 3).to_string(), // texto
        pedaco(&p, 4),
        pedaco(&p, 5).to_string(), // texto
    );
    if c != "anexos" && c != "anexo" {
        return para_colecoes(estado, eu, req).await;
    }
    let m = req.method().clone();
    if c == "anexos" && m == Method::GET {
        let arquivos = Arquivos::novo(estado.dados.clone());
        let r = bloqueando(move || Ok::<_, Erro>(anexos::listar(&arquivos, &FEL, &b))).await;
        return match r {
            Ok(Ok(l)) => responder(StatusCode::OK, &Value::Array(l)),
            Ok(Err(m)) => recusa(StatusCode::BAD_REQUEST, m),
            Err(e) => recusa(StatusCode::BAD_REQUEST, e.mensagem),
        };
    }
    // o Node não olha o nome no POST: "anexo/<qualquer>" também envia
    if c == "anexo" && m == Method::POST {
        return enviar(&estado, &eu, &FEL, b, req.into_body()).await;
    }
    if c == "anexo" && m == Method::DELETE && !nome.is_empty() {
        return remover(&estado, &eu, &FEL, b, nome).await;
    }
    recusa(StatusCode::METHOD_NOT_ALLOWED, METODO)
}

/// `/fel-anexos/<id>/<nome>` (só GET; o resto cai no front, como no Node): toda falha é o mesmo 404.
async fn fel_anexo(State(estado): State<Estado>, req: Request) -> Response {
    if req.method() != Method::GET {
        return estatico::atender(State(estado), req).await;
    }
    let nao = || recusa(StatusCode::NOT_FOUND, ANEXO_NAO_ENCONTRADO);
    let Some(p) = pedacos_do_caminho(req.uri().path()) else {
        return nao();
    };
    let (id, nome) = (pedaco(&p, 2), pedaco(&p, 3));
    let arquivos = Arquivos::novo(estado.dados.clone());
    let Ok(arq) = anexos::caminho(&arquivos, &FEL, id, nome) else {
        return nao();
    };
    match tokio::fs::read(&arq).await {
        Ok(conteudo) => resposta_anexo(nome, conteudo),
        Err(_) => nao(),
    }
}

/// O 200 do anexo da APP e da FEL: o tipo da tabela `TIPOS` do Node pela extensão, PDF e imagem inline e o resto
/// como download, `no-store` e `nosniff`. `nome` já passou por [`anexos::caminho`].
fn resposta_anexo(nome: &str, conteudo: Vec<u8>) -> Response {
    let ext = anexos::extensao(nome).to_lowercase();
    let modo = if EXT_INLINE.contains(&ext.as_str()) {
        "inline"
    } else {
        "attachment"
    };
    let disposicao = format!("{modo}; filename*=UTF-8''{}", encode_uri_component(nome)); // texto
    let mut r = Response::new(Body::from(conteudo));
    let h = r.headers_mut();
    h.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static(estatico::tipo(&ext)),
    );
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    h.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    // o encodeURIComponent só deixa ASCII visível: o valor sempre vale como cabeçalho
    if let Ok(v) = HeaderValue::from_str(&disposicao) {
        h.insert(header::CONTENT_DISPOSITION, v);
    }
    r
}

async fn obter(banco: &Banco, colecao: &'static str, id: String) -> Result<Option<Value>, Erro> {
    let banco = banco.clone();
    bloqueando(move || banco.obter(colecao, &id)).await
}

/// As ações da auditoria e o nome do id nelas: APP (`anexo-app`, `app`) e FEL (`anexo-gestaofel`, `estudo`).
fn acoes(p: &Pasta) -> (&'static str, &'static str, &'static str) {
    if std::ptr::eq(p, &*APPS) {
        ("anexo-app", "anexo-app-removido", "app")
    } else {
        ("anexo-gestaofel", "anexo-gestaofel-removido", "estudo")
    }
}

/// POST do anexo: dentro do `try` da rota, todo erro vira 400 com a mensagem (corpo grande demais e JSON inválido
/// também).
async fn enviar(
    estado: &Estado,
    eu: &Usuario,
    p: &'static Pasta,
    id: String,
    corpo: Body,
) -> Response {
    let corpo = match ler_json(corpo, Some(LIMITE_ANEXO)).await {
        Ok(v) => v,
        Err(e) => return recusa(StatusCode::BAD_REQUEST, e.mensagem),
    };
    if corpo.is_null() {
        return recusa(
            StatusCode::BAD_REQUEST,
            "Cannot destructure property 'nome' of '(intermediate value)' as it is null.",
        );
    }
    let original = js::texto_ou_vazio(corpo.get("nome"));
    let base64 = js::texto_ou_vazio(corpo.get("base64"));
    let arquivos = Arquivos::novo(estado.dados.clone());
    let id2 = id.clone();
    let r =
        bloqueando(move || Ok::<_, Erro>(anexos::salvar(&arquivos, p, &id2, &original, &base64)))
            .await;
    match r {
        Ok(Ok(nome)) => {
            let (acao, _, chave) = acoes(p);
            let d = detalhe([
                (chave, Some(Value::String(id))),
                ("arquivo", Some(Value::String(nome.clone()))),
            ]);
            estado
                .auditoria
                .registrar(acao, d, auditoria::por(eu))
                .await;
            responder(StatusCode::CREATED, &json!({ "nome": nome }))
        }
        Ok(Err(m)) => recusa(StatusCode::BAD_REQUEST, m),
        Err(e) => recusa(StatusCode::BAD_REQUEST, e.mensagem),
    }
}

/// DELETE do anexo: arquivo que não existe é 404 na APP e 400 com a mensagem do sistema na FEL (o `catch` de cada
/// rota do Node).
async fn remover(
    estado: &Estado,
    eu: &Usuario,
    p: &'static Pasta,
    id: String,
    nome: String,
) -> Response {
    let agora = estado.banco.relogio().agora();
    let arquivos = Arquivos::novo(estado.dados.clone());
    let (id2, nome2) = (id.clone(), nome.clone());
    let r =
        bloqueando(move || Ok::<_, Erro>(anexos::remover(&arquivos, p, &id2, &nome2, agora))).await;
    let eh_app = std::ptr::eq(p, &*APPS);
    match r {
        Ok(Ok(())) => {
            let (_, acao, chave) = acoes(p);
            let d = detalhe([
                (chave, Some(Value::String(id))),
                ("arquivo", Some(Value::String(nome))),
            ]);
            estado
                .auditoria
                .registrar(acao, d, auditoria::por(eu))
                .await;
            responder(StatusCode::NO_CONTENT, &Value::Null)
        }
        Ok(Err(FalhaRemover::NaoExiste(_))) if eh_app => {
            recusa(StatusCode::NOT_FOUND, ANEXO_NAO_ENCONTRADO)
        }
        Ok(Err(FalhaRemover::NaoExiste(m) | FalhaRemover::Mensagem(m))) => {
            recusa(StatusCode::BAD_REQUEST, m)
        }
        Err(e) => recusa(StatusCode::BAD_REQUEST, e.mensagem),
    }
}

/// O Excel da APP: APP que não existe é 404; o resto (formato desconhecido, modelo que falta) é 400 com a
/// mensagem de `gerarAppXlsx`.
async fn xlsx(estado: &Estado, eu: &Usuario, id: String, formato: String) -> Response {
    let app = match obter(&estado.banco, "apps", id.clone()).await {
        Ok(Some(a)) => a,
        Ok(None) => return recusa(StatusCode::NOT_FOUND, APP_NAO_ENCONTRADA),
        // o `armazem.obter` fora do try: o status do `tratar`
        Err(e) => return e.into_response(),
    };
    let pedido = json!({ "app": app, "formato": formato });
    let r = match ajudante::rodar("app-xlsx", &pedido, PRAZO_XLSX).await {
        Ok(r) => r,
        Err(f) => return recusa(StatusCode::BAD_REQUEST, f.mensagem),
    };
    let (Some(arq), Some(nome)) = (
        r.get("arquivo").and_then(Value::as_str).map(PathBuf::from),
        r.get("nome").and_then(Value::as_str).map(str::to_string),
    ) else {
        return recusa(
            StatusCode::BAD_REQUEST,
            "O ajudante app-xlsx não devolveu o arquivo",
        );
    };
    let lido = tokio::fs::read(&arq).await;
    if let Some(dir) = arq.parent() {
        let nome_dir = dir.file_name().map(|n| n.to_string_lossy());
        if nome_dir.is_some_and(|n| n.starts_with(PREFIXO_TEMP)) {
            let _ = tokio::fs::remove_dir_all(dir).await;
        }
    }
    let conteudo = match lido {
        Ok(c) => c,
        Err(e) => return recusa(StatusCode::BAD_REQUEST, e.to_string()), // texto
    };
    let d = detalhe([
        ("app", Some(Value::String(id))),
        ("projeto", campo(&app, "projetoId")),
        ("formato", Some(Value::String(formato))),
    ]);
    estado
        .auditoria
        .registrar("app-xlsx", d, auditoria::por(eu))
        .await;
    let disposicao = format!(
        // texto
        "attachment; filename*=UTF-8''{}",
        encode_uri_component(&nome)
    );
    let mut resp = Response::new(Body::from(conteudo));
    let h = resp.headers_mut();
    h.insert(header::CONTENT_TYPE, HeaderValue::from_static(XLSX));
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    if let Ok(v) = HeaderValue::from_str(&disposicao) {
        h.insert(header::CONTENT_DISPOSITION, v);
    }
    resp
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn so_pdf_e_imagem_abrem_no_navegador() {
        for (nome, tipo, modo) in [
            ("a.pdf", "application/pdf", "inline"),
            ("a.JPG", "image/jpeg", "inline"),
            ("a.png", "image/png", "inline"),
            ("a.webp", "image/webp", "attachment"),
            ("a.html", "text/html; charset=utf-8", "attachment"),
            ("a.svg", "image/svg+xml", "attachment"),
            ("a.txt", "application/octet-stream", "attachment"),
        ] {
            let r = resposta_anexo(nome, Vec::new());
            let h = r.headers();
            assert_eq!(h[header::CONTENT_TYPE], tipo, "{nome}");
            assert!(
                h[header::CONTENT_DISPOSITION]
                    .to_str()
                    .unwrap()
                    .starts_with(modo),
                "{nome}"
            );
            assert_eq!(h[header::X_CONTENT_TYPE_OPTIONS], "nosniff");
            assert_eq!(h[header::CACHE_CONTROL], "no-store");
        }
    }
}
