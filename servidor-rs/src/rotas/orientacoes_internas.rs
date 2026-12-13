//! Rotas internas (com sessão) das Orientações (server/rotas/orientacoes.mjs, parte interna):
//!   GET    /api/orientacoes/<ori_cracha|ori_visita>/anexos        lista dos anexos da página
//!   GET    /api/orientacoes/<pagina>/anexo/<nome>                 o anexo (como a rota pública)
//!   POST   /api/orientacoes/<pagina>/anexo                        envia um anexo ({ nome, base64 })
//!   DELETE /api/orientacoes/<pagina>/anexo/<nome>                 manda o anexo para a lixeira
//!   POST   /api/visitas/<id>/zeev                                 "Preparar no Zeev" do pedido de visita
//!
//! Como no Node, o roteador olha só os pedaços `b`, `c` e o nome (sexto pedaço); o que não é dele segue para as
//! coleções genéricas (o conteúdo das páginas e os pedidos passam por elas).

use axum::body::Body;
use axum::extract::{Request, State};
use axum::http::{Method, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::any;
use axum::Router;
use serde_json::{json, Value};

use crate::acesso::Usuario;
use crate::app::Estado;
use crate::arquivos::Arquivos;
use crate::auditoria::{self, campo, detalhe};
use crate::banco::{iso, Banco};
use crate::corpo::{falha, ler_json};
use crate::erro::{bloqueando, json as responder, Erro};
use crate::js;
use crate::orientacoes::anexos::{self, FalhaRemover, EXT_ANEXO_PUBLICO, ORIENTACOES};
use crate::orientacoes::{rotas::enviar_anexo, zeev, ID_PADROES_ZEEV};
use crate::rotas::colecoes::{despachar, pedacos_do_caminho};

/// Anexo de até ~15 MB (em base64 cresce 4/3).
const LIMITE_ANEXO: usize = 21 * 1024 * 1024;
/// O corpo do "Preparar no Zeev" só traz `validar`.
const LIMITE_ZEEV: usize = 4096;

pub fn rotas() -> Router<Estado> {
    Router::new()
        .route("/api/orientacoes/{b}/{*resto}", any(orientacoes))
        .route("/api/visitas/{b}/{*resto}", any(visitas))
}

fn pedacos(req: &Request) -> Result<Vec<String>, Response> {
    pedacos_do_caminho(req.uri().path())
        .ok_or_else(|| falha(Erro::novo(StatusCode::BAD_REQUEST, "Endereço inválido")))
}

fn pedaco(p: &[String], i: usize) -> &str {
    p.get(i).map(String::as_str).unwrap_or("")
}

fn recusa(status: StatusCode, mensagem: impl Into<String>) -> Response {
    Erro::novo(status, mensagem).into_response()
}

async fn orientacoes(State(estado): State<Estado>, eu: Usuario, req: Request) -> Response {
    let p = match pedacos(&req) {
        Ok(p) => p,
        Err(r) => return r,
    };
    let (b, c, nome) = (pedaco(&p, 3), pedaco(&p, 4), pedaco(&p, 5));
    if !anexos::pagina_com_anexos(b) || (c != "anexos" && c != "anexo") {
        return despachar(
            State(estado.banco.clone()),
            State(estado.auditoria.clone()),
            eu,
            req,
        )
        .await;
    }
    let (b, nome) = (b.to_string(), nome.to_string()); // texto
    let arquivos = Arquivos::novo(estado.dados.clone());
    let m = req.method().clone();
    if c == "anexos" && m == Method::GET {
        let lista =
            bloqueando(move || Ok::<_, Erro>(anexos::listar(&arquivos, &ORIENTACOES, &b))).await;
        return match lista {
            Ok(Ok(l)) => responder(StatusCode::OK, &Value::Array(l)),
            Ok(Err(m)) => recusa(StatusCode::BAD_REQUEST, m),
            Err(e) => e.into_response(),
        };
    }
    if c == "anexo" && m == Method::GET && !nome.is_empty() {
        return enviar_anexo(&estado, &b, &nome).await;
    }
    if c == "anexo" && m == Method::POST && nome.is_empty() {
        return enviar(&estado, &eu, arquivos, b, req.into_body()).await;
    }
    if c == "anexo" && m == Method::DELETE && !nome.is_empty() {
        let agora = estado.banco.relogio().agora();
        let (pagina, arquivo) = (b.clone(), nome.clone());
        let r = bloqueando(move || {
            Ok::<_, Erro>(anexos::remover(&arquivos, &ORIENTACOES, &b, &nome, agora))
        })
        .await;
        return match r {
            Ok(Ok(())) => {
                let d = json!({ "pagina": pagina, "arquivo": arquivo });
                estado
                    .auditoria
                    .registrar("anexo-orientacao-removido", d, auditoria::por(&eu))
                    .await;
                responder(StatusCode::NO_CONTENT, &Value::Null)
            }
            Ok(Err(FalhaRemover::NaoExiste(_))) => {
                recusa(StatusCode::NOT_FOUND, "Anexo não encontrado")
            }
            Ok(Err(FalhaRemover::Mensagem(m))) => recusa(StatusCode::BAD_REQUEST, m),
            Err(e) => e.into_response(),
        };
    }
    recusa(StatusCode::METHOD_NOT_ALLOWED, "Método não suportado")
}

/// `path.extname(String(original ?? "")).toLowerCase()` do nome completo (com pasta) que a tela mandou.
fn extensao_do_original(original: &str) -> String {
    anexos::extensao(anexos::nome_base(original)).to_lowercase()
}

/// POST do anexo: dentro do `try` da rota, todo erro que não é de validação vira 400 com a mensagem (inclusive o
/// corpo grande demais e o JSON inválido).
async fn enviar(
    estado: &Estado,
    eu: &Usuario,
    arquivos: Arquivos,
    pagina: String,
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
    if !EXT_ANEXO_PUBLICO.contains(&extensao_do_original(&original).as_str()) {
        return recusa(
            StatusCode::BAD_REQUEST,
            format!(
                // texto
                "Só {}: o anexo sai na página pública",
                EXT_ANEXO_PUBLICO.join(", ")
            ),
        );
    }
    let base64 = js::texto_ou_vazio(corpo.get("base64"));
    let pag = pagina.clone();
    let r = bloqueando(move || {
        Ok::<_, Erro>(anexos::salvar(
            &arquivos,
            &ORIENTACOES,
            &pag,
            &original,
            &base64,
        ))
    })
    .await;
    match r {
        Ok(Ok(nome)) => {
            let d = json!({ "pagina": pagina, "arquivo": nome });
            estado
                .auditoria
                .registrar("anexo-orientacao", d, auditoria::por(eu))
                .await;
            responder(StatusCode::CREATED, &json!({ "nome": nome }))
        }
        Ok(Err(m)) => recusa(StatusCode::BAD_REQUEST, m),
        Err(e) => e.into_response(),
    }
}

async fn visitas(State(estado): State<Estado>, eu: Usuario, req: Request) -> Response {
    let p = match pedacos(&req) {
        Ok(p) => p,
        Err(r) => return r,
    };
    let (b, c) = (pedaco(&p, 3).to_string(), pedaco(&p, 4)); // texto
    if b.is_empty() || c != "zeev" || req.method() != Method::POST {
        return despachar(
            State(estado.banco.clone()),
            State(estado.auditoria.clone()),
            eu,
            req,
        )
        .await;
    }
    preparar_no_zeev(estado, eu, b, req.into_body())
        .await
        .unwrap_or_else(|r| r)
}

async fn obter(
    banco: &Banco,
    colecao: &'static str,
    id: String,
) -> Result<Option<Value>, Response> {
    let banco = banco.clone();
    bloqueando(move || banco.obter(colecao, &id))
        .await
        .map_err(IntoResponse::into_response)
}

async fn salvar(banco: &Banco, colecao: &'static str, dados: Value) -> Result<(), Response> {
    let banco = banco.clone();
    bloqueando(move || banco.salvar(colecao, dados, None))
        .await
        .map(|_| ())
        .map_err(IntoResponse::into_response)
}

/// "Preparar no Zeev": monta o formulário pelos padrões, valida ou preenche (ponte na nuvem, MCP no PC) e, se
/// abriu, marca o pedido como preparado e guarda o centro de custo usado.
async fn preparar_no_zeev(
    estado: Estado,
    eu: Usuario,
    id: String,
    corpo: Body,
) -> Result<Response, Response> {
    if eu.0.get("email").and_then(Value::as_str) == Some("sistema") {
        return Err(recusa(
            StatusCode::FORBIDDEN,
            "Só um usuário prepara o pedido no Zeev",
        ));
    }
    let banco = &estado.banco;
    let Some(pedido) = obter(banco, "visitas", id.clone()).await? else {
        return Err(recusa(StatusCode::NOT_FOUND, "Pedido não encontrado"));
    };
    let corpo = ler_json(corpo, Some(LIMITE_ZEEV)).await.map_err(falha)?;
    if corpo.is_null() {
        return Err(recusa(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Cannot destructure property 'validar' of '(intermediate value)' as it is null.",
        ));
    }
    let validar = js::verdadeiro(corpo.get("validar"));
    let padroes = obter(banco, "orientacoes", ID_PADROES_ZEEV.to_string()).await?; // texto
    let form = zeev::montar_visita_zeev(&pedido, padroes.as_ref())
        .map_err(|m| recusa(StatusCode::BAD_REQUEST, m))?;
    let ponte = estado.ponte.as_deref();
    if validar {
        let r = zeev::validar(ponte, &form)
            .await
            .map_err(IntoResponse::into_response)?;
        return Ok(responder(StatusCode::OK, &r));
    }
    let r = zeev::preencher(ponte, &form)
        .await
        .map_err(IntoResponse::into_response)?;
    let d = detalhe([
        ("id", Some(Value::String(id.clone()))),
        ("ok", campo(&r, "ok")),
    ]);
    estado
        .auditoria
        .registrar("visita-zeev-preparada", d, auditoria::por(&eu))
        .await;
    if js::verdadeiro(r.get("ok")) {
        // o centro de custo usado fica no pedido (preparar de novo usa o mesmo) e vira o "último" para o próximo
        let centro = zeev::centro_do_pedido(&pedido, padroes.as_ref());
        let agora = iso(banco.relogio().agora());
        let mut marca =
            json!({ "id": id, "estado": "preparado", "zeev": { "preparadoEm": agora } });
        if let Some(c) = centro.as_ref().filter(|c| js::verdadeiro(Some(c))) {
            marca["centroCusto"] = c.clone();
        }
        salvar(banco, "visitas", marca).await?;
        if let Some(c) = centro.filter(|c| js::verdadeiro(Some(c))) {
            if !js::verdadeiro(pedido.get("centroCusto")) {
                salvar(
                    banco,
                    "orientacoes",
                    json!({ "id": ID_PADROES_ZEEV, "ultimoCentroCusto": c }),
                )
                .await?;
            }
        }
    }
    Ok(responder(StatusCode::OK, &r))
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn extensao_do_nome_com_pasta() {
        assert_eq!(extensao_do_original("pasta/Outro Guia.PDF"), ".pdf");
        assert_eq!(extensao_do_original("programa.exe"), ".exe");
        assert_eq!(extensao_do_original("undefined"), "");
        assert_eq!(extensao_do_original("pasta.pdf/x"), "");
        assert_eq!(extensao_do_original(".pdf"), "");
        assert_eq!(extensao_do_original("pasta.pdf/"), ".pdf");
    }
}
