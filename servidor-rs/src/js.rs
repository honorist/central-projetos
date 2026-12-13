//! Conversões do JavaScript que as rotas do Node usam ao limpar o que a tela manda: `String(x)`, `Number(x)`,
//! `Math.round`, o número de volta para JSON (inteiro sem ".0"), o `localeCompare(_, "pt-BR")` e a chave sem acento
//! e sem caixa (`normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()`).

use std::cmp::Ordering;

use serde_json::{Map, Number, Value};
use unicode_normalization::char::is_combining_mark;
use unicode_normalization::UnicodeNormalization;

/// O `\s` do JS (espaços do Unicode mais o BOM), também o que o `trim()` tira.
pub fn espaco(c: char) -> bool {
    c.is_whitespace() || c == '\u{feff}'
}

/// `String(v)` do JS. `None` é o `undefined`.
pub fn texto(v: Option<&Value>) -> String {
    match v {
        None => "undefined".into(),
        Some(Value::Null) => "null".into(),
        Some(Value::Bool(b)) => b.to_string(), // texto
        Some(Value::Number(n)) => numero_texto(n),
        Some(Value::String(s)) => s.clone(),
        Some(Value::Array(a)) => a
            .iter()
            .map(|x| match x {
                Value::Null => String::new(),
                outro => texto(Some(outro)),
            })
            .collect::<Vec<_>>()
            .join(","),
        Some(Value::Object(_)) => "[object Object]".into(),
    }
}

/// `String(v ?? "")`: null e undefined viram texto vazio.
pub fn texto_ou_vazio(v: Option<&Value>) -> String {
    match v {
        None | Some(Value::Null) => String::new(),
        outro => texto(outro),
    }
}

fn numero_texto(n: &Number) -> String {
    crate::json_js::numero(n)
}

/// `Number(v)` do JS. `None` é o `undefined` (NaN).
pub fn numero(v: Option<&Value>) -> f64 {
    match v {
        None => f64::NAN,
        Some(Value::Null) => 0.0,
        Some(Value::Bool(b)) => f64::from(u8::from(*b)),
        Some(Value::Number(n)) => n.as_f64().unwrap_or(f64::NAN),
        Some(Value::String(s)) => numero_de_texto(s),
        Some(Value::Array(a)) => match a.as_slice() {
            [] => 0.0,
            [um] => numero_de_texto(&texto_ou_vazio(Some(um))),
            _ => f64::NAN,
        },
        Some(Value::Object(_)) => f64::NAN,
    }
}

/// `Number("...")`: sem espaços nas pontas; vazio é 0; aceita 0x/0o/0b, Infinity e a notação decimal do JS.
fn numero_de_texto(s: &str) -> f64 {
    let t = s.trim_matches(espaco);
    if t.is_empty() {
        return 0.0;
    }
    let base = |p: &str, r: u32| {
        u64::from_str_radix(p, r)
            .map(|n| n as f64)
            .unwrap_or(f64::NAN)
    };
    match t.get(..2) {
        Some("0x" | "0X") => return base(&t[2..], 16),
        Some("0o" | "0O") => return base(&t[2..], 8),
        Some("0b" | "0B") => return base(&t[2..], 2),
        _ => {}
    }
    let (sinal, corpo) = match t.as_bytes()[0] {
        b'-' => (-1.0, &t[1..]),
        b'+' => (1.0, &t[1..]),
        _ => (1.0, t),
    };
    if corpo == "Infinity" {
        return sinal * f64::INFINITY;
    }
    // o resto tem de ser dígitos, um ponto e expoente: o parse do Rust aceita "inf" e "nan", o JS não
    let valido = corpo.starts_with(|c: char| c.is_ascii_digit() || c == '.')
        && corpo
            .bytes()
            .all(|b| b.is_ascii_digit() || matches!(b, b'.' | b'e' | b'E' | b'+' | b'-'))
        && corpo.bytes().any(|b| b.is_ascii_digit());
    if !valido {
        return f64::NAN;
    }
    corpo.parse::<f64>().map(|n| sinal * n).unwrap_or(f64::NAN)
}

/// `Math.round`: metade arredonda para cima (para +infinito).
pub fn arredondar(x: f64) -> f64 {
    if !x.is_finite() {
        return x;
    }
    let piso = x.floor();
    if x - piso >= 0.5 {
        piso + 1.0
    } else {
        piso
    }
}

/// Número como o `JSON.stringify` grava: inteiro seguro sem ".0"; -0 vira 0.
pub fn numero_json(f: f64) -> Value {
    if f.fract() == 0.0 && f.abs() <= 9_007_199_254_740_991.0 {
        Value::from(f as i64)
    } else {
        Number::from_f64(f)
            .map(Value::Number)
            .unwrap_or(Value::Null)
    }
}

