//! A saída do coletor (porte de `lerLinhas` e da parte em memória de `anexar` de server/atualizacao.mjs). Os
//! coletores avisam o andamento com "PROGRESSO feito/total texto", os problemas com "ALERTA: texto", o tempo por etapa
//! com "ETAPA nome ms", e "ALERTAS ZERADOS" (coletor que recomeçou do zero) descarta os alertas de antes. O log em
//! memória fica com os últimos 20.000 caracteres; a linha ainda sem fim tem teto (a parte de cima fica).

use std::sync::LazyLock;

use regex::Regex;
use serde_json::{json, Map, Value};

use crate::js;

/// O log em memória é cortado nisto (o inteiro fica no arquivo da execução).
pub const LIMITE_LOG: usize = 20_000;
/// Teto da linha ainda sem fim de linha: um coletor que escreve sem quebra não faz a memória crescer sem limite.
pub const LIMITE_LINHA: usize = 64 * 1024;

/// O que a saída de uma execução deixou: o log, o pedaço depois da última quebra e o que as linhas especiais disseram.
#[derive(Debug, Default, Clone)]
pub struct Saida {
    pub log: String,
    pub resto: String,
    pub progresso: Option<Value>,
    pub alertas: Vec<String>,
    pub etapas: Option<Map<String, Value>>,
}

// o \d do JS é só ASCII; `.` não passa de linha
static RE_PROGRESSO: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^PROGRESSO\s+([0-9]+)/([0-9]+)\s*([^\n\r\u{2028}\u{2029}]*)$").expect("regex")
});
static RE_ALERTA: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^ALERTA:\s*([^\n\r\u{2028}\u{2029}]+)$").expect("regex"));
// o `\b` do JS é ASCII: depois dos dígitos vem o fim ou algo que não é letra, dígito nem `_`
static RE_ETAPA: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^ETAPA\s+(\S+)\s+([0-9]+)(?:[^0-9A-Za-z_]|$)").expect("regex"));

/// `Number("123")` de um texto só de dígitos, de volta em JSON como o JS grava.
fn numero(digitos: &str) -> Value {
    js::numero_json(digitos.parse::<f64>().unwrap_or(f64::NAN))
}

/// `s.trim()` do JS (espaços do Unicode e o BOM).
fn aparar(s: &str) -> &str {
    s.trim_matches(js::espaco)
}

/// `lerLinhas(texto, e)`: as linhas especiais de `texto`.
pub fn ler_linhas(texto: &str, e: &mut Saida) {
    for bruta in texto.split('\n') {
        let l = aparar(bruta.strip_suffix('\r').unwrap_or(bruta));
        if let Some(p) = RE_PROGRESSO.captures(l) {
            e.progresso =
                Some(json!({ "feito": numero(&p[1]), "total": numero(&p[2]), "texto": &p[3] }));
        }
        if l == "ALERTAS ZERADOS" {
            e.alertas.clear();
        }
        if let Some(a) = RE_ALERTA.captures(l) {
            let a = a[1].to_string(); // texto
            if !e.alertas.contains(&a) {
                e.alertas.push(a);
            }
        }
        if let Some(t) = RE_ETAPA.captures(l) {
            e.etapas
                .get_or_insert_with(Map::new)
                .insert(t[1].to_string(), numero(&t[2])); // texto
        }
    }
}

/// `s.slice(-n)` do JS em unidades UTF-16 (meio par de surrogates vira U+FFFD).
pub fn fim_utf16(s: &str, n: usize) -> String {
    let total = s.encode_utf16().count();
    if total <= n {
        return s.to_string(); // texto
    }
    let u: Vec<u16> = s.encode_utf16().skip(total - n).collect();
    String::from_utf16_lossy(&u)
}

/// Corta `s` no maior limite de caractere que cabe em `max` bytes.
fn cortar_bytes(s: &mut String, max: usize) {
    if s.len() > max {
        let mut i = max;
        while !s.is_char_boundary(i) {
            i -= 1;
        }
        s.truncate(i);
    }
}

/// A parte em memória do `anexar(e, texto)`: log cortado e linhas completas lidas (o arquivo do log é de quem chama).
pub fn anexar(e: &mut Saida, texto: &str) {
    e.log.push_str(texto);
    // corta só quando passa com folga: contar UTF-16 a cada pedaço custaria a cada linha
    if e.log.len() > LIMITE_LOG * 2 {
        e.log = fim_utf16(&e.log, LIMITE_LOG);
    }
    e.resto.push_str(texto);
    if let Some(i) = e.resto.rfind('\n') {
        let completas = e.resto[..i].to_string(); // texto
        e.resto.drain(..=i);
        ler_linhas(&completas, e);
    }
    cortar_bytes(&mut e.resto, LIMITE_LINHA);
}

/// O fim da execução: o resto sem quebra também é lido (`if (e.resto) { lerLinhas(e.resto, e); e.resto = "" }`).
pub fn fechar(e: &mut Saida) {
    if !e.resto.is_empty() {
        let resto = std::mem::take(&mut e.resto);
        ler_linhas(&resto, e);
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn linhas_especiais() {
        let mut e = Saida::default();
        anexar(&mut e, "  PROGRESSO 1/2 lendo  \r\nALERTA: a\nALER");
        assert_eq!(
            e.progresso,
            Some(json!({ "feito": 1, "total": 2, "texto": "lendo" }))
        );
        assert_eq!(e.alertas, vec!["a"]);
        anexar(&mut e, "TA: a\nALERTA:   b\nETAPA ler 12\nETAPA x 3ms\n");
        assert_eq!(e.alertas, vec!["a", "b"]);
        assert_eq!(
            e.etapas,
            Some(json!({ "ler": 12 }).as_object().unwrap().clone())
        );
        anexar(&mut e, "ALERTAS ZERADOS\nALERTA: c");
        assert_eq!(e.alertas, Vec::<String>::new());
        fechar(&mut e);
        assert_eq!(e.alertas, vec!["c"]);
        assert!(e.resto.is_empty());
    }

    #[test]
    fn log_e_linha_tem_teto() {
        let mut e = Saida::default();
        for _ in 0..30 {
            anexar(&mut e, &"x".repeat(5000));
        }
        assert!(e.resto.len() <= LIMITE_LINHA);
        assert_eq!(fim_utf16(&e.log, LIMITE_LOG).len(), LIMITE_LOG);
        assert_eq!(fim_utf16("açúcar", 3), "car");
    }
}
