//! Report mensal, prévia e slides (server/rotas/reports-apps.mjs):
//!
//!   POST /api/reports/pptx                 o PPTX do report mensal de um cliente (ajudante `relatorios`)
//!   POST /api/reports/previa               o mesmo report numa pasta temporária, cada slide como imagem
//!   GET  /api/reports/previa/<id>/<n>      a imagem do slide n da prévia
//!   POST /api/programacao/slide            o slide da programação semanal dos alocados
//!   POST /api/organograma/pptx             o slide do organograma da equipe do projeto
//!   GET  /api/status-engenharia/slide      o slide da reunião de segunda que a última coleta do GreenDocs gerou
//!
//! Os geradores são os de server/, pelo ajudante; aqui ficam a leitura do corpo, as respostas e o envio do arquivo.
//! Como no Node, todo erro da geração (corpo que não é JSON, recusa do gerador, prazo) é 500 com a mensagem, e o
//! método ou a forma que a rota não atende segue para o roteador das coleções (`reports` é coleção).

use axum::body::Body;
use axum::extract::{Request, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post, MethodRouter};
use axum::Router;
use serde_json::{json, Value};

use crate::acesso::Usuario;
use crate::ajudante;
use crate::app::Estado;
use crate::arquivos::Arquivos;
use crate::auditoria;
use crate::corpo::ler_json;
use crate::erro::{bloqueando, json as responder, Erro};
use crate::relatorios::{
    enviar_arquivo, gerar_arquivo, AJUDANTE, PRAZO_GERAR, PRAZO_PREVIA, TIPO_PPTX,
};
use crate::rotas::colecoes::{despachar, pedacos_do_caminho};

const PREVIA_EXPIROU: &str = "Prévia expirou: gere de novo";
const PREVIA_INVALIDA: &str = "Prévia inválida";
const SEM_SLIDE: &str = "Nenhum slide gerado ainda";
/// A pasta das prévias dentro do `os.tmpdir()` (o `PASTA_PREVIA` de server/report-previa.mjs).
const PASTA_PREVIA: &str = "central-previa";

/// A rota em `base`, `base/` e `base/<qualquer coisa>` (o Node olha só os pedaços `a` e `b`).
fn com_resto(r: Router<Estado>, base: &str, m: MethodRouter<Estado>) -> Router<Estado> {
    r.route(base, m.clone())
        .route(&format!("{base}/"), m.clone()) // texto
        .route(&format!("{base}/{{*resto}}"), m) // texto
}

pub fn rotas() -> Router<Estado> {
    let mut r = Router::new();
    r = com_resto(r, "/api/reports/pptx", post(report).fallback(despachar));
    r = com_resto(
        r,
        "/api/programacao/slide",
        post(programacao).fallback(despachar),
    );
    r = com_resto(
        r,
        "/api/organograma/pptx",
        post(organograma).fallback(despachar),
    );
    r = com_resto(
        r,
        "/api/status-engenharia/slide",
        get(slide_da_reuniao).fallback(despachar),
    );
    // POST só sem o `c` (o `!c` do Node); GET só com `c` e `n`; o resto vai às coleções
    for caminho in ["/api/reports/previa", "/api/reports/previa/"] {
        r = r.route(caminho, post(previa).fallback(despachar));
    }
    for caminho in [
        "/api/reports/previa/{id}/{n}",
        "/api/reports/previa/{id}/{n}/{*resto}",
    ] {
        r = r.route(caminho, get(imagem_da_previa).fallback(despachar));
    }
    r
}

/// O `catch (e) { responder(res, 500, { erro: e.message }) }` das rotas de geração.
fn falha(mensagem: impl Into<String>) -> Response {
    Erro::novo(StatusCode::INTERNAL_SERVER_ERROR, mensagem).into_response()
}

/// `await lerCorpo(req)` dentro do `try`: o JSON inválido também é 500 com a mensagem do V8.
async fn corpo(body: Body) -> Result<Value, Response> {
    ler_json(body, None).await.map_err(|e| falha(e.mensagem))
}

/// Gera o PPTX pela ação do ajudante e manda o arquivo com o `X-Arquivo`.
async fn gerar_e_enviar(pedido: Value) -> Response {
    let arquivo = match gerar_arquivo(&ajudante::pasta(), &pedido, PRAZO_GERAR).await {
        Ok(a) => a,
        Err(f) => return falha(f.mensagem),
    };
    enviar_arquivo(&arquivo, TIPO_PPTX, false, true)
        .await
        .unwrap_or_else(|e| falha(e.to_string())) // texto
}

async fn report(State(estado): State<Estado>, eu: Usuario, req: Request) -> Response {
    let corpo = match corpo(req.into_body()).await {
        Ok(c) => c,
        Err(r) => return r,
    };
    let pedido = json!({ "acao": "report", "dados": estado.dados, "corpo": corpo });
    let arquivo = match gerar_arquivo(&ajudante::pasta(), &pedido, PRAZO_GERAR).await {
        Ok(a) => a,
        Err(f) => return falha(f.mensagem),
    };
    let d = json!({ "arquivo": arquivo.to_string_lossy() });
    estado
        .auditoria
        .registrar("report-pptx", d, auditoria::por(&eu))
        .await;
    enviar_arquivo(&arquivo, TIPO_PPTX, false, true)
        .await
        .unwrap_or_else(|e| falha(e.to_string())) // texto
}

