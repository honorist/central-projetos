//! Sistema de demandas do contrato fixo (o bloco de demandas de server/rotas/integracoes.mjs, com o
//! server/demandas-nuvem.mjs da nuvem):
//!   POST /api/demandas/entrar                  a janela de login abre só no PC do trabalho: aqui, 400
//!   GET  /api/demandas/sessao                  a sessão, conferida pelo PC (`demandas:sessao`)
//!   POST /api/demandas/demandas                demanda nova, já confirmada na tela (`demandas:criar`)
//!   GET  /api/demandas/demandas/:id            detalhe (`demandas:detalhe`)
//!   PUT  /api/demandas/demandas/:id            prévia ou gravação da edição (`demandas:editar`)
//!   POST /api/demandas/demandas/:id/melhorar   sugestão do Claude para a descrição (não grava; ajudante `demandas`)
//!   GET/PUT /api/demandas/vinculos             vínculo demanda -> projeto (`demandas-vinculos.json`)
//!
//! Sessão, criar, detalhe e editar (etapa 10): com o cliente do MCP no volume e a sessão da Cloudflare em dia
//! ([`crate::ponte::demandas_nuvem`]), rodam na própria nuvem pelo ajudante `demandas`; sem isso, ou se a nuvem leva
//! "sessão vencida" no meio, vão ao PC pela ponte como antes (no PC, sem a ponte da nuvem, respondem que a ponte não
//! está configurada). Todo erro é 400 com a mensagem, como o `catch` do Node, até o do JSON do corpo e o da ponte.
//! O que nenhuma rota atende segue para as coleções.

use std::time::Duration;

