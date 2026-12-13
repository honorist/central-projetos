//! Orientações para terceiros e visitantes (porte da parte pública de server/orientacoes.mjs): as páginas de
//! Emissão de Crachá e de Visita saem sem login em /orientacoes/<slug>, e o formulário da página de visita grava
//! um pedido (coleção "visitas"). O conteúdo real fica só nos dados: o repositório é público.

pub mod anexos;
pub mod rotas;
pub mod zeev;

use std::net::IpAddr;

use axum::http::HeaderMap;
use chrono::NaiveDate;
use serde_json::{Map, Value};

use crate::acesso::{string_js, texto_ou_vazio, verdadeiro};

/// Páginas públicas: slug da URL e id do registro. Qualquer outro slug é 404.
pub const PAGINAS: [(&str, &str); 2] = [("cracha", "ori_cracha"), ("visita", "ori_visita")];
/// Os padrões do pedido no Zeev: registro interno, só a lista do tipo da EPI sai na rota pública.
pub const ID_PADROES_ZEEV: &str = "ori_zeev";
pub const ID_VISITA: &str = "ori_visita";

/// Id do registro de um slug (`Object.hasOwn(PAGINAS, slug)`).
pub fn pagina_do_slug(slug: &str) -> Option<&'static str> {
    PAGINAS.iter().find(|(s, _)| *s == slug).map(|(_, id)| *id)
}

// ------------------------------------------------------------------------------------------------ ajudas JS

/// Espaço do `\s` e do `trim` do JavaScript (WhiteSpace e LineTerminator do ECMAScript).
pub fn espaco_js(c: char) -> bool {
    matches!(
        c,
        '\t' | '\n' | '\u{b}' | '\u{c}' | '\r' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'
            ..='\u{200a}'
                | '\u{2028}'
                | '\u{2029}'
                | '\u{202f}'
                | '\u{205f}'
                | '\u{3000}'
                | '\u{feff}'
    )
}

fn trim_js(s: &str) -> &str {
    s.trim_matches(espaco_js)
}

/// `s.slice(0, max)` do JS: conta em unidades UTF-16 (um par cortado ao meio vira U+FFFD).
fn fatiar(s: &str, max: usize) -> String {
    if s.encode_utf16().nth(max).is_none() {
        return s.to_string(); // texto
    }
    let u: Vec<u16> = s.encode_utf16().take(max).collect();
    String::from_utf16_lossy(&u)
}

/// `String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max)`
fn limpo(v: Option<&Value>, max: usize) -> String {
    let texto = texto_ou_vazio(v);
    let mut junto = String::with_capacity(texto.len());
    let mut em_espaco = false;
    for c in texto.chars() {
        if espaco_js(c) {
            if !em_espaco {
                junto.push(' ');
            }
            em_espaco = true;
        } else {
            junto.push(c);
            em_espaco = false;
        }
    }
    fatiar(junto.trim_matches(' '), max)
}

/// `v?.[chave]` de um valor JSON: só objeto tem campos com nome.
fn campo<'a>(v: Option<&'a Value>, chave: &str) -> Option<&'a Value> {
    v.and_then(Value::as_object).and_then(|m| m.get(chave))
}

// ------------------------------------------------------------------------------------------------ página pública

/// O que a página pública mostra: só os campos de conteúdo, nunca carimbos internos. Campo ausente fica de fora
/// (o `undefined` some no JSON.stringify); null fica.
pub fn pagina_publica(reg: &Value) -> Map<String, Value> {
    let mut m = Map::new();
    let copiar = |m: &mut Map<String, Value>, k: &str| {
        if let Some(v) = reg.get(k) {
            m.insert(k.into(), v.clone());
        }
    };
    let lista = |m: &mut Map<String, Value>, k: &str| {
        let v = match reg.get(k) {
            None | Some(Value::Null) => Value::Array(Vec::new()),
            Some(v) => v.clone(),
        };
        m.insert(k.into(), v);
    };
    for k in ["titulo", "subtitulo", "aviso", "capa", "logo"] {
        copiar(&mut m, k);
    }
    for k in ["etapas", "secoes", "anexos"] {
        lista(&mut m, k);
    }
    copiar(&mut m, "endereco");
    copiar(&mut m, "contato");
    m.insert(
        "formularioVisita".into(),
        Value::Bool(verdadeiro(reg.get("formularioVisita"))),
    );
    copiar(&mut m, "atualizadoEm");
    m
}

