//! Rotas de cada projeto (server/rotas/projetos-arquivos.mjs, trecho `/api/projetos/:id/...`): aba Arquivos
//! (lista, navegar, novidades, SharePoint, status do OneDrive, busca no conteúdo, abrir), "Trazer do GreenDocs",
//! envio de arquivo, ata de implantação, organograma e cronograma.
//!
//! Dois modos, como no Node:
//! - sem a pasta "01 - Projetos" aqui (a nuvem), a aba Arquivos responde pela lista que o PC do trabalho mandou
//!   (`integracoes/arquivos/ultimo.json`, em [`indice`]) e "abrir" vira o link do SharePoint;
//! - com a pasta (o PC), a lista, o status do OneDrive, o link do SharePoint, a busca e o abrir no Explorer rodam
//!   no mesmo código de server/ pelo ajudante `projeto` (servidor-rs/ajudante/projeto.mjs); o envio de arquivo é
//!   gravado aqui, em [`pasta`], sem nunca sair da pasta do projeto.
//!
//! GreenDocs: na nuvem vai ao PC pela fila da ponte (porte de `criarDesenhosPelaPonte` de
//! server/greendocs-nuvem.mjs; sem chave, a mensagem do Node); no PC, pelo ajudante. O organograma e a ata usam o
//! código do Node pelo ajudante; o banco e os arquivos da pasta de dados ficam com o Rust.
//!
//! Como no Node, só o terceiro pedaço do caminho conta (`/api/projetos/:id/<ação>/...`); método que a rota não
//! atende segue para o roteador das coleções (`despachar`).

mod indice;
mod pasta;

use std::sync::OnceLock;
use std::time::Duration;

