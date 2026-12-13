//! Resumo de um FAST para apresentação (server/resumo-fast.mjs e a rota de server/rotas/integracoes.mjs):
//!
//!   GET  /api/resumo-fast/<numero>             o resumo guardado em `dados/resumos-fast/<numero>.json` (ou null)
//!   POST /api/resumo-fast/<numero>[?refazer=1] o guardado; sem ele (ou com refazer), pede outro à IA e grava
//!
//! O prompt e a pergunta à IA ficam com o código de server/, pelo ajudante `ia` (ação `resumo-fast`, com o
//! snapshot "ultimo" do EngV10); a leitura e a gravação do arquivo são aqui. Todo erro do POST é 502 `{ erro }`
//! e nada é gravado. O método que a rota não atende segue para o roteador das coleções.

use axum::extract::{Request, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::Router;
use serde_json::{json, Value};

use crate::acesso::Usuario;
use crate::app::Estado;
use crate::arquivos::{Arquivos, Formato};
use crate::erro::{json as responder, Erro};
use crate::ia::PRAZO_RESUMO;
use crate::js;
use crate::rotas::colecoes::{despachar, pedacos_do_caminho};
use crate::rotas::projetos::parametro;

pub fn rotas() -> Router<Estado> {
    let mut r = Router::new();
    for caminho in [
        "/api/resumo-fast/{numero}",
        "/api/resumo-fast/{numero}/",
        "/api/resumo-fast/{numero}/{*resto}",
    ] {
        r = r.route(caminho, get(ler).post(resumir).fallback(despachar));
    }
    r
}

/// O arquivo do resumo: `resumos-fast/${Number(numero)}.json`, com o `String(Number(...))` do JS ("0902" é
/// "902", "1e3" é "1000", "abc" é "NaN", " 12 " é "12", vazio é "0").
fn nome_do_resumo(numero: &str) -> String {
    let n = js::numero(Some(&Value::String(numero.into())));
    let mut buffer = ryu_js::Buffer::new();
    let texto = if n.is_nan() {
        "NaN"
    } else if n.is_infinite() {
        if n > 0.0 {
            "Infinity"
        } else {
            "-Infinity"
        }
    } else {
        buffer.format(n)
    };
    format!("resumos-fast/{texto}.json") // texto
}

/// O `numero` da rota (o `b` do Node, decodificado).
fn numero_da_rota(req: &Request) -> Result<String, Erro> {
    pedacos_do_caminho(req.uri().path())
        .and_then(|p| p.get(3).cloned())
        .ok_or_else(|| Erro::novo(StatusCode::BAD_REQUEST, "Endereço inválido"))
}

/// O `guardado` do Node: `JSON.parse(await fs.readFile(arq, "utf8"))`, ou null se não existe ou não é JSON. O
/// BOM não é tirado (o JSON.parse do Node também falha com ele).
fn guardado(arquivos: &Arquivos, rel: &str) -> Value {
    let Ok(arq) = arquivos.caminho(rel) else {
        return Value::Null;
    };
    std::fs::read(arq)
        .ok()
        .and_then(|b| serde_json::from_str(&String::from_utf8_lossy(&b)).ok())
        .unwrap_or(Value::Null)
}

async fn ler(State(estado): State<Estado>, _eu: Usuario, req: Request) -> Response {
    let numero = match numero_da_rota(&req) {
        Ok(n) => n,
        Err(e) => return e.into_response(),
    };
    let arquivos = Arquivos::novo(&estado.dados);
    responder(
        StatusCode::OK,
        &guardado(&arquivos, &nome_do_resumo(&numero)),
    )
}

async fn resumir(State(estado): State<Estado>, _eu: Usuario, req: Request) -> Response {
    let numero = match numero_da_rota(&req) {
        Ok(n) => n,
        Err(e) => return e.into_response(),
    };
    let refazer =
        parametro(req.uri().query().unwrap_or_default(), "refazer").as_deref() == Some("1");
    // em tarefa própria, como o Node: quem desiste do pedido não interrompe a IA nem a gravação
    let tarefa = tokio::spawn(async move { resumir_e_gravar(&estado, &numero, refazer).await });
    match tarefa.await {
        Ok(Ok(r)) => responder(StatusCode::OK, &r),
        Ok(Err(m)) => Erro::novo(StatusCode::BAD_GATEWAY, m).into_response(),
        Err(e) => Erro::novo(StatusCode::BAD_GATEWAY, e.to_string()).into_response(), // texto
    }
}

/// O `resumir(numero, refazer)` do Node; o erro é a mensagem do 502.
async fn resumir_e_gravar(estado: &Estado, numero: &str, refazer: bool) -> Result<Value, String> {
    let arquivos = Arquivos::novo(&estado.dados);
    let rel = nome_do_resumo(numero);
    if !refazer {
        let g = guardado(&arquivos, &rel);
        if js::verdadeiro(Some(&g)) {
            return Ok(g);
        }
    }
    let engv10 = arquivos.snapshot("engv10").unwrap_or(Value::Null);
    let pedido =
        json!({ "acao": "resumo-fast", "dados": estado.dados, "numero": numero, "engv10": engv10 });
    let r = estado
        .ia
        .perguntar("ia", &pedido, PRAZO_RESUMO)
        .await
        .map_err(|f| f.mensagem)?;
    arquivos
        .com_trava(&rel, || {
            arquivos.gravar_json_com(&rel, &r, Formato::Atomico)
        })
        .and_then(|g| g)
        .map_err(|e| e.to_string())?; // texto
    Ok(r)
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn nome_do_resumo_como_o_number_do_js() {
        for (numero, nome) in [
            ("0902", "902"),
            ("1e3", "1000"),
            ("abc", "NaN"),
            (" 12 ", "12"),
            ("", "0"),
            ("902", "902"),
            ("-0", "0"),
            ("0.5", "0.5"),
            ("1e21", "1e+21"),
            ("Infinity", "Infinity"),
        ] {
            assert_eq!(
                nome_do_resumo(numero),
                format!("resumos-fast/{nome}.json"), // texto
                "{numero:?}"
            );
        }
    }
}
