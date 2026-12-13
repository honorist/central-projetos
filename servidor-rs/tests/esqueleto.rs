//! Testes do esqueleto: sobem o binário de verdade, com pastas temporárias, e falam HTTP cru.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpStream;
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::sync::mpsc;
use std::time::Duration;

struct Servidor {
    filho: Child,
    porta: u16,
    linha: String,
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
        .stderr(Stdio::piped());
    c
}

fn subir(mut c: Command) -> Servidor {
    let mut filho = c.spawn().expect("subir o binário");
    let saida = filho.stdout.take().expect("stdout");
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let mut l = String::new();
        let _ = BufReader::new(saida).read_line(&mut l);
        let _ = tx.send(l);
    });
    let linha = match rx.recv_timeout(Duration::from_secs(20)) {
        Ok(l) => l,
        Err(_) => {
            let _ = filho.kill();
            let _ = filho.wait();
            panic!("o servidor não imprimiu a linha de subida em 20 s");
        }
    };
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
        .unwrap_or_else(|| {
            let _ = filho.kill();
            let _ = filho.wait();
            panic!("linha de subida sem porta: {linha:?}")
        });
    Servidor {
        filho,
        porta,
        linha,
    }
}

/// Pedido HTTP/1.1 cru; devolve (status, corpo).
fn pedir(
    porta: u16,
    metodo: &str,
    caminho: &str,
    cabecalhos: &[(&str, &str)],
    corpo: &str,
) -> (u16, String) {
    let mut s = TcpStream::connect(("127.0.0.1", porta)).expect("conectar");
    s.set_read_timeout(Some(Duration::from_secs(10))).unwrap();
    let mut req =
        format!("{metodo} {caminho} HTTP/1.1\r\nHost: 127.0.0.1:{porta}\r\nConnection: close\r\n");
    for (k, v) in cabecalhos {
        req.push_str(&format!("{k}: {v}\r\n"));
    }
    req.push_str(&format!("Content-Length: {}\r\n\r\n{corpo}", corpo.len()));
    s.write_all(req.as_bytes()).unwrap();
    let mut bruto = Vec::new();
    let _ = s.read_to_end(&mut bruto);
    let texto = String::from_utf8_lossy(&bruto).into_owned();
    let status = texto
        .split_whitespace()
        .nth(1)
        .and_then(|n| n.parse().ok())
        .unwrap_or(0);
    let corpo = texto.split("\r\n\r\n").nth(1).unwrap_or("").to_string();
    (status, corpo)
}

fn raiz_temporaria() -> tempfile::TempDir {
    let t = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(t.path().join("dist")).unwrap();
    std::fs::write(
        t.path().join("dist/index.html"),
        "<html>front de teste</html>",
    )
    .unwrap();
    t
}

#[test]
fn porta_zero_imprime_linha_do_contrato() {
    let t = raiz_temporaria();
    let s = subir(comando(t.path()));
    assert!(
        s.linha
            .starts_with("Central de Projetos em http://127.0.0.1:"),
        "{}",
        s.linha
    );
    assert!(s.porta > 0);
}

#[test]
fn api_sem_login_da_401_json() {
    // com login, a rota inexistente dá 404 (tests/acesso.rs)
    let t = raiz_temporaria();
    let s = subir(comando(t.path()));
    let (status, corpo) = pedir(s.porta, "GET", "/api/nao-existe", &[], "");
    assert_eq!(status, 401);
    assert!(corpo.contains("\"erro\""), "{corpo}");
    assert!(corpo.contains("Entre com seu usuário"), "{corpo}");
}

#[test]
fn pagina_do_front_vem_do_dist() {
    let t = raiz_temporaria();
    let s = subir(comando(t.path()));
    let (status, corpo) = pedir(s.porta, "GET", "/qualquer/coisa", &[], "");
    assert_eq!(status, 200);
    assert!(corpo.contains("front de teste"), "{corpo}");
    let (status, corpo) = pedir(s.porta, "GET", "/", &[], "");
    assert_eq!(status, 200);
    assert!(corpo.contains("front de teste"), "{corpo}");
}

#[test]
fn post_sem_x_central_da_403() {
    let t = raiz_temporaria();
    let s = subir(comando(t.path()));
    let (status, corpo) = pedir(
        s.porta,
        "POST",
        "/api/qualquer",
        &[("Content-Type", "application/json")],
        "{}",
    );
    assert_eq!(status, 403);
    assert!(
        corpo.contains(
            "Pedido fora da Central (falta Content-Type application/json ou X-Central: 1)"
        ),
        "{corpo}"
    );
    // com os dois cabeçalhos passa da guarda e cai no portão do login
    let (status, _) = pedir(
        s.porta,
        "POST",
        "/api/qualquer",
        &[("Content-Type", "application/json"), ("X-Central", "1")],
        "{}",
    );
    assert_eq!(status, 401);
}

#[test]
fn escape_malformado_da_400() {
    let t = raiz_temporaria();
    let s = subir(comando(t.path()));
    let (status, corpo) = pedir(s.porta, "GET", "/api/colecoes/%E0%A4%A", &[], "");
    assert_eq!(status, 400);
    assert!(corpo.contains("Endereço inválido"), "{corpo}");
}

