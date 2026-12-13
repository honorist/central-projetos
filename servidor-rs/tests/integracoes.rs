//! Rotas dos snapshots das integrações contra o binário de verdade (o bloco `a === "integracoes"` de
//! server/rotas/sistema.mjs): status, snapshot por fonte e data, histórico, e as recusas com as mensagens do Node.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::mpsc;
use std::time::Duration;

use serde_json::{json, Value};

// valores inventados; hash e tokens gerados pelo Node (server/acesso.mjs), os mesmos de tests/cadastros.rs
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
    let nao = raiz.join("inexistente");
    c.env("PORT", "0")
        .env("CENTRAL_DADOS", raiz.join("dados"))
        .env("CENTRAL_LOCAL", raiz.join("local"))
        .env("CENTRAL_LOGS", raiz.join("logs"))
        .env("CENTRAL_DIST", raiz.join("dist"))
        .env("CENTRAL_CONFIG", raiz.join("central.json"))
        .env("CENTRAL_PROJETOS_DIR", raiz.join("projetos"))
        .env("CENTRAL_CRONOGRAMAS", nao.join("cronogramas"))
        .env("GD_MCP_DIR", nao.join("greendocs"))
        .env("HOME", nao.join("perfil"))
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

fn gravar(alvo: PathBuf, texto: &str) {
    std::fs::create_dir_all(alvo.parent().unwrap()).unwrap();
    std::fs::write(alvo, texto).unwrap();
}

