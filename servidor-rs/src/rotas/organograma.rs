//! Páginas do organograma (o `despachar` de server/server.mjs, fora de `/api`):
//!
//!   GET /organograma/geral           o Organograma geral da engenharia (tela Pessoas), só a hierarquia
//!   GET /organograma/projeto/<id>    o app Organograma com a equipe do projeto (aba Equipe, num iframe)
//!
//! O html é o arquivo do app Organograma (`CENTRAL_ORGANOGRAMA`, o mesmo da importação de pessoas): caminho
//! absoluto da configuração, fora da pasta de dados, por isso não passa por `Arquivos::caminho`. O ajuste da página
//! é o código do Node (`paginaGeral`, `paraOrganograma` e `paginaOrganograma`) pelo ajudante `relatorios`.
//! O anônimo nem chega aqui: o portão manda `/organograma` ao front (página protegida). Outro método, ou mais
//! pedaços depois do id, segue para o front, como no Node (o HEAD também: o `get` do axum o atenderia com a página).

use axum::extract::{Request, State};
use axum::http::{header, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::Router;
use serde_json::{json, Value};

use crate::ajudante;
use crate::app::Estado;
use crate::arquivos::Arquivos;
use crate::erro::{bloqueando, Erro};
use crate::estatico;
use crate::relatorios::{AJUDANTE, PRAZO_PAGINA};
use crate::rotas::cadastros::divisoes;
use crate::rotas::cadastros::pessoas::{arq_organograma, mensagem_de_leitura};
use crate::rotas::colecoes::decodificar;

const NAO_ENCONTRADO: &str = "Projeto não encontrado";
/// O `URIError` do `decodeURIComponent` (a guarda já recusa antes, mas a resposta é a mesma).
const ENDERECO_INVALIDO: &str = "Endereço inválido";
/// O ajudante respondeu sem a página (mensagem só do Rust).
const SEM_PAGINA: &str = "O ajudante de relatórios não devolveu a página";

pub fn rotas() -> Router<Estado> {
    Router::new()
        .route(
            "/organograma/geral",
            get(geral)
                .head(estatico::atender)
                .fallback(estatico::atender),
        )
        .route(
            "/organograma/projeto/{id}",
            get(projeto)
                .head(estatico::atender)
                .fallback(estatico::atender),
        )
}

fn interno(mensagem: impl Into<String>) -> Erro {
    Erro::novo(StatusCode::INTERNAL_SERVER_ERROR, mensagem)
}

/// `fs.readFileSync(ARQ_ORGANOGRAMA, "utf8")`: erro de leitura é 500 com a mensagem.
async fn ler_html() -> Result<String, Erro> {
    let arq = arq_organograma();
    match tokio::fs::read(&arq).await {
        Ok(b) => Ok(String::from_utf8_lossy(&b).into_owned()),
        Err(e) => Err(interno(mensagem_de_leitura(&arq, &e))),
    }
}

/// Roda a ação do ajudante e manda o `r.html` como página, sem cache.
async fn pagina(pedido: Value) -> Result<Response, Erro> {
    let r = ajudante::rodar(AJUDANTE, &pedido, PRAZO_PAGINA)
        .await
        .map_err(|f| f.erro_do_tratar())?;
    let html = match r.get("html") {
        Some(Value::String(h)) => h.clone(),
        _ => return Err(interno(SEM_PAGINA)),
    };
    let mut resposta = html.into_response();
    let h = resposta.headers_mut();
    h.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("text/html; charset=utf-8"),
    );
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    Ok(resposta)
}

async fn geral() -> Response {
    let feito =
        async { pagina(json!({ "acao": "organograma-geral", "html": ler_html().await? })).await };
    feito.await.unwrap_or_else(IntoResponse::into_response)
}

async fn projeto(State(estado): State<Estado>, req: Request) -> Response {
    let pedaco = req.uri().path().rsplit('/').next().unwrap_or_default();
    let Some(id) = decodificar(pedaco) else {
        return Erro::novo(StatusCode::BAD_REQUEST, ENDERECO_INVALIDO).into_response();
    };
    pagina_do_projeto(&estado, id)
        .await
        .unwrap_or_else(IntoResponse::into_response)
}

async fn pagina_do_projeto(estado: &Estado, id: String) -> Result<Response, Erro> {
    let banco = estado.banco.clone();
    let chave = id.clone();
    let p = bloqueando(move || banco.obter("projetos", &chave))
        .await?
        .ok_or_else(|| Erro::novo(StatusCode::NOT_FOUND, NAO_ENCONTRADO))?;
    let html = ler_html().await?;
    let banco = estado.banco.clone();
    let arquivos = Arquivos::novo(estado.dados.clone());
    let (cadastro, divisoes) = bloqueando(move || {
        let cadastro = banco.listar("pessoas")?.registros;
        let divisoes = divisoes::ler_lista(&arquivos).map_err(interno)?;
        Ok::<_, Erro>((cadastro, divisoes))
    })
    .await?;
    pagina(json!({
        "acao": "organograma-projeto", "html": html, "projetoId": id, "projeto": p,
        "cadastro": cadastro, "divisoes": divisoes,
    }))
    .await
}
