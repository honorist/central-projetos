//! CRUD genérico das coleções, lixeira, versões anteriores e restauração (server/rotas/colecoes.mjs).
//!
//! Como no Node, um único tratador recebe `/api/<a>/<b>/<c>/<d>` (pedaços decodificados um a um; o que vier
//! depois do quarto é ignorado) e segue a mesma ordem de perguntas da função `rotasColecoes`. Ele pede o
//! [`Usuario`]: nunca roda sem login. O prefixo que no Node tem roteador próprio e termina em 404 (`/api/acesso`)
//! responde "Rota inexistente" sem chegar às coleções; as rotas conhecidas dele são registradas à parte e ganham
//! deste curinga. `/api/ponte` inteiro é de ponte::rotas (o 404 dele fica lá, depois das rotas da ponte) e
//! `/api/publico` inteiro é de orientacoes::rotas.

use axum::extract::{Request, State};
use axum::http::{Method, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::any;
use axum::Router;
use serde_json::{Map, Value};

use crate::acesso::{verdadeiro, Usuario};
use crate::app::Estado;
use crate::auditoria::{self, campo, detalhe, Auditoria};
use crate::banco::colecoes::{VersaoLida, NADA_NA_LIXEIRA, VERSAO_NAO_ENCONTRADA};
use crate::banco::Banco;
use crate::corpo::{falha, ler_json};
use crate::erro::{bloqueando, json as responder, Erro};
use crate::esquema;

pub fn rotas() -> Router<Estado> {
    Router::new()
        .route("/api/acesso", any(rota_inexistente))
        .route("/api/acesso/{*resto}", any(rota_inexistente))
        // `/api/` sem coleção: o `!a` do Node (o portão já deu 401 a quem não entrou)
        .route("/api/", any(rota_inexistente))
        .route("/api/{*resto}", any(despachar))
}

/// O fim dos roteadores de acesso e das páginas públicas no Node: o que não é deles é 404.
async fn rota_inexistente() -> Response {
    Erro::novo(StatusCode::NOT_FOUND, "Rota inexistente").into_response()
}

/// `decodeURIComponent` de um pedaço do caminho (a guarda já recusou o que não decodifica).
pub(crate) fn decodificar(pedaco: &str) -> Option<String> {
    let b = pedaco.as_bytes();
    let mut saida = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            let h = pedaco.get(i + 1..i + 3)?;
            if !h.bytes().all(|c| c.is_ascii_hexdigit()) {
                return None;
            }
            saida.push(u8::from_str_radix(h, 16).ok()?);
            i += 3;
        } else {
            saida.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8(saida).ok()
}

/// `url.pathname.split("/").map(decodeURIComponent)`: todos os pedaços do caminho, decodificados um a um; `None`
/// se algum não decodifica (a guarda já recusou, mas a resposta é a mesma: 400 "Endereço inválido").
pub(crate) fn pedacos_do_caminho(caminho: &str) -> Option<Vec<String>> {
    caminho.split('/').map(decodificar).collect()
}

/// O pedaço existe e não é vazio (a verdade do JS para `b`, `c` e `d`).
fn tem(p: &Option<String>) -> bool {
    p.as_deref().is_some_and(|s| !s.is_empty())
}

/// `const { dados, ... } = corpo`: corpo null lança TypeError no Node (vira 500 com a mensagem dele); outro
/// valor que não é objeto não tem os campos.
fn campos(corpo: &Value) -> Result<&Map<String, Value>, Erro> {
    static VAZIO: std::sync::OnceLock<Map<String, Value>> = std::sync::OnceLock::new();
    match corpo {
        Value::Object(m) => Ok(m),
        Value::Null => Err(Erro::novo(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Cannot destructure property 'dados' of '(intermediate value)' as it is null.",
        )),
        _ => Ok(VAZIO.get_or_init(Map::new)),
    }
}

/// `{ ...dados }` do JS: objeto copia as chaves; lista e texto viram índices; o resto não traz nada.
pub(crate) fn espalhar(dados: Option<&Value>) -> Map<String, Value> {
    match dados {
        Some(Value::Object(m)) => m.clone(),
        Some(Value::Array(a)) => a
            .iter()
            .enumerate()
            .map(|(i, v)| (i.to_string(), v.clone())) // texto
            .collect(),
        Some(Value::String(s)) => s
            .encode_utf16()
            .enumerate()
            .map(|(i, u)| (i.to_string(), Value::String(String::from_utf16_lossy(&[u])))) // texto
            .collect(),
        _ => Map::new(),
    }
}

/// `camposAlterados`: os campos que mudaram entre duas versões do registro (sem os carimbos), na ordem das chaves
/// de antes e depois, comparados pelo texto JSON.
fn campos_alterados(antes: Option<&Value>, depois: &Value) -> Vec<Value> {
    let vazio = Map::new();
    let a = antes.and_then(Value::as_object).unwrap_or(&vazio);
    let d = depois.as_object().unwrap_or(&vazio);
    let mut chaves: Vec<&String> = Vec::new();
    for k in a.keys().chain(d.keys()) {
        if !chaves.contains(&k) {
            chaves.push(k);
        }
    }
    let texto = |v: Option<&Value>| v.map(crate::json_js::texto);
    chaves
        .into_iter()
        .filter(|k| !["id", "criadoEm", "atualizadoEm"].contains(&k.as_str()))
        .filter(|k| texto(a.get(*k)) != texto(d.get(*k)))
        .map(|k| Value::String(k.clone()))
        .collect()
}

/// `{ id: r.id, nome: r.nome }` dos eventos de projeto.
fn id_e_nome(r: &Value) -> Value {
    detalhe([("id", campo(r, "id")), ("nome", campo(r, "nome"))])
}

pub(crate) async fn despachar(
    State(banco): State<Banco>,
    State(aud): State<Auditoria>,
    eu: Usuario,
    req: Request,
) -> Response {
    let mut pedacos = Vec::new();
    for p in req.uri().path().split('/').skip(2).take(4) {
        match decodificar(p) {
            Some(s) => pedacos.push(Some(s)),
            None => return falha(Erro::novo(StatusCode::BAD_REQUEST, "Endereço inválido")),
        }
    }
    pedacos.resize(4, None);
    let [a, b, c, d]: [Option<String>; 4] = pedacos.try_into().unwrap_or_default();
    let Some(a) = a.filter(|a| !a.is_empty()) else {
        return rota_inexistente().await;
    };
    let metodo = req.method().clone();
    let (get, post) = (metodo == Method::GET, metodo == Method::POST);
    let b_ = b.clone().unwrap_or_default();
    let projetos = a == "projetos";
    let por = auditoria::por(&eu);

    let r: Result<Response, Erro> = if post && tem(&b) && c.as_deref() == Some("restaurar") {
        // "Desfazer" da exclusão: volta da lixeira a cópia mais nova do registro
        match bloqueando(move || banco.restaurar(&a, &b_)).await {
            Ok(Some(reg)) => {
                if projetos {
                    aud.registrar("projeto-restaurado", id_e_nome(&reg), por)
                        .await;
                }
                Ok(responder(StatusCode::OK, &reg))
            }
            Ok(None) => Ok(Erro::novo(StatusCode::NOT_FOUND, NADA_NA_LIXEIRA).into_response()),
            Err(e) => Err(e),
        }
    } else if get && b.as_deref() == Some("lixeira") && !tem(&c) {
        bloqueando(move || banco.lixeira(&a))
            .await
            .map(|l| responder(StatusCode::OK, &Value::Array(l)))
    } else if get && tem(&b) && c.as_deref() == Some("versoes") && !tem(&d) {
        // a lista vem sem os registros; cada versão é lida só quando a tela abre a dela
        bloqueando(move || banco.versoes(&a, &b_)).await.map(|l| {
            let lista = l.iter().map(|v| v.para_json()).collect();
            responder(StatusCode::OK, &Value::Array(lista))
        })
    } else if get && tem(&b) && c.as_deref() == Some("versoes") {
        let d = d.unwrap_or_default();
        bloqueando(move || banco.versao(&a, &b_, &d))
            .await
            .map(|r| match r {
                Some(reg) => responder(StatusCode::OK, &reg),
                None => Erro::novo(StatusCode::NOT_FOUND, VERSAO_NAO_ENCONTRADA).into_response(),
            })
    } else if get && !tem(&b) {
        bloqueando(move || banco.listar(&a))
            .await
            .map(|l| responder(StatusCode::OK, &l.para_json()))
    } else if get {
        bloqueando(move || banco.obter(&a, &b_))
            .await
            .map(|r| match r {
                Some(reg) => responder(StatusCode::OK, &reg),
                None => Erro::novo(StatusCode::NOT_FOUND, "Não encontrado").into_response(),
            })
    } else if post && !tem(&b) {
        match criar(banco, a, req).await {
            Ok(r) => {
                if projetos {
                    aud.registrar("projeto-criado", id_e_nome(&r), por).await;
                }
                Ok(responder(StatusCode::CREATED, &r))
            }
            Err(e) => Err(e),
        }
    } else if metodo == Method::PUT && tem(&b) {
        match atualizar(banco, a, b_, req).await {
            Ok((r, antes, forcar)) => {
                if projetos {
                    let d = detalhe([
                        ("id", campo(&r, "id")),
                        ("nome", campo(&r, "nome")),
                        (
                            "campos",
                            Some(Value::Array(campos_alterados(antes.as_ref(), &r))),
                        ),
                        ("forcado", Some(Value::Bool(forcar))),
                    ]);
                    aud.registrar("projeto-editado", d, por).await;
                }
                Ok(responder(StatusCode::OK, &r))
            }
            Err(e) => Err(e),
        }
    } else if metodo == Method::DELETE && tem(&b) {
        let id = b_.clone();
        let r = bloqueando(move || {
            let antes = if projetos {
                banco.obter(&a, &b_)?
            } else {
                None
            };
            banco.remover(&a, &b_).map(|()| antes)
        })
        .await;
        match r {
            Ok(antes) => {
                if projetos {
                    let nome = antes.as_ref().and_then(|v| campo(v, "nome"));
                    let d = detalhe([("id", Some(Value::String(id))), ("nome", nome)]);
                    aud.registrar("projeto-excluido", d, por).await;
                }
                Ok(responder(StatusCode::NO_CONTENT, &Value::Null))
            }
            Err(e) => Err(e),
        }
    } else {
        Err(Erro::novo(
            StatusCode::METHOD_NOT_ALLOWED,
            "Método não suportado",
        ))
    };
    r.unwrap_or_else(falha)
}

async fn ler(req: Request) -> Result<Value, Erro> {
    ler_json(req.into_body(), None).await
}

/// POST /api/:colecao: o registro criado.
async fn criar(banco: Banco, a: String, req: Request) -> Result<Value, Erro> {
    let corpo = ler(req).await?;
    let dados = campos(&corpo)?.get("dados").cloned();
    // orientações têm ids fixos (crachá, visita, padrões do Zeev) e pedidos de visita só nascem do formulário público
    if a == "orientacoes" || a == "visitas" {
        return Err(Erro::novo(
            StatusCode::BAD_REQUEST,
            "Este registro não se cria por aqui",
        ));
    }
    if let Some(m) = esquema::validar(&a, dados.as_ref(), None) {
        return Err(Erro::novo(StatusCode::BAD_REQUEST, m));
    }
    // { ...dados, id: undefined }: o banco sorteia o id
    let mut registro = espalhar(dados.as_ref());
    registro.insert("id".into(), Value::Null);
    bloqueando(move || banco.salvar_lida(&a, Value::Object(registro), VersaoLida::Nenhuma)).await
}

/// PUT /api/:colecao/:id: o registro gravado, o de antes (só em projetos, para a auditoria) e o `forcar`.
async fn atualizar(
    banco: Banco,
    a: String,
    b: String,
    req: Request,
) -> Result<(Value, Option<Value>, bool), Erro> {
    let corpo = ler(req).await?;
    let m = campos(&corpo)?;
    let (dados, versao) = (m.get("dados").cloned(), m.get("versao").cloned());
    let forcar = verdadeiro(m.get("forcar"));
    // sem a versão lida, quem salva sobrescreve às cegas o que o outro PC gravou: só com forcar explícito
    if versao.is_none() && !forcar {
        return Err(Erro::novo(
            StatusCode::BAD_REQUEST,
            "Mande a versão lida (versao = atualizadoEm) ou forcar: true",
        ));
    }
    if let Some(msg) = esquema::validar(&a, dados.as_ref(), Some(&b)) {
        return Err(Erro::novo(StatusCode::BAD_REQUEST, msg));
    }
    let mut registro = espalhar(dados.as_ref());
    registro.insert("id".into(), Value::String(b.clone()));
    bloqueando(move || {
        let antes = if a == "projetos" {
            banco.obter(&a, &b)?
        } else {
            None
        };
        // forcar ? undefined : versao (null ou número nunca batem com o atualizadoEm: sempre conflito)
        let lida = match (&versao, forcar) {
            (_, true) | (None, _) => VersaoLida::Nenhuma,
            (Some(Value::String(v)), false) => VersaoLida::Texto(v),
            (Some(_), false) => VersaoLida::NaoTexto,
        };
        let r = banco.salvar_lida(&a, Value::Object(registro), lida)?;
        Ok::<_, crate::banco::ErroBanco>((r, antes, forcar))
    })
    .await
}

#[cfg(test)]
mod testes {
    use super::*;
    use serde_json::json;

    #[test]
    fn campos_alterados_como_o_node() {
        let antes =
            json!({ "id": "p1", "nome": "A", "area": "X", "pep": [1], "atualizadoEm": "t1" });
        let depois =
            json!({ "id": "p1", "nome": "B", "pep": [1], "novo": null, "atualizadoEm": "t2" });
        assert_eq!(
            campos_alterados(Some(&antes), &depois),
            [json!("nome"), json!("area"), json!("novo")]
        );
        assert_eq!(
            campos_alterados(None, &json!({ "id": "p", "nome": "A" })),
            [json!("nome")]
        );
    }

    #[test]
    fn espalhar_como_o_spread_do_js() {
        assert_eq!(espalhar(None), Map::new());
        assert_eq!(espalhar(Some(&json!(5))), Map::new());
        assert_eq!(
            Value::Object(espalhar(Some(&json!(["x", 1])))),
            json!({ "0": "x", "1": 1 })
        );
        assert_eq!(
            Value::Object(espalhar(Some(&json!("ab")))),
            json!({ "0": "a", "1": "b" })
        );
    }

    #[test]
    fn decodifica_cada_pedaco() {
        assert_eq!(decodificar("ID%20RUIM").as_deref(), Some("ID RUIM"));
        assert_eq!(decodificar("a%2Fb").as_deref(), Some("a/b"));
        assert_eq!(decodificar("a+b").as_deref(), Some("a+b"));
        assert_eq!(decodificar("%E0%A4%A"), None);
    }
}
