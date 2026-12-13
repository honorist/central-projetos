//! Rotas da ponte contra o binário de verdade, na nuvem (`CENTRAL_PONTE_NUVEM=1`): o limite do snapshot, o limite
//! de tentativas erradas da chave por endereço e a sessão que nunca vale no lugar da chave. A campainha aponta para
//! uma porta do próprio PC; nenhum caso aqui toca.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::mpsc;
use std::time::Duration;

use serde_json::{json, Value};

// valores inventados; hash e token gerados pelo Node (server/acesso.mjs), os mesmos de tests/integracoes.rs
const SEGREDO: &str = "segredo-de-teste-com-mais-de-vinte";
const SAL_NODE: &str = "ABEiM0RVZneImaq7zN3u/w==";
const HASH_NODE: &str =
    "IWmS8LkAmzr3oa6ELwsWfEXkyHbom56+oKrmHWLGkKQt6hbfiLpNgBz2QcgOM+3qy31l3x5zkWLLMHxlNukF/w==";
// { u: "usuario-teste-1", v: 0, exp: 4102444800000 }
const TOKEN_MASTER: &str = "eyJ1IjoidXN1YXJpby10ZXN0ZS0xIiwidiI6MCwiZXhwIjo0MTAyNDQ0ODAwMDAwfQ.3WvLjkZ-_-31FHMB3LbB0W6A4sgcJSJxE02cc4YN-lY";
const LIMITE_SNAPSHOT: usize = 25 * 1024 * 1024;

struct Servidor {
    filho: Child,
    porta: u16,
    raiz: PathBuf,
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
        .env("CENTRAL_PONTE_NUVEM", "1")
        .env("CENTRAL_PROJETOS_DIR", raiz.join("projetos"))
        .env("CENTRAL_CRONOGRAMAS", nao.join("cronogramas"))
        .env("GD_MCP_DIR", nao.join("greendocs"))
        .env("HOME", nao.join("perfil"))
        .env("NO_PROXY", "127.0.0.1,localhost")
        .env_remove("CENTRAL_BANCO")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    c
}

fn gravar(alvo: PathBuf, texto: &str) {
    std::fs::create_dir_all(alvo.parent().unwrap()).unwrap();
    std::fs::write(alvo, texto).unwrap();
}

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
            r#"{{"usuarios":[{{"id":"usuario-teste-1","email":"master@teste.com","nome":"Pessoa master","papel":"master","ativo":true,"trocarSenha":false,"criadoEm":"2026-01-01T00:00:00.000Z","sal":"{SAL_NODE}","hash":"{HASH_NODE}","senhaDesde":"2026-01-01T00:00:00.000Z","sessaoVersao":0}}]}}"#
        ),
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
        raiz,
        _pasta: t,
    }
}

/// Pedido com cabeçalhos extras e um corpo de `tamanho` bytes de `byte` (escrito numa thread à parte: o servidor
/// pode responder antes de ler tudo). Devolve o status e o corpo da resposta.
fn pedir(s: &Servidor, metodo: &str, caminho: &str, extras: &str, corpo: &[u8]) -> (u16, Value) {
    let mut c = TcpStream::connect(("127.0.0.1", s.porta)).expect("conectar");
    c.set_read_timeout(Some(Duration::from_secs(60))).unwrap();
    let cab = format!(
        "{metodo} {caminho} HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nConnection: close\r\n\
         Content-Type: application/json\r\nX-Central: 1\r\n{extras}Content-Length: {}\r\n\r\n",
        s.porta,
        corpo.len()
    );
    let mut escrita = c.try_clone().unwrap();
    let corpo = corpo.to_vec();
    let escritor = std::thread::spawn(move || {
        let _ = escrita.write_all(cab.as_bytes());
        for pedaco in corpo.chunks(1 << 20) {
            if escrita.write_all(pedaco).is_err() {
                break;
            }
        }
    });
    let mut bruto = Vec::new();
    let mut buf = [0u8; 65536];
    loop {
        match c.read(&mut buf) {
            Ok(0) | Err(_) => break,
            Ok(n) => bruto.extend_from_slice(&buf[..n]),
        }
    }
    let _ = escritor.join();
    let texto = String::from_utf8_lossy(&bruto).into_owned();
    let (cab, corpo) = texto.split_once("\r\n\r\n").unwrap_or((&texto, ""));
    let status = cab
        .split_whitespace()
        .nth(1)
        .and_then(|n| n.parse().ok())
        .unwrap_or(0);
    (
        status,
        serde_json::from_str(corpo).unwrap_or(Value::String(corpo.to_string())),
    )
}

fn master(s: &Servidor, metodo: &str, caminho: &str) -> (u16, Value) {
    pedir(
        s,
        metodo,
        caminho,
        &format!("Cookie: central_sessao={TOKEN_MASTER}\r\n"),
        b"",
    )
}

