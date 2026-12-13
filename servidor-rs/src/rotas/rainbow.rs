//! Rotas do Rainbow e da lista do Status Engenharia (o bloco do Rainbow em server/rotas/integracoes.mjs):
//!   GET/PUT /api/rainbow-avulsos e /api/rainbow-excluidos   contratos avulsos para verificar no Rainbow e os
//!                                                          tirados da verificação (tela Terceiros), `{ lista }`
//!   POST    /api/rainbow-consulta                          consulta única (contrato, nome ou CPF): o pedido vai num
//!                                                          arquivo da pasta do orquestrador e a tarefa
//!                                                          `rainbow-consulta:<id>` roda o coletor
//!   GET     /api/rainbow-consultas, DELETE .../:id         as consultas já feitas, `{ lista }`
//!   GET/PUT /api/equipe-status                             quem entra no slide do Status Engenharia (lista pura)
//!
//! Como no Node, cada rota olha só o primeiro pedaço depois de /api (e o id no DELETE); o método que ela não atende
//! segue para as coleções genéricas.

use std::collections::HashSet;

use axum::extract::{Request, State};
use axum::http::{Method, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::any;
use axum::Router;
use rand::RngCore;
use serde_json::{json, Map, Value};
use unicode_normalization::UnicodeNormalization;

use crate::acesso::Usuario;
use crate::app::Estado;
use crate::arquivos::{Arquivos, Formato};
use crate::corpo::{falha, ler_json};
use crate::erro::{bloqueando, json as responder, Erro};
use crate::js;
use crate::rotas::cadastros::contratos;
use crate::rotas::colecoes::{despachar, pedacos_do_caminho};

const CONSULTAS: &str = "rainbow-consultas.json";
const EQUIPE: &str = "equipe-status.json";

pub fn rotas() -> Router<Estado> {
    let mut r = Router::new();
    for base in [
        "/api/rainbow-avulsos",
        "/api/rainbow-excluidos",
        "/api/rainbow-consulta",
        "/api/rainbow-consultas",
        "/api/equipe-status",
    ] {
        r = r
            .route(base, any(atender))
            .route(&format!("{base}/"), any(atender)) // texto
            .route(&format!("{base}/{{*resto}}"), any(atender)); // texto
    }
    r
}

async fn atender(State(estado): State<Estado>, eu: Usuario, req: Request) -> Response {
    let Some(p) = pedacos_do_caminho(req.uri().path()) else {
        return Erro::novo(StatusCode::BAD_REQUEST, "Endereço inválido").into_response();
    };
    let a = p.get(2).cloned().unwrap_or_default();
    let b = p.get(3).cloned().unwrap_or_default();
    let metodo = req.method().clone();
    let arquivos = Arquivos::novo(estado.dados.clone());
    match (a.as_str(), &metodo) {
        ("rainbow-avulsos" | "rainbow-excluidos", &Method::GET) => {
            ler_contratos(arquivos, format!("{a}.json")).await // texto
        }
        ("rainbow-avulsos" | "rainbow-excluidos", &Method::PUT) => {
            gravar_contratos(arquivos, format!("{a}.json"), req).await // texto
        }
        ("rainbow-consulta", &Method::POST) => consulta(&estado, req).await,
        ("rainbow-consultas", &Method::GET) => {
            match bloqueando(move || Ok::<_, Erro>(ler_lista(&arquivos, CONSULTAS))).await {
                Ok(l) => responder(StatusCode::OK, &json!({ "lista": l })),
                Err(e) => e.into_response(),
            }
        }
        ("rainbow-consultas", &Method::DELETE) if !b.is_empty() => {
            match bloqueando(move || apagar_consulta(&arquivos, &b)).await {
                Ok(l) => responder(StatusCode::OK, &json!({ "lista": l })),
                Err(e) => e.into_response(),
            }
        }
        ("equipe-status", &Method::GET) => {
            match bloqueando(move || Ok::<_, Erro>(ler_lista(&arquivos, EQUIPE))).await {
                Ok(l) => responder(StatusCode::OK, &l),
                Err(e) => e.into_response(),
            }
        }
        ("equipe-status", &Method::PUT) => gravar_equipe(arquivos, req).await,
        _ => {
            despachar(
                State(estado.banco.clone()),
                State(estado.auditoria.clone()),
                eu,
                req,
            )
            .await
        }
    }
}

/// A lista gravada; arquivo ausente, ilegível ou que não é lista vale `[]`.
fn ler_lista(arquivos: &Arquivos, arquivo: &str) -> Value {
    match arquivos.ler_json(arquivo) {
        Some(l @ Value::Array(_)) => l,
        _ => json!([]),
    }
}

// ---------------------------------------------------------------------------------------------------- avulsos

/// `{ lista: (await lerContratosArquivo(arq)) ?? [] }`.
async fn ler_contratos(arquivos: Arquivos, arquivo: String) -> Response {
    let r = bloqueando(move || {
        let l = contratos::ler_lista(&arquivos, &arquivo);
        Ok::<_, Erro>(if l.is_null() { json!([]) } else { l })
    })
    .await;
    match r {
        Ok(lista) => responder(StatusCode::OK, &json!({ "lista": lista })),
        Err(e) => e.into_response(),
    }
}

/// O `gravarContratosArquivo` (o mesmo `normalizar` dos contratos acompanhados), gravado `Solto`; qualquer erro, até
/// o do JSON do corpo, é 400 com a mensagem.
async fn gravar_contratos(arquivos: Arquivos, arquivo: String, req: Request) -> Response {
    let corpo = match ler_json(req.into_body(), None).await {
        Ok(c) => c,
        Err(e) => return falha(e),
    };
    let r = bloqueando(move || {
        let limpa =
            contratos::normalizar(&corpo).map_err(|m| Erro::novo(StatusCode::BAD_REQUEST, m))?;
        let valor = Value::Array(limpa);
        gravar_solto(&arquivos, &arquivo, &valor)?;
        Ok::<_, Erro>(valor)
    })
    .await;
    match r {
        Ok(lista) => responder(StatusCode::OK, &json!({ "lista": lista })),
        Err(e) => e.into_response(),
    }
}

/// `writeFile(.tmp)` e `rename` dentro do `try` da rota: a falha é 400 com a mensagem.
fn gravar_solto(arquivos: &Arquivos, arquivo: &str, valor: &Value) -> Result<(), Erro> {
    arquivos
        .com_trava(arquivo, || {
            arquivos.gravar_json_com(arquivo, valor, Formato::Solto)
        })
        .and_then(|r| r)
        .map_err(|e| Erro::novo(StatusCode::BAD_REQUEST, e.to_string())) // texto
}

/// Falha de disco fora do `try` da rota: o 500 do `tratar` com a mensagem.
fn erro_de_disco(e: std::io::Error) -> Erro {
    Erro::novo(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()) // texto
}

// ---------------------------------------------------------------------------------------------------- consulta

/// `ehCpfBusca` de scripts/rainbow-consulta-gravar.mjs: 11 dígitos e nenhuma letra (só ASCII, como o `/[a-z]/i`).
fn eh_cpf(valor: &str) -> bool {
    valor.chars().filter(char::is_ascii_digit).count() == 11
        && !valor.chars().any(|c| c.is_ascii_alphabetic())
}

/// `pedidoDeConsulta`: contrato = 6 a 12 dígitos; pessoa = nome com 3 letras ou mais (até 80) ou CPF (11 dígitos).
/// Devolve `(tipo, valor)` ou a mensagem do 400.
pub fn pedido_de_consulta(corpo: &Value) -> Result<(&'static str, String), &'static str> {
    let tipo = corpo.get("tipo").and_then(Value::as_str);
    let valor = js::aparado(corpo.get("valor"));
    let digitos = |s: &str| s.chars().filter(char::is_ascii_digit).collect::<String>();
    match tipo {
        Some("contrato") => {
            let n = digitos(&valor);
            if (6..=12).contains(&n.len()) {
                Ok(("contrato", n))
            } else {
                Err("Informe o número do contrato (6 a 12 dígitos).")
            }
        }
        Some("pessoa") => {
            if eh_cpf(&valor) {
                return Ok(("pessoa", digitos(&valor)));
            }
            if valor.chars().any(|c| c.is_ascii_digit()) {
                return Err("CPF precisa ter 11 dígitos; para nome, não use números.");
            }
            let letras = valor.nfd().filter(char::is_ascii_alphabetic).count();
            if letras >= 3 && valor.encode_utf16().count() <= 80 {
                Ok(("pessoa", valor))
            } else {
                Err("Informe o nome (3 letras ou mais) ou o CPF.")
            }
        }
        _ => Err("Tipo de consulta inválido."),
    }
}

/// `crypto.randomBytes(6).toString("hex")`.
fn novo_id() -> String {
    let mut b = [0u8; 6];
    rand::thread_rng().fill_bytes(&mut b);
    b.iter().map(|x| format!("{x:02x}")).collect() // texto
}

/// POST /api/rainbow-consulta: corpo que não é JSON vale `{}`; o pedido `{ id, tipo, valor }` vai para
/// `<pasta do orquestrador>/rainbow-consulta-<id>.pedido.json` (o CPF não vai na linha de comando, no rótulo nem no
/// log) e a tarefa sobe: 202 `{ id, tarefa, ...estado }`, ou o 409/429 do `iniciar`.
async fn consulta(estado: &Estado, req: Request) -> Response {
    let corpo = ler_json(req.into_body(), None)
        .await
        .unwrap_or_else(|_| json!({}));
    let (tipo, valor) = match pedido_de_consulta(&corpo) {
        Ok(p) => p,
        Err(m) => return Erro::novo(StatusCode::BAD_REQUEST, m).into_response(),
    };
    let id = novo_id();
    let tarefa = format!("rainbow-consulta:{id}"); // texto
    let coleta = estado.coleta.clone();
    let r = bloqueando(move || {
        let tmp = Arquivos::novo(coleta.pasta_tmp().to_path_buf());
        let pedido = json!({ "id": id, "tipo": tipo, "valor": valor });
        let arquivo = format!("rainbow-consulta-{id}.pedido.json"); // texto
        let estado = gravar_pedido_e_iniciar(&tmp, &arquivo, &pedido, || {
            coleta
                .iniciar(&tarefa, false)
                .map_err(|e| Erro::novo(e.status(), e.mensagem()))
        })?;
        let mut m = Map::new();
        m.insert("id".into(), Value::String(id));
        m.insert("tarefa".into(), Value::String(tarefa));
        if let Value::Object(e) = estado {
            m.extend(e);
        }
        Ok::<_, Erro>(Value::Object(m))
    })
    .await;
    match r {
        Ok(v) => responder(StatusCode::ACCEPTED, &v),
        Err(e) => e.into_response(),
    }
}

/// Grava o pedido da consulta e sobe a tarefa; se o `iniciar` recusar, o pedido (que pode ter um CPF) sai do tmp.
/// O nome tem o id aleatório: ninguém mais escreve nele, então não precisa de trava.
fn gravar_pedido_e_iniciar<T>(
    tmp: &Arquivos,
    arquivo: &str,
    pedido: &Value,
    iniciar: impl FnOnce() -> Result<T, Erro>,
) -> Result<T, Erro> {
    tmp.gravar_json(arquivo, pedido).map_err(erro_de_disco)?;
    iniciar().inspect_err(|_| {
        if let Ok(c) = tmp.caminho(arquivo) {
            let _ = std::fs::remove_file(c);
        }
    })
}

/// DELETE /api/rainbow-consultas/:id: tira a de mesmo id (se houver) e grava sempre (`gravarAtomico`). Um `null`
/// na lista é o TypeError do `x.id` do Node (500).
fn apagar_consulta(arquivos: &Arquivos, id: &str) -> Result<Value, Erro> {
    arquivos
        .com_trava(CONSULTAS, || {
            let Value::Array(lista) = ler_lista(arquivos, CONSULTAS) else {
                unreachable!("ler_lista devolve lista")
            };
            if lista.iter().any(Value::is_null) {
                return Err(Erro::novo(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "Cannot read properties of null (reading 'id')",
                ));
            }
            let fica = Value::Array(
                lista
                    .into_iter()
                    .filter(|x| x.get("id").and_then(Value::as_str) != Some(id))
                    .collect(),
            );
            arquivos
                .gravar_json(CONSULTAS, &fica)
                .map_err(erro_de_disco)?;
            Ok(fica)
        })
        .map_err(erro_de_disco)?
}

// ---------------------------------------------------------------------------------------------------- equipe

/// `normalizarEquipe` de server/equipe-status.mjs: `{ nome, cargo, nomesGreenDocs }` aparados; os nomes do GreenDocs
/// em lista ou em texto separado por `;` ou quebra de linha, sem os vazios; sem nome vazio e sem nome repetido (sem
/// diferença de maiúsculas).
pub fn normalizar_equipe(lista: &Value) -> Result<Vec<Value>, String> {
    let Value::Array(lista) = lista else {
        return Err("A lista de nomes precisa ser uma lista".into());
    };
    let mut vistos = HashSet::new();
    let mut saida = Vec::new();
    for p in lista {
        let nome = js::aparado(p.get("nome"));
        let cargo = js::aparado(p.get("cargo"));
        let brutos: Vec<String> = match p.get("nomesGreenDocs") {
            Some(Value::Array(a)) => a.iter().map(|s| js::texto(Some(s))).collect(),
            outro => js::texto_ou_vazio(outro)
                .split([';', '\n'])
                .map(str::to_string) // texto
                .collect(),
        };
        let nomes: Vec<Value> = brutos
            .iter()
            .map(|s| s.trim_matches(js::espaco))
            .filter(|s| !s.is_empty())
            .map(|s| Value::String(s.into()))
            .collect();
        if nome.is_empty() || !vistos.insert(nome.to_lowercase()) {
            continue;
        }
        saida.push(json!({ "nome": nome, "cargo": cargo, "nomesGreenDocs": nomes }));
    }
    Ok(saida)
}

/// PUT /api/equipe-status: a lista limpa, gravada `Solto`; qualquer erro é 400 com a mensagem.
async fn gravar_equipe(arquivos: Arquivos, req: Request) -> Response {
    let corpo = match ler_json(req.into_body(), None).await {
        Ok(c) => c,
        Err(e) => return falha(e),
    };
    let r = bloqueando(move || {
        let limpa =
            normalizar_equipe(&corpo).map_err(|m| Erro::novo(StatusCode::BAD_REQUEST, m))?;
        let valor = Value::Array(limpa);
        gravar_solto(&arquivos, EQUIPE, &valor)?;
        Ok::<_, Erro>(valor)
    })
    .await;
    match r {
        Ok(lista) => responder(StatusCode::OK, &lista),
        Err(e) => e.into_response(),
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn consulta_valida_como_o_node() {
        let ok = |c: Value| pedido_de_consulta(&c).unwrap();
        assert_eq!(
            ok(json!({ "tipo": "contrato", "valor": " 46.000-0001 " })),
            ("contrato", "460000001".into())
        );
        assert_eq!(
            ok(json!({ "tipo": "pessoa", "valor": "123.456.789-01" })),
            ("pessoa", "12345678901".into())
        );
        assert_eq!(
            ok(json!({ "tipo": "pessoa", "valor": "\u{a0}José Exemplo " })),
            ("pessoa", "José Exemplo".into())
        );
        // NFD: "Éée" são 3 letras
        assert!(pedido_de_consulta(&json!({ "tipo": "pessoa", "valor": "Éée" })).is_ok());
        let erro = |c: Value| pedido_de_consulta(&c).unwrap_err();
        assert_eq!(erro(json!([])), "Tipo de consulta inválido.");
        assert_eq!(erro(json!("pessoa")), "Tipo de consulta inválido.");
        assert_eq!(
            erro(json!({ "tipo": "contrato", "valor": 12345 })),
            "Informe o número do contrato (6 a 12 dígitos)."
        );
        assert_eq!(
            erro(json!({ "tipo": "pessoa", "valor": "x123456789012" })),
            "CPF precisa ter 11 dígitos; para nome, não use números."
        );
        // 80 unidades UTF-16 passam, 81 não
        let nome = "a".repeat(80);
        assert!(pedido_de_consulta(&json!({ "tipo": "pessoa", "valor": nome })).is_ok());
        assert_eq!(
            erro(json!({ "tipo": "pessoa", "valor": "😀".repeat(40) + "a" })),
            "Informe o nome (3 letras ou mais) ou o CPF."
        );
    }

    #[test]
    fn id_de_doze_hex() {
        let id = novo_id();
        assert_eq!(id.len(), 12);
        assert!(id.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')));
        assert_ne!(id, novo_id());
    }

    #[test]
    fn apagar_com_null_na_lista_500_sem_gravar() {
        let t = tempfile::tempdir().unwrap();
        let arquivos = Arquivos::novo(t.path().to_path_buf());
        std::fs::write(t.path().join(CONSULTAS), r#"[{"id":"a"},null]"#).unwrap();
        let e = apagar_consulta(&arquivos, "a").unwrap_err();
        assert_eq!(e.status, StatusCode::INTERNAL_SERVER_ERROR);
        assert_eq!(
            std::fs::read_to_string(t.path().join(CONSULTAS)).unwrap(),
            r#"[{"id":"a"},null]"#
        );
    }

    /// Pendência da onda final: o pedido (que pode ter um CPF) não fica no tmp quando o `iniciar` recusa.
    #[test]
    fn pedido_some_quando_o_iniciar_falha() {
        let t = tempfile::tempdir().unwrap();
        let tmp = Arquivos::novo(t.path().to_path_buf());
        let pedido = json!({ "id": "0123456789ab", "tipo": "pessoa", "valor": "12345678901" });
        let arquivo = "rainbow-consulta-0123456789ab.pedido.json";
        let r: Result<(), Erro> = gravar_pedido_e_iniciar(&tmp, arquivo, &pedido, || {
            Err(Erro::novo(StatusCode::CONFLICT, "Tarefa desconhecida: x"))
        });
        assert_eq!(r.unwrap_err().status, StatusCode::CONFLICT);
        assert!(!t.path().join(arquivo).exists());
        // no acerto o pedido fica para o coletor
        let r = gravar_pedido_e_iniciar(&tmp, arquivo, &pedido, || Ok::<_, Erro>(7));
        assert_eq!(r.unwrap(), 7);
        let gravado: Value =
            serde_json::from_str(&std::fs::read_to_string(t.path().join(arquivo)).unwrap())
                .unwrap();
        assert_eq!(gravado, pedido);
    }
}