/// As opções do tipo da EPI que a página pública pode mostrar (só elas dos padrões): sem vazias nem repetidas.
pub fn opcoes_epi_publicas(padroes: Option<&Value>) -> Vec<String> {
    let mut saida: Vec<String> = Vec::new();
    if let Some(Value::Array(lista)) = campo(padroes, "opcoesEpi") {
        for o in lista.iter().filter_map(Value::as_str) {
            let o = trim_js(o);
            if !o.is_empty() && !saida.iter().any(|x| x == o) {
                saida.push(o.to_string()); // texto
            }
        }
    }
    saida
}

// ------------------------------------------------------------------------------------------------ pedido de visita

/// `/^\d{4}-\d{2}-\d{2}$/` e válida no calendário.
fn data_valida(s: &str) -> bool {
    let b = s.as_bytes();
    if b.len() != 10 || b[4] != b'-' || b[7] != b'-' {
        return false;
    }
    let digitos = |r: std::ops::Range<usize>| b[r].iter().all(u8::is_ascii_digit);
    if !digitos(0..4) || !digitos(5..7) || !digitos(8..10) {
        return false;
    }
    let n = |r: std::ops::Range<usize>| s[r].parse::<u32>().unwrap_or(0);
    NaiveDate::from_ymd_opt(n(0..4) as i32, n(5..7), n(8..10)).is_some()
}

/// `/^([01]\d|2[0-3]):[0-5]\d$/`
fn hora_valida(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 5
        && b[2] == b':'
        && ((matches!(b[0], b'0' | b'1') && b[1].is_ascii_digit())
            || (b[0] == b'2' && (b'0'..=b'3').contains(&b[1])))
        && (b'0'..=b'5').contains(&b[3])
        && b[4].is_ascii_digit()
}

/// `/^[^\s@]+@[^\s@]+\.[^\s@]+$/`
fn email_valido(s: &str) -> bool {
    if s.chars().any(espaco_js) {
        return false;
    }
    let mut partes = s.split('@');
    let (Some(antes), Some(depois), None) = (partes.next(), partes.next(), partes.next()) else {
        return false;
    };
    let dominio: Vec<char> = depois.chars().collect();
    !antes.is_empty()
        && dominio
            .iter()
            .enumerate()
            .any(|(i, c)| *c == '.' && i > 0 && i + 1 < dominio.len())
}

/// CPF com os dois dígitos verificadores certos: devolve só os 11 números, ou "" se não vale.
pub fn cpf_valido(v: Option<&Value>) -> String {
    let d: Vec<u32> = texto_ou_vazio(v)
        .chars()
        .filter_map(|c| c.to_digit(10))
        .collect();
    if d.len() != 11 || d.iter().all(|x| *x == d[0]) {
        return String::new();
    }
    let dv = |n: usize| {
        let soma: u32 = (0..n).map(|i| d[i] * (n as u32 + 1 - i as u32)).sum();
        let r = (soma * 10) % 11;
        if r == 10 {
            0
        } else {
            r
        }
    };
    if dv(9) == d[9] && dv(10) == d[10] {
        d.iter()
            .map(|x| char::from_digit(*x, 10).unwrap_or('0'))
            .collect()
    } else {
        String::new()
    }
}

/// `/^[A-Z0-9.\- ]{4,30}$/`
fn documento_estrangeiro(s: &str) -> bool {
    (4..=30).contains(&s.chars().count())
        && s.chars()
            .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || matches!(c, '.' | '-' | ' '))
}