use axum::body::Body;
use axum::extract::{Request, State};
use axum::http::{header, Method, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{any, get, post, put, MethodRouter};
use axum::Router;
use base64::Engine;
use serde_json::{json, Map, Value};

use crate::acesso::Usuario;
use crate::ajudante;
use crate::app::Estado;
use crate::arquivos::Arquivos;
use crate::auditoria::{self, campo, detalhe};
use crate::corpo::{falha, ler_json};
use crate::erro::{bloqueando, json as responder, Erro};
use crate::esquema;
use crate::js;
use crate::orientacoes::anexos::encode_uri_component;
use crate::orientacoes::zeev::na_nuvem;
use crate::ponte::Ponte;
use crate::rotas::cadastros::{cronogramas, divisoes, pastas};
use crate::rotas::colecoes::{despachar, pedacos_do_caminho};

const NAO_ENCONTRADO: &str = "Projeto não encontrado";
const LIGUE_A_PASTA: &str = "Ligue a pasta do projeto (OneDrive) na configuração do projeto.";
const SEM_CRONOGRAMA: &str = "Projeto sem cronograma ligado";
/// `SO_NO_PC` de server/rotas/projetos-arquivos.mjs.
const SO_NO_PC: &str =
    "Só na Central do PC: aqui na nuvem a lista vem do PC do trabalho e os arquivos abrem no SharePoint.";
const ENVIO_NA_NUVEM: &str = "Enviar arquivo só na Central do PC; aqui na nuvem, arraste direto na pasta do SharePoint (botão SharePoint).";
const SEM_DOCUMENTOS: &str = "Escolha ao menos um documento.";
const PONTE_GD_SEM_CHAVE: &str =
    "A ponte com o PC não está configurada: o GreenDocs grava na pasta do OneDrive do PC do trabalho";
/// `PC_NAO_RESPONDEU` de server/demandas-nuvem.mjs (a prévia sem resposta do PC no prazo).
const PC_NAO_RESPONDEU: &str = "O PC do trabalho não respondeu a tempo. Se era uma demanda nova, ela pode ter sido criada mesmo assim: confira a lista antes de tentar de novo";
/// `ESPERA_PREVIA_MS`: a prévia lê o GreenDocs (segundos).
const ESPERA_PREVIA: Duration = Duration::from_secs(3 * 60);
/// `ESPERA_BAIXAR_MS`: baixar não segura a tela (1.167 documentos levam uns 35 min e o proxy corta a chamada
/// aberta); se o PC ainda não terminou, a resposta é "em andamento" e ele segue baixando para a pasta.
const ESPERA_BAIXAR: Duration = Duration::from_secs(20);
const XLSX: &str = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/// O ajudante que roda o código de server/ destas rotas.
const AJUDANTE: &str = "projeto";
/// Lista, navegar, novidades, SharePoint e abrir: leitura da pasta e do registro do Windows (o PowerShell do
/// SharePoint e do OneDrive tem 30 s).
const PRAZO_PASTA: Duration = Duration::from_secs(90);
/// O status do OneDrive pede ao Windows item a item.
const PRAZO_ONEDRIVE: Duration = Duration::from_secs(60);
/// A busca espera um pouco o índice (ajudante/projeto.mjs) e responde com o que já foi lido.
const PRAZO_CONTEUDO: Duration = Duration::from_secs(60);
/// A ata lê o modelo, preenche e grava o .xlsx.
const PRAZO_ATA: Duration = Duration::from_secs(120);
/// O organograma é só conta (deOrganograma).
const PRAZO_ORGANOGRAMA: Duration = Duration::from_secs(60);
/// GreenDocs no PC: a prévia lê o GreenDocs (a ponte espera 3 min); baixar segura a tela até acabar, como o Node
/// do PC (1.167 documentos levaram uns 35 min).
const PRAZO_GD_PREVIA: Duration = Duration::from_secs(10 * 60);
const PRAZO_GD_BAIXAR: Duration = Duration::from_secs(2 * 3600);

/// As ações da aba Arquivos (`ACOES_ARQUIVOS_PROJETO`): todas passam pelo mesmo bloco, qualquer que seja o método.
const ACOES_ARQUIVOS: [&str; 9] = [
    "arquivos",
    "abrir",
    "pasta",
    "sharepoint",
    "status-onedrive",
    "conteudo",
    "novidades",
    "greendocs-desenhos",
    "greendocs-andamento",
];

pub fn rotas() -> Router<Estado> {
    let mut rotas: Vec<(&str, MethodRouter<Estado>)> = ACOES_ARQUIVOS
        .iter()
        .map(|a| (*a, any(aba_arquivos)))
        .collect();
    rotas.extend([
        ("organograma", put(organograma).fallback(despachar)),
        ("ata-implantacao", post(ata).fallback(despachar)),
        ("arquivo", post(arquivo).fallback(despachar)),
        ("cronograma", get(cronograma).fallback(despachar)),
    ]);
    let mut r = Router::new();
    for (acao, metodo) in rotas {
        for fim in ["", "/", "/{*resto}"] {
            r = r.route(&format!("/api/projetos/{{id}}/{acao}{fim}"), metodo.clone());
        }
    }
    r
}

fn recusa(mensagem: impl Into<String>) -> Erro {
    Erro::novo(StatusCode::BAD_REQUEST, mensagem)
}

fn interno(mensagem: impl Into<String>) -> Erro {
    Erro::novo(StatusCode::INTERNAL_SERVER_ERROR, mensagem)
}

/// `const { campo } = null`: o TypeError do V8, com a mensagem que o Node responde.
fn desestruturar_null(campo: &str) -> String {
    format!("Cannot destructure property '{campo}' of '(intermediate value)' as it is null.")
    // texto
}

/// Um campo do corpo desestruturado: só objeto tem campos (lista, texto e número dão undefined); null é o
/// TypeError do Node.
fn campos_do_corpo(corpo: &Value, primeiro: &str) -> Result<Map<String, Value>, String> {
    match corpo {
        Value::Null => Err(desestruturar_null(primeiro)),
        Value::Object(m) => Ok(m.clone()),
        _ => Ok(Map::new()),
    }
}

/// O id do projeto (`b`, decodificado); `None` se o caminho não decodifica ou o id é vazio (o Node não trata aqui).
fn id_do_caminho(req: &Request) -> Option<String> {
    pedacos_do_caminho(req.uri().path())?
        .get(3)
        .filter(|b| !b.is_empty())
        .cloned()
}

/// `url.searchParams.get(nome)`: o primeiro, com "+" como espaço e %XX decodificado (o que não decodifica fica).
pub(crate) fn parametro(consulta: &str, nome: &str) -> Option<String> {
    fn decodificar(s: &str) -> String {
        let b = s.as_bytes();
        let mut saida = Vec::with_capacity(b.len());
        let mut i = 0;
        while i < b.len() {
            match b[i] {
                b'+' => saida.push(b' '),
                b'%' if i + 2 < b.len()
                    && b[i + 1].is_ascii_hexdigit()
                    && b[i + 2].is_ascii_hexdigit() =>
                {
                    let h = std::str::from_utf8(&b[i + 1..i + 3]).unwrap_or("00");
                    saida.push(u8::from_str_radix(h, 16).unwrap_or(0));
                    i += 2;
                }
                c => saida.push(c),
            }
            i += 1;
        }
        String::from_utf8_lossy(&saida).into_owned()
    }
    consulta
        .split('&')
        .filter(|p| !p.is_empty())
        .map(|p| p.split_once('=').unwrap_or((p, "")))
        .find(|(k, _)| decodificar(k) == nome)
        .map(|(_, v)| decodificar(v))
}

/// `armazem.obter("projetos", id)`: id inválido é 400 (o `tratar` do Node).
async fn obter_projeto(estado: &Estado, id: &str) -> Result<Option<Value>, Erro> {
    let banco = estado.banco.clone();
    let id = id.to_string(); // texto
    bloqueando(move || banco.obter("projetos", &id)).await
}

/// O projeto com a pasta ligada: 404 se não existe, 400 se não tem pasta.
async fn com_pasta(estado: &Estado, id: &str) -> Result<(Value, String), Erro> {
    let p = obter_projeto(estado, id)
        .await?
        .ok_or_else(|| Erro::novo(StatusCode::NOT_FOUND, NAO_ENCONTRADO))?;
    if !js::verdadeiro(p.get("pasta")) {
        return Err(recusa(LIGUE_A_PASTA));
    }
    let pasta = js::texto(p.get("pasta"));
    Ok((p, pasta))
}

/// `indice()` do Node: `None` quando a pasta "01 - Projetos" existe aqui; senão a lista que o PC mandou (ou
/// `{ pastas: null }` sem nenhuma).
async fn indice(estado: &Estado) -> Result<Option<Value>, Erro> {
    let arquivos = Arquivos::novo(estado.dados.clone());
    bloqueando(move || {
        let raiz = pastas::pasta_projetos().map_err(interno)?;
        if raiz.exists() {
            return Ok::<_, Erro>(None);
        }
        Ok(Some(
            arquivos
                .snapshot("arquivos")
                .unwrap_or_else(|| json!({ "pastas": null })),
        ))
    })
    .await
}

/// O código de server/ pelo ajudante; qualquer falha é o 400 com a mensagem (o catch da aba Arquivos).
async fn pelo_ajudante(pedido: Value, prazo: Duration) -> Result<Response, Erro> {
    ajudante::rodar(AJUDANTE, &pedido, prazo)
        .await
        .map(|r| responder(StatusCode::OK, &r))
        .map_err(|f| recusa(f.mensagem))
}

/// O que a aba Arquivos pede: a ação e o método que o bloco do Node atende.
enum Pedido {
    Lista,
    Pasta,
    Novidades,
    SharePoint,
    StatusOneDrive,
    Conteudo,
    Abrir,
    GdPrevia,
    GdBaixar,
    GdAndamento,
    /// Pela lista do PC, qualquer outra combinação é "só no PC"; no PC, segue para as coleções.
    Outro,
}

fn pedido_de(acao: &str, metodo: &Method) -> Pedido {
    let (get, post) = (metodo == Method::GET, metodo == Method::POST);
    match acao {
        "arquivos" if get => Pedido::Lista,
        "pasta" if get => Pedido::Pasta,
        "novidades" if get => Pedido::Novidades,
        "sharepoint" if get => Pedido::SharePoint,
        "status-onedrive" if get => Pedido::StatusOneDrive,
        "conteudo" if get => Pedido::Conteudo,
        "abrir" if post => Pedido::Abrir,
        "greendocs-desenhos" if get => Pedido::GdPrevia,
        "greendocs-desenhos" if post => Pedido::GdBaixar,
        "greendocs-andamento" if get => Pedido::GdAndamento,
        _ => Pedido::Outro,
    }
}

/// O bloco "aba Arquivos do projeto" do Node.
async fn aba_arquivos(State(estado): State<Estado>, eu: Usuario, req: Request) -> Response {
    let Some(id) = id_do_caminho(&req) else {
        return despachar(
            State(estado.banco.clone()),
            State(estado.auditoria.clone()),
            eu,
            req,
        )
        .await;
    };
    let acao = pedacos_do_caminho(req.uri().path())
        .and_then(|p| p.get(4).cloned())
        .unwrap_or_default();
    let (p, pasta) = match com_pasta(&estado, &id).await {
        Ok(x) => x,
        Err(e) => return e.into_response(),
    };
    let consulta = req.uri().query().unwrap_or("").to_string(); // texto
    let pedido = pedido_de(&acao, req.method());
    // Trazer do GreenDocs: na nuvem o pedido vai ao PC pela ponte (segue para o de sempre, lá embaixo)
    if !acao.starts_with("greendocs-") {
        match indice(&estado).await {
            Err(e) => return e.into_response(),
            Ok(Some(idx)) => {
                return pela_lista(&idx, &pasta, pedido, &consulta, req.into_body())
                    .await
                    .map(|v| responder(StatusCode::OK, &v))
                    .unwrap_or_else(|m| recusa(m).into_response())
            }
            Ok(None) => {}
        }
    }
    if matches!(pedido, Pedido::Outro) {
        return despachar(
            State(estado.banco.clone()),
            State(estado.auditoria.clone()),
            eu,
            req,
        )
        .await;
    }
    no_pc(&estado, &eu, p, pasta, pedido, &consulta, req.into_body())
        .await
        .unwrap_or_else(IntoResponse::into_response)
}

/// Nuvem: pela lista que o PC mandou; abrir vira o link do SharePoint. Todo erro é 400 com a mensagem.
async fn pela_lista(
    idx: &Value,
    pasta: &str,
    pedido: Pedido,
    consulta: &str,
    corpo: Body,
) -> Result<Value, String> {
    let rel = parametro(consulta, "rel").unwrap_or_default();
    let desde = parametro(consulta, "desde").filter(|d| !d.is_empty());
    match pedido {
        Pedido::Lista => Ok(indice::com_coleta(indice::arquivos(idx, pasta)?, idx)),
        Pedido::Pasta => Ok(indice::com_coleta(
            indice::nivel(idx, pasta, &rel, desde.as_deref())?,
            idx,
        )),
        Pedido::Novidades => {
            Ok(json!({ "novos": indice::novidades(idx, pasta, desde.as_deref())? }))
        }
        Pedido::SharePoint => Ok(json!({ "url": indice::link(idx, pasta, &rel)? })),
        Pedido::StatusOneDrive => Ok(json!({})),
        Pedido::Conteudo => Ok(indice::conteudo_so_no_pc()),
        Pedido::Abrir => {
            let corpo = ler_json(corpo, None).await.map_err(|e| e.mensagem)?;
            let c = campos_do_corpo(&corpo, "rel")?;
            let r = js::texto_ou_vazio(c.get("rel"));
            Ok(json!({ "ok": true, "url": indice::link(idx, pasta, &r)? }))
        }
        _ => Err(SO_NO_PC.into()),
    }
}

/// PC (a pasta existe aqui) e GreenDocs: o código de server/ pelo ajudante, ou a ponte na nuvem.
async fn no_pc(
    estado: &Estado,
    eu: &Usuario,
    p: Value,
    pasta: String,
    pedido: Pedido,
    consulta: &str,
    corpo: Body,
) -> Result<Response, Erro> {
    let rel = parametro(consulta, "rel").unwrap_or_default();
    let desde = parametro(consulta, "desde")
        .filter(|d| !d.is_empty())
        .map_or(Value::Null, Value::String);
    match pedido {
        Pedido::Lista => {
            pelo_ajudante(json!({ "acao": "arquivos", "pasta": pasta }), PRAZO_PASTA).await
        }
        Pedido::Pasta => {
            pelo_ajudante(
                json!({ "acao": "pasta", "pasta": pasta, "rel": rel, "desde": desde }),
                PRAZO_PASTA,
            )
            .await
        }
        Pedido::Novidades => {
            pelo_ajudante(
                json!({ "acao": "novidades", "pasta": pasta, "desde": desde }),
                PRAZO_PASTA,
            )
            .await
        }
        Pedido::SharePoint => {
            pelo_ajudante(
                json!({ "acao": "sharepoint", "pasta": pasta, "rel": rel }),
                PRAZO_PASTA,
            )
            .await
        }
        Pedido::StatusOneDrive => {
            pelo_ajudante(
                json!({ "acao": "status-onedrive", "pasta": pasta, "rel": rel }),
                PRAZO_ONEDRIVE,
            )
            .await
        }
        Pedido::Conteudo => {
            let q = parametro(consulta, "q").unwrap_or_default();
            pelo_ajudante(
                json!({ "acao": "conteudo", "pasta": pasta, "q": q }),
                PRAZO_CONTEUDO,
            )
            .await
        }
        Pedido::Abrir => {
            let corpo = ler_json(corpo, None)
                .await
                .map_err(|e| recusa(e.mensagem))?;
            let c = campos_do_corpo(&corpo, "rel").map_err(recusa)?;
            let pedido = json!({
                "acao": "abrir", "pasta": pasta,
                "rel": c.get("rel").cloned().unwrap_or(Value::Null),
                "mostrar": c.get("mostrar").cloned().unwrap_or(Value::Null),
            });
            // o ajudante devolve também o caminho aberto, só para a auditoria (a tela recebe `{ ok: true }`)
            let mut r = ajudante::rodar(AJUDANTE, &pedido, PRAZO_PASTA)
                .await
                .map_err(|f| recusa(f.mensagem))?;
            let alvo = r.as_object_mut().and_then(|m| m.shift_remove("alvo"));
            let d = detalhe([("projeto", campo(&p, "id")), ("arquivo", alvo)]);
            estado
                .auditoria
                .registrar("abrir-arquivo-projeto", d, auditoria::por(eu))
                .await;
            Ok(responder(StatusCode::OK, &r))
        }
        // a barra de andamento: na nuvem, o que o PC mandou pela ponte; no PC ficaria na memória do processo que
        // baixa, e aqui cada download roda num ajudante próprio, então não há andamento para mostrar
        Pedido::GdAndamento => {
            let a = if na_nuvem() {
                andamento_pela_ponte(estado.ponte.as_deref(), &p)
            } else {
                Value::Null
            };
            Ok(responder(StatusCode::OK, &json!({ "andamento": a })))
        }
        Pedido::GdPrevia => {
            if na_nuvem() {
                return previa_pela_ponte(estado.ponte.as_deref(), &p, ESPERA_PREVIA)
                    .await
                    .map(|r| responder(StatusCode::OK, &r))
                    .map_err(recusa);
            }
            pelo_ajudante(
                json!({ "acao": "greendocs-previa", "projeto": p, "dados": estado.dados }),
                PRAZO_GD_PREVIA,
            )
            .await
        }
        Pedido::GdBaixar => {
            let corpo = ler_json(corpo, None)
                .await
                .map_err(|e| recusa(e.mensagem))?;
            let c = campos_do_corpo(&corpo, "docIds").map_err(recusa)?;
            let doc_ids = match c.get("docIds") {
                Some(Value::Array(l)) if !l.is_empty() => Value::Array(l.clone()),
                _ => return Err(recusa(SEM_DOCUMENTOS)),
            };
            let r = if na_nuvem() {
                let ids = doc_ids.as_array().map(Vec::as_slice).unwrap_or(&[]);
                baixar_pela_ponte(estado.ponte.as_deref(), &p, ids, ESPERA_BAIXAR)
                    .await
                    .map_err(recusa)?
            } else {
                let pedido = json!({ "acao": "greendocs-baixar", "projeto": p, "docIds": doc_ids, "dados": estado.dados });
                ajudante::rodar(AJUDANTE, &pedido, PRAZO_GD_BAIXAR)
                    .await
                    .map_err(|f| recusa(f.mensagem))?
            };
            // `r.feitos.length` e `r.falhas.length` como o Node: sem eles, o TypeError vira 400 (Ruling)
            let d = detalhe([
                ("projeto", campo(&p, "id")),
                ("baixados", tamanho_de(&r, "feitos")?.map(Value::from)),
                ("falhas", tamanho_de(&r, "falhas")?.map(Value::from)),
            ]);
            estado
                .auditoria
                .registrar("greendocs-desenhos-pasta", d, auditoria::por(eu))
                .await;
            Ok(responder(StatusCode::OK, &r))
        }
        Pedido::Outro => Err(recusa(SO_NO_PC)),
    }
}

/// `r.<chave>.length` do JS, com o TypeError do Node como 400 (`r` nulo também é TypeError).
fn tamanho_de(r: &Value, chave: &str) -> Result<Option<usize>, Erro> {
    if r.is_null() {
        return Err(recusa(format!(
            // texto
            "Cannot read properties of null (reading '{chave}')"
        )));
    }
    js::tamanho(r.get(chave)).map_err(recusa)
}

/// `projetoParaPonte`: só o que o PC precisa do projeto (a carga da ponte tem limite). Campo ausente some, como
/// o `undefined` no JSON.stringify; pep só se verdadeiro, as listas só se tiverem tamanho.
fn projeto_para_ponte(p: &Value) -> Value {
    let mut m = Map::new();
    for k in ["id", "nome", "pasta"] {
        if let Some(v) = p.get(k) {
            m.insert(k.into(), v.clone());
        }
    }
    if js::verdadeiro(p.get("pep")) {
        m.insert("pep".into(), p["pep"].clone());
    }
    for k in ["pepsFilhos", "greendocsProjetos"] {
        // `p[k]?.length`: lista ou texto com tamanho
        let tem = match p.get(k) {
            Some(Value::Array(l)) => !l.is_empty(),
            Some(Value::String(t)) => !t.is_empty(),
            Some(Value::Object(o)) => js::verdadeiro(o.get("length")),
            _ => false,
        };
        if tem {
            m.insert(k.into(), p[k].clone());
        }
    }
    Value::Object(m)
}

/// O `pedir` de `criarDesenhosPelaPonte`: sem a chave, a mensagem do Node; `Ok(None)` se o PC não terminou a
/// tempo. O erro vira o 400 do catch da aba Arquivos.
async fn gd_pela_ponte(
    ponte: Option<&Ponte>,
    tarefa: &str,
    carga: Value,
    espera: Duration,
) -> Result<Option<Value>, String> {
    let Some(ponte) = ponte.filter(|p| p.tem_chave()) else {
        return Err(PONTE_GD_SEM_CHAVE.into());
    };
    ponte.acao(tarefa, carga, espera).await
}

/// `desenhosGd.previa(p)` na nuvem: a prévia que o PC leu; sem resposta no prazo, `PC_NAO_RESPONDEU`.
async fn previa_pela_ponte(
    ponte: Option<&Ponte>,
    p: &Value,
    espera: Duration,
) -> Result<Value, String> {
    let carga = json!({ "projeto": projeto_para_ponte(p) });
    gd_pela_ponte(ponte, "greendocs:previa", carga, espera)
        .await?
        .ok_or_else(|| PC_NAO_RESPONDEU.into())
}

/// `desenhosGd.baixar(p, docIds)` na nuvem: o que o PC baixou; se ele ainda está baixando, "em andamento" (a tela
/// fecha e avisa; os arquivos vão chegando na pasta).
async fn baixar_pela_ponte(
    ponte: Option<&Ponte>,
    p: &Value,
    doc_ids: &[Value],
    espera: Duration,
) -> Result<Value, String> {
    let carga = json!({ "projeto": projeto_para_ponte(p), "docIds": doc_ids });
    let r = gd_pela_ponte(ponte, "greendocs:baixar", carga, espera).await?;
    Ok(r.unwrap_or_else(|| {
        let mut m = Map::new();
        m.insert("emAndamento".into(), json!(true));
        m.insert("total".into(), json!(doc_ids.len()));
        m.insert("feitos".into(), json!([]));
        m.insert("falhas".into(), json!([]));
        if let Some(pasta) = p.get("pasta") {
            m.insert("pasta".into(), pasta.clone());
        }
        Value::Object(m)
    }))
}

/// `desenhosGd.andamento(p)` na nuvem: `ponte?.andamento("greendocs:baixar", p.id) ?? null`.
fn andamento_pela_ponte(ponte: Option<&Ponte>, p: &Value) -> Value {
    let Some(id) = p.get("id").and_then(Value::as_str) else {
        return Value::Null;
    };
    ponte
        .and_then(|x| x.andamento("greendocs:baixar", id))
        .unwrap_or(Value::Null)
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

/// Ata do KOM interno de passagem para a implantação: o `gerarAta` do Node pelo ajudante (lê o modelo da marca,
/// preenche e grava na pasta do projeto); a resposta é o próprio .xlsx. Tudo o que falha é 500 com a mensagem.
async fn ata(State(estado): State<Estado>, eu: Usuario, req: Request) -> Response {
    let Some(id) = id_do_caminho(&req) else {
        return despachar(
            State(estado.banco.clone()),
            State(estado.auditoria.clone()),
            eu,
            req,
        )
        .await;
    };
    let (p, pasta) = match com_pasta(&estado, &id).await {
        Ok(x) => x,
        Err(e) => return e.into_response(),
    };
    gerar_ata(&estado, &eu, p, pasta, req.into_body())
        .await
        .unwrap_or_else(|m| interno(m).into_response())
}

async fn gerar_ata(
    estado: &Estado,
    eu: &Usuario,
    p: Value,
    pasta: String,
    corpo: Body,
) -> Result<Response, String> {
    let corpo = ler_json(corpo, None).await.map_err(|e| e.mensagem)?;
    let c = campos_do_corpo(&corpo, "celulas")?;
    let hoje = js::texto_ou_vazio(c.get("hoje"));
    let hoje = if data_iso(&hoje) {
        hoje
    } else {
        estado
            .banco
            .relogio()
            .agora()
            .format("%Y-%m-%d")
            .to_string() // texto
    };
    let projeto = campo(&p, "id");
    let mut pedido = json!({ "acao": "ata", "pasta": pasta, "projeto": p, "hoje": hoje });
    if let (Some(celulas), Value::Object(m)) = (c.get("celulas"), &mut pedido) {
        m.insert("celulas".into(), celulas.clone());
    }
    let r = ajudante::rodar(AJUDANTE, &pedido, PRAZO_ATA)
        .await
        .map_err(|f| f.mensagem)?;
    let arquivo = js::texto_ou_vazio(r.get("arquivo"));
    let nome = js::texto_ou_vazio(r.get("nome"));
    let conteudo = base64::engine::general_purpose::STANDARD
        .decode(js::texto_ou_vazio(r.get("base64")))
        .map_err(|e| format!("A ata voltou do ajudante sem o arquivo: {e}"))?; // texto
    let d = detalhe([("projeto", projeto), ("arquivo", campo(&r, "arquivo"))]);
    estado
        .auditoria
        .registrar("ata-implantacao", d, auditoria::por(eu))
        .await;
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, XLSX)
        .header(header::CACHE_CONTROL, "no-store")
        .header(
            header::CONTENT_DISPOSITION,
            format!(
                // texto
                "attachment; filename*=UTF-8''{}",
                encode_uri_component(&nome)
            ),
        )
        // só o nome (a tela só usa o nome): o caminho inteiro mostraria a pasta do servidor
        .header(
            "X-Arquivo",
            encode_uri_component(arquivo.rsplit(['/', '\\']).next().unwrap_or_default()),
        )
        .body(Body::from(conteudo))
        .map_err(|e| e.to_string()) // texto
}

/// Arquivo arrastado para a página do projeto: copiado para a pasta do projeto ligada no cadastro (só no PC).
async fn arquivo(State(estado): State<Estado>, eu: Usuario, req: Request) -> Response {
    let Some(id) = id_do_caminho(&req) else {
        return despachar(
            State(estado.banco.clone()),
            State(estado.auditoria.clone()),
            eu,
            req,
        )
        .await;
    };
    enviar(&estado, &eu, &id, req.into_body())
        .await
        .unwrap_or_else(IntoResponse::into_response)
}

async fn enviar(estado: &Estado, eu: &Usuario, id: &str, corpo: Body) -> Result<Response, Erro> {
    let (p, pasta) = com_pasta(estado, id).await?;
    let raiz = pastas::pasta_projetos().map_err(interno)?;
    if !tokio::fs::try_exists(&raiz).await.unwrap_or(false) {
        return Err(recusa(ENVIO_NA_NUVEM));
    }
    let corpo = ler_json(corpo, None)
        .await
        .map_err(|e| recusa(e.mensagem))?;
    let c = campos_do_corpo(&corpo, "nome").map_err(recusa)?;
    let nome = js::texto_ou_vazio(c.get("nome"));
    let base64 = js::texto_ou_vazio(c.get("base64"));
    let sub = c
        .get("dir")
        .filter(|d| js::verdadeiro(Some(d)))
        .map(|d| js::texto(Some(d)));
    let feito = bloqueando(move || {
        Ok::<_, Erro>(pasta::salvar_arquivo(
            &raiz,
            &pasta,
            &nome,
            &base64,
            sub.as_deref(),
        ))
    })
    .await?
    .map_err(recusa)?;
    let d = detalhe([
        ("projeto", campo(&p, "id")),
        (
            "arquivo",
            Some(Value::String(feito.to_string_lossy().into_owned())),
        ),
    ]);
    estado
        .auditoria
        .registrar("arquivo-projeto", d, auditoria::por(eu))
        .await;
    let nome = feito
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    Ok(responder(
        StatusCode::CREATED,
        &json!({ "arquivo": feito.to_string_lossy(), "nome": nome }),
    ))
}

/// Resumo do cronograma ligado ao projeto (a última coleta do PC; este servidor não lê o .mpp).
async fn cronograma(State(estado): State<Estado>, eu: Usuario, req: Request) -> Response {
    let Some(id) = id_do_caminho(&req) else {
        return despachar(
            State(estado.banco.clone()),
            State(estado.auditoria.clone()),
            eu,
            req,
        )
        .await;
    };
    let p = match obter_projeto(&estado, &id).await {
        Ok(p) => p,
        Err(e) => return e.into_response(),
    };
    let Some(arquivo) = p.and_then(|p| {
        p.get("cronograma")
            .filter(|c| js::verdadeiro(Some(c)))
            .cloned()
    }) else {
        return Erro::novo(StatusCode::NOT_FOUND, SEM_CRONOGRAMA).into_response();
    };
    let arquivos = Arquivos::novo(estado.dados.clone());
    let r = bloqueando(move || Ok::<_, Erro>(cronogramas::resumo_do_projeto(&arquivos, &arquivo)))
        .await;
    match r {
        Ok(Ok(v)) => responder(StatusCode::OK, &v),
        Ok(Err(m)) => Erro::novo(StatusCode::BAD_GATEWAY, m).into_response(),
        Err(e) => e.into_response(),
    }
}

/// Uma edição de organograma por vez: duas gravações juntas não criam a mesma pessoa nova duas vezes.
fn vez_do_organograma() -> &'static tokio::sync::Mutex<()> {
    static VEZ: OnceLock<tokio::sync::Mutex<()>> = OnceLock::new();
    VEZ.get_or_init(|| tokio::sync::Mutex::new(()))
}

