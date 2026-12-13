//! Tags e materiais (server/rotas/materiais.mjs e server/materiais.mjs): os modelos da planilha do técnico de
//! materiais, o destinatário e a planilha do pedido (para baixar ou já como rascunho no Outlook do PC). Nada é
//! enviado pela Central.
//!
//!   GET  /api/materiais                 modelos (abas e colunas), configuração e se há Outlook (Windows)
//!   PUT  /api/materiais/config          solicitante, consultor, para, cc
//!   PUT  /api/materiais/modelos/<tipo>  troca o modelo (.xlsx em base64)
//!   POST /api/materiais/planilha        a planilha do pedido em base64
//!   POST /api/materiais/rascunho        a planilha anexada a um rascunho no Outlook do PC
//!
//! O .xlsx (ler o modelo, gerar a planilha) e o Outlook ficam com o código do Node, pelos ajudantes
//! `planilha-materiais` e `rascunho-materiais`; a pasta de dados é lida e gravada aqui. Como no Node, todo erro
//! dentro da rota é 400 com a mensagem (o "Projeto não encontrado" é 404) e o que não é rota dela é 405.

use std::time::Duration;

use axum::body::Body;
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
use crate::auditoria::{self, detalhe};
use crate::corpo::ler_json;
use crate::erro::{bloqueando, json as responder, Erro};
use crate::js;
use crate::rotas::colecoes::pedacos_do_caminho;

const CAMPOS_CONFIG: [&str; 4] = ["solicitante", "consultor", "para", "cc"];
const ARQ_CONFIG: &str = "materiais/config.json";
const LIMITE_CORPO: usize = 256 * 1024;
const LIMITE_MODELO: usize = 8 * 1024 * 1024;
const PRAZO_PLANILHA: Duration = Duration::from_secs(120);
/// O motor do Outlook espera até 180 s (scripts/outlook-coletar.mjs); o ajudante, um pouco mais.
const PRAZO_RASCUNHO: Duration = Duration::from_secs(200);
const SO_NO_PC: &str =
    "O rascunho no Outlook só existe na Central do PC. Aqui, baixe a planilha e anexe ao e-mail.";
const SEM_DESTINATARIO: &str = "Informe o e-mail do técnico de materiais em Modelos e destinatário";

pub fn rotas() -> Router<Estado> {
    Router::new()
        .route("/api/materiais", any(atender))
        .route("/api/materiais/", any(atender))
        .route("/api/materiais/{*resto}", any(atender))
}

/// O `catch (e) { responder(res, e.codigo ?? 400, { erro: e.message }) }` da rota.
fn recusa(mensagem: impl Into<String>) -> Erro {
    Erro::novo(StatusCode::BAD_REQUEST, mensagem)
}

/// `(await lerCorpo(req, { limite })) ?? {}`: o erro de leitura também cai no catch da rota (400).
async fn corpo(body: Body, limite: usize) -> Result<Value, Erro> {
    match ler_json(body, Some(limite)).await {
        Ok(Value::Null) => Ok(Value::Object(Map::new())),
        Ok(v) => Ok(v),
        Err(e) => Err(recusa(e.mensagem)),
    }
}

/// `const { campo } = corpo`: só objeto tem campos.
fn campo<'a>(v: &'a Value, k: &str) -> Option<&'a Value> {
    v.as_object().and_then(|m| m.get(k))
}

/// `config()`: o arquivo como o Node lê (`JSON.parse` do texto, sem tirar BOM); o que não abre é `{}`. Arquivo
/// com `null` quebra no Node ao ler o campo, com a mensagem do TypeError.
fn config(arquivos: &Arquivos) -> Result<Value, Erro> {
    let lido: Value = arquivos
        .caminho(ARQ_CONFIG)
        .ok()
        .and_then(|arq| std::fs::read(arq).ok())
        .and_then(|b| serde_json::from_str(&String::from_utf8_lossy(&b)).ok())
        .unwrap_or_else(|| Value::Object(Map::new()));
    if lido.is_null() {
        return Err(recusa(
            "Cannot read properties of null (reading 'solicitante')",
        ));
    }
    let mut c = Map::new();
    for k in CAMPOS_CONFIG {
        c.insert(k.into(), json!(js::aparado(campo(&lido, k))));
    }
    Ok(Value::Object(c))
}

