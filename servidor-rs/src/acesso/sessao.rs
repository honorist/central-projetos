//! Sessão assinada, igual a `assinarSessao` e `lerSessao` de server/acesso.mjs:
//! `base64url(JSON do payload).base64url(HMAC-SHA256 do primeiro pedaço)`, payload `{u, v, exp, c?}`.

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use hmac::{Hmac, Mac};
use serde_json::{Map, Value};
use sha2::Sha256;

use super::{base64_tolerante, iguais_em_tempo_constante};

/// Validade da sessão: 30 dias.
pub const SESSAO_MS: i64 = 30 * 24 * 60 * 60 * 1000;

/// O que vai dentro do token: id do usuário, versão da sessão dele, vencimento (ms) e o "continuar conectado".
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Payload {
    pub u: String,
    pub v: i64,
    pub exp: i64,
    /// Só existe nas sessões novas (as antigas do Node não têm).
    pub c: Option<bool>,
}

fn hmac(texto: &[u8], segredo: &str) -> Vec<u8> {
    let mut m = Hmac::<Sha256>::new_from_slice(segredo.as_bytes())
        .expect("HMAC aceita chave de qualquer tamanho");
    m.update(texto);
    m.finalize().into_bytes().to_vec()
}

/// Token no formato do Node; o JSON sai na ordem u, v, exp, c (a do `JSON.stringify`).
pub fn assinar(p: &Payload, segredo: &str) -> String {
    let mut obj = Map::new();
    obj.insert("u".into(), Value::String(p.u.clone()));
    obj.insert("v".into(), Value::from(p.v));
    obj.insert("exp".into(), Value::from(p.exp));
    if let Some(c) = p.c {
        obj.insert("c".into(), Value::Bool(c));
    }
    let corpo = URL_SAFE_NO_PAD.encode(crate::json_js::texto(&Value::Object(obj)));
    let assinatura = URL_SAFE_NO_PAD.encode(hmac(corpo.as_bytes(), segredo));
    format!("{corpo}.{assinatura}") // texto
}

/// Número inteiro do JSON (o Node grava inteiros; um número quebrado nunca bate com a versão de um usuário).
fn inteiro(v: &Value) -> Option<i64> {
    let f = v.as_f64()?;
    (f.fract() == 0.0 && f.abs() < 9.007_199_254_740_992e15).then_some(f as i64)
}

/// Lê e confere o token: assinatura na forma canônica (sem aceitar variação de base64), campos com os tipos
/// certos e `exp` depois de `agora_ms`.
pub fn ler(token: &str, segredo: &str, agora_ms: i64) -> Option<Payload> {
    let mut partes = token.split('.');
    let (corpo, assinatura) = (partes.next()?, partes.next()?);
    if partes.next().is_some() {
        return None;
    }
    let canonica = URL_SAFE_NO_PAD.encode(hmac(corpo.as_bytes(), segredo));
    if !iguais_em_tempo_constante(assinatura.as_bytes(), canonica.as_bytes()) {
        return None;
    }
    let texto = String::from_utf8_lossy(&base64_tolerante(corpo)).into_owned();
    let p: Value = serde_json::from_str(&texto).ok()?;
    let u = p.get("u")?.as_str()?.to_string(); // texto
    let v = p.get("v").filter(|x| x.is_number())?;
    let exp = p.get("exp").filter(|x| x.is_number())?;
    if exp.as_f64()? <= agora_ms as f64 {
        return None;
    }
    Some(Payload {
        u,
        v: inteiro(v)?,
        exp: inteiro(exp)?,
        c: p.get("c").and_then(Value::as_bool),
    })
}

#[cfg(test)]
mod testes {
    use super::*;

    const SEGREDO: &str = "segredo-de-teste-com-mais-de-vinte";
    // assinados pelo Node (assinarSessao de server/acesso.mjs) com o segredo acima
    const TOKEN_C: &str = "eyJ1IjoidXN1YXJpby10ZXN0ZS0xIiwidiI6MywiZXhwIjo0MTAyNDQ0ODAwMDAwLCJjIjp0cnVlfQ.D1g7Ln6rsOF5TE6HLO292GU0b2iQrKOI7pNH7SyxrFw";
    const TOKEN_SEM_C: &str = "eyJ1IjoidXN1YXJpby10ZXN0ZS0xIiwidiI6MCwiZXhwIjo0MTAyNDQ0ODAwMDAwfQ.3WvLjkZ-_-31FHMB3LbB0W6A4sgcJSJxE02cc4YN-lY";
    const TOKEN_VENCIDO: &str = "eyJ1IjoidXN1YXJpby10ZXN0ZS0xIiwidiI6MCwiZXhwIjoxMDAwfQ.MXAoQFIhn-LsjB7FMlpcMvZ59amFhtZIex4AApoTSsI";
    const AGORA: i64 = 1_800_000_000_000;

    fn com_c() -> Payload {
        Payload {
            u: "usuario-teste-1".into(),
            v: 3,
            exp: 4_102_444_800_000,
            c: Some(true),
        }
    }

    #[test]
    fn token_do_node_e_lido() {
        assert_eq!(ler(TOKEN_C, SEGREDO, AGORA), Some(com_c()));
        let sem_c = ler(TOKEN_SEM_C, SEGREDO, AGORA).expect("token sem c");
        assert_eq!(sem_c.u, "usuario-teste-1");
        assert_eq!(sem_c.v, 0);
        assert_eq!(sem_c.c, None);
    }

    #[test]
    fn assinatura_igual_a_do_node() {
        assert_eq!(assinar(&com_c(), SEGREDO), TOKEN_C);
    }

    #[test]
    fn token_adulterado_e_recusado() {
        // outro segredo
        assert_eq!(ler(TOKEN_C, "outro-segredo-com-mais-de-vinte", AGORA), None);
        // corpo trocado (v=4) com a assinatura antiga
        let (_, assinatura) = TOKEN_C.split_once('.').unwrap();
        let mut p = com_c();
        p.v = 4;
        let corpo_novo = assinar(&p, SEGREDO);
        let (corpo, _) = corpo_novo.split_once('.').unwrap();
        assert_eq!(ler(&format!("{corpo}.{assinatura}"), SEGREDO, AGORA), None);
        // assinatura com padding ou um caractere a mais não é a forma canônica
        assert_eq!(ler(&format!("{TOKEN_C}="), SEGREDO, AGORA), None);
        // pedaços demais ou de menos
        assert_eq!(ler(&format!("{TOKEN_C}.x"), SEGREDO, AGORA), None);
        assert_eq!(ler("lixo", SEGREDO, AGORA), None);
        assert_eq!(ler("lixo.lixo", SEGREDO, AGORA), None);
        assert_eq!(ler("", SEGREDO, AGORA), None);
    }

    #[test]
    fn sessao_vencida_e_recusada() {
        assert_eq!(ler(TOKEN_VENCIDO, SEGREDO, AGORA), None);
        // exp igual a agora já venceu
        assert_eq!(ler(TOKEN_VENCIDO, SEGREDO, 1000), None);
        assert!(ler(TOKEN_VENCIDO, SEGREDO, 999).is_some());
    }
}
