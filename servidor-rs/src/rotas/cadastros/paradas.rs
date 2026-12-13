//! Paradas gerais de G1 e G2 (server/paradas.mjs): `dados/paradas.json` com a próxima parada de cada unidade.
//! `atualizadoEm` serve de versão: gravar com a versão velha (o outro PC gravou depois) é 409.
//!
//! Data é o `aaaa-mm-dd` que o `Date.parse` do V8 aceita: mês de 1 a 12 e dia de 1 a 31 em qualquer mês, então
//! 31 de fevereiro passa (e o fim da parada conta a partir de 3 de março, como o `Date` do JS).

use std::collections::HashSet;

use axum::extract::{Request, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use chrono::{SecondsFormat, Utc};
use serde_json::{Map, Value};

use super::{corpo, recusa};
use crate::acesso::Usuario;
use crate::arquivos::{Arquivos, Formato};
use crate::auditoria::{self, detalhe, Auditoria};
use crate::erro::{bloqueando, json as responder, Erro};
use crate::js;

const ARQUIVO: &str = "paradas.json";
const UNIDADES: [&str; 2] = ["G1", "G2"];
const MSG_VERSAO: &str = "As paradas foram alteradas em outro PC; recarregue";

/// O `aaaa-mm-dd` que o `Date.parse` do V8 aceita.
fn data(v: Option<&Value>) -> Option<String> {
    let s = v?.as_str()?;
    let b = s.as_bytes();
    let formato = b.len() == 10
        && b[4] == b'-'
        && b[7] == b'-'
        && b.iter()
            .enumerate()
            .all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit());
    if !formato {
        return None;
    }
    let mes: u32 = s[5..7].parse().ok()?;
    let dia: u32 = s[8..10].parse().ok()?;
    ((1..=12).contains(&mes) && (1..=31).contains(&dia)).then(|| s.to_string()) // texto
}

/// Dias desde 1970-01-01 (algoritmo de Howard Hinnant), com o dia podendo passar do fim do mês como no `Date`.
fn dias_desde_epoca(ano: i64, mes: i64, dia: i64) -> i64 {
    let a = if mes <= 2 { ano - 1 } else { ano };
    let era = a.div_euclid(400);
    let ano_da_era = a - era * 400;
    let m = if mes > 2 { mes - 3 } else { mes + 9 };
    let dia_do_ano = (153 * m + 2) / 5;
    let dia_da_era = ano_da_era * 365 + ano_da_era / 4 - ano_da_era / 100 + dia_do_ano;
    era * 146_097 + dia_da_era - 719_468 + (dia - 1)
}

fn civil(dias: i64) -> (i64, i64, i64) {
    let z = dias + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (yoe + era * 400 + i64::from(m <= 2), m, d)
}

/// `somarDias`: `new Date(iso + "T00:00:00Z")` mais `n` dias, `toISOString().slice(0, 10)`.
pub fn somar_dias(iso: &str, n: i64) -> String {
    let parte = |a: usize, b: usize| iso[a..b].parse::<i64>().unwrap_or(0);
    let (ano, mes, dia) = civil(dias_desde_epoca(parte(0, 4), parte(5, 7), parte(8, 10)) + n);
    let texto = if (0..=9999).contains(&ano) {
        format!("{ano:04}-{mes:02}-{dia:02}") // texto
    } else {
        // o toISOString do ano fora de 0 a 9999 leva sinal e seis dígitos
        format!(
            // texto
            "{}{:06}-{mes:02}-{dia:02}",
            if ano < 0 { '-' } else { '+' },
            ano.abs()
        )
    };
    texto.chars().take(10).collect()
}

fn br(iso: &str) -> String {
    format!("{}/{}/{}", &iso[8..10], &iso[5..7], &iso[0..4]) // texto
}

