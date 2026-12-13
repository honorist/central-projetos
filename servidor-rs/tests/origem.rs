//! Host e Origin no portão (server/origem.mjs) e páginas protegidas sem sessão. Sobe o binário de verdade.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpStream;
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::sync::mpsc;
use std::time::Duration;

struct Servidor {
    filho: Child,
    porta: u16,
}

impl Drop for Servidor {
    fn drop(&mut self) {
        let _ = self.filho.kill();
        let _ = self.filho.wait();
    }
}

fn raiz() -> tempfile::TempDir {
    let t = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(t.path().join("dist")).unwrap();
    std::fs::write(t.path().join("dist/index.html"), "<html>front</html>").unwrap();
    t
}

/// `extra`: variáveis de ambiente a mais (CENTRAL_HOST, CENTRAL_HOSTS).
fn subir(raiz: &Path, extra: &[(&str, &str)]) -> Servidor {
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
        .env_remove("CENTRAL_HOST")
        .env_remove("CENTRAL_HOSTS")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    for (k, v) in extra {
        c.env(k, v);
    }
    let mut filho = c.spawn().expect("subir o binário");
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
    let endereco = linha
        .split("http://")
        .nth(1)
        .and_then(|r| r.split_whitespace().next())
        .unwrap_or_else(|| panic!("linha de subida sem endereço: {linha:?}"));
    let porta = endereco
        .rsplit(':')
        .next()
        .and_then(|p| p.parse().ok())
        .unwrap_or_else(|| panic!("linha de subida sem porta: {linha:?}"));
    Servidor { filho, porta }
}

struct Resposta {
    status: u16,
    cabecalhos: String,
    corpo: String,
}

fn pedir(porta: u16, host: &str, caminho: &str, cabecalhos: &[(&str, &str)]) -> Resposta {
    let mut s = TcpStream::connect(("127.0.0.1", porta)).expect("conectar");
    s.set_read_timeout(Some(Duration::from_secs(20))).unwrap();
    let mut req = format!("GET {caminho} HTTP/1.1\r\nHost: {host}\r\nConnection: close\r\n");
    for (k, v) in cabecalhos {
        req.push_str(&format!("{k}: {v}\r\n"));
    }
    req.push_str("\r\n");
    s.write_all(req.as_bytes()).unwrap();
    let mut bruto = Vec::new();
    let _ = s.read_to_end(&mut bruto);
    let texto = String::from_utf8_lossy(&bruto).into_owned();
    let (cab, corpo) = texto.split_once("\r\n\r\n").unwrap_or((&texto, ""));
    Resposta {
        status: cab
            .split_whitespace()
            .nth(1)
            .and_then(|n| n.parse().ok())
            .unwrap_or(0),
        cabecalhos: cab.replace("\r\n", "\n").to_lowercase(),
        corpo: corpo.to_string(),
    }
}

const NEGADO: &str = r#"{"erro":"Origem não permitida"}"#;

#[test]
fn host_de_fora_da_403() {
    let t = raiz();
    let s = subir(t.path(), &[]);
    for caminho in ["/", "/api/acesso/estado", "/api/qualquer", "/organograma"] {
        let r = pedir(s.porta, "evil.test", caminho, &[]);
        assert_eq!(r.status, 403, "{caminho}");
        assert_eq!(r.corpo, NEGADO, "{caminho}");
    }
    // a checagem vem antes do 400 do caminho malformado
    let r = pedir(s.porta, "evil.test", "/api/%E0%A4%A", &[]);
    assert_eq!(r.status, 403);
    // Host local passa a guarda (e cai no portão do login)
    assert_eq!(
        pedir(s.porta, "localhost", "/api/acesso/eu", &[]).status,
        401
    );
    assert_eq!(
        pedir(s.porta, &format!("127.0.0.1:{}", s.porta), "/", &[]).status,
        200
    );
    // Host que nem é nome: 400 como o Node
    let r = pedir(s.porta, "", "/", &[]);
    assert_eq!(r.status, 400);
    assert!(r.corpo.contains("Endereço inválido"), "{}", r.corpo);
}