use axum::extract::{Request, State};
use axum::http::{Method, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::any;
use axum::Router;
use serde_json::{json, Map, Value};

use crate::acesso::Usuario;
use crate::ajudante;
use crate::app::Estado;
use crate::arquivos::{Arquivos, Formato};
use crate::auditoria::{self, campo, detalhe};
use crate::corpo::ler_json;
use crate::erro::{bloqueando, json as responder, Erro};
use crate::js;
use crate::orientacoes::zeev::{pedir_ao_pc, PedidoAoPc};
use crate::rotas::colecoes::{despachar, espalhar, pedacos_do_caminho};

const VINCULOS: &str = "demandas-vinculos.json";
/// `ESPERA_ACAO_MS` de server/demandas-nuvem.mjs: criar pode renovar a Cloudflare pelo Outlook (até ~3 min).
const ESPERA_ACAO: Duration = Duration::from_millis(200_000);
const PONTE_SEM_CHAVE: &str =
    "A ponte com o PC não está configurada: o sistema de demandas só abre na Central do PC do trabalho";
const PC_NAO_RESPONDEU: &str = "O PC do trabalho não respondeu a tempo. Se era uma demanda nova, ela pode ter sido criada mesmo assim: confira a lista antes de tentar de novo";
const ENTRAR_NO_PC: &str =
    "O login da Cloudflare abre uma janela no PC: use \"Entrar\" na Central do PC do trabalho";
const ESCREVA: &str = "Escreva ao menos o título ou um rascunho da descrição.";
const SEM_ID: &str = "Vínculo sem o id da demanda.";
/// O ajudante na nuvem: o mesmo prazo que a nuvem espera o PC.
const PRAZO_NA_NUVEM: Duration = ESPERA_ACAO;
/// A classe do erro de sessão do cliente do MCP (a cadeia de classes que o ajudante devolve).
const ERRO_SESSAO: &str = "ErroSessaoCloudflare";
/// O Claude tem até 300 s no Node (`perguntarTarefa("demandas", ..., 300000)`); o ajudante, 30 s a mais, para a
/// mensagem do Node chegar antes.
const PRAZO_MELHORAR: Duration = Duration::from_secs(330);

pub fn rotas() -> Router<Estado> {
    Router::new()
        .route("/api/demandas", any(atender))
        .route("/api/demandas/", any(atender))
        .route("/api/demandas/{*resto}", any(atender))
}

fn recusa(m: impl Into<String>) -> Erro {
    Erro::novo(StatusCode::BAD_REQUEST, m)
}

async fn atender(State(estado): State<Estado>, eu: Usuario, req: Request) -> Response {
    let Some(p) = pedacos_do_caminho(req.uri().path()) else {
        return Erro::novo(StatusCode::BAD_REQUEST, "Endereço inválido").into_response();
    };
    let b = p.get(3).cloned().unwrap_or_default();
    let c = p.get(4).cloned().unwrap_or_default();
    // `url.pathname.split("/").map(decodeURIComponent)[5] === "melhorar"`
    let melhorar = p.get(5).map(String::as_str) == Some("melhorar");
    let metodo = req.method().clone();
    let r = match (b.as_str(), &metodo) {
        ("entrar", &Method::POST) => {
            estado
                .auditoria
                .registrar("demandas-entrar", json!({}), auditoria::por(&eu))
                .await;
            Err(recusa(ENTRAR_NO_PC))
        }
        ("sessao", &Method::GET) => sessao(&estado).await,
        ("demandas", &Method::POST) if c.is_empty() => criar(&estado, &eu, req).await,
        ("demandas", &Method::GET) if !c.is_empty() && !melhorar => {
            sistema(&estado, "demandas:detalhe", json!({ "codigo": c })).await
        }
        ("demandas", &Method::POST) if !c.is_empty() && melhorar => {
            melhorar_descricao(&estado, req).await
        }
        ("demandas", &Method::PUT) if !c.is_empty() && !melhorar => {
            editar(&estado, &eu, &c, req).await
        }
        ("vinculos", &Method::GET) => {
            let arquivos = Arquivos::novo(estado.dados.clone());
            bloqueando(move || Ok::<_, Erro>(ler_vinculos(&arquivos))).await
        }
        ("vinculos", &Method::PUT) => gravar_vinculo(&estado, req).await,
        _ => {
            return despachar(
                State(estado.banco.clone()),
                State(estado.auditoria.clone()),
                eu,
                req,
            )
            .await
        }
    };
    match r {
        Ok(v) => responder(StatusCode::OK, &v),
        // todo erro do bloco é o 400 do `catch`, até o 413 e o 500 que não existem no Node aqui
        Err(e) => recusa(e.mensagem).into_response(),
    }
}

/// `lerCorpo(req)` (sem teto): JSON inválido é o erro do V8.
async fn corpo(req: Request) -> Result<Value, Erro> {
    ler_json(req.into_body(), None).await
}

/// O `pedir` de `criarDemandasPelaPonte`: sem chave, o PC que não responde em 200 s e o erro do PC ou da fila.
async fn pc(estado: &Estado, tarefa: &str, carga: Value) -> Result<Value, Erro> {
    let pedido = PedidoAoPc {
        tarefa,
        carga,
        sem_chave: PONTE_SEM_CHAVE,
        grande: None,
        se_demorar: PC_NAO_RESPONDEU,
        espera: ESPERA_ACAO,
    };
    pedir_ao_pc(estado.ponte.as_deref(), pedido)
        .await
        .map_err(recusa)
}

/// Uma demanda criada ou editada por vez na nuvem: cada pedido é um processo do ajudante, e a trava de "já está sendo
/// criada" do Node vive no processo. Em fila, o segundo clique acha a primeira e responde "duplicada".
fn trava_de_gravacao() -> &'static tokio::sync::Mutex<()> {
    static T: std::sync::OnceLock<tokio::sync::Mutex<()>> = std::sync::OnceLock::new();
    T.get_or_init(|| tokio::sync::Mutex::new(()))
}

/// O pedido do ajudante `demandas` para a ação da ponte: `{ acao, dados, campos?, codigo? }`.
fn pedido_na_nuvem(estado: &Estado, tarefa: &str, carga: &Value) -> Value {
    let acao = tarefa.trim_start_matches("demandas:");
    let mut p = json!({ "acao": acao, "dados": estado.dados });
    match acao {
        "criar" => p["campos"] = carga.clone(),
        "detalhe" => p["codigo"] = carga.get("codigo").cloned().unwrap_or(Value::Null),
        "editar" => {
            let mut campos = espalhar(Some(carga));
            p["codigo"] = campos.remove("codigo").unwrap_or(Value::Null);
            p["campos"] = Value::Object(campos);
        }
        _ => {}
    }
    p
}

