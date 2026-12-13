//! Corpo JSON do pedido, como `lerCorpo` de server/rotas/http.mjs: vazio vale `{}`, `limite` (opcional) dá 413
//! "Pedido grande demais" e JSON inválido dá 400 com a mesma mensagem do `JSON.parse` do Node (V8), porque o
//! `tratar` do Node devolve o `e.message` do SyntaxError.

use axum::body::{to_bytes, Body};
use axum::http::{header, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use serde_json::{Map, Value};

use crate::erro::Erro;

/// Lê o corpo inteiro e analisa o JSON. Sem `limite` não há teto, como o `lerCorpo` das coleções no Node.
pub async fn ler_json(corpo: Body, limite: Option<usize>) -> Result<Value, Erro> {
    let bytes = to_bytes(corpo, limite.unwrap_or(usize::MAX))
        .await
        .map_err(|_| Erro::novo(StatusCode::PAYLOAD_TOO_LARGE, "Pedido grande demais"))?;
    // Buffer.toString("utf8") do Node: byte inválido vira U+FFFD
    let texto = String::from_utf8_lossy(&bytes);
    if texto.is_empty() {
        return Ok(Value::Object(Map::new()));
    }
    serde_json::from_str(&texto).map_err(|e| {
        let msg = mensagem_do_v8(&texto).unwrap_or_else(|| e.to_string()); // texto
        Erro::novo(StatusCode::BAD_REQUEST, msg)
    })
}

/// Erro como resposta; o 413 fecha a conexão sem esperar o resto do envio, como o Node.
pub fn falha(e: Erro) -> Response {
    let fechar = e.status == StatusCode::PAYLOAD_TOO_LARGE;
    let mut r = e.into_response();
    if fechar {
        r.headers_mut()
            .insert(header::CONNECTION, HeaderValue::from_static("close"));
    }
    r
}

// ------------------------------------------------------------------ mensagens do JSON.parse do V8 (Node 24)

/// Mensagem do `JSON.parse` do V8 para um texto inválido, refazendo o caminho do analisador dele
/// (src/json/json-parser.cc). `None` se o texto for válido para o V8 (o serde recusou por outro motivo, como
/// surrogate solto ou aninhamento fundo demais): aí fica a mensagem do serde.
pub fn mensagem_do_v8(texto: &str) -> Option<String> {
    let u: Vec<u16> = texto.encode_utf16().collect();
    let mut a = Analisador { u: &u, pos: 0 };
    a.documento().err().map(|f| a.mensagem(f))
}

/// Pilha de contêineres abertos (o analisador do V8 é iterativo; aqui também, para não estourar a pilha).
#[derive(Clone, Copy)]
enum Aberto {
    Objeto,
    Lista,
}

/// Uma falha: o modelo de mensagem e a posição (em unidades UTF-16, como o índice das strings do JS).
#[derive(Debug)]
enum Falha {
    /// `ReportUnexpectedToken` sem modelo: o token em `pos` decide a mensagem.
    Token(usize),
    /// Modelo com " in JSON at position N (line L column C)" (ou só " at position", ver `com_posicao`).
    ComPosicao(&'static str, usize),
}

struct Analisador<'a> {
    u: &'a [u16],
    pos: usize,
}

const ESPERAVA_NOME_OU_FECHA: &str = "Expected property name or '}'";
const ESPERAVA_NOME: &str = "Expected double-quoted property name";
const ESPERAVA_DOIS_PONTOS: &str = "Expected ':' after property name";
const ESPERAVA_VIRGULA_OU_CHAVE: &str = "Expected ',' or '}' after property value";
const ESPERAVA_VIRGULA_OU_COLCHETE: &str = "Expected ',' or ']' after array element";
const SOBROU: &str = "Unexpected non-whitespace character after JSON";
const CONTEXTO: usize = 10;

impl Analisador<'_> {
    fn atual(&self) -> Option<u16> {
        self.u.get(self.pos).copied()
    }

    fn pular_espacos(&mut self) {
        while matches!(self.atual(), Some(0x20 | 0x09 | 0x0a | 0x0d)) {
            self.pos += 1;
        }
    }

    /// Pula os espaços e consome `c` se for ele.
    fn conferir(&mut self, c: u8) -> bool {
        self.pular_espacos();
        if self.atual() == Some(c as u16) {
            self.pos += 1;
            true
        } else {
            false
        }
    }

    fn esperar(&mut self, c: u8, modelo: &'static str) -> Result<(), Falha> {
        if self.conferir(c) {
            Ok(())
        } else {
            Err(Falha::ComPosicao(modelo, self.pos))
        }
    }

    fn documento(&mut self) -> Result<(), Falha> {
        let mut pilha: Vec<Aberto> = Vec::new();
        'valor: loop {
            self.pular_espacos();
            match self.atual() {
                Some(0x7b) => {
                    self.pos += 1;
                    if !self.conferir(b'}') {
                        if self.atual() != Some(b'"' as u16) {
                            return Err(Falha::ComPosicao(ESPERAVA_NOME_OU_FECHA, self.pos));
                        }
                        self.texto()?;
                        self.esperar(b':', ESPERAVA_DOIS_PONTOS)?;
                        pilha.push(Aberto::Objeto);
                        continue 'valor;
                    }
                }
                Some(0x5b) => {
                    self.pos += 1;
                    if !self.conferir(b']') {
                        pilha.push(Aberto::Lista);
                        continue 'valor;
                    }
                }
                Some(0x22) => self.texto()?,
                Some(c) if c == b'-' as u16 || (0x30..=0x39).contains(&c) => self.numero()?,
                Some(0x74) => self.literal("true")?,
                Some(0x66) => self.literal("false")?,
                Some(0x6e) => self.literal("null")?,
                _ => return Err(Falha::Token(self.pos)),
            }
            // fim de um valor: fecha os contêineres que acabaram e segue no próximo elemento
            loop {
                match pilha.last() {
                    None => {
                        self.pular_espacos();
                        if self.pos < self.u.len() {
                            return Err(Falha::ComPosicao(SOBROU, self.pos));
                        }
                        return Ok(());
                    }
                    Some(Aberto::Objeto) => {
                        if self.conferir(b',') {
                            self.pular_espacos();
                            if self.atual() != Some(b'"' as u16) {
                                return Err(Falha::ComPosicao(ESPERAVA_NOME, self.pos));
                            }
                            self.texto()?;
                            self.esperar(b':', ESPERAVA_DOIS_PONTOS)?;
                            continue 'valor;
                        }
                        self.esperar(b'}', ESPERAVA_VIRGULA_OU_CHAVE)?;
                        pilha.pop();
                    }
                    Some(Aberto::Lista) => {
                        if self.conferir(b',') {
                            continue 'valor;
                        }
                        self.esperar(b']', ESPERAVA_VIRGULA_OU_COLCHETE)?;
                        pilha.pop();
                    }
                }
            }
        }
    }

    /// Texto entre aspas, com o cursor na aspa de abertura.
    fn texto(&mut self) -> Result<(), Falha> {
        self.pos += 1;
        loop {
            let Some(c) = self.atual() else {
                return Err(Falha::ComPosicao("Unterminated string", self.pos));
            };
            match c {
                0x22 => {
                    self.pos += 1;
                    return Ok(());
                }
                0x5c => {
                    self.pos += 1;
                    match self.atual() {
                        None => return Err(Falha::Token(self.pos)),
                        Some(e) if b"\"\\/bfnrt".iter().any(|&x| x as u16 == e) => self.pos += 1,
                        Some(0x75) => {
                            self.pos += 1;
                            for _ in 0..4 {
                                match self.atual() {
                                    Some(h)
                                        if char::from_u32(h as u32)
                                            .is_some_and(|c| c.is_ascii_hexdigit()) =>
                                    {
                                        self.pos += 1
                                    }
                                    _ => {
                                        return Err(Falha::ComPosicao(
                                            "Bad Unicode escape",
                                            self.pos,
                                        ))
                                    }
                                }
                            }
                        }
                        Some(_) => {
                            return Err(Falha::ComPosicao("Bad escaped character", self.pos))
                        }
                    }
                }
                c if c < 0x20 => {
                    return Err(Falha::ComPosicao(
                        "Bad control character in string literal",
                        self.pos,
                    ))
                }
                _ => self.pos += 1,
            }
        }
    }

    fn digito(&self) -> bool {
        self.atual().is_some_and(|c| (0x30..=0x39).contains(&c))
    }

    fn digitos(&mut self) {
        while self.digito() {
            self.pos += 1;
        }
    }

    fn numero(&mut self) -> Result<(), Falha> {
        if self.atual() == Some(b'-' as u16) {
            self.pos += 1;
        }
        if self.atual() == Some(b'0' as u16) {
            self.pos += 1;
            if self.digito() {
                return Err(Falha::Token(self.pos));
            }
        } else if self.digito() {
            self.digitos();
        } else {
            return Err(Falha::ComPosicao("No number after minus sign", self.pos));
        }
        if self.atual() == Some(b'.' as u16) {
            self.pos += 1;
            if !self.digito() {
                return Err(Falha::ComPosicao(
                    "Unterminated fractional number",
                    self.pos,
                ));
            }
            self.digitos();
        }
        if matches!(self.atual(), Some(0x65 | 0x45)) {
            self.pos += 1;
            if matches!(self.atual(), Some(0x2b | 0x2d)) {
                self.pos += 1;
            }
            if !self.digito() {
                return Err(Falha::ComPosicao(
                    "Exponent part is missing a number",
                    self.pos,
                ));
            }
            self.digitos();
        }
        Ok(())
    }

    fn literal(&mut self, palavra: &str) -> Result<(), Falha> {
        for b in palavra.bytes() {
            if self.atual() != Some(b as u16) {
                return Err(Falha::Token(self.pos));
            }
            self.pos += 1;
        }
        Ok(())
    }

    /// Linha e coluna como `CalculateFileLocation` do V8: `\r\n`, `\r` e `\n` quebram a linha.
    fn linha_coluna(&self, pos: usize) -> (usize, usize) {
        let (mut linha, mut inicio, mut i) = (1, 0, 0);
        while i < pos {
            if self.u[i] == 0x0d && i + 1 < pos && self.u[i + 1] == 0x0a {
                i += 1;
            }
            if self.u[i] == 0x0d || self.u[i] == 0x0a {
                linha += 1;
                inicio = i + 1;
            }
            i += 1;
        }
        (linha, 1 + i - inicio)
    }

    fn mensagem(&self, f: Falha) -> String {
        match f {
            Falha::ComPosicao(modelo, pos) => self.com_posicao(modelo, pos),
            Falha::Token(pos) => match self.u.get(pos) {
                None => "Unexpected end of JSON input".into(),
                Some(&c) if c == b'-' as u16 || (0x30..=0x39).contains(&c) => {
                    self.com_posicao("Unexpected number", pos)
                }
                Some(0x22) => self.com_posicao("Unexpected string", pos),
                Some(&c) => self.token_inesperado(c, pos),
            },
        }
    }

    fn com_posicao(&self, modelo: &str, pos: usize) -> String {
        let (linha, coluna) = self.linha_coluna(pos);
        // o modelo do V8 para o que sobrou já termina em "after JSON"; os outros levam "in JSON"
        let onde = if modelo == SOBROU { "" } else { " in JSON" };
        format!("{modelo}{onde} at position {pos} (line {linha} column {coluna})")
        // texto
    }

    fn token_inesperado(&self, c: u16, pos: usize) -> String {
        let fonte = String::from_utf16_lossy(self.u);
        if ["NaN", "Infinity", "undefined", "[object Object]"].contains(&fonte.as_str()) {
            return format!("\"{fonte}\" is not valid JSON"); // texto
        }
        let token = String::from_utf16_lossy(&[c]);
        let n = self.u.len();
        if n < CONTEXTO * 2 + 1 {
            return format!("Unexpected token '{token}', \"{fonte}\" is not valid JSON");
            // texto
        }
        let pedaco = |de: usize, ate: usize| String::from_utf16_lossy(&self.u[de..ate.min(n)]);
        if pos < CONTEXTO {
            format!(
                // texto
                "Unexpected token '{token}', \"{}\"... is not valid JSON",
                pedaco(0, pos + CONTEXTO)
            )
        } else if pos < n - CONTEXTO {
            format!(
                // texto
                "Unexpected token '{token}', ...\"{}\"... is not valid JSON",
                pedaco(pos - CONTEXTO, pos + CONTEXTO)
            )
        } else {
            format!(
                // texto
                "Unexpected token '{token}', ...\"{}\" is not valid JSON",
                pedaco(pos - CONTEXTO, n)
            )
        }
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    /// Entrada e mensagem gravadas do `JSON.parse` do Node 24 (o do contêiner do contrato).
    #[test]
    fn mensagens_iguais_as_do_json_parse_do_node() {
        let casos: &[(&str, &str)] = &[
            ("{ruim", "Expected property name or '}' in JSON at position 1 (line 1 column 2)"),
            ("{", "Expected property name or '}' in JSON at position 1 (line 1 column 2)"),
            ("[1,]", "Unexpected token ']', \"[1,]\" is not valid JSON"),
            ("{\"a\":1,}", "Expected double-quoted property name in JSON at position 7 (line 1 column 8)"),
            ("{\"a\" 1}", "Expected ':' after property name in JSON at position 5 (line 1 column 6)"),
            ("{\"a\":1 \"b\":2}", "Expected ',' or '}' after property value in JSON at position 7 (line 1 column 8)"),
            ("[1 2]", "Expected ',' or ']' after array element in JSON at position 3 (line 1 column 4)"),
            ("{} x", "Unexpected non-whitespace character after JSON at position 3 (line 1 column 4)"),
            ("\"a\u{1}\"", "Bad control character in string literal in JSON at position 2 (line 1 column 3)"),
            ("\"\\x\"", "Bad escaped character in JSON at position 2 (line 1 column 3)"),
            ("\"\\u12g4\"", "Bad Unicode escape in JSON at position 5 (line 1 column 6)"),
            ("-", "No number after minus sign in JSON at position 1 (line 1 column 2)"),
            ("1e", "Exponent part is missing a number in JSON at position 2 (line 1 column 3)"),
            ("1.", "Unterminated fractional number in JSON at position 2 (line 1 column 3)"),
            ("nul", "Unexpected end of JSON input"),
            ("tru", "Unexpected end of JSON input"),
            ("{\"a\":tx}", "Unexpected token 'x', \"{\"a\":tx}\" is not valid JSON"),
            ("ruim", "Unexpected token 'r', \"ruim\" is not valid JSON"),
            ("  ", "Unexpected end of JSON input"),
            ("\"abc", "Unterminated string in JSON at position 4 (line 1 column 5)"),
            ("{\"a\"", "Expected ':' after property name in JSON at position 4 (line 1 column 5)"),
            ("[", "Unexpected end of JSON input"),
            ("01", "Unexpected number in JSON at position 1 (line 1 column 2)"),
            ("\"áé\" x", "Unexpected non-whitespace character after JSON at position 5 (line 1 column 6)"),
            ("trux", "Unexpected token 'x', \"trux\" is not valid JSON"),
            ("t1", "Unexpected number in JSON at position 1 (line 1 column 2)"),
            ("t\"", "Unexpected string in JSON at position 1 (line 1 column 2)"),
            ("[1,]x", "Unexpected token ']', \"[1,]x\" is not valid JSON"),
            ("{\"a\":1,", "Expected double-quoted property name in JSON at position 7 (line 1 column 8)"),
            ("\r\n{x", "Expected property name or '}' in JSON at position 3 (line 2 column 2)"),
            ("a\nb", "Unexpected token 'a', \"a\nb\" is not valid JSON"),
            ("NaN", "\"NaN\" is not valid JSON"),
            ("[object Object]", "\"[object Object]\" is not valid JSON"),
            ("undefined", "\"undefined\" is not valid JSON"),
            ("Infinity", "\"Infinity\" is not valid JSON"),
            ("{\"titulo\":\"Nota de contrato muito longa\" x}", "Expected ',' or '}' after property value in JSON at position 41 (line 1 column 42)"),
            ("xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx", "Unexpected token 'x', \"xxxxxxxxxx\"... is not valid JSON"),
            ("{\"a\":\"xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx\"  ,  }yyyyyyyy", "Expected double-quoted property name in JSON at position 47 (line 1 column 48)"),
            ("[\"aaaaaaaaaaaaaaaaaaaaaaaa\",x]", "Unexpected token 'x', ...\"aaaaaaaa\",x]\" is not valid JSON"),
            ("-a", "No number after minus sign in JSON at position 1 (line 1 column 2)"),
            ("-01", "Unexpected number in JSON at position 2 (line 1 column 3)"),
            ("1.e5", "Unterminated fractional number in JSON at position 2 (line 1 column 3)"),
            ("1e+", "Exponent part is missing a number in JSON at position 3 (line 1 column 4)"),
            ("1ex", "Exponent part is missing a number in JSON at position 2 (line 1 column 3)"),
            ("1.5.3", "Unexpected non-whitespace character after JSON at position 3 (line 1 column 4)"),
            ("\"😀\" x", "Unexpected non-whitespace character after JSON at position 5 (line 1 column 6)"),
            ("\u{a0}{}", "Unexpected token '\u{a0}', \"\u{a0}{}\" is not valid JSON"),
            ("\u{feff}{}", "Unexpected token '\u{feff}', \"\u{feff}{}\" is not valid JSON"),
            ("{\"a\":1}\u{0}", "Unexpected non-whitespace character after JSON at position 7 (line 1 column 8)"),
            ("[1,2", "Expected ',' or ']' after array element in JSON at position 4 (line 1 column 5)"),
            ("{\"a\":[}", "Unexpected token '}', \"{\"a\":[}\" is not valid JSON"),
            ("\t\n[ ]  \n  x", "Unexpected non-whitespace character after JSON at position 10 (line 3 column 3)"),
            ("1 2", "Unexpected non-whitespace character after JSON at position 2 (line 1 column 3)"),
            ("0x10", "Unexpected non-whitespace character after JSON at position 1 (line 1 column 2)"),
            (".5", "Unexpected token '.', \".5\" is not valid JSON"),
            ("+1", "Unexpected token '+', \"+1\" is not valid JSON"),
            ("\"a\nb\"", "Bad control character in string literal in JSON at position 2 (line 1 column 3)"),
            ("[-]", "No number after minus sign in JSON at position 2 (line 1 column 3)"),
            ("{,}", "Expected property name or '}' in JSON at position 1 (line 1 column 2)"),
            ("{\"a\"::1}", "Unexpected token ':', \"{\"a\"::1}\" is not valid JSON"),
            ("fals", "Unexpected end of JSON input"),
            ("nulL", "Unexpected token 'L', \"nulL\" is not valid JSON"),
            ("true false", "Unexpected non-whitespace character after JSON at position 5 (line 1 column 6)"),
            ("{\"a\":1}}", "Unexpected non-whitespace character after JSON at position 7 (line 1 column 8)"),
            ("\n\n  {x", "Expected property name or '}' in JSON at position 5 (line 3 column 4)"),
            ("\r{x", "Expected property name or '}' in JSON at position 2 (line 2 column 2)"),
            ("\"\\", "Unexpected end of JSON input"),
            ("\"\\u12", "Bad Unicode escape in JSON at position 5 (line 1 column 6)"),
            ("tr ue", "Unexpected token ' ', \"tr ue\" is not valid JSON"),
            ("[1]\r\r x", "Unexpected non-whitespace character after JSON at position 6 (line 3 column 2)"),
            ("{\"a\":1}\n\r\n\rx", "Unexpected non-whitespace character after JSON at position 11 (line 4 column 1)"),
            ("{\"b\":\"0123456789abcdefghij\" , \"c\" 1}", "Expected ':' after property name in JSON at position 34 (line 1 column 35)"),
            ("[\"0123456789abcdefghij\", ]", "Unexpected token ']', ...\"defghij\", ]\" is not valid JSON"),
            ("{\"dados\":{\"titulo\":\"Ação\"}, x}", "Expected double-quoted property name in JSON at position 28 (line 1 column 29)"),
        ];
        let mut erradas = Vec::new();
        for (entrada, esperada) in casos {
            assert!(
                serde_json::from_str::<Value>(entrada).is_err(),
                "{entrada:?}"
            );
            let obtida = mensagem_do_v8(entrada);
            if obtida.as_deref() != Some(*esperada) {
                erradas.push(format!("{entrada:?}: {obtida:?} != {esperada:?}"));
            }
        }
        assert!(erradas.is_empty(), "{}", erradas.join("\n"));
    }

    #[test]
    fn texto_valido_para_o_v8_nao_tem_mensagem() {
        for t in [
            "{}",
            "[]",
            " [1, -0.5e+3, \"a\\u00e9\", true, null] ",
            "\"\\uD83D\"",
        ] {
            assert_eq!(mensagem_do_v8(t), None, "{t}");
        }
    }

    #[tokio::test]
    async fn corpo_vazio_vale_objeto_e_limite_da_413() {
        assert_eq!(
            ler_json(Body::from(""), None).await.unwrap(),
            Value::Object(Map::new())
        );
        let e = ler_json(Body::from("{\"a\":\"123456\"}"), Some(4))
            .await
            .unwrap_err();
        assert_eq!(e.status, StatusCode::PAYLOAD_TOO_LARGE);
        assert_eq!(e.mensagem, "Pedido grande demais");
        let e = ler_json(Body::from("{ruim"), None).await.unwrap_err();
        assert_eq!(e.status, StatusCode::BAD_REQUEST);
        assert_eq!(
            e.mensagem,
            "Expected property name or '}' in JSON at position 1 (line 1 column 2)"
        );
    }
}