/// `gravarConfig`: cada campo em texto, aparado e até 300 letras; grava como o `fs.writeFile` do Node
/// (`JSON.stringify(limpo, null, 2)`, sem quebra no fim).
fn gravar_config(arquivos: &Arquivos, c: &Value) -> Result<Value, Erro> {
    let mut limpo = Map::new();
    for k in CAMPOS_CONFIG {
        limpo.insert(k.into(), json!(js::fatiar(&js::aparado(campo(c, k)), 300)));
    }
    let limpo = Value::Object(limpo);
    arquivos
        .com_trava(ARQ_CONFIG, || {
            arquivos.gravar_json_com(ARQ_CONFIG, &limpo, Formato::Recuo2)
        })
        .and_then(|r| r)
        .map_err(|e| recusa(e.to_string()))?; // texto
    Ok(limpo)
}

async fn ajudante_materiais(pedido: Value, prazo: Duration) -> Result<Value, Erro> {
    ajudante::rodar("planilha-materiais", &pedido, prazo)
        .await
        .map_err(|f| recusa(f.mensagem))
}

/// `modelos()`: as abas e colunas de cada modelo, lidas pelo código do Node.
async fn modelos(estado: &Estado) -> Result<Value, Erro> {
    ajudante_materiais(
        json!({ "acao": "modelos", "dados": estado.dados }),
        PRAZO_PLANILHA,
    )
    .await
}

async fn atender(State(estado): State<Estado>, eu: Usuario, req: Request) -> Response {
    let Some(p) = pedacos_do_caminho(req.uri().path()) else {
        return recusa("Endereço inválido").into_response();
    };
    let pedaco = |i: usize| p.get(i).cloned().unwrap_or_default();
    let (b, c) = (pedaco(3), pedaco(4));
    let m = req.method().clone();
    let body = req.into_body();
    let r = if b.is_empty() && m == Method::GET {
        ler(&estado).await
    } else if b == "config" && m == Method::PUT {
        trocar_config(&estado, &eu, body).await
    } else if b == "modelos" && !c.is_empty() && m == Method::PUT {
        trocar_modelo(&estado, &eu, &c, body).await
    } else if (b == "planilha" || b == "rascunho") && m == Method::POST {
        planilha(&estado, &eu, b == "rascunho", body).await
    } else {
        Err(Erro::novo(
            StatusCode::METHOD_NOT_ALLOWED,
            "Rota inexistente",
        ))
    };
    r.unwrap_or_else(IntoResponse::into_response)
}

async fn ler(estado: &Estado) -> Result<Response, Erro> {
    let modelos = modelos(estado).await?;
    let arquivos = Arquivos::novo(estado.dados.clone());
    let config = bloqueando(move || config(&arquivos)).await?;
    Ok(responder(
        StatusCode::OK,
        &json!({ "modelos": modelos, "config": config, "outlook": cfg!(windows) }),
    ))
}

async fn trocar_config(estado: &Estado, eu: &Usuario, body: Body) -> Result<Response, Erro> {
    let c = corpo(body, LIMITE_CORPO).await?;
    let arquivos = Arquivos::novo(estado.dados.clone());
    let limpo = bloqueando(move || gravar_config(&arquivos, &c)).await?;
    estado
        .auditoria
        .registrar("materiais-config", json!({}), auditoria::por(eu))
        .await;
    Ok(responder(StatusCode::OK, &limpo))
}

/// `gravarModelo`: o ajudante confere (tipo, tamanho, se abre e se tem o cabeçalho, com as mensagens do Node) e
/// devolve o arquivo; a gravação é aqui, em `materiais/modelos/<tipo>.xlsx`.
async fn trocar_modelo(
    estado: &Estado,
    eu: &Usuario,
    tipo: &str,
    body: Body,
) -> Result<Response, Erro> {
    let c = corpo(body, LIMITE_MODELO).await?;
    let base64 = campo(&c, "base64").cloned().unwrap_or(Value::Null);
    let r = ajudante_materiais(
        json!({ "acao": "validarModelo", "tipo": tipo, "base64": base64 }),
        PRAZO_PLANILHA,
    )
    .await?;
    let bytes = js::base64_do_node(r.get("base64").and_then(Value::as_str).unwrap_or(""));
    let rel = format!("materiais/modelos/{tipo}.xlsx"); // texto
    let arquivos = Arquivos::novo(estado.dados.clone());
    bloqueando(move || {
        arquivos
            .com_trava(&rel, || arquivos.gravar_bytes(&rel, &bytes))
            .and_then(|r| r)
            .map_err(|e| recusa(e.to_string())) // texto
    })
    .await?;
    estado
        .auditoria
        .registrar(
            "materiais-modelo",
            json!({ "tipo": tipo }),
            auditoria::por(eu),
        )
        .await;
    Ok(responder(
        StatusCode::OK,
        &json!({ "modelos": modelos(estado).await? }),
    ))
}