/// Sessão, criar, detalhe e editar: na nuvem quando ela atende sozinha; senão (ou com a sessão vencida no meio, e
/// a chave da ponte gerada) pelo PC.
async fn sistema(estado: &Estado, tarefa: &str, carga: Value) -> Result<Value, Erro> {
    let Some(ponte) = estado.ponte.as_deref().filter(|p| p.demandas_na_nuvem()) else {
        return pc(estado, tarefa, carga).await;
    };
    let pedido = pedido_na_nuvem(estado, tarefa, &carga);
    let grava = matches!(tarefa, "demandas:criar" | "demandas:editar");
    let _vez = if grava {
        Some(trava_de_gravacao().lock().await)
    } else {
        None
    };
    match ajudante::rodar("demandas", &pedido, PRAZO_NA_NUVEM).await {
        // a sessão conferida e vencida: o ajudante já marcou; o PC confere a dele
        Ok(r)
            if tarefa == "demandas:sessao"
                && r.get("cloudflare").and_then(Value::as_str) != Some("ok")
                && ponte.tem_chave() =>
        {
            pc(estado, tarefa, carga).await
        }
        Ok(r) => Ok(r),
        Err(f) if f.classes.iter().any(|c| c == ERRO_SESSAO) && ponte.tem_chave() => {
            pc(estado, tarefa, carga).await
        }
        Err(f) => Err(recusa(f.mensagem)),
    }
}

/// `r.campo` do JS: nulo ou ausente lança o TypeError do Node.
fn propriedade<'a>(r: &'a Value, k: &str) -> Result<Option<&'a Value>, Erro> {
    match r {
        Value::Null => Err(recusa(format!(
            // texto
            "Cannot read properties of null (reading '{k}')"
        ))),
        _ => Ok(r.get(k)),
    }
}

/// `{ ...(await demandas.sessao()), janelaAberta: false }` (na nuvem nenhuma janela abre aqui).
async fn sessao(estado: &Estado) -> Result<Value, Erro> {
    let r = sistema(estado, "demandas:sessao", json!({})).await?;
    let mut m = espalhar(Some(&r));
    m.insert("janelaAberta".into(), Value::Bool(false));
    Ok(Value::Object(js::ordem_de_chaves(m)))
}

/// Demanda nova: os campos vão ao PC (`campos ?? {}`); criada, audita `demandas-demanda-criada { codigo, titulo }`.
async fn criar(estado: &Estado, eu: &Usuario, req: Request) -> Result<Value, Erro> {
    let campos = match corpo(req).await? {
        Value::Null => json!({}),
        v => v,
    };
    let r = sistema(estado, "demandas:criar", campos).await?;
    if js::verdadeiro(propriedade(&r, "criada")?) {
        let demanda = r.get("demanda").cloned().unwrap_or(Value::Null);
        estado
            .auditoria
            .registrar(
                "demandas-demanda-criada",
                detalhe([
                    ("codigo", campo(&demanda, "codigo")),
                    ("titulo", campo(&demanda, "titulo")),
                ]),
                auditoria::por(eu),
            )
            .await;
    }
    Ok(r)
}

/// Edição: `{ ...campos, codigo }` ao PC; gravada, audita `demandas-demanda-editada { codigo, campos }` com o nome de
/// cada campo mudado.
async fn editar(estado: &Estado, eu: &Usuario, codigo: &str, req: Request) -> Result<Value, Erro> {
    let campos = corpo(req).await?;
    let mut carga = espalhar(Some(&campos));
    carga.insert("codigo".into(), json!(codigo));
    let r = sistema(estado, "demandas:editar", Value::Object(carga)).await?;
    if js::verdadeiro(propriedade(&r, "editada")?) {
        let nomes: Vec<Value> = match r.get("mudancas") {
            Some(Value::Array(l)) => l
                .iter()
                .map(|x| match x {
                    Value::Null => Err(recusa("Cannot read properties of null (reading 'campo')")),
                    _ => Ok(x.get("campo").cloned().unwrap_or(Value::Null)),
                })
                .collect::<Result<_, _>>()?,
            None => {
                return Err(recusa(
                    "Cannot read properties of undefined (reading 'map')",
                ))
            }
            Some(Value::Null) => {
                return Err(recusa("Cannot read properties of null (reading 'map')"))
            }
            Some(_) => return Err(recusa("r.mudancas.map is not a function")),
        };
        estado
            .auditoria
            .registrar(
                "demandas-demanda-editada",
                json!({ "codigo": codigo, "campos": nomes }),
                auditoria::por(eu),
            )
            .await;
    }
    Ok(r)
}