/// Uma unidade limpa. `None` é a unidade ausente (vira vazia); null lança como o `u.inicio` do Node.
fn normalizar_uma(u: Option<&Value>, estrito: bool) -> Result<Map<String, Value>, String> {
    if matches!(u, Some(Value::Null)) {
        return Err("Cannot read properties of null (reading 'inicio')".into());
    }
    let campo = |k: &str| u.and_then(|u| u.get(k));
    let mut out = Map::new();
    let inicio = data(campo("inicio"));
    if let Some(i) = &inicio {
        out.insert("inicio".into(), Value::String(i.clone()));
    }
    let dur = js::arredondar(js::numero(campo("duracaoDias")));
    let duracao = (dur.is_finite() && (1.0..=365.0).contains(&dur)).then_some(dur as i64);
    if let Some(d) = duracao {
        out.insert("duracaoDias".into(), Value::from(d));
    }
    let (ji, jf) = (data(campo("janelaInicio")), data(campo("janelaFim")));
    if let (Some(a), Some(b)) = (&ji, &jf) {
        if b < a {
            return Err("A janela de atividade termina antes de começar".into());
        }
    }
    // a janela de atividade fica sempre dentro da parada (28/11/2026)
    if estrito && (ji.is_some() || jf.is_some()) {
        let (Some(ini), Some(d)) = (&inicio, duracao) else {
            return Err(
                "Defina o início e a duração da parada antes da janela de atividade".into(),
            );
        };
        let fim = somar_dias(ini, d - 1);
        let fora = |x: &Option<String>| {
            x.as_deref()
                .is_some_and(|x| x < ini.as_str() || x > fim.as_str())
        };
        if fora(&ji) || fora(&jf) {
            return Err(format!(
                // texto
                "A janela de atividade precisa ficar dentro da parada ({} a {})",
                br(ini),
                br(&fim)
            ));
        }
    }
    if let Some(j) = ji {
        out.insert("janelaInicio".into(), Value::String(j));
    }
    if let Some(j) = jf {
        out.insert("janelaFim".into(), Value::String(j));
    }
    let mut vistos = HashSet::new();
    let ids: Vec<Value> = match campo("projetoIds") {
        Some(Value::Array(l)) => l
            .iter()
            .map(|x| {
                js::texto_ou_vazio(Some(x))
                    .trim_matches(js::espaco)
                    .to_string() // texto
            })
            .filter(|x| !x.is_empty() && vistos.insert(x.clone()))
            .map(Value::String)
            .collect(),
        _ => Vec::new(),
    };
    out.insert("projetoIds".into(), Value::Array(ids));
    let obs = js::texto_ou_vazio(campo("obs"));
    let obs: Vec<u16> = obs
        .trim_matches(js::espaco)
        .encode_utf16()
        .take(500)
        .collect();
    if !obs.is_empty() {
        out.insert("obs".into(), Value::String(String::from_utf16_lossy(&obs)));
    }
    Ok(out)
}

/// As duas unidades limpas; unidade ausente vira vazia, chave desconhecida é descartada.
fn normalizar(obj: Option<&Value>, estrito: bool) -> Result<Map<String, Value>, String> {
    let valido = matches!(obj, Some(Value::Object(_) | Value::Array(_)));
    if !valido {
        return Err("Paradas inválidas".into());
    }
    let mut m = Map::new();
    for u in UNIDADES {
        let unidade = obj.and_then(|o| o.get(u));
        m.insert(u.into(), Value::Object(normalizar_uma(unidade, estrito)?));
    }
    Ok(m)
}

fn vazias() -> Map<String, Value> {
    let mut m = Map::new();
    for u in UNIDADES {
        let mut v = Map::new();
        v.insert("projetoIds".into(), Value::Array(Vec::new()));
        m.insert(u.into(), Value::Object(v));
    }
    m
}

/// O gravado; sem arquivo (ou ilegível), as vazias. A leitura é tolerante (janela fora da parada aparece).
fn ler_paradas(arquivos: &Arquivos) -> Map<String, Value> {
    let Some(bruto) = arquivos.ler_json(ARQUIVO) else {
        return vazias();
    };
    match normalizar(Some(&bruto), false) {
        Ok(mut m) => {
            if let Some(v) = bruto
                .get("atualizadoEm")
                .filter(|v| js::verdadeiro(Some(v)))
            {
                m.insert("atualizadoEm".into(), v.clone());
            }
            m
        }
        Err(_) => vazias(),
    }
}

/// Grava com a versão lida; diferente da gravada é 409 (arquivo sem versão aceita qualquer uma).
fn gravar_paradas(
    arquivos: &Arquivos,
    paradas: Option<&Value>,
    versao: Option<&Value>,
) -> Result<Map<String, Value>, Erro> {
    let limpa = normalizar(paradas, true).map_err(|m| Erro::novo(StatusCode::BAD_REQUEST, m))?;
    // da leitura da versão ao fim da gravação ninguém mais grava as paradas (dois PUT com a mesma versão: um 409)
    arquivos
        .com_trava(ARQUIVO, || conferir_e_gravar(arquivos, limpa, versao))
        .map_err(|e| Erro::novo(StatusCode::BAD_REQUEST, e.to_string()))? // texto
}

