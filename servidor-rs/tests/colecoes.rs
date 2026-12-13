//! Rotas das coleções contra o binário de verdade: o que o Node faz e a suíte de contrato não cobre (versão null
//! ou número no PUT, corpo que não é JSON, corpo null, método sem rota) e o 403 do leitor em toda escrita.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpStream;
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::sync::mpsc;
use std::time::Duration;

use serde_json::{json, Value};

// valores inventados; hash e tokens gerados pelo Node (server/acesso.mjs), os mesmos de tests/acesso.rs
const SEGREDO: &str = "segredo-de-teste-com-mais-de-vinte";
const SAL_NODE: &str = "ABEiM0RVZneImaq7zN3u/w==";
const HASH_NODE: &str =
    "IWmS8LkAmzr3oa6ELwsWfEXkyHbom56+oKrmHWLGkKQt6hbfiLpNgBz2QcgOM+3qy31l3x5zkWLLMHxlNukF/w==";
// { u: "usuario-teste-1", v: 0, exp: 4102444800000 }
const TOKEN_EDITOR: &str = "eyJ1IjoidXN1YXJpby10ZXN0ZS0xIiwidiI6MCwiZXhwIjo0MTAyNDQ0ODAwMDAwfQ.3WvLjkZ-_-31FHMB3LbB0W6A4sgcJSJxE02cc4YN-lY";
// { u: "usuario-teste-2", v: 0, exp: 4102444800000, c: false }
const TOKEN_LEITOR: &str = "eyJ1IjoidXN1YXJpby10ZXN0ZS0yIiwidiI6MCwiZXhwIjo0MTAyNDQ0ODAwMDAwLCJjIjpmYWxzZX0.-smg9ErQShdeuPYoCxbXWskJW6UdfWs5lRmemak2GQ8";

struct Servidor {
    filho: Child,
    porta: u16,
    _pasta: tempfile::TempDir,
}

impl Drop for Servidor {
    fn drop(&mut self) {
        let _ = self.filho.kill();
        let _ = self.filho.wait();
    }
}

fn comando(raiz: &Path) -> Command {
    let mut c = Command::new(env!("CARGO_BIN_EXE_central"));
    c.env("PORT", "0")
        .env("CENTRAL_DADOS", raiz.join("dados"))
        .env("CENTRAL_LOCAL", raiz.join("local"))
        .env(
            "CENTRAL_CONFIG",
            concat!(
                env!("CARGO_MANIFEST_DIR"),
                "/tests/fixtures/central-minima.json"
            ),
        )
        .env("CENTRAL_LOGS", raiz.join("logs"))
        .env("CENTRAL_DIST", raiz.join("dist"))
        .env_remove("CENTRAL_BANCO")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    c
}

fn usuario(id: &str, email: &str, papel: &str) -> String {
    format!(
        r#"{{"id":"{id}","email":"{email}","nome":"Pessoa {papel}","papel":"{papel}","ativo":true,"trocarSenha":false,"criadoEm":"2026-01-01T00:00:00.000Z","sal":"{SAL_NODE}","hash":"{HASH_NODE}","senhaDesde":"2026-01-01T00:00:00.000Z","sessaoVersao":0}}"#
    )
}

/// Editor e leitor importados de um usuarios.json no formato do Node, uma nota semeada, e o servidor no ar.
fn subir() -> Servidor {
    let t = tempfile::tempdir().unwrap();
    let raiz = t.path();
    std::fs::create_dir_all(raiz.join("dist")).unwrap();
    std::fs::write(raiz.join("dist/index.html"), "<html>front</html>").unwrap();
    std::fs::create_dir_all(raiz.join("dados/acesso")).unwrap();
    std::fs::write(
        raiz.join("dados/acesso/usuarios.json"),
        format!(
            r#"{{"usuarios":[{},{}]}}"#,
            usuario("usuario-teste-1", "pessoa@teste.com", "editor"),
            usuario("usuario-teste-2", "leitor@teste.com", "leitor")
        ),
    )
    .unwrap();
    std::fs::create_dir_all(raiz.join("dados/notas")).unwrap();
    std::fs::write(
        raiz.join("dados/notas/n_semente1.json"),
        r#"{"id":"n_semente1","titulo":"Nota inventada","criadoEm":"2026-01-01T00:00:00.000Z","atualizadoEm":"2026-01-02T00:00:00.000Z"}"#,
    )
    .unwrap();
    std::fs::create_dir_all(raiz.join("local")).unwrap();
    std::fs::write(raiz.join("local/segredo-sessao"), format!("{SEGREDO}\n")).unwrap();
    let st = comando(raiz)
        .arg("importar")
        .arg(raiz.join("dados"))
        .status()
        .expect("rodar o importar");
    assert!(st.success(), "importar saiu com {st}");

    let mut filho = comando(raiz).spawn().expect("subir o binário");
    let saida = filho.stdout.take().expect("stdout");
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let mut l = String::new();
        let _ = BufReader::new(saida).read_line(&mut l);
        let _ = tx.send(l);
    });
    let linha = rx
        .recv_timeout(Duration::from_secs(20))
        .expect("linha de subida em 20 s");
    let porta = linha
        .split("127.0.0.1:")
        .nth(1)
        .and_then(|r| {
            r.chars()
                .take_while(|c| c.is_ascii_digit())
                .collect::<String>()
                .parse()
                .ok()
        })
        .unwrap_or_else(|| panic!("linha de subida sem porta: {linha:?}"));
    Servidor {
        filho,
        porta,
        _pasta: t,
    }
}