/// `pedido()`: o projeto e os itens escolhidos, sempre do cadastro do projeto (nunca do corpo do pedido).
async fn pedido(estado: &Estado, c: &Value) -> Result<(Value, Vec<Value>), Erro> {
    let projeto_id = campo(c, "projetoId");
    let p = if js::verdadeiro(projeto_id) {
        let banco = estado.banco.clone();
        let id = js::texto(projeto_id);
        bloqueando(move || banco.obter("projetos", &id))
            .await
            .map_err(|e| recusa(e.mensagem))?
    } else {
        None
    };
    let Some(p) = p else {
        return Err(Erro::novo(StatusCode::NOT_FOUND, "Projeto não encontrado"));
    };
    let tipo = campo(c, "tipo");
    let quais: Vec<String> = campo(c, "ids")
        .and_then(Value::as_array)
        .map(|l| l.iter().map(|v| js::texto(Some(v))).collect())
        .unwrap_or_default();
    // i.tipo === tipo (objeto nunca é igual a outro) && quais.has(i.id)
    let mesmo_tipo = |t: Option<&Value>| match (t, tipo) {
        (Some(a), Some(b)) => a == b && !a.is_object() && !a.is_array(),
        (None, None) => true,
        _ => false,
    };
    let itens: Vec<Value> = p
        .get("materiais")
        .and_then(|m| m.get("itens"))
        .and_then(Value::as_array)
        .map(|l| {
            l.iter()
                .filter(|i| {
                    mesmo_tipo(i.get("tipo"))
                        && i.get("id")
                            .and_then(Value::as_str)
                            .is_some_and(|id| quais.iter().any(|q| q == id))
                })
                .cloned()
                .collect()
        })
        .unwrap_or_default();
    let mut projeto = Map::new();
    if let Some(nome) = p.get("nome") {
        projeto.insert("nome".into(), nome.clone());
    }
    Ok((Value::Object(projeto), itens))
}

/// A planilha do pedido; no rascunho, ela vai anexada a um e-mail novo no Outlook do PC (nunca enviado).
async fn planilha(
    estado: &Estado,
    eu: &Usuario,
    rascunho: bool,
    body: Body,
) -> Result<Response, Erro> {
    let c = corpo(body, LIMITE_CORPO).await?;
    let (projeto, itens) = pedido(estado, &c).await?;
    let tipo = campo(&c, "tipo").cloned().unwrap_or(Value::Null);
    // { projetoId, tipo, itens: itens.length }: o que o corpo trouxe (ausente some) e quantos itens saíram
    let evento = detalhe([
        ("projetoId", campo(&c, "projetoId").cloned()),
        ("tipo", campo(&c, "tipo").cloned()),
        ("itens", Some(Value::from(itens.len()))),
    ]);
    // new Date().toISOString().slice(0, 10): o dia em UTC
    let hoje = estado
        .banco
        .relogio()
        .agora()
        .format("%Y-%m-%d")
        .to_string(); // texto
    let gerada = ajudante_materiais(
        json!({ "acao": "planilha", "dados": estado.dados, "tipo": tipo, "projeto": projeto, "itens": itens, "hoje": hoje }),
        PRAZO_PLANILHA,
    )
    .await?;
    let nome = gerada
        .get("nome")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string(); // texto
    if !rascunho {
        estado
            .auditoria
            .registrar("materiais-planilha", evento, auditoria::por(eu))
            .await;
        return Ok(responder(StatusCode::OK, &gerada));
    }
    if !cfg!(windows) {
        return Err(Erro::novo(StatusCode::CONFLICT, SO_NO_PC));
    }
    let arquivos = Arquivos::novo(estado.dados.clone());
    let cfg = bloqueando(move || config(&arquivos)).await?;
    if cfg["para"].as_str().unwrap_or_default().is_empty() {
        return Err(recusa(SEM_DESTINATARIO));
    }
    let bytes = js::base64_do_node(gerada.get("base64").and_then(Value::as_str).unwrap_or(""));
    let nome_arq = nome.clone();
    let arquivo = bloqueando(move || arquivo_temporario(&nome_arq, &bytes)).await?;
    ajudante::rodar(
        "rascunho-materiais",
        &json!({ "para": cfg["para"], "cc": cfg["cc"], "tipo": tipo, "projeto": projeto, "itens": itens, "arquivo": arquivo }),
        PRAZO_RASCUNHO,
    )
    .await
    .map_err(|f| recusa(f.mensagem))?;
    estado
        .auditoria
        .registrar("materiais-rascunho", evento, auditoria::por(eu))
        .await;
    Ok(responder(
        StatusCode::OK,
        &json!({ "ok": true, "nome": nome }),
    ))
}