#[test]
fn origin_de_outro_site_da_403() {
    let t = raiz();
    let s = subir(t.path(), &[]);
    let r = pedir(
        s.porta,
        "localhost",
        "/",
        &[("Origin", "https://evil.test")],
    );
    assert_eq!(r.status, 403);
    assert_eq!(r.corpo, NEGADO);
    let r = pedir(s.porta, "localhost", "/", &[("Origin", "null")]);
    assert_eq!(r.status, 403);
    // Origin local vale no PC
    let r = pedir(
        s.porta,
        "localhost",
        "/",
        &[("Origin", "http://localhost:5173")],
    );
    assert_eq!(r.status, 200);
}

#[test]
fn origin_localhost_fora_do_loopback_da_403() {
    let t = raiz();
    let s = subir(
        t.path(),
        &[
            ("CENTRAL_HOST", "0.0.0.0"),
            ("CENTRAL_HOSTS", "https://Exemplo.Teste:443/"),
        ],
    );
    // Host do domínio público e do próprio PC passam
    assert_eq!(pedir(s.porta, "exemplo.teste", "/", &[]).status, 200);
    assert_eq!(pedir(s.porta, "127.0.0.1", "/", &[]).status, 200);
    // Origin do domínio público passa; localhost ou outro site não
    let r = pedir(
        s.porta,
        "exemplo.teste",
        "/",
        &[("Origin", "https://exemplo.teste")],
    );
    assert_eq!(r.status, 200);
    for origin in [
        "http://localhost:3000",
        "http://127.0.0.1",
        "https://evil.test",
    ] {
        let r = pedir(s.porta, "exemplo.teste", "/", &[("Origin", origin)]);
        assert_eq!(r.status, 403, "{origin}");
        assert_eq!(r.corpo, NEGADO);
    }
    // Host de fora continua 403 mesmo com CENTRAL_HOSTS
    assert_eq!(pedir(s.porta, "evil.test", "/", &[]).status, 403);
}

#[test]
fn entrada_malformada_de_hosts_vai_ao_log_uma_vez() {
    let t = raiz();
    let s = subir(t.path(), &[("CENTRAL_HOSTS", "ok.teste,a_b.teste")]);
    // um pedido respondido garante que a subida (e o aviso) já passaram
    assert_eq!(pedir(s.porta, "localhost", "/", &[]).status, 200);
    drop(s);
    let mut texto = String::new();
    for e in std::fs::read_dir(t.path().join("logs")).unwrap() {
        texto += &std::fs::read_to_string(e.unwrap().path()).unwrap_or_default();
    }
    assert_eq!(
        texto
            .matches("CENTRAL_HOSTS ignorou entrada(s) malformada(s): a_b.teste")
            .count(),
        1,
        "{texto}"
    );
}

#[test]
fn pagina_protegida_sem_sessao() {
    let t = raiz();
    let s = subir(t.path(), &[]);
    for caminho in [
        "/organograma",
        "/organograma/x",
        "/fel",
        "/fel-anexos",
        "/fel/abc",
    ] {
        let r = pedir(s.porta, "localhost", caminho, &[]);
        assert_eq!(r.status, 302, "{caminho}");
        assert!(r.cabecalhos.contains("location: /\n"), "{}", r.cabecalhos);
        assert!(
            r.cabecalhos.contains("cache-control: no-store"),
            "{}",
            r.cabecalhos
        );
    }
    // arquivos da marca são imagens: 401 em JSON
    let r = pedir(s.porta, "localhost", "/marca/logo.png", &[]);
    assert_eq!(r.status, 401);
    assert!(r.corpo.contains(r#""login":true"#), "{}", r.corpo);
    // o resto do front abre sem sessão (tela de login); "/felino" não é "/fel"
    assert_eq!(pedir(s.porta, "localhost", "/felino", &[]).status, 200);
    assert_eq!(pedir(s.porta, "localhost", "/", &[]).status, 200);
}