/// A verdade do JS (`if (v)`); `None` é o `undefined`.
pub fn verdadeiro(v: Option<&Value>) -> bool {
    crate::acesso::verdadeiro(v)
}

/// `v.length` do JS: lista e texto (em unidades UTF-16) têm tamanho; outro valor dá `Ok(None)` (undefined);
/// `undefined` e `null` são o TypeError do Node, com a mensagem dele.
pub fn tamanho(v: Option<&Value>) -> Result<Option<usize>, String> {
    match v {
        None => Err("Cannot read properties of undefined (reading 'length')".into()),
        Some(Value::Null) => Err("Cannot read properties of null (reading 'length')".into()),
        Some(Value::Array(l)) => Ok(Some(l.len())),
        Some(Value::String(s)) => Ok(Some(s.encode_utf16().count())),
        Some(_) => Ok(None),
    }
}

/// `s.slice(0, max)` do JS: corta em `max` unidades UTF-16 (meio par de surrogates vira U+FFFD).
pub fn fatiar(s: &str, max: usize) -> String {
    if s.encode_utf16().nth(max).is_none() {
        return s.to_string(); // texto
    }
    let u: Vec<u16> = s.encode_utf16().take(max).collect();
    String::from_utf16_lossy(&u)
}

/// `String(v ?? "").trim()` do JS.
pub fn aparado(v: Option<&Value>) -> String {
    texto_ou_vazio(v).trim_matches(espaco).to_string() // texto
}

/// `Buffer.from(s, "base64")` do Node: aceita os dois alfabetos (`+/` e `-_`), pula o que não é do alfabeto
/// (espaço, quebra de linha, lixo), para no primeiro `=` e descarta o último caractere solto.
pub fn base64_do_node(s: &str) -> Vec<u8> {
    let mut bits: u32 = 0;
    let mut quantos = 0u8;
    let mut saida = Vec::with_capacity(s.len() * 3 / 4);
    for b in s.bytes() {
        let v = match b {
            b'A'..=b'Z' => b - b'A',
            b'a'..=b'z' => b - b'a' + 26,
            b'0'..=b'9' => b - b'0' + 52,
            b'+' | b'-' => 62,
            b'/' | b'_' => 63,
            b'=' => break,
            _ => continue,
        };
        bits = (bits << 6) | u32::from(v);
        quantos += 1;
        if quantos == 4 {
            saida.extend_from_slice(&[(bits >> 16) as u8, (bits >> 8) as u8, bits as u8]);
            bits = 0;
            quantos = 0;
        }
    }
    match quantos {
        2 => saida.push((bits >> 4) as u8),
        3 => saida.extend_from_slice(&[(bits >> 10) as u8, (bits >> 2) as u8]),
        _ => {}
    }
    saida
}

/// `normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()`: a chave das comparações sem acento e sem caixa.
pub fn chave_sem_acento(s: &str) -> String {
    s.nfd()
        .filter(|c| !is_combining_mark(*c))
        .collect::<String>()
        .to_lowercase()
}

/// Grupo do caractere na ordem do ICU: espaços, pontuação, símbolos, dígitos, letras (e o resto depois).
fn grupo(c: char) -> u8 {
    if espaco(c) {
        0
    } else if c.is_ascii_punctuation() {
        if "`^+<=>|~$".contains(c) {
            2
        } else {
            1
        }
    } else if c.is_numeric() {
        3
    } else if c.is_alphabetic() {
        4
    } else {
        2
    }
}

/// Posição da pontuação ASCII na tabela do ICU (raiz), que não segue o código do caractere.
fn ordem_pontuacao(c: char) -> usize {
    "_-,;:!?.'\"()[]{}@*/\\&#%`^+<=>|~$"
        .find(c)
        .unwrap_or(usize::MAX)
}

/// Um caractere em três níveis: (grupo, letra base) no primeiro; os acentos no segundo; a caixa no terceiro.
struct Peso {
    primario: (u8, usize, String),
    acentos: Vec<char>,
    maiuscula: bool,
}

fn pesos(s: &str) -> Vec<Peso> {
    s.chars()
        .map(|c| {
            let decomposto: Vec<char> = std::iter::once(c).nfd().collect();
            let base: String = decomposto
                .iter()
                .filter(|x| !is_combining_mark(**x))
                .collect();
            let acentos = decomposto
                .iter()
                .copied()
                .filter(|x| is_combining_mark(*x))
                .collect();
            let g = grupo(c);
            let ordem = if g == 1 || g == 2 {
                ordem_pontuacao(c)
            } else {
                0
            };
            Peso {
                primario: (g, ordem, base.to_lowercase()),
                acentos,
                maiuscula: c.is_uppercase(),
            }
        })
        .collect()
}

