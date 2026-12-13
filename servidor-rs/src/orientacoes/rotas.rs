//! Rotas públicas das Orientações (server/rotas/orientacoes.mjs, parte sem login, e o `GET /orientacoes/:slug` de
//! server/server.mjs). O portão deixa passar todo /api/publico/ sem sessão; o que não é daqui é 404 "Rota
//! inexistente", como o fim do roteador do Node.
//!   GET  /api/publico/orientacoes/<cracha|visita>           conteúdo da página
//!   GET  /api/publico/orientacoes/<cracha|visita>/anexo/<n>  anexo da página (só tipos de documento e imagem)
//!   POST /api/publico/visita                                 pedido de visita (limite por IP)
//!   GET  /orientacoes/<cracha|visita>                        o bundle próprio da página (dist/orientacoes.html)

use std::net::SocketAddr;

use axum::body::Body;
use axum::extract::{ConnectInfo, Request, State};
use axum::http::{header, Method, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::any;
use axum::Router;
use chrono::Local;
use serde_json::{json, Value};

use super::{anexos, ID_PADROES_ZEEV, ID_VISITA};
use crate::acesso::verdadeiro;
use crate::app::Estado;
use crate::auditoria::{campo, detalhe};
use crate::banco::{Banco, Fuso};
use crate::corpo::{falha, ler_json};
use crate::erro::{bloqueando, json as responder, Erro};
use crate::estatico;
use crate::rotas::colecoes::decodificar;

/// Formulário de visita: 20 visitantes e o motivo cabem folgados nisto.
const LIMITE_PEDIDO: usize = 32 * 1024;
const MSG_LIMITE: &str =
    "Muitos pedidos seguidos. Tente de novo em uma hora ou fale com o contato da página.";

pub fn rotas() -> Router<Estado> {
    Router::new()
        .route("/api/publico", any(publico))
        .route("/api/publico/", any(publico))
        .route("/api/publico/{*resto}", any(publico))
        .route("/orientacoes/{slug}", any(pagina_html))
        .route("/orientacoes/{slug}/", any(pagina_html))
}

fn rota_inexistente() -> Response {
    Erro::novo(StatusCode::NOT_FOUND, "Rota inexistente").into_response()
}

fn anexo_nao_encontrado() -> Response {
    Erro::novo(StatusCode::NOT_FOUND, "Anexo não encontrado").into_response()
}

/// O dia local (`hojeLocal` do Node), no fuso do relógio do banco.
fn hoje(banco: &Banco) -> String {
    let agora = banco.relogio().agora();
    match banco.relogio().fuso {
        Fuso::Local => agora.with_timezone(&Local).format("%Y-%m-%d").to_string(), // texto
        Fuso::Fixo(f) => agora.with_timezone(&f).format("%Y-%m-%d").to_string(),   // texto
    }
}

async fn obter(banco: &Banco, id: &'static str) -> Result<Option<Value>, Erro> {
    let banco = banco.clone();
    bloqueando(move || banco.obter("orientacoes", id)).await
}

/// `/api/publico/...`: a mesma ordem de perguntas do `rotasOrientacoes` do Node, com os pedaços decodificados um
/// a um (`url.pathname.split("/").map(decodeURIComponent)`).
async fn publico(State(estado): State<Estado>, req: Request) -> Response {
    let caminho = req.uri().path().to_string(); // texto
    let cru: Vec<&str> = caminho.split('/').collect();
    let mut pedacos: Vec<String> = Vec::with_capacity(cru.len());
    for p in &cru {
        match decodificar(p) {
            Some(s) => pedacos.push(s),
            None => {
                return Erro::novo(StatusCode::BAD_REQUEST, "Endereço inválido").into_response()
            }
        }
    }
    let pedaco = |i: usize| pedacos.get(i).map(String::as_str).unwrap_or("");
    let (b, c, d) = (pedaco(3), pedaco(4), pedaco(5));
    let metodo = req.method().clone();

    if b == "orientacoes" && metodo == Method::GET {
        if let Some(id) = super::pagina_do_slug(c) {
            if d.is_empty() {
                return conteudo(&estado.banco, id)
                    .await
                    .unwrap_or_else(IntoResponse::into_response);
            }
            let nome = pedaco(6);
            let a_mais = cru.get(7).is_some_and(|s| !s.is_empty());
            if d == "anexo" && !nome.is_empty() && !a_mais {
                return enviar_anexo(&estado, id, nome).await;
            }
        }
    }
    if b == "visita" && c.is_empty() && metodo == Method::POST {
        return pedido_de_visita(estado, req)
            .await
            .unwrap_or_else(IntoResponse::into_response);
    }
    rota_inexistente()
}

/// Conteúdo publicado da página; da visita sai também a lista do tipo da EPI (só ela dos padrões do Zeev).
async fn conteudo(banco: &Banco, id: &'static str) -> Result<Response, Erro> {
    let Some(reg) = obter(banco, id).await? else {
        return Err(Erro::novo(
            StatusCode::NOT_FOUND,
            "Página ainda não publicada",
        ));
    };
    let mut pagina = super::pagina_publica(&reg);
    if id == ID_VISITA {
        let padroes = obter(banco, ID_PADROES_ZEEV).await?;
        pagina.insert(
            "opcoesEpi".into(),
            json!(super::opcoes_epi_publicas(padroes.as_ref())),
        );
    }
    Ok(responder(StatusCode::OK, &Value::Object(pagina)))
}

/// `enviarAnexo`: extensão fora da lista, nome que não é limpo ou arquivo que não abre dão o mesmo 404.
pub(crate) async fn enviar_anexo(estado: &Estado, id: &str, nome: &str) -> Response {
    let Some(arquivo) = anexos::caminho_publico(&estado.dados, id, nome) else {
        return anexo_nao_encontrado();
    };
    match tokio::fs::read(&arquivo).await {
        Ok(conteudo) => anexos::resposta(nome, conteudo),
        Err(_) => anexo_nao_encontrado(),
    }
}

/// Pedido de visita do formulário público: valida, depois confere o limite por origem (pedido inválido não
/// conta) e grava na coleção "visitas" para o usuário conferir.
async fn pedido_de_visita(estado: Estado, req: Request) -> Result<Response, Erro> {
    let banco = estado.banco.clone();
    let pagina = obter(&banco, ID_VISITA).await?;
    if !verdadeiro(pagina.as_ref().and_then(|p| p.get("formularioVisita"))) {
        return Err(Erro::novo(
            StatusCode::NOT_FOUND,
            "O formulário de visita não está aberto",
        ));
    }
    let socket = req
        .extensions()
        .get::<ConnectInfo<SocketAddr>>()
        .map(|c| c.0.ip());
    let (partes, corpo) = req.into_parts();
    let corpo = match ler_json(corpo, Some(LIMITE_PEDIDO)).await {
        Ok(v) => v,
        Err(e) => return Ok(falha(e)),
    };
    // campo isca: gente não vê nem preenche; robô (ou o autofill do navegador) preenche. Nunca perde o pedido:
    // valida e grava igual, marcado como suspeito para quem confere descartar.
    let suspeito = super::isca_preenchida(&corpo);
    let padroes = obter(&banco, ID_PADROES_ZEEV).await?;
    let opcoes = super::opcoes_epi_publicas(padroes.as_ref());
    let mut pedido = super::normalizar_pedido_visita(&corpo, &hoje(&banco), &opcoes)
        .map_err(|m| Erro::novo(StatusCode::BAD_REQUEST, m))?;
    if suspeito {
        pedido.insert("suspeito".into(), Value::Bool(true));
    }
    let origem = super::origem_do_pedido(&partes.headers, socket, estado.atras_de_proxy);
    if !estado.limite.tentar(&origem) {
        return Err(Erro::novo(StatusCode::TOO_MANY_REQUESTS, MSG_LIMITE));
    }
    let r = bloqueando(move || banco.salvar("visitas", Value::Object(pedido), None)).await?;
    // rota pública: sem usuário no pedido, a linha sai sem `por`
    let visitantes = crate::js::tamanho(r.get("visitantes"))
        .map_err(|m| Erro::novo(StatusCode::INTERNAL_SERVER_ERROR, m))?;
    let d = detalhe([
        ("id", campo(&r, "id")),
        ("visitantes", visitantes.map(Value::from)),
        ("data", campo(&r, "dataInicio")),
        ("suspeito", suspeito.then_some(Value::Bool(true))),
    ]);
    estado.auditoria.registrar("visita-pedida", d, None).await;
    Ok(responder(StatusCode::CREATED, &json!({ "ok": true })))
}

/// `GET /^\/orientacoes\/[a-z]+\/?$/`: a página pública de orientação (o bundle próprio dela, nunca o app da
/// Central). Outro método ou slug fora da regra cai no front, como no Node.
async fn pagina_html(State(estado): State<Estado>, req: Request<Body>) -> Response {
    let caminho = req.uri().path();
    let slug = caminho.strip_prefix("/orientacoes/").unwrap_or("");
    let slug = slug.strip_suffix('/').unwrap_or(slug);
    let na_regra = !slug.is_empty() && slug.bytes().all(|c| c.is_ascii_lowercase());
    if req.method() != Method::GET || !na_regra {
        return estatico::atender(State(estado), req).await;
    }
    if super::pagina_do_slug(slug).is_none() {
        return Erro::novo(StatusCode::NOT_FOUND, "Página não encontrada").into_response();
    }
    match tokio::fs::read(estado.dist.join("orientacoes.html")).await {
        Ok(conteudo) => (
            StatusCode::OK,
            [
                (header::CONTENT_TYPE, "text/html; charset=utf-8"),
                (header::CACHE_CONTROL, "no-cache"),
                (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
                (header::REFERRER_POLICY, "no-referrer"),
            ],
            conteudo,
        )
            .into_response(),
        Err(_) => (
            StatusCode::SERVICE_UNAVAILABLE,
            [(header::CONTENT_TYPE, "text/plain; charset=utf-8")],
            "Página não compilada. Rode: npm run build",
        )
            .into_response(),
    }
}