#[test]
fn log_grava_erros_em_jsonl_do_dia() {
    let t = raiz_temporaria();
    let s = subir(comando(t.path()));
    let _ = pedir(s.porta, "GET", "/api/nao-existe", &[], "");
    std::thread::sleep(Duration::from_millis(300));
    let achou = std::fs::read_dir(t.path().join("logs"))
        .expect("pasta de logs criada")
        .filter_map(|e| e.ok())
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .any(|n| n.starts_with("central-") && n.ends_with(".jsonl"));
    assert!(achou);
    let nome = std::fs::read_dir(t.path().join("logs"))
        .unwrap()
        .next()
        .unwrap()
        .unwrap()
        .path();
    let texto = std::fs::read_to_string(nome).unwrap();
    assert!(texto.contains("\"origem\":\"http\""), "{texto}");
    // sem login o portão responde 401 (que também entra no log)
    assert!(texto.contains("GET /api/nao-existe 401"), "{texto}");
}

#[test]
fn banco_no_onedrive_recusa() {
    let t = raiz_temporaria();
    let banco = t.path().join("OneDrive - Empresa").join("central.db");
    let mut c = comando(t.path());
    c.env("CENTRAL_BANCO", &banco);
    let saida = c.output().expect("rodar");
    assert!(!saida.status.success());
    assert!(!banco.exists());
    assert!(!banco.parent().unwrap().exists());
    assert!(String::from_utf8_lossy(&saida.stderr)
        .to_lowercase()
        .contains("onedrive"));
}

#[test]
fn argumento_desconhecido_sai_com_2() {
    let t = raiz_temporaria();
    let saida = comando(t.path()).arg("abacaxi").output().expect("rodar");
    assert_eq!(saida.status.code(), Some(2));
    assert!(saida.stdout.is_empty());
}

#[test]
fn json_de_erro_tem_os_cabecalhos_do_node() {
    let t = raiz_temporaria();
    let s = subir(comando(t.path()));
    let mut c = TcpStream::connect(("127.0.0.1", s.porta)).unwrap();
    c.set_read_timeout(Some(Duration::from_secs(10))).unwrap();
    write!(
        c,
        "GET /api/nao-existe HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n"
    )
    .unwrap();
    let mut b = Vec::new();
    let _ = c.read_to_end(&mut b);
    let t = String::from_utf8_lossy(&b).to_lowercase();
    assert!(
        t.contains("content-type: application/json; charset=utf-8"),
        "{t}"
    );
    assert!(t.contains("cache-control: no-store"), "{t}");
}

#[test]
fn banco_relativo_com_cwd_no_onedrive_recusa() {
    let t = raiz_temporaria();
    let dentro = t.path().join("OneDrive");
    std::fs::create_dir_all(&dentro).unwrap();
    let mut c = comando(t.path());
    c.current_dir(&dentro).env("CENTRAL_BANCO", "central.db");
    let saida = c.output().expect("rodar");
    assert!(!saida.status.success());
    assert!(!dentro.join("central.db").exists());
}

#[test]
fn banco_com_ponto_ponto_para_o_onedrive_recusa() {
    let t = raiz_temporaria();
    let dentro = t.path().join("OneDrive");
    std::fs::create_dir_all(&dentro).unwrap();
    let mut c = comando(t.path());
    c.env(
        "CENTRAL_BANCO",
        t.path()
            .join("dist")
            .join("..")
            .join("OneDrive")
            .join("x.db"),
    );
    let saida = c.output().expect("rodar");
    assert!(!saida.status.success());
}

#[test]
fn banco_derivado_do_local_no_onedrive_recusa() {
    let t = raiz_temporaria();
    let local = t.path().join("OneDrive").join("local");
    let mut c = comando(t.path());
    c.env("CENTRAL_LOCAL", &local);
    let saida = c.output().expect("rodar");
    assert!(!saida.status.success());
    assert!(!local.exists());
    assert!(String::from_utf8_lossy(&saida.stderr).contains("CENTRAL_LOCAL"));
}

#[cfg(unix)]
#[test]
fn sigterm_desliga_com_calma() {
    let t = raiz_temporaria();
    let mut s = subir(comando(t.path()));
    let pid = s.filho.id();
    let st = Command::new("sh")
        .arg("-c")
        .arg(format!("kill -TERM {pid}"))
        .status()
        .expect("rodar o kill");
    assert!(st.success());
    let inicio = std::time::Instant::now();
    let fim = loop {
        if let Some(st) = s.filho.try_wait().unwrap() {
            break st;
        }
        assert!(
            inicio.elapsed() < Duration::from_secs(10),
            "não saiu em 10 s depois do SIGTERM"
        );
        std::thread::sleep(Duration::from_millis(50));
    };
    // saída 0, não morte pelo sinal (code() é None quando o sinal mata o processo)
    assert_eq!(fim.code(), Some(0), "{fim:?}");
}