/// Confere e normaliza o que veio do formulário público (`normalizarPedidoVisita`). `Err` traz a mensagem para o
/// visitante (o ErroValidacao do Node, 400). `hoje`: AAAA-MM-DD (a visita não pode ser no passado); com opções
/// do tipo da EPI, ele é obrigatório.
pub fn normalizar_pedido_visita(
    corpo: &Value,
    hoje: &str,
    opcoes_epi: &[String],
) -> Result<Map<String, Value>, String> {
    let c = Some(corpo);
    let empresa = limpo(campo(c, "empresa"), 200);
    if empresa.is_empty() {
        return Err("Informe a empresa ou instituição".into());
    }
    let tipo_epi = limpo(campo(c, "tipoEpi"), 200);
    if !opcoes_epi.is_empty() && !opcoes_epi.contains(&tipo_epi) {
        return Err("Escolha o tipo da EPI".into());
    }
    let data_inicio = limpo(campo(c, "dataInicio"), 10);
    let data_fim = match limpo(campo(c, "dataFim"), 10) {
        f if f.is_empty() => data_inicio.clone(),
        f => f,
    };
    if !data_valida(&data_inicio) {
        return Err("Informe a data da visita".into());
    }
    if !data_valida(&data_fim) || data_fim < data_inicio {
        return Err("A data de fim não pode ser antes da de início".into());
    }
    if data_inicio.as_str() < hoje {
        return Err("A data da visita já passou".into());
    }
    let entrada = limpo(campo(c, "horarioEntrada"), 5);
    let saida = limpo(campo(c, "horarioSaida"), 5);
    if !hora_valida(&entrada) || !hora_valida(&saida) {
        return Err("Informe os horários de entrada e de saída (HH:MM)".into());
    }
    if saida <= entrada && data_fim == data_inicio {
        return Err("O horário de saída precisa ser depois do de entrada".into());
    }
    let motivo = fatiar(trim_js(&texto_ou_vazio(campo(c, "motivo"))), 1500);
    if motivo.is_empty() {
        return Err("Conte o motivo da visita".into());
    }
    let lista = match campo(c, "visitantes") {
        Some(Value::Array(l)) if !l.is_empty() => l,
        _ => return Err("Inclua pelo menos um visitante".into()),
    };
    if lista.len() > 20 {
        return Err("No máximo 20 visitantes por pedido".into());
    }
    let mut visitantes = Vec::with_capacity(lista.len());
    for (i, v) in lista.iter().enumerate() {
        let n = format!("Visitante {}", i + 1); // texto
        let v = Some(v);
        let nome = limpo(campo(v, "nome"), 200);
        if !nome.contains(' ') {
            return Err(format!("{n}: informe o nome completo")); // texto
        }
        let nascimento = limpo(campo(v, "nascimento"), 10);
        if !data_valida(&nascimento)
            || nascimento.as_str() >= hoje
            || nascimento.as_str() < "1900-01-01"
        {
            return Err(format!("{n}: data de nascimento inválida")); // texto
        }
        let email = limpo(campo(v, "email"), 200).to_lowercase();
        if !email_valido(&email) {
            return Err(format!("{n}: email inválido")); // texto
        }
        let estrangeiro = campo(v, "estrangeiro") == Some(&Value::Bool(true));
        // o Acesso Visitantes do Zeev pede CPF de brasileiro e passaporte ou RNE de estrangeiro
        let documento = if estrangeiro {
            limpo(campo(v, "documento"), 30).to_uppercase()
        } else {
            cpf_valido(campo(v, "documento"))
        };
        if !estrangeiro && documento.is_empty() {
            return Err(format!("{n}: CPF inválido")); // texto
        }
        if estrangeiro && !documento_estrangeiro(&documento) {
            return Err(format!("{n}: informe o número do passaporte ou do RNE"));
            // texto
        }
        let mut m = Map::new();
        m.insert("nome".into(), nome.into());
        m.insert("nascimento".into(), nascimento.into());
        m.insert("estrangeiro".into(), estrangeiro.into());
        m.insert("documento".into(), documento.into());
        m.insert("email".into(), email.into());
        visitantes.push(Value::Object(m));
    }
    let sim = |k: &str| Value::Bool(campo(c, k) == Some(&Value::Bool(true)));
    let mut p = Map::new();
    p.insert("empresa".into(), empresa.into());
    if !opcoes_epi.is_empty() {
        p.insert("tipoEpi".into(), tipo_epi.into());
    }
    p.insert("dataInicio".into(), data_inicio.into());
    p.insert("dataFim".into(), data_fim.into());
    p.insert("horarioEntrada".into(), entrada.into());
    p.insert("horarioSaida".into(), saida.into());
    p.insert("refeicao".into(), sim("refeicao"));
    p.insert("internet".into(), sim("internet"));
    p.insert("motivo".into(), motivo.into());
    p.insert("visitantes".into(), Value::Array(visitantes));
    p.insert("estado".into(), "novo".into());
    Ok(p)
}