/// `a.localeCompare(b, "pt-BR")`, aproximado pelas regras do ICU que importam aqui: espaços antes da pontuação,
/// pontuação antes dos símbolos, dígitos e letras; sem acento antes de com acento; minúscula antes de maiúscula.
pub fn comparar_pt(a: &str, b: &str) -> Ordering {
    let (pa, pb) = (pesos(a), pesos(b));
    let primario = |p: &Vec<Peso>| p.iter().map(|x| x.primario.clone()).collect::<Vec<_>>();
    primario(&pa)
        .cmp(&primario(&pb))
        .then_with(|| {
            let acentos = |p: &Vec<Peso>| p.iter().map(|x| x.acentos.clone()).collect::<Vec<_>>();
            acentos(&pa).cmp(&acentos(&pb))
        })
        .then_with(|| {
            let caixa = |p: &Vec<Peso>| p.iter().map(|x| x.maiuscula).collect::<Vec<_>>();
            caixa(&pa).cmp(&caixa(&pb))
        })
        .then_with(|| a.cmp(b))
}

/// `a.localeCompare(b, "pt-BR", { numeric: true, sensitivity: "base" })`: só o primeiro nível (acento e caixa não
/// contam) e cada sequência de dígitos vale pelo número ("Item 2" antes de "Item 10"). Empate é `Equal`, e o
/// `sort` estável mantém a ordem de chegada, como o do V8.
pub fn comparar_pt_numerico(a: &str, b: &str) -> Ordering {
    /// Um caractere pelo peso primário, ou um número inteiro (sem os zeros da frente: tamanho e dígitos).
    #[derive(PartialEq, Eq, PartialOrd, Ord)]
    enum Peca {
        Letra((u8, usize, String)),
        Numero(usize, String),
    }
    fn fechar(d: &mut String, saida: &mut Vec<(u8, Peca)>) {
        if !d.is_empty() {
            let n = d.trim_start_matches('0').to_string(); // texto
            saida.push((3, Peca::Numero(n.len(), n)));
            d.clear();
        }
    }
    fn pecas(s: &str) -> Vec<(u8, Peca)> {
        let mut saida = Vec::new();
        let mut digitos = String::new();
        for (c, p) in s.chars().zip(pesos(s)) {
            if c.is_ascii_digit() {
                digitos.push(c);
                continue;
            }
            fechar(&mut digitos, &mut saida);
            saida.push((p.primario.0, Peca::Letra(p.primario)));
        }
        fechar(&mut digitos, &mut saida);
        saida
    }
    pecas(a).cmp(&pecas(b))
}

/// A chave é índice de array para o JS (inteiro canônico de 0 a 2^32 - 2)? Esses vêm antes das outras chaves de
/// um objeto, em ordem crescente.
fn indice_de_array(k: &str) -> Option<u32> {
    let n: u32 = k.parse().ok()?;
    (n != u32::MAX && n.to_string() == k).then_some(n) // texto
}

/// O objeto com as chaves na ordem em que o JS as guarda (e o `JSON.stringify` escreve): primeiro as de índice,
/// em ordem crescente, depois as outras na ordem de chegada.
pub fn ordem_de_chaves(m: Map<String, Value>) -> Map<String, Value> {
    let (mut indices, outras): (Vec<_>, Vec<_>) = m
        .into_iter()
        .partition(|(k, _)| indice_de_array(k).is_some());
    indices.sort_by_key(|(k, _)| indice_de_array(k));
    indices.into_iter().chain(outras).collect()
}

