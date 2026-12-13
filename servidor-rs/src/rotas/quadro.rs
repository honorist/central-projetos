//! Quadro branco (Excalidraw) de cada projeto (server/quadros.mjs e o trecho `quadro` de
//! server/rotas/projetos-arquivos.mjs). Fica na pasta de dados, fora do banco:
//!
//!   quadros/<projeto>/cena.json             desenho (elementos, fundo), gravado a cada edição
//!   quadros/<projeto>/imagens/<id>.json     cada imagem colada, gravada uma vez
//!   _versoes/quadros/<projeto>/<data>.json  cópia do desenho às 11h e às 16h (hora do PC), por 2 meses
//!
//! `atualizadoEm` serve de versão: gravar sem a versão lida (ou com uma velha) é 409 com o desenho atual, a menos
//! que venha `forcar`. Como no Node, só o primeiro e o segundo pedaço depois de `quadro` contam; método ou ação
//! que a rota não atende é 405 "Método não suportado".

use std::io;
use std::path::PathBuf;

use axum::extract::{Request, State};
use axum::http::{Method, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::any;
use axum::Router;
use chrono::{DateTime, Datelike, Duration, Local, NaiveDate, SecondsFormat, TimeZone, Utc};
use serde_json::{json, Map, Value};

use crate::acesso::Usuario;
use crate::app::Estado;
use crate::arquivos::{ler_json_ou_erro_em, Arquivos};
use crate::corpo::{falha, ler_json};
use crate::erro::{bloqueando, json as responder, Erro};
use crate::js;
use crate::rotas::colecoes::decodificar;

const MSG_PROJETO: &str = "Projeto inválido.";
const MSG_IMAGEM: &str = "Imagem inválida.";
const MSG_SO_IMAGEM: &str = "Só imagens podem ser coladas no quadro.";
const MSG_CONFLITO: &str = "O registro foi alterado em outro lugar (outro PC ou outra aba).";
const HORAS_DA_COPIA: [u32; 2] = [11, 16];
const MESES_GUARDADOS: i32 = 2;

pub fn rotas() -> Router<Estado> {
    Router::new()
        .route("/api/quadro/{id}", any(atender))
        .route("/api/quadro/{id}/", any(atender))
        .route("/api/quadro/{id}/{*resto}", any(atender))
}

fn bad(m: impl Into<String>) -> Erro {
    Erro::novo(StatusCode::BAD_REQUEST, m)
}

/// Falha de disco como o `tratar` do Node: JSON que não abre (SyntaxError) é 400, o resto 500, sempre com a mensagem.
fn de_io(e: io::Error) -> Erro {
    let status = match e.kind() {
        io::ErrorKind::InvalidData | io::ErrorKind::InvalidInput => StatusCode::BAD_REQUEST,
        _ => StatusCode::INTERNAL_SERVER_ERROR,
    };
    Erro::novo(status, e.to_string()) // texto
}

/// `^p_[a-z0-9]+$`
fn projeto_valido(p: &str) -> bool {
    p.strip_prefix("p_").is_some_and(|r| {
        !r.is_empty()
            && r.bytes()
                .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
    })
}

/// `^[A-Za-z0-9_-]{1,100}$`
fn imagem_valida(i: &str) -> bool {
    (1..=100).contains(&i.len())
        && i.bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-')
}

/// `^data:image\/[a-z0-9.+-]+;base64,` sem diferenciar caixa.
fn data_url_de_imagem(s: &str) -> bool {
    let baixo = s.to_ascii_lowercase();
    let Some(resto) = baixo.strip_prefix("data:image/") else {
        return false;
    };
    let tipo = resto
        .bytes()
        .take_while(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || b".+-".contains(c))
        .count();
    tipo > 0 && resto[tipo..].starts_with(";base64,")
}

fn pasta_do(projeto: &str) -> Result<(), Erro> {
    if projeto_valido(projeto) {
        Ok(())
    } else {
        Err(bad(MSG_PROJETO))
    }
}

fn rel_cena(projeto: &str) -> String {
    format!("quadros/{projeto}/cena.json") // texto
}

fn rel_copias(projeto: &str) -> String {
    format!("_versoes/quadros/{projeto}") // texto
}

/// O desenho do projeto ou `None` se ainda não tem.
fn obter(arquivos: &Arquivos, projeto: &str) -> Result<Option<Value>, Erro> {
    pasta_do(projeto)?;
    let arq = arquivos.caminho(&rel_cena(projeto)).map_err(de_io)?;
    ler_json_ou_erro_em(&arq).map_err(de_io)
}

/// Nomes `*.json` de uma pasta, em ordem alfabética (o `readdir` do Node ordena); pasta ausente é lista vazia.
fn nomes_json(dir: &PathBuf) -> Vec<String> {
    let mut nomes: Vec<String> = std::fs::read_dir(dir)
        .map(|d| {
            d.flatten()
                .filter_map(|e| e.file_name().into_string().ok())
                .filter(|n| n.ends_with(".json"))
                .collect()
        })
        .unwrap_or_default();
    nomes.sort();
    nomes
}

/// O marco (11h ou 16h, de ontem ou de hoje) mais recente que já passou.
fn ultimo_marco(agora: DateTime<Local>) -> Option<DateTime<Local>> {
    let hoje = agora.date_naive();
    [-1i64, 0]
        .iter()
        .flat_map(|d| HORAS_DA_COPIA.iter().map(move |h| (*d, *h)))
        .filter_map(|(d, h)| {
            let dia = hoje + Duration::days(d);
            Local
                .from_local_datetime(&dia.and_hms_opt(h, 0, 0)?)
                .earliest()
        })
        .rfind(|m| *m <= agora)
}

/// Guarda se a cópia mais nova (se houver) é de antes do último marco.
fn deve_guardar_copia(ultima: Option<DateTime<Local>>, agora: DateTime<Local>) -> bool {
    match (ultima, ultimo_marco(agora)) {
        (None, _) => true,
        (Some(u), Some(m)) => u < m,
        (Some(_), None) => false,
    }
}

/// Cópia feita há mais de 2 meses do calendário (`setMonth(-2)` do JS: dia que não existe passa para o mês seguinte).
fn copia_vencida(feita: DateTime<Local>, agora: DateTime<Local>) -> bool {
    let indice = agora.year() * 12 + agora.month0() as i32 - MESES_GUARDADOS;
    let (ano, mes) = (indice.div_euclid(12), indice.rem_euclid(12) as u32 + 1);
    let limite = NaiveDate::from_ymd_opt(ano, mes, 1)
        .map(|d| d + Duration::days(i64::from(agora.day()) - 1))
        .map(|d| d.and_time(agora.time()))
        .and_then(|n| Local.from_local_datetime(&n).earliest());
    limite.is_some_and(|l| feita < l)
}

/// A cópia do desenho como estava antes da gravação (uma às 11h e outra às 16h, por 2 meses).
fn guardar_versao(arquivos: &Arquivos, projeto: &str, atual: &Value) -> Result<(), Erro> {
    let dir = arquivos.caminho(&rel_copias(projeto)).map_err(de_io)?;
    let copias: Vec<(String, DateTime<Local>)> = nomes_json(&dir)
        .into_iter()
        .filter_map(|n| {
            let feita = std::fs::metadata(dir.join(&n)).ok()?.modified().ok()?;
            Some((n, DateTime::<Local>::from(feita)))
        })
        .collect();
    let agora = Local::now();
    let ultima = copias.iter().map(|c| c.1).max();
    if !deve_guardar_copia(ultima, agora) {
        return Ok(());
    }
    let data = match atual.get("atualizadoEm") {
        None | Some(Value::Null) => "sem-data".to_string(), // texto
        v => js::texto_ou_vazio(v),
    };
    let nome = data.replace([':', '.'], "-");
    arquivos
        .gravar_json(&format!("{}/{nome}.json", rel_copias(projeto)), atual) // texto
        .map_err(de_io)?;
    for (n, feita) in &copias {
        if copia_vencida(*feita, agora) {
            let _ = std::fs::remove_file(dir.join(n));
        }
    }
    Ok(())
}

fn agora_iso() -> String {
    Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true)
}

