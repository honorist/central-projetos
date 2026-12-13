//! Montagem do roteador: log de requisição por fora, depois Host/Origin, as guardas, o portão do login e, por dentro,
//! a API e o front no fallback.

use std::path::PathBuf;
use std::sync::Arc;
use std::time::Instant;

use axum::extract::{FromRef, Request, State};
use axum::middleware::{from_fn, from_fn_with_state, Next};
use axum::response::Response;
use axum::Router;
use serde_json::{json, Value};

use crate::acesso::{self, Acesso};
use crate::arquivos::Arquivos;
use crate::auditoria::{self, Auditoria};
use crate::banco::Banco;
use crate::coleta::{self, Orquestrador};
use crate::estatico;
use crate::guarda::guarda;
use crate::ia::Ia;
use crate::integracoes;
use crate::limite::Limite;
use crate::log::Log;
use crate::orientacoes;
use crate::origem::{self, Hosts};
use crate::ponte::{self, Ponte};
use crate::rotas;

#[derive(Clone)]
pub struct Estado {
    pub dist: PathBuf,
    /// CENTRAL_FEL_DIST: o app Gestão FEL compilado, servido em /fel/.
    pub dist_fel: PathBuf,
    pub log: Log,
    pub acesso: Acesso,
    pub banco: Banco,
    pub hosts: Arc<Hosts>,
    /// CENTRAL_DADOS: os arquivos soltos que não estão no banco (anexos das Orientações, cadastros soltos, snapshots).
    pub dados: PathBuf,
    /// CENTRAL_LOCAL: a pasta local fora do OneDrive (a chave da ponte, `ponte-chave.json`).
    pub local: PathBuf,
    /// Limite por IP do formulário público de visita (`criarLimite()` do Node).
    pub limite: Arc<Limite>,
    /// Escutando fora do loopback: o IP de quem pede vem do X-Forwarded-For (`origemDoPedido`).
    pub atras_de_proxy: bool,
    /// O orquestrador das coletas (`/api/atualizar`).
    pub coleta: Arc<Orquestrador>,
    /// A ponte com o PC, ligada só na nuvem (`CENTRAL_PONTE_NUVEM=1` ou fora do Windows); no PC, `None`.
    pub ponte: Option<Arc<Ponte>>,
    /// Os ajudantes da IA e o estado das sugestões de resposta.
    pub ia: Ia,
    /// A auditoria em `<dados>/auditoria` (server/auditoria.mjs).
    pub auditoria: Auditoria,
    /// A configuração pública, o cache das versões e os PCs (rotas do sistema).
    pub sistema: Arc<rotas::sistema::Sistema>,
    /// A trava das gravações do cofre das credenciais (cada ajudante é um processo; ver rotas/credenciais.rs).
    pub cofre: rotas::credenciais::Trava,
}

impl FromRef<Estado> for Banco {
    fn from_ref(e: &Estado) -> Banco {
        e.banco.clone()
    }
}

impl FromRef<Estado> for Arquivos {
    fn from_ref(e: &Estado) -> Arquivos {
        Arquivos::novo(e.dados.clone())
    }
}

impl FromRef<Estado> for Auditoria {
    fn from_ref(e: &Estado) -> Auditoria {
        e.auditoria.clone()
    }
}

impl FromRef<Estado> for Acesso {
    fn from_ref(e: &Estado) -> Acesso {
        e.acesso.clone()
    }
}

/// Log de requisição como o do Node: só escritas, erros e o que passou de 2 s (os GETs de rotina não entram).
async fn registrar(State(estado): State<Estado>, req: Request, next: Next) -> Response {
    let metodo = req.method().clone();
    let caminho = req.uri().path().to_string(); // texto
    let t0 = Instant::now();
    let resposta = next.run(req).await;
    let ms = t0.elapsed().as_millis();
    let status = resposta.status().as_u16();
    if metodo != axum::http::Method::GET || status >= 400 || ms > 2000 {
        let nivel = if status >= 500 { "erro" } else { "info" };
        estado.log.logar(
            nivel,
            "http",
            &format!("{metodo} {caminho} {status} {ms}ms"), // texto
            Value::Null,
        );
    }
    resposta
}

pub fn montar(estado: Estado) -> Router {
    Router::new()
        .merge(acesso::rotas::rotas())
        .merge(auditoria::rotas())
        .merge(orientacoes::rotas::rotas())
        .merge(rotas::cadastros::rotas())
        .merge(rotas::quadro::rotas())
        .merge(rotas::orientacoes_internas::rotas())
        .merge(rotas::materiais::rotas())
        .merge(rotas::notas::rotas())
        .merge(rotas::projetos::rotas())
        .merge(rotas::ia::rotas())
        .merge(rotas::resposta::rotas())
        .merge(rotas::resumo_fast::rotas())
        .merge(rotas::outlook::rotas())
        .merge(rotas::email::rotas())
        .merge(rotas::relatorios::rotas())
        .merge(rotas::organograma::rotas())
        .merge(rotas::fotos_report::rotas())
        .merge(rotas::apps::rotas())
        .merge(rotas::greendocs::rotas())
        .merge(rotas::alocados::rotas())
        .merge(rotas::rainbow::rotas())
        .merge(rotas::zeev_compra::rotas())
        .merge(rotas::demandas::rotas())
        .merge(integracoes::rotas::rotas())
        .merge(coleta::rotas::rotas())
        .merge(ponte::rotas::rotas())
        .merge(rotas::sistema::rotas())
        .merge(rotas::credenciais::rotas())
        .merge(rotas::colecoes::rotas())
        .method_not_allowed_fallback(acesso::rotas::metodo_inexistente)
        .fallback(estatico::atender)
        .layer(from_fn_with_state(
            (estado.acesso.clone(), estado.auditoria.clone()),
            acesso::portao,
        ))
        .layer(from_fn(guarda))
        .layer(from_fn_with_state(estado.hosts.clone(), origem::guarda))
        .layer(from_fn_with_state(estado.clone(), registrar))
        .with_state(estado)
}

/// Linha de início de sessão no log (usada pelo main).
pub fn registrar_subida(log: &Log, porta: u16, host: &str, dados: &str) {
    log.logar(
        "info",
        "servidor",
        "no ar",
        json!({ "porta": porta, "host": host, "dados": dados }),
    );
}
