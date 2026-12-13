//! Rotas do login da etapa 2 (server/rotas/acesso.mjs): criar-master, entrar, eu, minha-senha e a lista e a
//! criação de usuários (só o master). O portão (quem pode passar) fica em `acesso::portao`.

use axum::body::Body;
use axum::extract::Path;
use axum::extract::{Request, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post, put};
use axum::Router;
use serde_json::{json, Map, Value};

use super::{ler_cookie_sessao, pedido_local, sem_login, Acesso, Usuario, COOKIE_SESSAO};
use crate::app::Estado;
use crate::auditoria::{self, campo, detalhe, Auditoria};
use crate::corpo::{falha, ler_json};
use crate::erro::{bloqueando, json as responder, Erro};

const MAX_AGE_S: u64 = 30 * 24 * 60 * 60;
/// Corpo das rotas de acesso: no máximo 64 KB.
const LIMITE_CORPO: usize = 64 * 1024;

pub fn rotas() -> Router<Estado> {
    Router::new()
        .route("/api/acesso/criar-master", post(criar_master))
        .route("/api/acesso/entrar", post(entrar))
        .route("/api/acesso/eu", get(eu))
        .route("/api/acesso/minha-senha", post(minha_senha))
        .route("/api/acesso/estado", get(estado))
        .route("/api/acesso/sair", post(sair))
        .route("/api/acesso/sair-de-todos", post(sair_de_todos))
        .route("/api/acesso/usuarios", get(listar).post(criar_usuario))
        .route("/api/acesso/usuarios/{id}", put(alterar_usuario))
}

/// Cookie da sessão com os atributos do Node, nesta ordem; `Secure` só atrás de proxy https.
fn cookie(cabecalhos: &HeaderMap, valor: &str, max_age: Option<u64>) -> String {
    let mut partes = vec![
        format!("{COOKIE_SESSAO}={valor}"), // texto
        "HttpOnly".into(),
        "SameSite=Lax".into(),
        "Path=/".into(),
    ];
    if let Some(m) = max_age {
        partes.push(format!("Max-Age={m}")); // texto
    }
    if cabecalhos
        .get("x-forwarded-proto")
        .is_some_and(|v| v.as_bytes() == b"https")
    {
        partes.push("Secure".into());
    }
    partes.join("; ")
}

/// 200 `{usuario}` com o cookie da sessão; "continuar conectado" põe Max-Age de 30 dias.
fn com_cookie(cabecalhos: &HeaderMap, usuario: Value, token: &str, continuar: bool) -> Response {
    let mut r = responder(StatusCode::OK, &json!({ "usuario": usuario }));
    let c = cookie(cabecalhos, token, continuar.then_some(MAX_AGE_S));
    if let Ok(v) = HeaderValue::from_str(&c) {
        r.headers_mut().insert(header::SET_COOKIE, v);
    }
    r
}

/// Corpo JSON (vazio vale `{}`), no máximo 64 KB (413) e sempre um objeto (400), como `lerCorpoAcesso`.
async fn ler_corpo(corpo: Body) -> Result<Map<String, Value>, Erro> {
    match ler_json(corpo, Some(LIMITE_CORPO)).await? {
        Value::Object(m) => Ok(m),
        _ => Err(Erro::novo(StatusCode::BAD_REQUEST, "Pedido inválido")),
    }
}

fn continuar_do(corpo: &Map<String, Value>) -> bool {
    corpo.get("continuar") == Some(&Value::Bool(true))
}