/// Campo isca do formulário: `!!String(corpo?.site ?? "").trim()`. Gente não vê nem preenche; robô preenche.
pub fn isca_preenchida(corpo: &Value) -> bool {
    let site = match corpo {
        // `corpo?.site`: só objeto tem o campo (texto, número e lista não têm "site")
        Value::Object(m) => m.get("site"),
        _ => None,
    };
    let texto = match site {
        None | Some(Value::Null) => String::new(),
        Some(v) => string_js(v),
    };
    !trim_js(&texto).is_empty()
}

/// IP de quem pediu (`origemDoPedido`): atrás do proxy da nuvem, o primeiro do X-Forwarded-For; no PC, o do socket.
pub fn origem_do_pedido(
    cabecalhos: &HeaderMap,
    socket: Option<IpAddr>,
    atras_de_proxy: bool,
) -> String {
    if atras_de_proxy {
        // o Node junta X-Forwarded-For repetido com ", "; o primeiro item é o do primeiro cabeçalho
        let xff = cabecalhos
            .get_all("x-forwarded-for")
            .iter()
            .next()
            .map(|v| String::from_utf8_lossy(v.as_bytes()).into_owned())
            .unwrap_or_default();
        let primeiro = trim_js(xff.split(',').next().unwrap_or(""));
        if !primeiro.is_empty() {
            return primeiro.to_string(); // texto
        }
    }
    socket
        .map(|ip| ip.to_string()) // texto
        .unwrap_or_else(|| "?".into())
}

#[cfg(test)]
mod testes {
    use super::*;
    use serde_json::json;

    const HOJE: &str = "2026-12-12";

    fn cpf(base: &str) -> String {
        let mut d: Vec<u32> = base.chars().map(|c| c.to_digit(10).unwrap()).collect();
        for _ in 0..2 {
            let n = d.len() as u32;
            let soma: u32 = d
                .iter()
                .enumerate()
                .map(|(i, x)| x * (n + 1 - i as u32))
                .sum();
            let r = (soma * 10) % 11;
            d.push(if r == 10 { 0 } else { r });
        }
        d.iter().map(|x| x.to_string()).collect()
    }

    fn valido() -> Value {
        json!({
            "empresa": "  Empresa \t Exemplo  ",
            "dataInicio": "2026-12-12",
            "horarioEntrada": "08:00",
            "horarioSaida": "17:00",
            "motivo": "  Reunião inventada.  ",
            "visitantes": [{ "nome": "Pessoa  Um", "nascimento": "1990-01-01",
                             "documento": format!("{}x", cpf("123456789")), "email": " V1@Exemplo.com " }],
        })
    }

    fn msg(corpo: Value) -> String {
        normalizar_pedido_visita(&corpo, HOJE, &[]).unwrap_err()
    }

    fn com(campo: &str, v: Value) -> Value {
        let mut c = valido();
        c[campo] = v;
        c
    }

    fn visitante(campo: &str, v: Value) -> Value {
        let mut c = valido();
        c["visitantes"][0][campo] = v;
        c
    }