/// `os.tmpdir()/central-materiais/<12 hex>/<nome>`: o anexo do rascunho, fora da pasta de dados.
fn arquivo_temporario(nome: &str, bytes: &[u8]) -> Result<String, Erro> {
    if nome.is_empty() || nome.contains(['/', '\\']) || nome == "." || nome == ".." {
        return Err(recusa("Nome de planilha inválido"));
    }
    let sorteio: String = uuid::Uuid::new_v4().simple().to_string()[..12].to_string(); // texto
    let dir = std::env::temp_dir().join("central-materiais").join(sorteio);
    std::fs::create_dir_all(&dir).map_err(|e| recusa(e.to_string()))?; // texto
    let arq = dir.join(nome);
    std::fs::write(&arq, bytes).map_err(|e| recusa(e.to_string()))?; // texto
    Ok(arq.to_string_lossy().into_owned())
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn config_le_e_grava_como_o_node() {
        let t = tempfile::tempdir().unwrap();
        let a = Arquivos::novo(t.path());
        let vazio = json!({ "solicitante": "", "consultor": "", "para": "", "cc": "" });
        assert_eq!(config(&a).unwrap(), vazio);
        let limpo = gravar_config(
            &a,
            &json!({ "solicitante": "  Pessoa Teste 1 ", "para": 42, "cc": "x".repeat(400), "lixo": 1 }),
        )
        .unwrap();
        assert_eq!(
            limpo,
            json!({ "solicitante": "Pessoa Teste 1", "consultor": "", "para": "42", "cc": "x".repeat(300) })
        );
        let texto = std::fs::read_to_string(t.path().join("materiais/config.json")).unwrap();
        assert!(texto.starts_with("{\n  \"solicitante\": \"Pessoa Teste 1\",\n"));
        assert!(texto.ends_with('}'));
        assert_eq!(config(&a).unwrap(), limpo);
        // corpo que não é objeto zera tudo; JSON quebrado ou com BOM vale {}
        assert_eq!(gravar_config(&a, &json!("texto")).unwrap(), vazio);
        std::fs::write(
            t.path().join("materiais/config.json"),
            "\u{feff}{\"para\":\"x\"}",
        )
        .unwrap();
        assert_eq!(config(&a).unwrap(), vazio);
        std::fs::write(t.path().join("materiais/config.json"), "null").unwrap();
        assert_eq!(
            config(&a).unwrap_err().mensagem,
            "Cannot read properties of null (reading 'solicitante')"
        );
    }

    #[test]
    fn temporario_so_aceita_nome_simples() {
        assert!(arquivo_temporario("../x.xlsx", b"x").is_err());
        assert!(arquivo_temporario("a\\b.xlsx", b"x").is_err());
        let arq = arquivo_temporario("Pedido - Projeto - 2026-12-12.xlsx", b"PK").unwrap();
        assert_eq!(std::fs::read(&arq).unwrap(), b"PK");
        let _ = std::fs::remove_dir_all(std::path::Path::new(&arq).parent().unwrap());
    }
}