async fn criar_master(
    State(acesso): State<Acesso>,
    State(aud): State<Auditoria>,
    req: Request,
) -> Response {
    if !pedido_local(&req) {
        return Erro::novo(
            StatusCode::FORBIDDEN,
            "O master só pode ser criado no próprio PC",
        )
        .into_response();
    }
    let (partes, corpo) = req.into_parts();
    let corpo = match ler_corpo(corpo).await {
        Ok(c) => c,
        Err(e) => return falha(e),
    };
    let continuar = continuar_do(&corpo);
    let r = bloqueando(move || {
        let criado = acesso.criar_master(&corpo)?;
        let (usuario, token) = acesso.entrar(corpo.get("email"), corpo.get("senha"), continuar)?;
        Ok::<_, Erro>((criado, usuario, token))
    })
    .await;
    match r {
        Ok((criado, usuario, token)) => {
            // rota pública: sem usuário no pedido, a linha sai sem `por`
            let d = detalhe([("email", campo(&criado, "email"))]);
            aud.registrar("acesso-master-criado", d, None).await;
            com_cookie(&partes.headers, usuario, &token, continuar)
        }
        Err(e) => falha(e),
    }
}

async fn entrar(State(acesso): State<Acesso>, req: Request) -> Response {
    let (partes, corpo) = req.into_parts();
    let corpo = match ler_corpo(corpo).await {
        Ok(c) => c,
        Err(e) => return falha(e),
    };
    let continuar = continuar_do(&corpo);
    let r =
        bloqueando(move || acesso.entrar(corpo.get("email"), corpo.get("senha"), continuar)).await;
    match r {
        Ok((usuario, token)) => com_cookie(&partes.headers, usuario, &token, continuar),
        Err(e) => falha(e),
    }
}

/// Rota pública: se já há master e, sem master, se este pedido (do próprio PC) pode criá-lo.
async fn estado(State(acesso): State<Acesso>, req: Request) -> Response {
    let local = pedido_local(&req);
    match bloqueando(move || acesso.tem_master()).await {
        Ok(tem) => responder(
            StatusCode::OK,
            &json!({ "temMaster": tem, "podeCriarMaster": !tem && local }),
        ),
        Err(e) => falha(e),
    }
}

/// Só apaga o cookie do navegador: como no Node, a sessão não é revogada no servidor (isso é o sair-de-todos).
async fn sair(req: Request) -> Response {
    let mut r = responder(StatusCode::NO_CONTENT, &Value::Null);
    if let Ok(v) = HeaderValue::from_str(&cookie(req.headers(), "", Some(0))) {
        r.headers_mut().insert(header::SET_COOKIE, v);
    }
    r
}

async fn sair_de_todos(
    State(acesso): State<Acesso>,
    State(aud): State<Auditoria>,
    eu: Usuario,
    req: Request,
) -> Response {
    let Some(id) = eu.id().map(str::to_string) else {
        return Erro::novo(
            StatusCode::FORBIDDEN,
            "Só um usuário logado sai dos aparelhos",
        )
        .into_response();
    };
    match bloqueando(move || acesso.sair_de_todos(&id)).await {
        Ok(()) => {
            let d = detalhe([("email", campo(&eu.0, "email"))]);
            aud.registrar("acesso-saiu-de-todos", d, auditoria::por(&eu))
                .await;
            let mut r = responder(StatusCode::NO_CONTENT, &Value::Null);
            if let Ok(v) = HeaderValue::from_str(&cookie(req.headers(), "", Some(0))) {
                r.headers_mut().insert(header::SET_COOKIE, v);
            }
            r
        }
        Err(e) => falha(e),
    }
}

async fn eu(eu: Usuario) -> Response {
    responder(StatusCode::OK, &json!({ "usuario": eu.0 }))
}

