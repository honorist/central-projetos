//! A IA dos textos (server/rotas/integracoes.mjs, server/texto-diretoria.mjs e server/rotas/reports-apps.mjs):
//!
//!   GET  /api/ia/qual, /api/ia/uso   qual motor responde e o uso do limite grátis do Groq
//!   POST /api/ia/melhorar            "Melhorar texto" das janelas de e-mail
//!   POST /api/texto/diretoria        "Melhorar para diretoria" do report da Gestão FEL
//!   POST /api/apps/ia/riscos         riscos e medidas de uma APP pela atividade
//!   POST /api/apps/ia/melhorar       melhora um risco já escrito
//!
//! O prompt, a escolha do motor e a leitura da resposta ficam com o código de server/, pelo ajudante `ia` (via
//! [`crate::ia::Ia`], que soma o uso do Groq). Aqui ficam o roteamento e as validações que o Node faz antes da IA,
//! para o pedido inválido nem rodar o ajudante. Nada é gravado: só devolvem a sugestão. O método que a rota não
//! atende segue para o roteador das coleções.

use axum::extract::{Request, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::Router;
use serde_json::{json, Map, Value};

use crate::acesso::Usuario;
use crate::app::Estado;
use crate::banco::Banco;
use crate::corpo::ler_json;
use crate::erro::{bloqueando, json as responder, Erro};
use crate::ia::{PRAZO_LEITURA, PRAZO_RISCOS, PRAZO_TEXTO};
use crate::js;
use crate::rotas::colecoes::{despachar, pedacos_do_caminho};

const MAX_HTML: usize = 60_000;
const MAX_DIRETORIA: usize = 4000;
const MAX_ATIVIDADE: usize = 12_000;
const CAMPOS_DIRETORIA: [&str; 5] = ["destaque", "entregas", "proximos", "riscos", "apoio"];
/// O `CAMPOS[campo]` do Node acha também o que vem do `Object.prototype`: esses seguem para o ajudante, que
/// valida com o mesmo código do Node.
const DO_PROTOTIPO: [&str; 12] = [
    "constructor",
    "__proto__",
    "toString",
    "valueOf",
    "hasOwnProperty",
    "isPrototypeOf",
    "propertyIsEnumerable",
    "toLocaleString",
    "__defineGetter__",
    "__defineSetter__",
    "__lookupGetter__",
    "__lookupSetter__",
];

pub fn rotas() -> Router<Estado> {
    let mut r = Router::new();
    for base in ["/api/ia/qual", "/api/ia/uso"] {
        for caminho in com_variantes(base) {
            r = r.route(&caminho, get(leitura).fallback(despachar));
        }
    }
    for base in [
        "/api/ia/melhorar",
        "/api/texto/diretoria",
        "/api/apps/ia/riscos",
        "/api/apps/ia/melhorar",
    ] {
        for caminho in com_variantes(base) {
            r = r.route(&caminho, post(texto).fallback(despachar));
        }
    }
    r
}

/// O caminho, com a barra no fim e com o pedaço seguinte (que o Node ignora).
fn com_variantes(base: &str) -> [String; 3] {
    [
        base.to_string(),             // texto
        format!("{base}/"),           // texto
        format!("{base}/{{*resto}}"), // texto
    ]
}

/// O `catch (e) { responder(res, 502, { erro: e.message }) }` da rota.
fn queda(mensagem: impl Into<String>) -> Erro {
    Erro::novo(StatusCode::BAD_GATEWAY, mensagem)
}

fn recusa(mensagem: &str) -> Erro {
    Erro::novo(StatusCode::BAD_REQUEST, mensagem)
}

fn campo<'a>(v: &'a Value, k: &str) -> Option<&'a Value> {
    v.as_object().and_then(|m| m.get(k))
}

/// O comprimento em unidades UTF-16, o `.length` do JS.
fn comprimento(s: &str) -> usize {
    s.encode_utf16().count()
}

