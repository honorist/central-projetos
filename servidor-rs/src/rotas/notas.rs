//! Ações das notas que dependem de fora (server/rotas/reports-apps.mjs e server/atas.mjs):
//!
//!   POST /api/notas/organizar        o texto colado vira decisões, combinados e riscos (IA; nada é gravado)
//!   POST /api/notas/<id>/rascunho    a ata vira rascunho no Outlook do PC (nunca é enviada)
//!   POST /api/notas/<id>/etiquetar   a IA põe #tags e pessoas na nota e a Central grava
//!
//! A IA (Groq ou o Claude do PC, a mesma configuração e o mesmo prompt do Node) e o Outlook ficam com o código de
//! server/, pelo ajudante `notas-ia` (via [`crate::ia::Ia`], que soma o uso do Groq): o prompt e a leitura da
//! resposta não são copiados para cá. A leitura e a gravação do banco são aqui. Como no Node, todo erro dentro da
//! rota (validação de IA fora do ar, nota que não existe, JSON ruim) é 502 com a mensagem; só o texto ausente ou
//! grande demais é 400. O método que a rota não atende segue para o roteador das coleções.

use std::time::Duration;

use axum::body::Body;
use axum::extract::{Request, State};
use axum::http::{Method, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::post;
use axum::Router;
use serde_json::{json, Value};

use crate::acesso::Usuario;
use crate::app::Estado;
use crate::auditoria::{self, detalhe};
use crate::banco::Banco;
use crate::corpo::ler_json;
use crate::erro::{bloqueando, json as responder, Erro};
use crate::js;
use crate::rotas::colecoes::{despachar, pedacos_do_caminho};

const MAX_TEXTO: usize = 20_000;
const MSG_SEM_TEXTO: &str = "Escreva ou cole o que aconteceu.";
const MSG_LONGO: &str = "Texto longo demais (máximo 20.000 caracteres).";
const MSG_SEM_NOTA: &str = "Nota não encontrada.";
/// A IA espera até 120 s (etiquetar, 180 s); o ajudante, um pouco mais.
const PRAZO_ORGANIZAR: Duration = Duration::from_secs(150);
const PRAZO_ETIQUETAR: Duration = Duration::from_secs(210);
/// O motor do Outlook espera até 180 s (scripts/outlook-coletar.mjs).
const PRAZO_RASCUNHO: Duration = Duration::from_secs(200);

pub fn rotas() -> Router<Estado> {
    let mut r = Router::new();
    for caminho in [
        "/api/notas/organizar",
        "/api/notas/organizar/",
        "/api/notas/organizar/{*resto}",
        "/api/notas/{id}/rascunho",
        "/api/notas/{id}/rascunho/{*resto}",
        "/api/notas/{id}/etiquetar",
        "/api/notas/{id}/etiquetar/{*resto}",
    ] {
        r = r.route(caminho, post(atender).fallback(despachar));
    }
    r
}

/// O `catch (e) { responder(res, 502, { erro: e.message }) }` da rota.
fn queda(mensagem: impl Into<String>) -> Erro {
    Erro::novo(StatusCode::BAD_GATEWAY, mensagem)
}

/// `await lerCorpo(req)` dentro do `try`: o JSON inválido também cai no catch (502 com a mensagem do V8).
async fn corpo(body: Body) -> Result<Value, Erro> {
    ler_json(body, None).await.map_err(|e| queda(e.mensagem))
}

fn campo<'a>(v: &'a Value, k: &str) -> Option<&'a Value> {
    v.as_object().and_then(|m| m.get(k))
}

async fn atender(State(estado): State<Estado>, eu: Usuario, req: Request) -> Response {
    let Some(p) = pedacos_do_caminho(req.uri().path()) else {
        return queda("Endereço inválido").into_response();
    };
    debug_assert_eq!(req.method(), Method::POST);
    let b = p.get(3).cloned().unwrap_or_default();
    let c = p.get(4).cloned().unwrap_or_default();
    let body = req.into_body();
    let r = if b == "organizar" {
        organizar(&estado, body).await
    } else if c == "rascunho" {
        rascunho(&estado, &eu, &b).await
    } else {
        etiquetar(&estado, &eu, &b).await
    };
    r.unwrap_or_else(IntoResponse::into_response)
}

/// `/^\d{4}-\d{2}-\d{2}$/`
fn data_iso(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 10
        && b.iter().enumerate().all(|(i, c)| match i {
            4 | 7 => *c == b'-',
            _ => c.is_ascii_digit(),
        })
}

async fn organizar(estado: &Estado, body: Body) -> Result<Response, Erro> {
    let c = corpo(body).await?;
    if c.is_null() {
        // const { texto, projetoId, data } = null
        return Err(queda(
            "Cannot destructure property 'texto' of '(intermediate value)' as it is null.",
        ));
    }
    let texto = match campo(&c, "texto") {
        Some(Value::String(t)) if !t.trim_matches(js::espaco).is_empty() => t.clone(),
        _ => {
            return Err(Erro::novo(StatusCode::BAD_REQUEST, MSG_SEM_TEXTO));
        }
    };
    if texto.encode_utf16().count() > MAX_TEXTO {
        return Err(Erro::novo(StatusCode::BAD_REQUEST, MSG_LONGO));
    }
    let hoje = estado
        .banco
        .relogio()
        .agora()
        .format("%Y-%m-%d")
        .to_string(); // texto
    let data = campo(&c, "data").map(|d| js::texto(Some(d)));
    let dia = data.filter(|d| data_iso(d)).unwrap_or(hoje);
    let projeto_id = match campo(&c, "projetoId") {
        Some(Value::String(id)) if !id.is_empty() => Some(id.clone()),
        _ => None,
    };
    let banco = estado.banco.clone();
    let (projeto, pessoas) = bloqueando(move || contexto(&banco, projeto_id)).await?;
    let pedido = json!({
        "acao": "organizar", "dados": estado.dados, "texto": texto, "data": dia,
        "projeto": projeto, "pessoas": pessoas,
    });
    let r = estado
        .ia
        .perguntar("notas-ia", &pedido, PRAZO_ORGANIZAR)
        .await
        .map_err(|f| queda(f.mensagem))?;
    Ok(responder(StatusCode::OK, &r))
}