async fn minha_senha(
    State(acesso): State<Acesso>,
    State(aud): State<Auditoria>,
    eu: Usuario,
    req: Request,
) -> Response {
    let Some(id) = eu.id().map(str::to_string) else {
        return Erro::novo(
            StatusCode::FORBIDDEN,
            "Só um usuário logado troca a própria senha",
        )
        .into_response();
    };
    let (partes, corpo) = req.into_parts();
    let corpo = match ler_corpo(corpo).await {
        Ok(c) => c,
        Err(e) => return falha(e),
    };
    // o cookie novo repete a escolha feita no login (guardada na sessão); o corpo não decide
    let token_atual = ler_cookie_sessao(&partes.headers);
    let r = bloqueando(move || {
        let continuar = acesso.continuar_da_sessao(token_atual.as_deref());
        let (usuario, token) =
            acesso.trocar_minha_senha(&id, corpo.get("atual"), corpo.get("nova"), continuar)?;
        Ok::<_, Erro>((usuario, token, continuar))
    })
    .await;
    match r {
        Ok((usuario, token, continuar)) => {
            let d = detalhe([("email", campo(&usuario, "email"))]);
            aud.registrar("acesso-senha-trocada", d, auditoria::por(&eu))
                .await;
            com_cookie(&partes.headers, usuario, &token, continuar)
        }
        Err(e) => falha(e),
    }
}

fn so_master(eu: &Usuario) -> Option<Response> {
    (eu.papel() != Some("master")).then(|| {
        Erro::novo(StatusCode::FORBIDDEN, "Só o master gerencia os usuários").into_response()
    })
}

async fn listar(State(acesso): State<Acesso>, eu: Usuario) -> Response {
    if let Some(r) = so_master(&eu) {
        return r;
    }
    match bloqueando(move || acesso.listar()).await {
        Ok(l) => responder(StatusCode::OK, &Value::Array(l)),
        Err(e) => falha(e),
    }
}

async fn criar_usuario(
    State(acesso): State<Acesso>,
    State(aud): State<Auditoria>,
    eu: Usuario,
    req: Request,
) -> Response {
    if let Some(r) = so_master(&eu) {
        return r;
    }
    let corpo = match ler_corpo(req.into_body()).await {
        Ok(c) => c,
        Err(e) => return falha(e),
    };
    match bloqueando(move || acesso.criar_usuario(&corpo)).await {
        Ok(u) => {
            let d = detalhe([
                ("id", campo(&u, "id")),
                ("email", campo(&u, "email")),
                ("papel", campo(&u, "papel")),
            ]);
            aud.registrar("acesso-usuario-criado", d, auditoria::por(&eu))
                .await;
            responder(StatusCode::CREATED, &json!({ "usuario": u }))
        }
        Err(e) => falha(e),
    }
}

async fn alterar_usuario(
    State(acesso): State<Acesso>,
    State(aud): State<Auditoria>,
    eu: Usuario,
    Path(id): Path<String>,
    req: Request,
) -> Response {
    if let Some(r) = so_master(&eu) {
        return r;
    }
    let corpo = match ler_corpo(req.into_body()).await {
        Ok(c) => c,
        Err(e) => return falha(e),
    };
    // o que o corpo trouxe (chave presente, mesmo com null), com os nomes da auditoria do Node
    let campos: Vec<Value> = [
        ("nome", "nome"),
        ("ativo", "ativo"),
        ("senhaNova", "senha"),
        ("papel", "papel"),
        ("abas", "telas"),
        ("podeComprarZeev", "compraZeev"),
    ]
    .iter()
    .filter(|(k, _)| corpo.contains_key(*k))
    .map(|(_, nome)| Value::String((*nome).into()))
    .collect();
    match bloqueando(move || acesso.alterar_usuario(&id, &corpo)).await {
        Ok(u) => {
            let d = detalhe([
                ("id", campo(&u, "id")),
                ("email", campo(&u, "email")),
                ("campos", Some(Value::Array(campos))),
            ]);
            aud.registrar("acesso-usuario-alterado", d, auditoria::por(&eu))
                .await;
            responder(StatusCode::OK, &json!({ "usuario": u }))
        }
        Err(e) => falha(e),
    }
}

/// Método que a rota não tem: com usuário é rota inexistente (404), sem usuário é o 401 do login, como o fim
/// de `rotasAcesso` e de `despachar` no Node.
pub async fn metodo_inexistente(req: Request) -> Response {
    if req.extensions().get::<Usuario>().is_some() {
        Erro::novo(StatusCode::NOT_FOUND, "Rota inexistente").into_response()
    } else {
        sem_login()
    }
}