async fn programacao(_eu: Usuario, req: Request) -> Response {
    match corpo(req.into_body()).await {
        Ok(c) => gerar_e_enviar(json!({ "acao": "programacao", "corpo": c })).await,
        Err(r) => r,
    }
}

async fn organograma(_eu: Usuario, req: Request) -> Response {
    match corpo(req.into_body()).await {
        Ok(c) => gerar_e_enviar(json!({ "acao": "organograma-pptx", "corpo": c })).await,
        Err(r) => r,
    }
}

/// `gerarPrevia`: 201 com `{ id, slides }`; arquivo que sumiu no meio (a classe `ArquivoSumiu` do ajudante, o
/// `ENOENT` do Node) é 404.
async fn previa(State(estado): State<Estado>, _eu: Usuario, req: Request) -> Response {
    let corpo = match corpo(req.into_body()).await {
        Ok(c) => c,
        Err(r) => return r,
    };
    let pedido = json!({ "acao": "previa", "dados": estado.dados, "corpo": corpo });
    match ajudante::rodar(AJUDANTE, &pedido, PRAZO_PREVIA).await {
        Ok(r) => responder(StatusCode::CREATED, &r),
        Err(f) if f.classes.iter().any(|c| c == "ArquivoSumiu") => {
            Erro::novo(StatusCode::NOT_FOUND, PREVIA_EXPIROU).into_response()
        }
        Err(f) => falha(f.mensagem),
    }
}

/// `/^[a-f0-9]{12}$/`
fn id_de_previa(id: &str) -> bool {
    id.len() == 12 && id.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

/// `/^\d{1,3}$/` e `Number(n)`.
fn numero_do_slide(n: &str) -> Option<u32> {
    let ok = (1..=3).contains(&n.len()) && n.bytes().all(|b| b.is_ascii_digit());
    ok.then(|| n.parse().ok()).flatten()
}

/// `imagemPrevia(c, n)`: a imagem `slide<N>.png` da pasta da prévia, inline e sem `X-Arquivo`.
async fn imagem_da_previa(_eu: Usuario, req: Request) -> Response {
    let Some(p) = pedacos_do_caminho(req.uri().path()) else {
        return Erro::novo(StatusCode::BAD_REQUEST, "Endereço inválido").into_response();
    };
    let pedaco = |i: usize| p.get(i).map(String::as_str).unwrap_or_default();
    let (id, n) = (pedaco(4), pedaco(5));
    let (true, Some(n)) = (id_de_previa(id), numero_do_slide(n)) else {
        return Erro::novo(StatusCode::BAD_REQUEST, PREVIA_INVALIDA).into_response();
    };
    // id e número já conferidos; o caminho passa pela mesma conferência da pasta de dados
    let pasta = Arquivos::novo(std::env::temp_dir().join(PASTA_PREVIA));
    let rel = format!("{id}/slide{n}.png"); // texto
    let arquivo = match pasta.caminho(&rel) {
        Ok(a) => a,
        Err(e) => return falha(e.to_string()), // texto
    };
    match enviar_arquivo(&arquivo, "image/png", true, false).await {
        Ok(r) => r,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            Erro::novo(StatusCode::NOT_FOUND, PREVIA_EXPIROU).into_response()
        }
        Err(e) => falha(e.to_string()), // texto
    }
}

/// O slide da reunião de segunda: `statusEquipe.arquivos.slide` do último snapshot do GreenDocs, se é texto
/// terminado em `.pptx` (sem diferença de maiúsculas); senão 404. Arquivo que não abre também é 404.
async fn slide_da_reuniao(State(estado): State<Estado>, _eu: Usuario) -> Response {
    let arquivos = Arquivos::novo(estado.dados.clone());
    let snapshot = bloqueando(move || Ok::<_, Erro>(arquivos.snapshot("greendocs")))
        .await
        .ok()
        .flatten();
    let slide = snapshot
        .as_ref()
        .and_then(|s| s.pointer("/statusEquipe/arquivos/slide"))
        .and_then(Value::as_str)
        .filter(|s| s.to_ascii_lowercase().ends_with(".pptx"));
    let Some(slide) = slide else {
        return Erro::novo(StatusCode::NOT_FOUND, SEM_SLIDE).into_response();
    };
    match enviar_arquivo(std::path::Path::new(slide), TIPO_PPTX, false, false).await {
        Ok(r) => r,
        Err(e) => Erro::novo(
            StatusCode::NOT_FOUND,
            format!("Slide não encontrado ({e})"), // texto
        )
        .into_response(),
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn id_e_numero_da_previa() {
        assert!(id_de_previa("0123456789ab"));
        assert!(!id_de_previa("0123456789AB"));
        assert!(!id_de_previa("0123456789a"));
        assert!(!id_de_previa("0123456789abc"));
        assert!(!id_de_previa("0123456789a\n"));
        assert_eq!(numero_do_slide("1"), Some(1));
        assert_eq!(numero_do_slide("002"), Some(2));
        assert_eq!(numero_do_slide("000"), Some(0));
        assert_eq!(numero_do_slide("1234"), None);
        assert_eq!(numero_do_slide(""), None);
        assert_eq!(numero_do_slide("1a"), None);
        assert_eq!(numero_do_slide("١"), None);
    }
}
