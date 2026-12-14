//! Rotas da ponte PC e nuvem (porte de server/rotas/ponte.mjs).
//!
//! Com sessão: `POST /api/ponte/chave` (só o master, na nuvem: a chave volta uma vez) e `GET /api/ponte/estado` (na
//! nuvem: pedidos e quando o PC foi visto; no PC, o laço da ponte fica no Node, então só "sem-chave").
//! Só com a chave (`Authorization: Bearer`, nuvem): `GET /api/ponte/pedido`, `POST /api/ponte/pedido/<id>`,
//! `POST /api/ponte/progresso/<id>` e `POST /api/ponte/snapshot/<fonte>`. Essas passam pelo portão sem sessão e
//! nunca aceitam a sessão no lugar da chave; a chave nunca abre rota de usuário (o portão não olha o Authorization).
//! O snapshot com `?de=nuvem` é a entrega da tarefa do Outlook na nuvem: não marca o PC como visto. Todo Outlook
//! que chega (do PC ou da nuvem) põe a tarefa na nuvem em `ok`. O Outlook também aceita `{ bruto }` no lugar de
//! `{ snapshot }`: as respostas do conector, que o servidor converte e seleciona (`Ponte::snapshot_do_bruto`).
//! Também só com a chave (etapa 10): `POST /api/ponte/cloudflare/pedir` e `POST /api/ponte/cloudflare/codigo`, a
//! renovação da sessão das demandas conduzida pela tarefa do Outlook na nuvem ([`super::cloudflare`]).
//! O resto de `/api/ponte` é "Rota inexistente", como o fim do roteador do Node.

use std::net::SocketAddr;