/// O que o usuário mexeu no Organograma do projeto volta como equipe (pessoa nova entra no cadastro).
async fn organograma(State(estado): State<Estado>, eu: Usuario, req: Request) -> Response {
    let Some(id) = id_do_caminho(&req) else {
        return despachar(
            State(estado.banco.clone()),
            State(estado.auditoria.clone()),
            eu,
            req,
        )
        .await;
    };
    gravar_organograma(&estado, &eu, &id, req.into_body())
        .await
        .unwrap_or_else(IntoResponse::into_response)
}

async fn gravar_organograma(
    estado: &Estado,
    eu: &Usuario,
    id: &str,
    corpo: Body,
) -> Result<Response, Erro> {
    let _vez = vez_do_organograma().lock().await;
    let p = obter_projeto(estado, id)
        .await?
        .ok_or_else(|| Erro::novo(StatusCode::NOT_FOUND, NAO_ENCONTRADO))?;
    let org = match ler_json(corpo, None).await {
        Ok(v) => v,
        Err(e) => return Ok(falha(e)),
    };
    let banco = estado.banco.clone();
    let arquivos = Arquivos::novo(estado.dados.clone());
    let (cadastro, divisoes) = bloqueando(move || {
        let cadastro = banco.listar("pessoas")?.registros;
        let divisoes = divisoes::ler_lista(&arquivos).map_err(interno)?;
        Ok::<_, Erro>((cadastro, divisoes))
    })
    .await?;
    let pedido = json!({
        "acao": "organograma", "org": org, "projeto": p, "cadastro": cadastro, "divisoes": divisoes,
    });
    let r = ajudante::rodar(AJUDANTE, &pedido, PRAZO_ORGANOGRAMA)
        .await
        .map_err(|f| f.erro_do_tratar())?;
    let banco = estado.banco.clone();
    let projeto = campo(&p, "id");
    let (pessoas, novas) =
        bloqueando(move || aplicar_organograma(&banco, p, &cadastro, &r)).await?;
    let d = detalhe([
        ("projeto", projeto),
        ("pessoas", Some(json!(pessoas))),
        ("novas", Some(json!(novas))),
    ]);
    estado
        .auditoria
        .registrar("organograma-projeto", d, auditoria::por(eu))
        .await;
    Ok(responder(
        StatusCode::OK,
        &json!({ "ok": true, "pessoas": pessoas, "novas": novas }),
    ))
}