    #[test]
    fn normaliza_o_pedido_valido() {
        let p = normalizar_pedido_visita(&valido(), HOJE, &[]).unwrap();
        assert_eq!(
            crate::json_js::texto(&Value::Object(p)),
            crate::json_js::texto(&json!({
                "empresa": "Empresa Exemplo", "dataInicio": "2026-12-12", "dataFim": "2026-12-12",
                "horarioEntrada": "08:00", "horarioSaida": "17:00", "refeicao": false, "internet": false,
                "motivo": "Reunião inventada.",
                "visitantes": [{ "nome": "Pessoa Um", "nascimento": "1990-01-01", "estrangeiro": false,
                                 "documento": cpf("123456789"), "email": "v1@exemplo.com" }],
                "estado": "novo"
            }))
        );
    }

    #[test]
    fn validacoes_de_data_e_horario_com_as_mensagens_do_node() {
        assert_eq!(msg(json!([])), "Informe a empresa ou instituição");
        assert_eq!(msg(json!(null)), "Informe a empresa ou instituição");
        assert_eq!(
            msg(com("dataInicio", json!("2026-02-30"))),
            "Informe a data da visita"
        );
        assert_eq!(
            msg(com("dataInicio", json!("26-12-12"))),
            "Informe a data da visita"
        );
        assert_eq!(
            msg(com("dataFim", json!("2026-12-11"))),
            "A data de fim não pode ser antes da de início"
        );
        assert_eq!(
            msg(com("dataFim", json!("2026-13-01"))),
            "A data de fim não pode ser antes da de início"
        );
        assert_eq!(
            msg(com("dataInicio", json!("2026-12-11"))),
            "A data da visita já passou"
        );
        for h in ["8:00", "24:00", "12:60", "", "12h00"] {
            assert_eq!(
                msg(com("horarioEntrada", json!(h))),
                "Informe os horários de entrada e de saída (HH:MM)",
                "{h}"
            );
        }
        assert_eq!(
            msg(com("horarioSaida", json!("08:00"))),
            "O horário de saída precisa ser depois do de entrada"
        );
        assert_eq!(
            msg(com("motivo", json!(" \n "))),
            "Conte o motivo da visita"
        );
        assert_eq!(
            msg(com("visitantes", json!([]))),
            "Inclua pelo menos um visitante"
        );
        assert_eq!(
            msg(com("visitantes", json!({}))),
            "Inclua pelo menos um visitante"
        );
        assert_eq!(
            msg(com("visitantes", Value::Array(vec![json!({}); 21]))),
            "No máximo 20 visitantes por pedido"
        );
    }

    #[test]
    fn validacoes_do_visitante() {
        assert_eq!(
            msg(visitante("nome", json!("Pessoa"))),
            "Visitante 1: informe o nome completo"
        );
        for n in ["2026-12-12", "1899-12-31", "1990-02-29", "abc"] {
            assert_eq!(
                msg(visitante("nascimento", json!(n))),
                "Visitante 1: data de nascimento inválida",
                "{n}"
            );
        }
        for e in ["sem-arroba", "a@b", "a@.b", "a@b.", "a@@b.c", "a b@c.d"] {
            assert_eq!(
                msg(visitante("email", json!(e))),
                "Visitante 1: email inválido",
                "{e}"
            );
        }
        assert_eq!(
            msg(visitante("documento", json!("111.111.111-11"))),
            "Visitante 1: CPF inválido"
        );
        let mut c = visitante("estrangeiro", json!(true));
        c["visitantes"][0]["documento"] = json!("");
        assert_eq!(
            msg(c.clone()),
            "Visitante 1: informe o número do passaporte ou do RNE"
        );
        c["visitantes"][0]["documento"] = json!(" ab-12 3 ");
        let p = normalizar_pedido_visita(&c, HOJE, &[]).unwrap();
        assert_eq!(p["visitantes"][0]["documento"], json!("AB-12 3"));
        assert_eq!(p["visitantes"][0]["estrangeiro"], json!(true));
    }