/// O valor como o JS o guarda depois de um `JSON.parse`: todo objeto, em qualquer nível, com as chaves na ordem de
/// [`ordem_de_chaves`].
pub fn em_ordem_js(v: Value) -> Value {
    match v {
        Value::Object(m) => Value::Object(
            ordem_de_chaves(m)
                .into_iter()
                .map(|(k, x)| (k, em_ordem_js(x)))
                .collect(),
        ),
        Value::Array(l) => Value::Array(l.into_iter().map(em_ordem_js).collect()),
        outro => outro,
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn tamanho_como_o_length_do_js() {
        use serde_json::json;
        assert_eq!(tamanho(Some(&json!([1, 2]))), Ok(Some(2)));
        assert_eq!(tamanho(Some(&json!("aé😀"))), Ok(Some(4)));
        assert_eq!(tamanho(Some(&json!(3))), Ok(None));
        assert_eq!(
            tamanho(None).unwrap_err(),
            "Cannot read properties of undefined (reading 'length')"
        );
        assert_eq!(
            tamanho(Some(&Value::Null)).unwrap_err(),
            "Cannot read properties of null (reading 'length')"
        );
    }
    use serde_json::json;

    #[test]
    fn ordem_numerica_sem_acento_nem_caixa() {
        let mut l = vec!["Item 10", "item 2", "Ítem 1", "Docs", "docs", "Vazia", "A"];
        l.sort_by(|a, b| comparar_pt_numerico(a, b));
        assert_eq!(
            l,
            ["A", "Docs", "docs", "Ítem 1", "item 2", "Item 10", "Vazia"]
        );
        assert_eq!(comparar_pt_numerico("a02", "a2"), Ordering::Equal);
        assert_eq!(comparar_pt_numerico("1 a", "a"), Ordering::Less);
    }

    #[test]
    fn string_e_number_do_js() {
        assert_eq!(texto(Some(&json!(4000000004u64))), "4000000004");
        assert_eq!(texto(Some(&json!(2.5))), "2.5");
        assert_eq!(texto(Some(&json!([1, null, "a"]))), "1,,a");
        assert_eq!(texto_ou_vazio(Some(&Value::Null)), "");
        assert_eq!(numero(Some(&json!("2500.5"))), 2500.5);
        assert_eq!(numero(Some(&json!(" 1e3 "))), 1000.0);
        assert_eq!(numero(Some(&json!(""))), 0.0);
        assert_eq!(numero(Some(&json!("0x10"))), 16.0);
        assert!(numero(Some(&json!("inf"))).is_nan());
        assert!(numero(Some(&json!("1,5"))).is_nan());
        assert!(numero(None).is_nan());
        assert_eq!(numero(Some(&json!([7]))), 7.0);
        assert_eq!(numero(Some(&json!(true))), 1.0);
    }

    #[test]
    fn math_round_e_numero_json() {
        assert_eq!(arredondar(2.5), 3.0);
        assert_eq!(arredondar(-2.5), -2.0);
        assert_eq!(arredondar(0.499_999_999_999_999_94), 0.0);
        assert_eq!(numero_json(1000.0).to_string(), "1000");
        assert_eq!(numero_json(-0.0).to_string(), "0");
        assert_eq!(numero_json(2500.5).to_string(), "2500.5");
    }

    #[test]
    fn chave_tira_acento_e_caixa() {
        assert_eq!(chave_sem_acento("Implantação"), "implantacao");
        assert_eq!(chave_sem_acento("ÁREA"), "area");
    }

    #[test]
    fn ordem_do_icu_nos_nomes_de_pasta() {
        let mut v = vec![
            "0002 - A",
            "0003 - b",
            "0002-x",
            "0002 - Á",
            "0002 - sem link",
            "0002 -z",
            "0002 - Sem Link",
        ];
        v.sort_by(|x, y| comparar_pt(y, x));
        // a mesma ordem do Node 24 (ICU)
        assert_eq!(
            v,
            [
                "0003 - b",
                "0002-x",
                "0002 -z",
                "0002 - Sem Link",
                "0002 - sem link",
                "0002 - Á",
                "0002 - A"
            ]
        );
    }

    #[test]
    fn base64_como_o_buffer_do_node() {
        // valores conferidos com Buffer.from(x, "base64") no Node 24
        assert_eq!(base64_do_node("QUJD"), b"ABC");
        assert_eq!(base64_do_node("QQ"), b"A");
        assert_eq!(base64_do_node("QUI"), b"AB");
        assert_eq!(base64_do_node("Q"), b"");
        assert_eq!(base64_do_node("ab=cd"), [105]);
        assert_eq!(base64_do_node("QUJD=QUJD"), b"ABC");
        assert_eq!(base64_do_node("QU*JD"), b"ABC");
        assert_eq!(base64_do_node("a b\nc-_d").len(), 4);
        assert_eq!(base64_do_node("-_-_"), base64_do_node("+/+/"));
        assert_eq!(base64_do_node(""), b"");
    }

    #[test]
    fn fatiar_e_aparar() {
        assert_eq!(fatiar("ab😀c", 3), "ab\u{fffd}");
        assert_eq!(fatiar("abc", 5), "abc");
        assert_eq!(aparado(Some(&json!("  x \u{a0}"))), "x");
        assert_eq!(aparado(Some(&json!(12))), "12");
        assert_eq!(aparado(None), "");
    }

    #[test]
    fn chaves_de_indice_primeiro_como_no_js() {
        let m: Map<String, Value> = serde_json::from_str(
            r#"{"b":1,"12":2,"a":3,"7":4,"007":5,"4294967295":6,"4294967294":7,"-1":8}"#,
        )
        .unwrap();
        let chaves: Vec<String> = ordem_de_chaves(m).into_iter().map(|(k, _)| k).collect();
        // Object.keys(JSON.parse(...)) no Node
        assert_eq!(
            chaves,
            ["7", "12", "4294967294", "b", "a", "007", "4294967295", "-1"]
        );
        let fundo = em_ordem_js(json!([{ "x": { "b": 1, "2": 2, "1": 3 } }]));
        assert_eq!(
            crate::json_js::texto(&fundo),
            r#"[{"x":{"1":3,"2":2,"b":1}}]"#
        );
    }
}