fn lista_de<'a>(r: &'a Value, campo: &str) -> &'a [Value] {
    r.get(campo)
        .and_then(Value::as_array)
        .map_or(&[], Vec::as_slice)
}

/// O resto da rota do Node depois do `deOrganograma`: cria as pessoas novas (e troca o id provisório), atualiza
/// as do cadastro, monta a equipe e os ajustes com os ids de verdade e grava o projeto, se o esquema aceitar.
fn aplicar_organograma(
    banco: &crate::banco::Banco,
    p: Value,
    cadastro: &[Value],
    r: &Value,
) -> Result<(usize, usize), Erro> {
    let mut troca: Map<String, Value> = Map::new();
    let novas = lista_de(r, "novas");
    for n in novas {
        let mut pessoa = Map::new();
        pessoa.insert("nome".into(), n.get("nome").cloned().unwrap_or(Value::Null));
        for k in ["empresa", "divisao"] {
            if let Some(v) = n.get(k).filter(|v| js::verdadeiro(Some(v))) {
                pessoa.insert(k.into(), v.clone());
            }
        }
        pessoa.insert("origem".into(), json!("organograma"));
        let salvo = banco.salvar("pessoas", Value::Object(pessoa), None)?;
        troca.insert(
            js::texto(n.get("tmp")),
            salvo.get("id").cloned().unwrap_or(Value::Null),
        );
    }
    for u in lista_de(r, "atualizar") {
        let Some(atual) = cadastro.iter().find(|x| x.get("id") == u.get("id")) else {
            continue;
        };
        let mut junto = atual.as_object().cloned().unwrap_or_default();
        for (k, v) in u.as_object().into_iter().flatten() {
            junto.insert(k.clone(), v.clone());
        }
        banco.salvar("pessoas", Value::Object(junto), None)?;
    }
    // troca.get(x) ?? x: só os ids provisórios (texto) mudam
    let id = |x: &Value| match x {
        Value::String(s) => troca.get(s).cloned().unwrap_or_else(|| x.clone()),
        _ => x.clone(),
    };
    let equipe: Vec<Value> = lista_de(r, "equipe")
        .iter()
        .map(|m| {
            let mut novo = m.as_object().cloned().unwrap_or_default();
            novo.insert(
                "pessoaId".into(),
                id(m.get("pessoaId").unwrap_or(&Value::Null)),
            );
            if let Some(chefe) = m.get("reportaA").filter(|c| js::verdadeiro(Some(c))) {
                novo.insert("reportaA".into(), id(chefe));
            }
            Value::Object(novo)
        })
        .collect();
    let mut ajustes = Map::new();
    for (k, v) in r
        .get("ajustes")
        .and_then(Value::as_object)
        .into_iter()
        .flatten()
    {
        let chave = id(&Value::String(k.clone()));
        ajustes.insert(js::texto(Some(&chave)), v.clone());
    }
    let pessoas = equipe.len();
    let mut novo = p.as_object().cloned().unwrap_or_default();
    novo.insert("equipe".into(), Value::Array(equipe));
    novo.insert("organogramaAjustes".into(), Value::Object(ajustes));
    let novo = Value::Object(novo);
    let pid = js::texto(novo.get("id"));
    if let Some(m) = esquema::validar("projetos", Some(&novo), Some(&pid)) {
        return Err(recusa(m));
    }
    banco.salvar("projetos", novo, None)?;
    Ok((pessoas, novas.len()))
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn parametros_da_consulta_como_o_url_search_params() {
        let q = "rel=Docs%5CA+B&desde=&x=%ZZ%4&rel=segundo&q=relat%C3%B3rio&vazio";
        assert_eq!(parametro(q, "rel").unwrap(), "Docs\\A B");
        assert_eq!(parametro(q, "desde").unwrap(), "");
        assert_eq!(parametro(q, "x").unwrap(), "%ZZ%4");
        assert_eq!(parametro(q, "q").unwrap(), "relatório");
        assert_eq!(parametro(q, "vazio").unwrap(), "");
        assert_eq!(parametro(q, "nada"), None);
        assert_eq!(parametro("", "rel"), None);
        assert_eq!(parametro("a=%FF", "a").unwrap(), "\u{fffd}");
    }

    #[test]
    fn data_da_ata_so_no_formato_iso() {
        assert!(data_iso("2026-01-12"));
        assert!(!data_iso("12/01/2026"));
        assert!(!data_iso("2026-1-12"));
    }

    #[test]
    fn organograma_troca_os_ids_provisorios() {
        let t = tempfile::tempdir().unwrap();
        let banco = crate::banco::Banco::abrir(&t.path().join("c.db")).unwrap();
        let pe_a = banco
            .salvar(
                "pessoas",
                json!({ "id": "pe_a", "nome": "Pessoa Um" }),
                None,
            )
            .unwrap();
        let p = banco
            .salvar(
                "projetos",
                json!({ "id": "p_a", "nome": "Projeto A" }),
                None,
            )
            .unwrap();
        let r = json!({
            "equipe": [
                { "pessoaId": "novo:t1", "funcao": "Consultor" },
                { "pessoaId": "pe_a", "reportaA": "novo:t1" }
            ],
            "ajustes": { "novo:t1": { "ordemManual": 2 }, "pe_a": { "ajuste": { "dx": 8 } } },
            "novas": [{ "tmp": "novo:t1", "nome": "Nova", "empresa": null }],
            "atualizar": [{ "id": "pe_a", "empresa": "Empresa B" }]
        });
        let (pessoas, novas) = aplicar_organograma(&banco, p, &[pe_a], &r).unwrap();
        assert_eq!((pessoas, novas), (2, 1));
        let lista = banco.listar("pessoas").unwrap().registros;
        let nova = lista.iter().find(|x| x["nome"] == "Nova").unwrap();
        assert_eq!(nova.get("empresa"), None);
        assert_eq!(nova["origem"], "organograma");
        let id_novo = nova["id"].as_str().unwrap();
        let a = lista.iter().find(|x| x["id"] == "pe_a").unwrap();
        assert_eq!(a["empresa"], "Empresa B");
        let proj = banco.obter("projetos", "p_a").unwrap().unwrap();
        assert_eq!(
            proj["equipe"],
            json!([
                { "pessoaId": id_novo, "funcao": "Consultor" },
                { "pessoaId": "pe_a", "reportaA": id_novo }
            ])
        );
        assert_eq!(
            proj["organogramaAjustes"],
            json!({ id_novo: { "ordemManual": 2 }, "pe_a": { "ajuste": { "dx": 8 } } })
        );
    }

    fn projeto() -> Value {
        json!({ "id": "p_a", "nome": "Projeto A", "pasta": "0001 - Projeto A", "criadoEm": "2026-01-01" })
    }

    #[test]
    fn projeto_para_ponte_leva_so_o_que_o_pc_precisa() {
        assert_eq!(
            projeto_para_ponte(&projeto()),
            json!({ "id": "p_a", "nome": "Projeto A", "pasta": "0001 - Projeto A" })
        );
        let mut p = projeto();
        p["pep"] = json!("PEP-0001");
        p["pepsFilhos"] = json!([]);
        p["greendocsProjetos"] = json!([2]);
        assert_eq!(
            projeto_para_ponte(&p),
            json!({ "id": "p_a", "nome": "Projeto A", "pasta": "0001 - Projeto A", "pep": "PEP-0001", "greendocsProjetos": [2] })
        );
    }

    #[tokio::test]
    async fn previa_sem_resposta_do_pc_da_o_erro_do_node() {
        let t = tempfile::tempdir().unwrap();
        // sem a ponte ou sem a chave: a mensagem de sempre
        assert_eq!(
            previa_pela_ponte(None, &projeto(), Duration::ZERO).await,
            Err(PONTE_GD_SEM_CHAVE.into())
        );
        let ponte = crate::ponte::Ponte::de_teste(t.path(), false).await;
        assert_eq!(
            previa_pela_ponte(Some(&ponte), &projeto(), Duration::ZERO).await,
            Err(PONTE_GD_SEM_CHAVE.into())
        );
        // com a chave e o PC calado: PC_NAO_RESPONDEU, e o pedido ficou na fila com o projeto
        let t = tempfile::tempdir().unwrap();
        let ponte = crate::ponte::Ponte::de_teste(t.path(), true).await;
        assert_eq!(
            previa_pela_ponte(Some(&ponte), &projeto(), Duration::from_millis(50)).await,
            Err(PC_NAO_RESPONDEU.into())
        );
        let p = ponte.proximo(None).unwrap();
        assert_eq!(p["tarefa"], "greendocs:previa");
        assert_eq!(
            p["carga"],
            json!({ "projeto": projeto_para_ponte(&projeto()) })
        );
    }

    #[tokio::test]
    async fn baixar_demorado_responde_em_andamento() {
        let t = tempfile::tempdir().unwrap();
        let ponte = crate::ponte::Ponte::de_teste(t.path(), true).await;
        let ids = [json!(1), json!(2), json!(3)];
        assert_eq!(
            baixar_pela_ponte(Some(&ponte), &projeto(), &ids, Duration::from_millis(50)).await,
            Ok(
                json!({ "emAndamento": true, "total": 3, "feitos": [], "falhas": [], "pasta": "0001 - Projeto A" })
            )
        );
        // o PC pega e a barra mostra o download deste projeto
        let p = ponte.proximo(None).unwrap();
        assert_eq!(p["carga"]["docIds"], json!([1, 2, 3]));
        let a = andamento_pela_ponte(Some(&ponte), &projeto());
        assert_eq!(a["situacao"], "rodando");
        assert_eq!(a["total"], 3);
        assert_eq!(andamento_pela_ponte(None, &projeto()), Value::Null);
        assert_eq!(
            andamento_pela_ponte(Some(&ponte), &json!({ "id": "p_b" })),
            Value::Null
        );
    }
}