async fn leitura(State(estado): State<Estado>, _eu: Usuario, req: Request) -> Response {
    let Some(p) = pedacos_do_caminho(req.uri().path()) else {
        return recusa("Endereço inválido").into_response();
    };
    let acao = if p.get(3).map(String::as_str) == Some("uso") {
        "uso"
    } else {
        "qual"
    };
    let pedido = json!({ "acao": acao, "dados": estado.dados });
    match estado.ia.sem_uso("ia", &pedido, PRAZO_LEITURA).await {
        Ok(r) => responder(StatusCode::OK, &r),
        Err(f) => f.erro_do_tratar().into_response(),
    }
}

async fn texto(State(estado): State<Estado>, _eu: Usuario, req: Request) -> Response {
    let Some(p) = pedacos_do_caminho(req.uri().path()) else {
        return recusa("Endereço inválido").into_response();
    };
    let peca = |i: usize| p.get(i).map(String::as_str).unwrap_or_default();
    let body = req.into_body();
    let r = match (peca(2), peca(3), peca(4)) {
        ("ia", "melhorar", _) => melhorar(&estado, body).await,
        ("texto", _, _) => diretoria(&estado, body).await,
        (_, _, "riscos") => app_riscos(&estado, body).await,
        _ => app_melhorar(&estado, body).await,
    };
    r.unwrap_or_else(IntoResponse::into_response)
}

/// `await lerCorpo(req)` dentro do `try`: o JSON inválido também cai no catch (502 com a mensagem do V8).
async fn corpo(body: axum::body::Body) -> Result<Value, Erro> {
    ler_json(body, None).await.map_err(|e| queda(e.mensagem))
}

async fn melhorar(estado: &Estado, body: axum::body::Body) -> Result<Response, Erro> {
    let c = corpo(body).await?;
    if c.is_null() {
        // const { html } = null
        return Err(queda(
            "Cannot destructure property 'html' of '(intermediate value)' as it is null.",
        ));
    }
    let html = match campo(&c, "html") {
        Some(Value::String(h)) if !h.trim_matches(js::espaco).is_empty() => h.clone(),
        _ => return Err(recusa("Sem texto para melhorar.")),
    };
    if comprimento(&html) > MAX_HTML {
        return Err(recusa("Texto longo demais para a IA."));
    }
    let pedido = json!({ "acao": "melhorar", "dados": estado.dados, "html": html });
    let r = estado
        .ia
        .perguntar("ia", &pedido, PRAZO_TEXTO)
        .await
        .map_err(|f| queda(f.mensagem))?;
    Ok(responder(StatusCode::OK, &r))
}

/// O `pedidoDiretoria` de server/texto-diretoria.mjs, antes de gastar um pedido: o erro é o mesmo.
fn validar_diretoria(c: &Value) -> Result<(), Erro> {
    let chave = js::texto(campo(c, "campo"));
    if !CAMPOS_DIRETORIA.contains(&chave.as_str()) && !DO_PROTOTIPO.contains(&chave.as_str()) {
        return Err(recusa("Campo inválido"));
    }
    let t = js::aparado(campo(c, "texto"));
    if t.is_empty() {
        return Err(recusa("Escreva o texto antes de pedir a melhoria"));
    }
    if comprimento(&t) > MAX_DIRETORIA {
        return Err(recusa("Texto longo demais (máximo 4000 caracteres)"));
    }
    Ok(())
}

/// `/inválido|Escreva|longo/.test(e.message) ? 400 : 502`
fn classificar(mensagem: String) -> Erro {
    if ["inválido", "Escreva", "longo"]
        .iter()
        .any(|k| mensagem.contains(k))
    {
        recusa(&mensagem)
    } else {
        queda(mensagem)
    }
}

async fn diretoria(estado: &Estado, body: axum::body::Body) -> Result<Response, Erro> {
    // o catch da rota: erro com "inválido", "Escreva" ou "longo" na mensagem é 400, também o do JSON ruim
    let c = ler_json(body, None)
        .await
        .map_err(|e| classificar(e.mensagem))?;
    validar_diretoria(&c)?;
    let pedido = json!({ "acao": "diretoria", "dados": estado.dados, "corpo": c });
    let r = estado
        .ia
        .perguntar("ia", &pedido, PRAZO_TEXTO)
        .await
        .map_err(|f| classificar(f.mensagem))?;
    Ok(responder(StatusCode::OK, &r))
}