    #[test]
    fn tipo_da_epi_obrigatorio_com_opcoes() {
        let opcoes = vec!["EPI um".to_string()];
        assert_eq!(
            normalizar_pedido_visita(&valido(), HOJE, &opcoes).unwrap_err(),
            "Escolha o tipo da EPI"
        );
        let p =
            normalizar_pedido_visita(&com("tipoEpi", json!(" EPI  um ")), HOJE, &opcoes).unwrap();
        let chaves: Vec<_> = p.keys().cloned().collect();
        assert_eq!(&chaves[..3], ["empresa", "tipoEpi", "dataInicio"]);
        // sem opções, o tipo não entra
        let p = normalizar_pedido_visita(&com("tipoEpi", json!("x")), HOJE, &[]).unwrap();
        assert!(!p.contains_key("tipoEpi"));
    }

    #[test]
    fn refeicao_e_internet_so_com_true() {
        let mut c = valido();
        c["refeicao"] = json!(true);
        c["internet"] = json!("sim");
        let p = normalizar_pedido_visita(&c, HOJE, &[]).unwrap();
        assert_eq!(
            (&p["refeicao"], &p["internet"]),
            (&json!(true), &json!(false))
        );
    }

    #[test]
    fn isca_como_o_string_do_js() {
        assert!(!isca_preenchida(&json!({})));
        assert!(!isca_preenchida(&json!({ "site": "  " })));
        assert!(!isca_preenchida(&json!({ "site": null })));
        assert!(!isca_preenchida(&json!({ "site": [] })));
        assert!(!isca_preenchida(&json!("site")));
        assert!(isca_preenchida(&json!({ "site": "http://spam.exemplo" })));
        assert!(isca_preenchida(&json!({ "site": 0 })));
        assert!(isca_preenchida(&json!({ "site": false })));
    }

    #[test]
    fn pagina_publica_tira_o_interno() {
        let reg = json!({ "id": "ori_cracha", "titulo": "T", "segredo": 1, "aviso": null, "etapas": null,
                          "formularioVisita": 1, "criadoEm": "c", "atualizadoEm": "a" });
        assert_eq!(
            crate::json_js::texto(&Value::Object(pagina_publica(&reg))),
            r#"{"titulo":"T","aviso":null,"etapas":[],"secoes":[],"anexos":[],"formularioVisita":true,"atualizadoEm":"a"}"#
        );
    }

    #[test]
    fn opcoes_epi_sem_vazias_nem_repetidas() {
        let p = json!({ "opcoesEpi": [" a ", "", "a", 3, "b", "\u{feff}"] });
        assert_eq!(opcoes_epi_publicas(Some(&p)), ["a", "b"]);
        assert!(opcoes_epi_publicas(None).is_empty());
        assert!(opcoes_epi_publicas(Some(&json!({ "opcoesEpi": "a" }))).is_empty());
    }

    #[test]
    fn origem_pelo_proxy_so_fora_do_loopback() {
        let mut h = HeaderMap::new();
        h.insert(
            "x-forwarded-for",
            " 203.0.113.9 , 10.0.0.1".parse().unwrap(),
        );
        let ip: IpAddr = "127.0.0.1".parse().unwrap();
        assert_eq!(origem_do_pedido(&h, Some(ip), false), "127.0.0.1");
        assert_eq!(origem_do_pedido(&h, Some(ip), true), "203.0.113.9");
        assert_eq!(
            origem_do_pedido(&HeaderMap::new(), Some(ip), true),
            "127.0.0.1"
        );
        assert_eq!(origem_do_pedido(&HeaderMap::new(), None, true), "?");
    }

    #[test]
    fn fatiar_conta_utf16() {
        assert_eq!(fatiar("ab😀c", 3), "ab\u{fffd}");
        assert_eq!(fatiar("ab😀c", 4), "ab😀");
        assert_eq!(limpo(Some(&json!(" a \u{a0}\u{2003} b ")), 200), "a b");
    }
}