/// Editor e leitor, o snapshot "ultimo" dos cronogramas e um snapshot datado do Rainbow.
fn subir() -> Servidor {
    let t = tempfile::tempdir().unwrap();
    let raiz = t.path().to_path_buf();
    gravar(raiz.join("dist/index.html"), "<html>front</html>");
    gravar(
        raiz.join("central.json"),
        r#"{"empresa":{"sigla":"EMPX"},"ponte":{"ntfy":"http://127.0.0.1:9"}}"#,
    );
    gravar(
        raiz.join("dados/acesso/usuarios.json"),
        &format!(
            r#"{{"usuarios":[{},{}]}}"#,
            usuario("usuario-teste-1", "pessoa@teste.com", "editor"),
            usuario("usuario-teste-2", "leitor@teste.com", "leitor")
        ),
    );
    gravar(
        raiz.join("dados/integracoes/cronogramas/ultimo.json"),
        r#"{"data":"2026-01-11","pc":"PC-EXEMPLO","arquivos":["Exemplo A.mpp"]}"#,
    );
    gravar(
        raiz.join("dados/integracoes/rainbow/2020-02-02.json"),
        r#"{"data":"2020-02-02","pc":"PC-EXEMPLO","contratos":[]}"#,
    );
    gravar(raiz.join("local/segredo-sessao"), &format!("{SEGREDO}\n"));
    let st = comando(&raiz)
        .arg("importar")
        .arg(raiz.join("dados"))
        .status()
        .expect("rodar o importar");
    assert!(st.success(), "importar saiu com {st}");

    let mut filho = comando(&raiz).spawn().expect("subir o binário");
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

/// Pedido com o cookie do `token` (vazio: sem cookie); devolve o status e o corpo cru.
fn pedir_texto(s: &Servidor, token: &str, metodo: &str, caminho: &str) -> (u16, String) {
    let mut c = TcpStream::connect(("127.0.0.1", s.porta)).expect("conectar");
    c.set_read_timeout(Some(Duration::from_secs(20))).unwrap();
    let cookie = if token.is_empty() {
        String::new()
    } else {
        format!("Cookie: central_sessao={token}\r\n")
    };
    let req = format!(
        "{metodo} {caminho} HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nConnection: close\r\n\
         Content-Type: application/json\r\nX-Central: 1\r\n{cookie}Content-Length: 0\r\n\r\n",
        s.porta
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

fn pedir(s: &Servidor, token: &str, caminho: &str) -> (u16, Value) {
    let (st, corpo) = pedir_texto(s, token, "GET", caminho);
    (
        st,
        serde_json::from_str(&corpo).unwrap_or(Value::String(corpo)),
    )
}

fn ed(s: &Servidor, caminho: &str) -> (u16, Value) {
    pedir(s, TOKEN_EDITOR, caminho)
}

fn erro(m: &str) -> Value {
    json!({ "erro": m })
}

#[test]
fn fonte_desconhecida_400() {
    let s = subir();
    let e = (400, erro("Fonte desconhecida: naoexiste"));
    assert_eq!(ed(&s, "/api/integracoes/naoexiste"), e);
    assert_eq!(ed(&s, "/api/integracoes/naoexiste/historico"), e);
    // sem fonte: o `b` do Node é undefined (sem barra) ou vazio (com barra)
    assert_eq!(
        ed(&s, "/api/integracoes"),
        (400, erro("Fonte desconhecida: undefined"))
    );
    assert_eq!(
        ed(&s, "/api/integracoes/"),
        (400, erro("Fonte desconhecida: "))
    );
    // o nome vem decodificado e nunca vira caminho
    assert_eq!(
        ed(&s, "/api/integracoes/..%2F..%2Fx"),
        (400, erro("Fonte desconhecida: ../../x"))
    );
}

#[test]
fn data_mal_formada_400() {
    let s = subir();
    assert_eq!(
        ed(&s, "/api/integracoes/cronogramas?data=ontem"),
        (400, erro("Data inválida: ontem"))
    );
    assert_eq!(
        ed(
            &s,
            "/api/integracoes/cronogramas?data=2020-01-01%2F..%2F..%2Fx"
        ),
        (400, erro("Data inválida: 2020-01-01/../../x"))
    );
    assert_eq!(
        ed(&s, "/api/integracoes/cronogramas?data="),
        (400, erro("Data inválida: "))
    );
}

#[test]
fn snapshot_por_fonte_e_data_e_historico() {
    let s = subir();
    let ultimo = json!({ "data": "2026-01-11", "pc": "PC-EXEMPLO", "arquivos": ["Exemplo A.mpp"] });
    assert_eq!(
        ed(&s, "/api/integracoes/cronogramas"),
        (200, ultimo.clone())
    );
    assert_eq!(
        ed(&s, "/api/integracoes/cronogramas?data=ultimo"),
        (200, ultimo.clone())
    );
    assert_eq!(
        pedir(&s, TOKEN_LEITOR, "/api/integracoes/cronogramas"),
        (200, ultimo)
    );
    // sem arquivo: 200 com null
    assert_eq!(
        pedir_texto(&s, TOKEN_EDITOR, "GET", "/api/integracoes/sap"),
        (200, "null".into())
    );
    assert_eq!(
        pedir_texto(
            &s,
            TOKEN_EDITOR,
            "GET",
            "/api/integracoes/cronogramas?data=2020-01-01"
        ),
        (200, "null".into())
    );
    assert_eq!(
        ed(&s, "/api/integracoes/rainbow?data=2020-02-02"),
        (
            200,
            json!({ "data": "2020-02-02", "pc": "PC-EXEMPLO", "contratos": [] })
        )
    );
    assert_eq!(
        ed(&s, "/api/integracoes/rainbow/historico"),
        (200, json!(["2020-02-02"]))
    );
    assert_eq!(ed(&s, "/api/integracoes/sap/historico"), (200, json!([])));
    // sem login: 401 do portão
    assert_eq!(
        pedir(&s, "", "/api/integracoes/rainbow/historico"),
        (
            401,
            json!({ "erro": "Entre com seu usuário", "login": true })
        )
    );
}

#[test]
fn status_tem_as_fontes_na_ordem_e_o_disco() {
    let s = subir();
    let (st, v) = ed(&s, "/api/integracoes/status");
    assert_eq!(st, 200);
    let chaves: Vec<_> = v.as_object().unwrap().keys().cloned().collect();
    assert_eq!(chaves, ["fontes", "rotina", "conflitos", "disco"]);
    let fontes: Vec<_> = v["fontes"].as_object().unwrap().keys().cloned().collect();
    assert_eq!(
        fontes,
        [
            "sap",
            "zeev",
            "greendocs",
            "alocados",
            "engv10",
            "outlook",
            "rainbow",
            "demandas",
            "cronogramas",
            "arquivos"
        ]
    );
    assert_eq!(
        v["fontes"]["cronogramas"],
        json!({ "data": "2026-01-11", "ok": true, "erro": null, "semDadoBom": false })
    );
    assert_eq!(v["fontes"]["rainbow"], Value::Null);
    assert_eq!(v["rotina"], Value::Null);
    assert_eq!(v["conflitos"], json!([]));
    assert_eq!(v["disco"], json!({ "lentoUltimos5min": 0, "ultimo": null }));
    assert_eq!(pedir(&s, TOKEN_LEITOR, "/api/integracoes/status").0, 200);
}