/// O corpo das rotas da APP: `lerCorpo(req).catch(() => null)`; o que não é objeto nem lista é "Pedido inválido.".
async fn corpo_da_app(body: axum::body::Body) -> Result<Value, Erro> {
    match ler_json(body, None).await {
        Ok(c @ (Value::Object(_) | Value::Array(_))) => Ok(c),
        _ => Err(recusa("Pedido inválido.")),
    }
}

/// O que a APP dá de contexto: `{ servico, local, etapas }`; o que o Node deixaria `undefined` fica de fora.
fn contexto_da_app(banco: &Banco, app_id: Option<&Value>) -> Result<Value, Erro> {
    let app = app_id
        .filter(|id| js::verdadeiro(Some(id)))
        .and_then(|id| banco.obter("apps", &js::texto(Some(id))).ok().flatten());
    let mut ctx = Map::new();
    let mut etapas: Vec<Value> = Vec::new();
    if let Some(app) = &app {
        for k in ["servico", "local"] {
            if let Some(v) = app.get(k) {
                ctx.insert(k.into(), v.clone());
            }
        }
        match app.get("linhas") {
            None | Some(Value::Null) => {}
            Some(Value::Array(linhas)) => {
                for l in linhas {
                    let Value::Object(l) = l else {
                        if l.is_null() {
                            return Err(queda("Cannot read properties of null (reading 'etapa')"));
                        }
                        continue;
                    };
                    let Some(e) = l.get("etapa").filter(|e| js::verdadeiro(Some(e))) else {
                        continue;
                    };
                    // `new Set`: o que se repete sai (objetos e listas nunca se repetem, cada um é um valor)
                    if matches!(e, Value::Object(_) | Value::Array(_)) || !etapas.contains(e) {
                        etapas.push(e.clone());
                    }
                }
            }
            Some(_) => {
                return Err(queda("((intermediate value) ?? []).map is not a function"));
            }
        }
    }
    ctx.insert("etapas".into(), Value::Array(etapas));
    Ok(Value::Object(ctx))
}

async fn contexto(estado: &Estado, c: &Value) -> Result<Value, Erro> {
    let banco = estado.banco.clone();
    let id = campo(c, "appId").cloned();
    bloqueando(move || contexto_da_app(&banco, id.as_ref())).await
}

async fn app_riscos(estado: &Estado, body: axum::body::Body) -> Result<Response, Erro> {
    let c = corpo_da_app(body).await?;
    let ctx = contexto(estado, &c).await?;
    let atividade = js::aparado(campo(&c, "atividade"));
    if atividade.is_empty() {
        return Err(recusa("Descreva a atividade."));
    }
    if comprimento(&atividade) > MAX_ATIVIDADE {
        return Err(recusa("Texto longo demais (máximo 12.000 caracteres)."));
    }
    let pedido = json!({
        "acao": "riscos", "dados": estado.dados, "atividade": atividade, "ctx": ctx,
    });
    let r = estado
        .ia
        .perguntar("ia", &pedido, PRAZO_RISCOS)
        .await
        .map_err(|f| queda(f.mensagem))?;
    Ok(responder(StatusCode::OK, &r))
}