/// Grava o desenho. `versao` é o `atualizadoEm` lido; se o disco tiver outro, é conflito (a menos que `forcar`).
fn salvar(arquivos: &Arquivos, projeto: &str, corpo: &Value) -> Result<Value, Erro> {
    let campo = |k: &str| corpo.get(k);
    let Some(Value::Array(elementos)) = campo("elementos") else {
        return Err(bad("elementos tem de ser uma lista."));
    };
    pasta_do(projeto)?;
    let rel = rel_cena(projeto);
    arquivos
        .com_trava(&rel, || -> Result<Value, Erro> {
            let atual = obter(arquivos, projeto)?;
            let atual = atual.filter(|a| js::verdadeiro(Some(a)));
            if let Some(a) = &atual {
                if !js::verdadeiro(campo("forcar")) && a.get("atualizadoEm") != campo("versao") {
                    return Err(
                        Erro::novo(StatusCode::CONFLICT, MSG_CONFLITO).com("atual", a.clone())
                    );
                }
                guardar_versao(arquivos, projeto, a)?;
            }
            let fundo = match campo("fundo") {
                None | Some(Value::Null) => Value::Object(Map::new()),
                Some(f) => f.clone(),
            };
            let criado = match atual.as_ref().and_then(|a| a.get("criadoEm")) {
                None | Some(Value::Null) => Value::String(agora_iso()),
                Some(c) => c.clone(),
            };
            let mut registro = Map::new();
            registro.insert("projeto".into(), Value::String(projeto.into()));
            registro.insert("elementos".into(), Value::Array(elementos.clone()));
            registro.insert("fundo".into(), fundo);
            registro.insert("criadoEm".into(), criado);
            registro.insert("atualizadoEm".into(), Value::String(agora_iso()));
            let registro = Value::Object(registro);
            arquivos.gravar_json(&rel, &registro).map_err(de_io)?;
            Ok(registro)
        })
        .map_err(de_io)?
}