fn conferir_e_gravar(
    arquivos: &Arquivos,
    limpa: Map<String, Value>,
    versao: Option<&Value>,
) -> Result<Map<String, Value>, Erro> {
    let atual = ler_paradas(arquivos);
    if let Some(gravada) = atual.get("atualizadoEm") {
        if versao != Some(gravada) {
            return Err(Erro::novo(StatusCode::CONFLICT, MSG_VERSAO));
        }
    }
    let mut gravado = limpa;
    gravado.insert(
        "atualizadoEm".into(),
        Value::String(Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true)),
    );
    let valor = Value::Object(gravado);
    arquivos
        .gravar_json_com(ARQUIVO, &valor, Formato::Solto)
        .map_err(|e| Erro::novo(StatusCode::BAD_REQUEST, e.to_string()))?; // texto
    match valor {
        Value::Object(m) => Ok(m),
        _ => unreachable!("gravado é sempre objeto"),
    }
}

pub async fn ler(State(arquivos): State<Arquivos>, _eu: Usuario) -> Response {
    match bloqueando(move || Ok::<_, Erro>(ler_paradas(&arquivos))).await {
        Ok(m) => responder(StatusCode::OK, &Value::Object(m)),
        Err(e) => e.into_response(),
    }
}

pub async fn gravar(
    State(arquivos): State<Arquivos>,
    State(aud): State<Auditoria>,
    eu: Usuario,
    req: Request,
) -> Response {
    let corpo = match corpo(req.into_body()).await {
        Ok(c) => c,
        Err(r) => return r,
    };
    if corpo.is_null() {
        return recusa(
            "Cannot destructure property 'paradas' of '(intermediate value)' as it is null.",
        );
    }
    let r =
        bloqueando(move || gravar_paradas(&arquivos, corpo.get("paradas"), corpo.get("versao")))
            .await;
    match r {
        Ok(m) => {
            let d = detalhe([("G1", m.get("G1").cloned()), ("G2", m.get("G2").cloned())]);
            aud.registrar("paradas", d, auditoria::por(&eu)).await;
            responder(StatusCode::OK, &Value::Object(m))
        }
        Err(e) => e.into_response(),
    }
}

#[cfg(test)]
mod testes {
    use super::*;
    use serde_json::json;

    #[test]
    fn data_do_v8() {
        let d = |s: &str| data(Some(&json!(s)));
        assert_eq!(d("2026-02-31").as_deref(), Some("2026-02-31"));
        assert_eq!(d("0000-01-01").as_deref(), Some("0000-01-01"));
        for ruim in [
            "2026-02-32",
            "2026-13-01",
            "2026-00-10",
            "2026-01-00",
            "2026-1-01",
            "2026/01/01",
        ] {
            assert_eq!(d(ruim), None, "{ruim}");
        }
        assert_eq!(data(Some(&json!(20260101))), None);
    }

    #[test]
    fn somar_dias_como_o_date() {
        assert_eq!(somar_dias("2026-03-01", 9), "2026-03-10");
        assert_eq!(somar_dias("2026-02-31", 0), "2026-03-03");
        assert_eq!(somar_dias("2026-02-31", 2), "2026-03-05");
        assert_eq!(somar_dias("2024-12-31", 1), "2025-01-01");
        assert_eq!(somar_dias("2024-02-28", 1), "2024-02-29");
        assert_eq!(somar_dias("9999-12-31", 1), "+010000-01");
    }

    #[test]
    fn unidade_limpa() {
        let u =
            json!({ "inicio": "2026-03-01", "duracaoDias": 400, "projetoIds": "x", "obs": "   " });
        assert_eq!(
            Value::Object(normalizar_uma(Some(&u), true).unwrap()),
            json!({ "inicio": "2026-03-01", "projetoIds": [] })
        );
        assert_eq!(
            Value::Object(normalizar_uma(None, true).unwrap()),
            json!({ "projetoIds": [] })
        );
        assert!(normalizar(Some(&json!([])), true).is_ok());
        assert!(normalizar(Some(&json!(0)), true).is_err());
    }
}