/// Pedido com o cookie do `token` e os cabeçalhos da Central; devolve o status e o corpo (JSON, ou Null se vazio).
fn pedir(s: &Servidor, token: &str, metodo: &str, caminho: &str, corpo: &str) -> (u16, Value) {
    let (status, texto) = pedir_texto(s, token, metodo, caminho, corpo);
    let valor = if texto.is_empty() {
        Value::Null
    } else {
        serde_json::from_str(&texto).unwrap_or(Value::String(texto))
    };
    (status, valor)
}

/// O mesmo pedido, com o corpo da resposta como texto (para conferir os números como o JS os escreve).
fn pedir_texto(
    s: &Servidor,
    token: &str,
    metodo: &str,
    caminho: &str,
    corpo: &str,
) -> (u16, String) {
    let mut c = TcpStream::connect(("127.0.0.1", s.porta)).expect("conectar");
    c.set_read_timeout(Some(Duration::from_secs(20))).unwrap();
    let req = format!(
        "{metodo} {caminho} HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nConnection: close\r\n\
         Content-Type: application/json\r\nX-Central: 1\r\nCookie: central_sessao={token}\r\n\
         Content-Length: {}\r\n\r\n{corpo}",
        s.porta,
        corpo.len()
    );
    c.write_all(req.as_bytes()).unwrap();
    let mut bruto = Vec::new();
    let _ = c.read_to_end(&mut bruto);
    let texto = String::from_utf8_lossy(&bruto).into_owned();
    let (cab, corpo) = texto.split_once("\r\n\r\n").unwrap_or((&texto, ""));
    let status = cab
        .split_whitespace()
        .nth(1)
        .and_then(|n| n.parse().ok())
        .unwrap_or(0);
    (status, corpo.to_string())
}

const MSG_CONFLITO: &str = "O registro foi alterado em outro lugar (outro PC ou outra aba).";

#[test]
fn versao_null_ou_numero_sempre_conflita_e_forcar_passa() {
    let s = subir();
    let url = "/api/notas/n_semente1";
    let (_, atual) = pedir(&s, TOKEN_EDITOR, "GET", url, "");
    for versao in ["null", "0", "1767225600000", "true", "{}"] {
        let corpo = format!(r#"{{"dados":{{"titulo":"x"}},"versao":{versao}}}"#);
        let (st, r) = pedir(&s, TOKEN_EDITOR, "PUT", url, &corpo);
        assert_eq!(st, 409, "versao {versao}: {r}");
        assert_eq!(
            r,
            json!({ "erro": MSG_CONFLITO, "atual": atual }),
            "versao {versao}"
        );
    }
    // forcar verdadeiro ignora a versão; null num id novo cria o registro
    let (st, r) = pedir(
        &s,
        TOKEN_EDITOR,
        "PUT",
        url,
        r#"{"dados":{"titulo":"forcado"},"versao":null,"forcar":1}"#,
    );
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["titulo"], json!("forcado"));
    let (st, r) = pedir(
        &s,
        TOKEN_EDITOR,
        "PUT",
        "/api/notas/n_novanull",
        r#"{"dados":{"titulo":"nova"},"versao":null}"#,
    );
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["id"], json!("n_novanull"));
    // forcar falso e sem versão: 400 do Node
    let (st, r) = pedir(
        &s,
        TOKEN_EDITOR,
        "PUT",
        url,
        r#"{"dados":{"titulo":"x"},"forcar":0}"#,
    );
    assert_eq!(st, 400);
    assert_eq!(
        r["erro"],
        json!("Mande a versão lida (versao = atualizadoEm) ou forcar: true")
    );
}

#[test]
fn leitor_recebe_403_em_toda_escrita_e_le_normalmente() {
    let s = subir();
    let so_leitura = json!({ "erro": "Seu usuário é só de leitura", "soLeitura": true });
    let escritas = [
        ("POST", "/api/notas", r#"{"dados":{"titulo":"x"}}"#),
        (
            "PUT",
            "/api/notas/n_semente1",
            r#"{"dados":{"titulo":"x"},"forcar":true}"#,
        ),
        ("DELETE", "/api/notas/n_semente1", ""),
        ("POST", "/api/notas/n_semente1/restaurar", ""),
    ];
    for (metodo, caminho, corpo) in escritas {
        let (st, r) = pedir(&s, TOKEN_LEITOR, metodo, caminho, corpo);
        assert_eq!(st, 403, "{metodo} {caminho}: {r}");
        assert_eq!(r, so_leitura, "{metodo} {caminho}");
    }
    let (st, r) = pedir(&s, TOKEN_LEITOR, "GET", "/api/notas/n_semente1", "");
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["titulo"], json!("Nota inventada"));
    // nada mudou
    let (_, r) = pedir(&s, TOKEN_EDITOR, "GET", "/api/notas", "");
    assert_eq!(r["registros"].as_array().unwrap().len(), 1);
}