fn com_chave(s: &Servidor, chave: &str, metodo: &str, caminho: &str, corpo: &[u8]) -> (u16, Value) {
    pedir(
        s,
        metodo,
        caminho,
        &format!("Authorization: Bearer {chave}\r\n"),
        corpo,
    )
}

fn gerar_chave(s: &Servidor) -> String {
    let (st, v) = master(s, "POST", "/api/ponte/chave");
    assert_eq!(st, 200, "{v}");
    v["chave"].as_str().unwrap().to_string()
}

#[test]
fn snapshot_acima_de_25mib_413_sem_gravar() {
    let s = subir();
    let chave = gerar_chave(&s);
    let grande = vec![b'a'; LIMITE_SNAPSHOT + 1];
    let (st, v) = com_chave(&s, &chave, "POST", "/api/ponte/snapshot/outlook", &grande);
    assert_eq!((st, v), (413, json!({ "erro": "Pedido grande demais" })));
    assert!(!s.raiz.join("dados/integracoes/outlook").exists());
    // o mesmo pedido pequeno passa a conferência do corpo
    let (st, v) = com_chave(&s, &chave, "POST", "/api/ponte/snapshot/outlook", b"{}");
    assert_eq!((st, v), (400, json!({ "erro": "Corpo sem o snapshot" })));
}

#[test]
fn chave_errada_10_vezes_429_e_a_certa_passa() {
    let s = subir();
    let chave = gerar_chave(&s);
    let errada = "B".repeat(43);
    for i in 0..10 {
        let r = com_chave(&s, &errada, "GET", "/api/ponte/pedido", b"");
        assert_eq!(
            r,
            (401, json!({ "erro": "Chave da ponte inválida" })),
            "tentativa {i}"
        );
    }
    assert_eq!(
        com_chave(&s, &errada, "GET", "/api/ponte/pedido", b""),
        (429, json!({ "erro": "Muitas tentativas" }))
    );
    assert_eq!(
        com_chave(&s, &chave, "GET", "/api/ponte/pedido", b""),
        (200, json!({ "pedido": null }))
    );
    // o bloqueio é por endereço: atrás do proxy, vale o último do X-Forwarded-For
    let r = pedir(
        &s,
        "GET",
        "/api/ponte/pedido",
        &format!("X-Forwarded-For: 203.0.113.9\r\nAuthorization: Bearer {errada}\r\n"),
        b"",
    );
    assert_eq!(r.0, 401);
}

#[test]
fn sessao_de_master_nao_vale_como_chave() {
    let s = subir();
    gerar_chave(&s);
    for (metodo, rota) in [
        ("GET", "/api/ponte/pedido"),
        ("POST", "/api/ponte/pedido/0123456789abcdef"),
        ("POST", "/api/ponte/progresso/0123456789abcdef"),
        ("POST", "/api/ponte/snapshot/outlook"),
    ] {
        assert_eq!(
            master(&s, metodo, rota),
            (401, json!({ "erro": "Chave da ponte inválida" })),
            "{metodo} {rota}"
        );
    }
    // a sessão vale nas rotas de usuário
    let (st, v) = master(&s, "GET", "/api/ponte/estado");
    assert_eq!(st, 200);
    assert_eq!(
        (v["modo"].clone(), v["configurada"].clone()),
        (json!("nuvem"), json!(true))
    );
    assert_eq!(
        master(&s, "GET", "/api/ponte/naoexiste"),
        (404, json!({ "erro": "Rota inexistente" }))
    );
}

/// Na nuvem, sem a configuração o servidor não sobe (o Node para no `obterConfig` da campainha).
#[test]
fn nuvem_sem_configuracao_nao_sobe() {
    let t = tempfile::tempdir().unwrap();
    let raiz = t.path();
    gravar(raiz.join("dist/index.html"), "<html>front</html>");
    gravar(raiz.join("local/segredo-sessao"), &format!("{SEGREDO}\n"));
    let mut filho = comando(raiz)
        .env("CENTRAL_CONFIG", raiz.join("nao-existe.json"))
        .stderr(Stdio::piped())
        .spawn()
        .expect("subir o binário");
    let inicio = std::time::Instant::now();
    let st = loop {
        if let Some(st) = filho.try_wait().unwrap() {
            break Some(st);
        }
        if inicio.elapsed() > Duration::from_secs(10) {
            let _ = filho.kill();
            let _ = filho.wait();
            break None;
        }
        std::thread::sleep(Duration::from_millis(100));
    };
    let mut erro = String::new();
    let _ = filho.stderr.take().unwrap().read_to_string(&mut erro);
    let st = st.expect("o servidor subiu sem a configuração");
    assert!(!st.success());
    assert!(erro.contains("Falta config/central.json"), "{erro}");
}