/// Todas as imagens do quadro: `{ [id]: { id, mimeType, dataURL, created } }`.
fn imagens(arquivos: &Arquivos, projeto: &str) -> Result<Value, Erro> {
    pasta_do(projeto)?;
    let dir = arquivos
        .caminho(&format!("quadros/{projeto}/imagens")) // texto
        .map_err(de_io)?;
    let mut saida = Map::new();
    for n in nomes_json(&dir) {
        let Some(img) = crate::arquivos::ler_json_em(&dir.join(&n)) else {
            continue;
        };
        if let Some(id) = img.get("id").filter(|i| js::verdadeiro(Some(i))) {
            saida.insert(js::texto_ou_vazio(Some(id)), img.clone());
        }
    }
    Ok(Value::Object(saida))
}

/// Grava uma imagem colada; a mesma imagem (mesmo id) não é regravada.
fn salvar_imagem(arquivos: &Arquivos, projeto: &str, corpo: &Value) -> Result<Value, Erro> {
    let campo = |k: &str| corpo.get(k);
    pasta_do(projeto)?;
    let nome = js::texto_ou_vazio(campo("id"));
    if !imagem_valida(&nome) {
        return Err(bad(MSG_IMAGEM));
    }
    if !data_url_de_imagem(&js::texto_ou_vazio(campo("dataURL"))) {
        return Err(bad(MSG_SO_IMAGEM));
    }
    let rel = format!("quadros/{projeto}/imagens/{nome}.json"); // texto
    let id = campo("id").cloned().unwrap_or(Value::Null);
    let nova = arquivos
        .com_trava(&rel, || -> Result<bool, Erro> {
            if arquivos
                .caminho(&rel)
                .map_err(de_io)?
                .symlink_metadata()
                .is_ok()
            {
                return Ok(false);
            }
            let created = js::numero(campo("created"));
            let created = if created.is_nan() || created == 0.0 {
                Value::from(Utc::now().timestamp_millis())
            } else {
                js::numero_json(created)
            };
            let registro = json!({
                "id": id,
                "mimeType": js::texto_ou_vazio(campo("mimeType")),
                "dataURL": campo("dataURL").cloned().unwrap_or(Value::Null),
                "created": created,
            });
            arquivos.gravar_json(&rel, &registro).map_err(de_io)?;
            Ok(true)
        })
        .map_err(de_io)??;
    Ok(json!({ "id": id, "nova": nova }))
}

/// Cópias guardadas do desenho, da mais nova para a mais antiga.
fn versoes(arquivos: &Arquivos, projeto: &str) -> Result<Value, Erro> {
    pasta_do(projeto)?;
    let dir = arquivos.caminho(&rel_copias(projeto)).map_err(de_io)?;
    let mut saida = Vec::new();
    for n in nomes_json(&dir).into_iter().rev() {
        let Some(registro) = crate::arquivos::ler_json_em(&dir.join(&n)) else {
            continue;
        };
        if js::verdadeiro(Some(&registro)) {
            let versao = n.trim_end_matches(".json");
            saida.push(json!({ "versao": versao, "registro": registro }));
        }
    }
    Ok(Value::Array(saida))
}

fn metodo_nao_suportado() -> Response {
    Erro::novo(StatusCode::METHOD_NOT_ALLOWED, "Método não suportado").into_response()
}

fn resposta(r: Result<(StatusCode, Value), Erro>) -> Response {
    match r {
        Ok((status, v)) => responder(status, &v),
        Err(e) => e.into_response(),
    }
}