#[test]
fn corpo_invalido_metodo_sem_rota_e_prefixos_de_outros_roteadores() {
    let s = subir();
    // a mensagem do JSON.parse do Node
    let (st, r) = pedir(&s, TOKEN_EDITOR, "POST", "/api/notas", "{ruim");
    assert_eq!(st, 400);
    assert_eq!(
        r,
        json!({ "erro": "Expected property name or '}' in JSON at position 1 (line 1 column 2)" })
    );
    // const { dados } = null: TypeError do Node, 500
    let (st, r) = pedir(&s, TOKEN_EDITOR, "POST", "/api/notas", "null");
    assert_eq!(st, 500);
    assert_eq!(
        r["erro"],
        json!("Cannot destructure property 'dados' of '(intermediate value)' as it is null.")
    );
    // corpo vazio vale {}: a nota nasce só com id e datas
    let (st, r) = pedir(&s, TOKEN_EDITOR, "POST", "/api/notas", "");
    assert_eq!(st, 201, "{r}");
    assert_eq!(
        r.as_object().unwrap().keys().collect::<Vec<_>>(),
        ["id", "criadoEm", "atualizadoEm"]
    );
    let (st, r) = pedir(&s, TOKEN_EDITOR, "POST", "/api/notas/n_semente1", "{}");
    assert_eq!(st, 405);
    assert_eq!(r, json!({ "erro": "Método não suportado" }));
    let (st, r) = pedir(&s, TOKEN_EDITOR, "GET", "/api/", "");
    assert_eq!(st, 404);
    assert_eq!(r, json!({ "erro": "Rota inexistente" }));
    let (st, r) = pedir(&s, TOKEN_EDITOR, "GET", "/api/publico/qualquer", "");
    assert_eq!(st, 404);
    assert_eq!(r, json!({ "erro": "Rota inexistente" }));
    // o que vem depois do quarto pedaço é ignorado, como no Node
    let (st, r) = pedir(&s, TOKEN_EDITOR, "GET", "/api/notas/n_semente1/x/y/z", "");
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["id"], json!("n_semente1"));
}

/// O que o `JSON.stringify` do Node escreve para `{"a":1e21,"b":5.0,"c":1e-7,"d":0.0000015}` (conferido no node).
const NUMEROS_JS: &str = r#""a":1e+21,"b":5,"c":1e-7,"d":0.0000015"#;
const NUMEROS_ENVIADOS: &str = r#""a":1e21,"b":5.0,"c":1e-7,"d":0.0000015"#;

fn texto_do_banco(s: &Servidor, tabela: &str) -> Vec<String> {
    let con = rusqlite::Connection::open(s._pasta.path().join("local/central.db")).unwrap();
    let mut q = con
        .prepare(&format!(
            "SELECT doc FROM {tabela} WHERE doc LIKE '%\"a\"%'"
        ))
        .unwrap();
    q.query_map([], |l| l.get::<_, String>(0))
        .unwrap()
        .map(Result::unwrap)
        .collect()
}

#[test]
fn numeros_saem_como_o_json_stringify_na_resposta_no_registro_e_na_versao() {
    let s = subir();
    let url = "/api/notas/n_semente1";
    for titulo in ["um", "dois"] {
        let corpo =
            format!(r#"{{"dados":{{"titulo":"{titulo}",{NUMEROS_ENVIADOS}}},"forcar":true}}"#);
        let (st, texto) = pedir_texto(&s, TOKEN_EDITOR, "PUT", url, &corpo);
        assert_eq!(st, 200, "{texto}");
        assert!(texto.contains(NUMEROS_JS), "resposta do PUT: {texto}");
    }
    let (_, texto) = pedir_texto(&s, TOKEN_EDITOR, "GET", url, "");
    assert!(texto.contains(NUMEROS_JS), "GET: {texto}");
    let registros = texto_do_banco(&s, "registros");
    assert_eq!(registros.len(), 1);
    assert!(
        registros[0].contains(NUMEROS_JS),
        "registros: {}",
        registros[0]
    );
    let versoes = texto_do_banco(&s, "versoes");
    assert!(!versoes.is_empty(), "a segunda gravação guarda a primeira");
    assert!(versoes[0].contains(NUMEROS_JS), "versoes: {}", versoes[0]);
}