/// "Melhorar com Claude": sem título nem descrição, 400 aqui mesmo; o resto no `melhorar` do Node pelo ajudante
/// (travessão vira hífen, até 8000 caracteres).
async fn melhorar_descricao(estado: &Estado, req: Request) -> Result<Value, Erro> {
    let campos = corpo(req).await?;
    if js::aparado(campos.get("titulo")).is_empty()
        && js::aparado(campos.get("descricao")).is_empty()
    {
        return Err(recusa(ESCREVA));
    }
    let pedido = json!({ "acao": "melhorar", "dados": estado.dados, "campos": campos });
    estado
        .ia
        .perguntar("demandas", &pedido, PRAZO_MELHORAR)
        .await
        .map_err(|f| recusa(f.mensagem))
}

/// `lerVinculos`: o arquivo como o `JSON.parse` dá (chaves na ordem do JS); ausente ou ilegível, `{}`.
fn ler_vinculos(arquivos: &Arquivos) -> Value {
    arquivos
        .ler_json(VINCULOS)
        .map_or_else(|| json!({}), js::em_ordem_js)
}

/// `gravarVinculo(demandaId, projetoId)`: o id só com dígitos; projeto vazio desfaz o vínculo. Ler, mudar e gravar
/// dentro da trava do arquivo; devolve o mapa inteiro.
async fn gravar_vinculo(estado: &Estado, req: Request) -> Result<Value, Erro> {
    let c = corpo(req).await?;
    if c.is_null() {
        return Err(recusa(
            "Cannot destructure property 'demandaId' of '(intermediate value)' as it is null.",
        ));
    }
    let id = js::texto_ou_vazio(c.get("demandaId"));
    if id.is_empty() || !id.chars().all(|ch| ch.is_ascii_digit()) {
        return Err(recusa(SEM_ID));
    }
    let projeto = c
        .get("projetoId")
        .filter(|v| js::verdadeiro(Some(v)))
        .map(|v| js::texto(Some(v)));
    let arquivos = Arquivos::novo(estado.dados.clone());
    bloqueando(move || {
        arquivos
            .com_trava(VINCULOS, || {
                let mut v = match ler_vinculos(&arquivos) {
                    Value::Object(m) => m,
                    _ => Map::new(),
                };
                match projeto {
                    Some(p) => {
                        v.insert(id, Value::String(p));
                    }
                    None => {
                        v.shift_remove(&id);
                    }
                }
                let v = Value::Object(js::ordem_de_chaves(v));
                arquivos
                    .gravar_json_com(VINCULOS, &v, Formato::Atomico)
                    .map(|()| v)
            })
            .and_then(|r| r)
            .map_err(|e| recusa(e.to_string())) // texto
    })
    .await
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn vinculos_ilegiveis_valem_vazio() {
        let t = tempfile::tempdir().unwrap();
        let a = Arquivos::novo(t.path());
        assert_eq!(ler_vinculos(&a), json!({}));
        std::fs::write(t.path().join(VINCULOS), "{ruim").unwrap();
        assert_eq!(ler_vinculos(&a), json!({}));
        std::fs::write(t.path().join(VINCULOS), r#"{"30":"c","4":"b","x":"a"}"#).unwrap();
        assert_eq!(
            crate::json_js::texto(&ler_vinculos(&a)),
            r#"{"4":"b","30":"c","x":"a"}"#
        );
    }
}