use axum::extract::{ConnectInfo, Request, State};
use axum::http::{header, HeaderMap, Method, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::any;
use axum::Router;
use serde_json::{json, Map, Value};

use super::{ErroPonte, Ponte, LIMITE_RESULTADO};
use crate::acesso::{sem_login, Usuario, ROTAS_PONTE_CHAVE};
use crate::app::Estado;
use crate::corpo::{falha, ler_json};
use crate::erro::{json as responder, Erro};
use crate::js;
use crate::rotas::colecoes::pedacos_do_caminho;

pub const LIMITE_SNAPSHOT: usize = 25 * 1024 * 1024;
/// O corpo da conclusão: o resultado de uma ação mais a folga do resto.
const LIMITE_CONCLUSAO: usize = LIMITE_RESULTADO + 64 * 1024;
const LIMITE_PROGRESSO: usize = 4 * 1024;
const LIMITE_CLOUDFLARE: usize = 4 * 1024;
const CHAVE_INVALIDA: &str = "Chave da ponte inválida";

pub fn rotas() -> Router<Estado> {
    Router::new()
        .route("/api/ponte", any(atender))
        .route("/api/ponte/", any(atender))
        .route("/api/ponte/{*resto}", any(atender))
}

fn inexistente() -> Response {
    Erro::novo(StatusCode::NOT_FOUND, "Rota inexistente").into_response()
}

fn erro_ponte(e: ErroPonte) -> Response {
    responder(e.status, &json!({ "erro": e.mensagem }))
}

/// O primeiro valor do parâmetro `nome` da busca, decodificado como o `URLSearchParams`.
fn parametro(query: Option<&str>, nome: &str) -> Option<String> {
    query?
        .split('&')
        .map(|par| par.split_once('=').unwrap_or((par, "")))
        .find(|(k, _)| decodificar_form(k) == nome)
        .map(|(_, v)| decodificar_form(v))
}

/// Ids que o PC diz estar rodando (`?rodando=a,b`): só ids no formato da fila (16 hex), no máximo 50. Sem o
/// parâmetro, `None` (nada é derrubado); vazio, lista vazia.
pub fn ids_rodando(query: Option<&str>) -> Option<Vec<String>> {
    let bruto = parametro(query, "rodando")?;
    Some(
        bruto
            .split(',')
            .filter(|id| {
                id.len() == 16
                    && id
                        .bytes()
                        .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
            })
            .take(50)
            .map(String::from)
            .collect(),
    )
}

/// O `URLSearchParams` decodifica `+` em espaço e `%XX` (o que não decodifica fica como está).
fn decodificar_form(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        match b[i] {
            b'+' => out.push(b' '),
            b'%' if s
                .get(i + 1..i + 3)
                .is_some_and(|h| h.bytes().all(|c| c.is_ascii_hexdigit())) =>
            {
                out.push(u8::from_str_radix(&s[i + 1..i + 3], 16).unwrap_or(b'%'));
                i += 2;
            }
            c => out.push(c),
        }
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Endereço de quem pede: o último do X-Forwarded-For (o que o proxy do servidor acrescentou) ou o do socket. Não é
/// o `origem_do_pedido` das páginas públicas, que usa o primeiro.
fn endereco_de(cabecalhos: &HeaderMap, socket: Option<SocketAddr>) -> String {
    // o Node junta X-Forwarded-For repetido com ", "
    let xff: Vec<String> = cabecalhos
        .get_all("x-forwarded-for")
        .iter()
        .map(|v| String::from_utf8_lossy(v.as_bytes()).into_owned())
        .collect();
    let junto = xff.join(", ");
    junto
        .split(',')
        .map(|s| s.trim_matches(js::espaco))
        .rfind(|s| !s.is_empty())
        .map(String::from)
        .or_else(|| socket.map(|s| s.ip().to_string())) // texto
        .unwrap_or_else(|| "?".into())
}

/// `^Bearer ([^\s]+)$`
fn bearer(cabecalho: &str) -> Option<&str> {
    let k = cabecalho.strip_prefix("Bearer ")?;
    (!k.is_empty() && !k.chars().any(js::espaco)).then_some(k)
}

/// Confere a chave do pedido; `Some(resposta)` (401 ou 429) quando não passa. A chave certa passa mesmo com o
/// endereço bloqueado. A chave nunca vai para o log nem para a resposta.
fn chave_recusada(ponte: &Ponte, req: &Request) -> Option<Response> {
    let socket = req
        .extensions()
        .get::<ConnectInfo<SocketAddr>>()
        .map(|c| c.0);
    let end = endereco_de(req.headers(), socket);
    let autorizacao = req
        .headers()
        .get(header::AUTHORIZATION)
        .map(|v| String::from_utf8_lossy(v.as_bytes()).into_owned())
        .unwrap_or_default();
    if bearer(&autorizacao).is_some_and(|k| ponte.conferir_chave(k)) {
        return None;
    }
    if ponte.limite.bloqueado(&end) {
        return Some(responder(
            StatusCode::TOO_MANY_REQUESTS,
            &json!({ "erro": "Muitas tentativas" }),
        ));
    }
    ponte.limite.errou(&end);
    Some(responder(
        StatusCode::UNAUTHORIZED,
        &json!({ "erro": CHAVE_INVALIDA }),
    ))
}

async fn atender(State(estado): State<Estado>, req: Request) -> Response {
    let Some(pedacos) = pedacos_do_caminho(req.uri().path()) else {
        return falha(Erro::novo(StatusCode::BAD_REQUEST, "Endereço inválido"));
    };
    let b = pedacos.get(3).cloned().unwrap_or_default();
    let c = pedacos.get(4).cloned().unwrap_or_default();
    let metodo = req.method().clone();

    // ---- só com a chave (nuvem)
    if ROTAS_PONTE_CHAVE.contains(&b.as_str()) {
        let Some(ponte) = estado.ponte.clone() else {
            return inexistente();
        };
        if let Some(r) = chave_recusada(&ponte, &req) {
            return r;
        }
        if b == "pedido" && c.is_empty() && metodo == Method::GET {
            let pedido = ponte.proximo(ids_rodando(req.uri().query()));
            return responder(StatusCode::OK, &json!({ "pedido": pedido }));
        }
        if b == "pedido" && !c.is_empty() && metodo == Method::POST {
            // resultado: a resposta de uma ação (demanda criada, prévia do GreenDocs...), até 8 MB
            let corpo = match ler_json(req.into_body(), Some(LIMITE_CONCLUSAO)).await {
                Ok(v) => v,
                Err(e) => return falha(e),
            };
            let vazio = Map::new();
            let m = corpo.as_object().unwrap_or(&vazio);
            let ok = m.get("ok") == Some(&Value::Bool(true));
            let erro = m.get("erro").and_then(Value::as_str).map(String::from);
            let resultado = m.get("resultado").cloned();
            let Some(p) = ponte.concluir(&c, ok, erro, resultado) else {
                return responder(
                    StatusCode::NOT_FOUND,
                    &json!({ "erro": "Pedido não está com o PC (expirou ou já foi concluído)" }),
                );
            };
            estado.log.logar(
                "info",
                "ponte",
                &format!(
                    // texto
                    "pedido {} concluído pelo PC: {}",
                    js::texto(p.get("tarefa")),
                    js::texto(p.get("situacao"))
                ),
                Value::Null,
            );
            return responder(StatusCode::OK, &json!({ "pedido": p }));
        }
        // andamento de uma ação longa (ex.: 332 de 1.167 baixados), só números
        if b == "progresso" && !c.is_empty() && metodo == Method::POST {
            let corpo = match ler_json(req.into_body(), Some(LIMITE_PROGRESSO)).await {
                Ok(v) => v,
                Err(e) => return falha(e),
            };
            let st = if ponte.progresso(&c, &corpo) {
                StatusCode::OK
            } else {
                StatusCode::NOT_FOUND
            };
            return responder(st, &json!({}));
        }
        if b == "snapshot" && !c.is_empty() && metodo == Method::POST {
            // `?de=nuvem`: a entrega da tarefa do Outlook na nuvem, com a mesma chave; não marca o PC como visto
            let da_nuvem = parametro(req.uri().query(), "de").as_deref() == Some("nuvem");
            let corpo = match ler_json(req.into_body(), Some(LIMITE_SNAPSHOT)).await {
                Ok(v) => v,
                Err(e) => return falha(e),
            };
            // `{ bruto }`: as respostas do conector da tarefa na nuvem; o servidor monta o snapshot e grava igual
            let corpo = if corpo.get("bruto").is_some() {
                match ponte
                    .snapshot_do_bruto(&c, &corpo, &crate::ajudante::pasta(), &[])
                    .await
                {
                    Ok(v) => v,
                    Err(e) => return erro_ponte(e),
                }
            } else {
                corpo
            };
            return match ponte.receber_snapshot(&c, &corpo, !da_nuvem).await {
                Ok(r) => {
                    let sem_mudanca = if r.get("gravado") == Some(&Value::Bool(true)) {
                        ""
                    } else {
                        " (sem mudança)"
                    };
                    let quem = if da_nuvem { "da nuvem" } else { "do PC" };
                    estado.log.logar(
                        "info",
                        "ponte",
                        &format!("snapshot de {c} recebido {quem}{sem_mudanca}"), // texto
                        Value::Null,
                    );
                    // o Outlook chegou (do PC ou da nuvem): o botão da tarefa na nuvem vira `ok`
                    if c == "outlook" {
                        if let Some(n) = estado.coleta.outlook_nuvem() {
                            n.recebido();
                        }
                    }
                    responder(StatusCode::OK, &r)
                }
                Err(e) => erro_ponte(e),
            };
        }
        if b == "cloudflare" && metodo == Method::POST && (c == "pedir" || c == "codigo") {
            let corpo = match ler_json(req.into_body(), Some(LIMITE_CLOUDFLARE)).await {
                Ok(v) => v,
                Err(e) => return falha(e),
            };
            return cloudflare(&estado, &ponte, &c, &corpo).await;
        }
        return inexistente();
    }

    // ---- com sessão (o portão já garantiu)
    if b == "estado" && c.is_empty() && metodo == Method::GET {
        let corpo = match &estado.ponte {
            Some(p) => {
                let mut m = Map::new();
                m.insert("modo".into(), json!("nuvem"));
                if let Value::Object(e) = p.estado() {
                    m.extend(e);
                }
                Value::Object(m)
            }
            // o laço do PC (server/ponte-pc.mjs) continua no Node do PC
            None => json!({ "modo": "pc", "configurada": false, "situacao": "sem-chave" }),
        };
        return responder(StatusCode::OK, &corpo);
    }
    if b == "chave" && c.is_empty() && metodo == Method::POST {
        let Some(ponte) = estado.ponte.clone() else {
            return responder(
                StatusCode::NOT_FOUND,
                &json!({ "erro": "A chave da ponte é gerada na Central da nuvem" }),
            );
        };
        let Some(eu) = req.extensions().get::<Usuario>() else {
            return sem_login();
        };
        if eu.papel() != Some("master") {
            return responder(
                StatusCode::FORBIDDEN,
                &json!({ "erro": "Só o master gera a chave da ponte" }),
            );
        }
        return match ponte.gerar_chave().await {
            // a única vez que a chave e o tópico da campainha saem daqui (a auditoria não leva nenhum dos dois)
            Ok((chave, topico)) => {
                estado
                    .auditoria
                    .registrar("ponte-chave-gerada", json!({}), crate::auditoria::por(eu))
                    .await;
                responder(StatusCode::OK, &json!({ "chave": chave, "topico": topico }))
            }
            Err(e) => erro_ponte(e),
        };
    }
    inexistente()
}

/// A renovação da Cloudflare: `pedir` abre o login; `codigo` digita o código. O código nunca vai para o log.
async fn cloudflare(estado: &Estado, ponte: &Ponte, passo: &str, corpo: &Value) -> Response {
    let Some(local) = ponte.pasta_local() else {
        return inexistente();
    };
    let r = if passo == "pedir" {
        let outlook = crate::arquivos::Arquivos::novo(estado.dados.clone()).snapshot("outlook");
        let email = super::cloudflare::email_de(corpo, outlook.as_ref());
        let agora = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        super::cloudflare::pedir(&local, &crate::ajudante::pasta(), email, agora).await
    } else {
        match super::cloudflare::validar_codigo(corpo) {
            Ok(c) => super::cloudflare::codigo(&c).await,
            Err(e) => Err(e),
        }
    };
    let quando = match &r {
        Ok(_) => "ok".to_string(), // texto
        Err(e) => e.mensagem.clone(),
    };
    estado.log.logar(
        if r.is_ok() { "info" } else { "aviso" },
        "ponte",
        &format!("renovação da Cloudflare ({passo}): {quando}"), // texto
        Value::Null,
    );
    match r {
        Ok(v) => responder(StatusCode::OK, &v),
        Err(e) => erro_ponte(e),
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn rodando_so_ids_da_fila_e_no_maximo_50() {
        assert_eq!(ids_rodando(None), None);
        assert_eq!(ids_rodando(Some("x=1")), None);
        assert_eq!(ids_rodando(Some("rodando=")), Some(vec![]));
        assert_eq!(
            ids_rodando(Some("rodando=abc,0123456789abcdef,0123456789ABCDEF")),
            Some(vec!["0123456789abcdef".into()])
        );
        // o primeiro parâmetro vale; %2C é a vírgula
        assert_eq!(
            ids_rodando(Some(
                "rodando=0123456789abcdef%2Cfedcba9876543210&rodando=1111111111111111"
            )),
            Some(vec!["0123456789abcdef".into(), "fedcba9876543210".into()])
        );
        let muitos = vec!["0123456789abcdef"; 60].join(",");
        assert_eq!(
            ids_rodando(Some(&format!("rodando={muitos}"))).map(|l| l.len()),
            Some(50)
        );
    }

    #[test]
    fn endereco_e_o_ultimo_do_x_forwarded_for() {
        let mut h = HeaderMap::new();
        let sock: SocketAddr = "127.0.0.1:5000".parse().unwrap();
        assert_eq!(endereco_de(&h, Some(sock)), "127.0.0.1");
        assert_eq!(endereco_de(&h, None), "?");
        h.append(
            "x-forwarded-for",
            "203.0.113.1, 198.51.100.2".parse().unwrap(),
        );
        assert_eq!(endereco_de(&h, Some(sock)), "198.51.100.2");
        h.append("x-forwarded-for", " 192.0.2.3 ,".parse().unwrap());
        assert_eq!(endereco_de(&h, Some(sock)), "192.0.2.3");
    }

    #[test]
    fn parametro_de_da_busca() {
        assert_eq!(parametro(None, "de"), None);
        assert_eq!(parametro(Some("de=nuvem"), "de").as_deref(), Some("nuvem"));
        assert_eq!(
            parametro(Some("x=1&de=nuv%65m&de=pc"), "de").as_deref(),
            Some("nuvem")
        );
        assert_eq!(parametro(Some("de"), "de").as_deref(), Some(""));
        assert_eq!(parametro(Some("dex=nuvem"), "de"), None);
    }

    #[test]
    fn bearer_sem_espaco_no_meio() {
        assert_eq!(bearer("Bearer abc"), Some("abc"));
        assert_eq!(bearer("Bearer "), None);
        assert_eq!(bearer("Bearer a b"), None);
        assert_eq!(bearer("bearer abc"), None);
        assert_eq!(bearer("Basic abc"), None);
    }
}