async fn app_melhorar(estado: &Estado, body: axum::body::Body) -> Result<Response, Erro> {
    let c = corpo_da_app(body).await?;
    let ctx = contexto(estado, &c).await?;
    let linha = campo(&c, "linha").cloned().unwrap_or(Value::Null);
    if js::aparado(campo(&linha, "problema")).is_empty() {
        return Err(recusa("Escreva o problema potencial antes de melhorar."));
    }
    let pedido = json!({
        "acao": "melhorar-risco", "dados": estado.dados, "linha": linha, "ctx": ctx,
    });
    let r = estado
        .ia
        .perguntar("ia", &pedido, PRAZO_RISCOS)
        .await
        .map_err(|f| queda(f.mensagem))?;
    Ok(responder(StatusCode::OK, &r))
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn diretoria_valida_como_o_node() {
        let msg = |c: Value| validar_diretoria(&c).unwrap_err().mensagem;
        assert_eq!(msg(json!({ "campo": "x", "texto": "a" })), "Campo inválido");
        assert_eq!(msg(Value::Null), "Campo inválido");
        assert_eq!(
            msg(json!({ "campo": "riscos", "texto": "  " })),
            "Escreva o texto antes de pedir a melhoria"
        );
        assert_eq!(
            msg(json!({ "campo": "riscos", "texto": "a".repeat(4001) })),
            "Texto longo demais (máximo 4000 caracteres)"
        );
        assert!(validar_diretoria(&json!({ "campo": "apoio", "texto": "a".repeat(4000) })).is_ok());
        // o CAMPOS[["destaque"]] do JS acha "destaque", e String(5) é "5"
        assert!(validar_diretoria(&json!({ "campo": ["destaque"], "texto": 5 })).is_ok());
    }

    #[test]
    fn etapas_sem_repetir_e_na_ordem() {
        let t = tempfile::tempdir().unwrap();
        let banco = Banco::abrir(&t.path().join("c.db")).unwrap();
        banco
            .salvar(
                "apps",
                json!({ "id": "app_a", "servico": "S", "linhas": [
                    { "etapa": "B" }, { "etapa": "A" }, { "etapa": "B" }, { "etapa": "" }, {}
                ] }),
                None,
            )
            .unwrap();
        let ctx = contexto_da_app(&banco, Some(&json!("app_a"))).unwrap();
        assert_eq!(ctx, json!({ "servico": "S", "etapas": ["B", "A"] }));
        let vazio = contexto_da_app(&banco, Some(&json!("app_naoexiste"))).unwrap();
        assert_eq!(vazio, json!({ "etapas": [] }));
    }

    fn banco_com(app: Value) -> (tempfile::TempDir, Banco) {
        let t = tempfile::tempdir().unwrap();
        let banco = Banco::abrir(&t.path().join("c.db")).unwrap();
        banco.salvar("apps", app, None).unwrap();
        (t, banco)
    }

    #[test]
    fn linhas_que_nao_sao_lista_dao_a_mensagem_do_node() {
        for linhas in [json!("abc"), json!(7), json!({ "a": 1 }), json!(true)] {
            let (_t, banco) = banco_com(json!({ "id": "app_a", "linhas": linhas }));
            let e = contexto_da_app(&banco, Some(&json!("app_a"))).unwrap_err();
            assert_eq!(e.status, StatusCode::BAD_GATEWAY);
            assert_eq!(
                e.mensagem,
                "((intermediate value) ?? []).map is not a function"
            );
        }
    }

    #[test]
    fn linha_nula_da_a_mensagem_do_node() {
        let (_t, banco) = banco_com(json!({ "id": "app_a", "linhas": [{ "etapa": "A" }, null] }));
        let e = contexto_da_app(&banco, Some(&json!("app_a"))).unwrap_err();
        assert_eq!(e.status, StatusCode::BAD_GATEWAY);
        assert_eq!(
            e.mensagem,
            "Cannot read properties of null (reading 'etapa')"
        );
    }

    #[test]
    fn classifica_como_o_regex_do_node() {
        assert_eq!(
            classificar("Texto longo".into()).status,
            StatusCode::BAD_REQUEST
        );
        assert_eq!(
            classificar("Escreva algo".into()).status,
            StatusCode::BAD_REQUEST
        );
        assert_eq!(
            classificar("Campo inválido".into()).status,
            StatusCode::BAD_REQUEST
        );
        assert_eq!(
            classificar("IA fora".into()).status,
            StatusCode::BAD_GATEWAY
        );
    }
}