/// O nome do projeto e os nomes do cadastro de pessoas; o que não abre vale vazio (`.catch(() => null)`).
fn contexto(banco: &Banco, projeto_id: Option<String>) -> Result<(Value, Vec<Value>), Erro> {
    let projeto = projeto_id
        .and_then(|id| banco.obter("projetos", &id).ok().flatten())
        .and_then(|p| p.get("nome").cloned())
        .unwrap_or(Value::Null);
    let pessoas = banco
        .listar("pessoas")
        .map(|l| l.registros)
        .unwrap_or_default()
        .iter()
        .filter_map(|p| p.get("nome").filter(|n| js::verdadeiro(Some(n))).cloned())
        .collect();
    Ok((projeto, pessoas))
}

/// `armazem.obter("notas", id)`: id inválido é erro (502 com a mensagem); nota que não existe, "Nota não encontrada.".
async fn nota(estado: &Estado, id: &str) -> Result<Value, Erro> {
    let banco = estado.banco.clone();
    let id = id.to_string(); // texto
    bloqueando(move || banco.obter("notas", &id))
        .await
        .map_err(|e| queda(e.mensagem))?
        .ok_or_else(|| queda(MSG_SEM_NOTA))
}

async fn rascunho(estado: &Estado, eu: &Usuario, id: &str) -> Result<Response, Erro> {
    let nota = nota(estado, id).await?;
    let pedido = json!({ "acao": "rascunho", "dados": estado.dados, "nota": nota });
    let r = estado
        .ia
        .sem_uso("notas-ia", &pedido, PRAZO_RASCUNHO)
        .await
        .map_err(|f| queda(f.mensagem))?;
    let para = js::tamanho(r.get("para")).ok().flatten().map(Value::from);
    let d = detalhe([("nota", Some(Value::String(id.into()))), ("para", para)]);
    estado
        .auditoria
        .registrar("rascunho-ata", d, auditoria::por(eu))
        .await;
    Ok(responder(StatusCode::OK, &r))
}

async fn etiquetar(estado: &Estado, eu: &Usuario, id: &str) -> Result<Response, Erro> {
    let nota = nota(estado, id).await?;
    let banco = estado.banco.clone();
    let tags_das_notas: Vec<Value> = bloqueando(move || banco.listar("notas"))
        .await
        .map(|l| {
            l.registros
                .iter()
                .map(|n| n.get("tags").cloned().unwrap_or(Value::Null))
                .collect()
        })
        .unwrap_or_default();
    let versao = nota
        .get("atualizadoEm")
        .and_then(Value::as_str)
        .map(str::to_string);
    let pedido = json!({ "acao": "etiquetar", "dados": estado.dados, "nota": nota, "tagsDasNotas": tags_das_notas });
    let nova = estado
        .ia
        .perguntar("notas-ia", &pedido, PRAZO_ETIQUETAR)
        .await
        .map_err(|f| queda(f.mensagem))?;
    let banco = estado.banco.clone();
    let salva = bloqueando(move || banco.salvar("notas", nova, versao.as_deref()))
        .await
        .map_err(|e| queda(e.mensagem))?;
    let tags = js::tamanho(salva.get("tags"))
        .ok()
        .flatten()
        .map(Value::from);
    let d = detalhe([("nota", Some(Value::String(id.into()))), ("tags", tags)]);
    estado
        .auditoria
        .registrar("nota-etiquetada", d, auditoria::por(eu))
        .await;
    Ok(responder(StatusCode::OK, &salva))
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn data_do_registro_so_vale_no_formato_iso() {
        assert!(data_iso("2026-12-12"));
        assert!(!data_iso("2026-12-1"));
        assert!(!data_iso("26-12-2026"));
        assert!(!data_iso("2026-12-12\n"));
        assert!(!data_iso("2026/12/12"));
        assert!(!data_iso("２０２６-12-12"));
    }

    #[test]
    fn contexto_ignora_o_que_nao_existe() {
        let t = tempfile::tempdir().unwrap();
        let banco = Banco::abrir(&t.path().join("c.db")).unwrap();
        banco
            .salvar(
                "pessoas",
                json!({ "id": "pe_a", "nome": "Pessoa Teste 1" }),
                None,
            )
            .unwrap();
        banco
            .salvar("pessoas", json!({ "id": "pe_b", "nome": "" }), None)
            .unwrap();
        banco
            .salvar(
                "projetos",
                json!({ "id": "p_a", "nome": "Projeto Teste" }),
                None,
            )
            .unwrap();
        let (proj, pessoas) = contexto(&banco, Some("p_a".into())).unwrap();
        assert_eq!(proj, json!("Projeto Teste"));
        assert_eq!(pessoas, vec![json!("Pessoa Teste 1")]);
        let (proj, _) = contexto(&banco, Some("ID RUIM".into())).unwrap();
        assert_eq!(proj, Value::Null);
        let (proj, _) = contexto(&banco, None).unwrap();
        assert_eq!(proj, Value::Null);
    }
}