async fn atender(State(arquivos): State<Arquivos>, _eu: Usuario, req: Request) -> Response {
    let mut pedacos = Vec::new();
    for p in req.uri().path().split('/').skip(3).take(2) {
        match decodificar(p) {
            Some(s) => pedacos.push(s),
            None => return falha(bad("Endereço inválido")),
        }
    }
    pedacos.resize(2, String::new());
    let (b, c) = (pedacos[0].clone(), pedacos[1].clone());
    let metodo = req.method().clone();
    match (c.as_str(), &metodo) {
        ("", &Method::GET) => resposta(bloqueando(move || obter(&arquivos, &b)).await.and_then(
            |r| match r {
                Some(v) => Ok((StatusCode::OK, v)),
                None => Err(Erro::novo(
                    StatusCode::NOT_FOUND,
                    "Projeto ainda sem quadro",
                )),
            },
        )),
        ("", &Method::PUT) => {
            let corpo = match ler_json(req.into_body(), None).await {
                Ok(c) => c,
                Err(e) => return falha(e),
            };
            if corpo.is_null() {
                return Erro::novo(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "Cannot destructure property 'elementos' of '(intermediate value)' as it is null.",
                )
                .into_response();
            }
            resposta(
                bloqueando(move || salvar(&arquivos, &b, &corpo).map(|v| (StatusCode::OK, v)))
                    .await,
            )
        }
        ("imagens", &Method::GET) => {
            resposta(bloqueando(move || imagens(&arquivos, &b).map(|v| (StatusCode::OK, v))).await)
        }
        ("imagem", &Method::POST) => {
            let corpo = match ler_json(req.into_body(), None).await {
                Ok(c) => c,
                Err(e) => return falha(e),
            };
            if corpo.is_null() {
                return Erro::novo(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "Cannot destructure property 'id' of 'object null' as it is null.",
                )
                .into_response();
            }
            resposta(
                bloqueando(move || {
                    salvar_imagem(&arquivos, &b, &corpo).map(|v| (StatusCode::CREATED, v))
                })
                .await,
            )
        }
        ("versoes", &Method::GET) => {
            resposta(bloqueando(move || versoes(&arquivos, &b).map(|v| (StatusCode::OK, v))).await)
        }
        _ => metodo_nao_suportado(),
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn formas_dos_ids() {
        for ok in ["p_a", "p_exemplo1", "p_0"] {
            assert!(projeto_valido(ok), "{ok}");
        }
        for ruim in ["", "p_", "P_a", "x_1", "p_A", "p_a-b", "p_a/b", "p_a\n"] {
            assert!(!projeto_valido(ruim), "{ruim:?}");
        }
        assert!(imagem_valida("img_1-A"));
        assert!(imagem_valida(&"a".repeat(100)));
        for ruim in ["", "../fora", "a b", "a.b"] {
            assert!(!imagem_valida(ruim), "{ruim:?}");
        }
        assert!(!imagem_valida(&"a".repeat(101)));
    }

    #[test]
    fn data_url_so_de_imagem() {
        assert!(data_url_de_imagem("data:image/png;base64,AAAA"));
        assert!(data_url_de_imagem("DATA:IMAGE/SVG+XML;BASE64,x"));
        for ruim in [
            "data:text/html;base64,AAAA",
            "data:image/;base64,AAAA",
            "data:image/png;charset=x;base64,AA",
            "x data:image/png;base64,AA",
            "",
        ] {
            assert!(!data_url_de_imagem(ruim), "{ruim:?}");
        }
    }

    fn local(a: i32, m: u32, d: u32, h: u32, mi: u32) -> DateTime<Local> {
        Local
            .from_local_datetime(
                &NaiveDate::from_ymd_opt(a, m, d)
                    .unwrap()
                    .and_hms_opt(h, mi, 0)
                    .unwrap(),
            )
            .earliest()
            .unwrap()
    }

    #[test]
    fn marcos_das_11h_e_das_16h() {
        assert_eq!(
            ultimo_marco(local(2026, 3, 10, 9, 0)),
            Some(local(2026, 3, 9, 16, 0))
        );
        assert_eq!(
            ultimo_marco(local(2026, 3, 10, 11, 0)),
            Some(local(2026, 3, 10, 11, 0))
        );
        assert_eq!(
            ultimo_marco(local(2026, 3, 10, 17, 0)),
            Some(local(2026, 3, 10, 16, 0))
        );
        let agora = local(2026, 3, 10, 13, 0);
        assert!(deve_guardar_copia(None, agora));
        assert!(deve_guardar_copia(Some(local(2026, 3, 10, 10, 59)), agora));
        assert!(!deve_guardar_copia(Some(local(2026, 3, 10, 11, 0)), agora));
    }

    #[test]
    fn copia_vence_em_dois_meses_do_calendario() {
        let agora = local(2026, 5, 20, 12, 0);
        assert!(copia_vencida(local(2026, 3, 20, 11, 59), agora));
        assert!(!copia_vencida(local(2026, 3, 20, 12, 1), agora));
        // 30 de abril menos 2 meses é 30 de fevereiro, que o JS passa para 2 de março
        let fim = local(2026, 4, 30, 12, 0);
        assert!(copia_vencida(local(2026, 3, 2, 11, 0), fim));
        assert!(!copia_vencida(local(2026, 3, 2, 13, 0), fim));
    }
}
