//! GreenDocs na nuvem contra o binário de verdade (server/rotas/integracoes.mjs e projetos-arquivos.mjs): desde a
//! etapa 10 a busca do termo e o arquivo do documento rodam na própria nuvem, pelo ajudante (aqui um ajudante falso:
//! o GreenDocs fora do ar dá o 502 com a mensagem dele, sem passar pela ponte); o registro do que já foi baixado é
//! lido da pasta de dados. Nenhum caso sai da máquina.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::mpsc;
use std::time::Duration;

use serde_json::{json, Value};

// valores inventados; hash e token gerados pelo Node (server/acesso.mjs), os mesmos de tests/sistema.rs
const SEGREDO: &str = "segredo-de-teste-com-mais-de-vinte";
const SAL_NODE: &str = "ABEiM0RVZneImaq7zN3u/w==";
const HASH_NODE: &str =
    "IWmS8LkAmzr3oa6ELwsWfEXkyHbom56+oKrmHWLGkKQt6hbfiLpNgBz2QcgOM+3qy31l3x5zkWLLMHxlNukF/w==";
// { u: "usuario-teste-1", v: 0, exp: 4102444800000 }
const TOKEN_MASTER: &str = "eyJ1IjoidXN1YXJpby10ZXN0ZS0xIiwidiI6MCwiZXhwIjo0MTAyNDQ0ODAwMDAwfQ.3WvLjkZ-_-31FHMB3LbB0W6A4sgcJSJxE02cc4YN-lY";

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

fn manifesto() -> &'static Path {
    Path::new(env!("CARGO_MANIFEST_DIR"))
}

fn gravar(alvo: PathBuf, texto: &str) {
    std::fs::create_dir_all(alvo.parent().unwrap()).unwrap();
    std::fs::write(alvo, texto).unwrap();
}

fn configuracao() -> Value {
    let mut c: Value = serde_json::from_str(
        &std::fs::read_to_string(manifesto().join("../config/central.exemplo.json")).unwrap(),
    )
    .unwrap();
    c["ponte"] = json!({ "ntfy": "http://127.0.0.1:9" });
    c
}

fn subir() -> Servidor {
    let t = tempfile::tempdir().unwrap();
    let raiz = t.path().to_path_buf();
    gravar(raiz.join("dist/index.html"), "<html>front</html>");
    gravar(raiz.join("central.json"), &configuracao().to_string());
    gravar(
        raiz.join("dados/acesso/usuarios.json"),
        &format!(
            r#"{{"usuarios":[{{"id":"usuario-teste-1","email":"master@teste.com","nome":"Pessoa master","papel":"master","ativo":true,"trocarSenha":false,"criadoEm":"2026-01-01T00:00:00.000Z","sal":"{SAL_NODE}","hash":"{HASH_NODE}","senhaDesde":"2026-01-01T00:00:00.000Z","sessaoVersao":0}}]}}"#
        ),
    );
    gravar(raiz.join("local/segredo-sessao"), &format!("{SEGREDO}\n"));
    // o ajudante falso do GreenDocs, com o comum.mjs de verdade: o GreenDocs fora do ar
    std::fs::create_dir_all(raiz.join("ajudante")).unwrap();
    std::fs::copy(
        manifesto().join("ajudante/comum.mjs"),
        raiz.join("ajudante/comum.mjs"),
    )
    .unwrap();
    gravar(
        raiz.join("ajudante/greendocs.mjs"),
        &format!(
            "import {{ atender }} from \"./comum.mjs\"\nawait atender(async () => {{ throw new Error(\"{FORA_DO_AR}\") }})\n"
        ),
    );
    let comando = || {
        let mut c = Command::new(env!("CARGO_BIN_EXE_central"));
        let nao = raiz.join("inexistente");
        c.env("PORT", "0")
            .env("CENTRAL_DADOS", raiz.join("dados"))
            .env("CENTRAL_LOCAL", raiz.join("local"))
            .env("CENTRAL_LOGS", raiz.join("logs"))
            .env("CENTRAL_DIST", raiz.join("dist"))
            .env("CENTRAL_CONFIG", raiz.join("central.json"))
            .env("CENTRAL_AJUDANTE_DIR", raiz.join("ajudante"))
            .env("CENTRAL_PONTE_NUVEM", "1")
            .env("GD_MCP_DIR", nao.join("greendocs"))
            .env("HOME", nao.join("perfil"))
            .env_remove("CENTRAL_BANCO")
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        c
    };
    let st = comando()
        .arg("importar")
        .arg(raiz.join("dados"))
        .status()
        .expect("rodar o importar");
    assert!(st.success(), "importar saiu com {st}");
    let mut filho = comando().spawn().expect("subir o binário");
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

fn pedir(s: &Servidor, metodo: &str, caminho: &str) -> (u16, Value) {
    let mut c = TcpStream::connect(("127.0.0.1", s.porta)).expect("conectar");
    c.set_read_timeout(Some(Duration::from_secs(90))).unwrap();
    let pedido = format!(
        "{metodo} {caminho} HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nConnection: close\r\n\
         Content-Type: application/json\r\nX-Central: 1\r\nCookie: central_sessao={TOKEN_MASTER}\r\n\
         Content-Length: 0\r\n\r\n",
        s.porta
    );
    c.write_all(pedido.as_bytes()).unwrap();
    let mut bruto = Vec::new();
    let _ = c.read_to_end(&mut bruto);
    let texto = String::from_utf8_lossy(&bruto).into_owned();
    let (cab, corpo) = texto.split_once("\r\n\r\n").unwrap_or((&texto, ""));
    let status = cab
        .split_whitespace()
        .nth(1)
        .and_then(|n| n.parse().ok())
        .unwrap_or(0);
    (
        status,
        serde_json::from_str(corpo).unwrap_or(Value::String(corpo.into())),
    )
}

const FORA_DO_AR: &str = "GreenDocs de teste fora do ar";

#[test]
fn termo_curto_400() {
    let s = subir();
    let msg = json!({ "erro": "Digite o número do documento (ex.: 000-U-XXX-0001)" });
    for rota in [
        "/api/greendocs/termo",
        "/api/greendocs/termo?texto=abc",
        "/api/greendocs/termo?texto=%20%20ab%20%20",
        "/api/greendocs/termo?texto=%C2%A0abcd%C2%A0",
    ] {
        assert_eq!(pedir(&s, "GET", rota), (400, msg.clone()), "{rota}");
    }
    // texto bom, na nuvem (sem a chave da ponte): o ajudante roda aqui e o 502 do Node traz o motivo dele
    assert_eq!(
        pedir(&s, "GET", "/api/greendocs/termo?texto=000-U-XXX-0001"),
        (
            502,
            json!({ "erro": format!("O GreenDocs não respondeu: {FORA_DO_AR}") })
        )
    );
    // outro método não é desta rota: cai nas coleções (que não aceitam POST com id)
    assert_eq!(
        pedir(&s, "POST", "/api/greendocs/termo"),
        (405, json!({ "erro": "Método não suportado" }))
    );
}

#[test]
fn arquivo_abc_vai_para_colecoes() {
    let s = subir();
    let colecao = (400, json!({ "erro": "Coleção desconhecida: greendocs" }));
    assert_eq!(pedir(&s, "GET", "/api/greendocs/arquivo/abc"), colecao);
    assert_eq!(pedir(&s, "GET", "/api/greendocs/arquivo/12a"), colecao);
    assert_eq!(pedir(&s, "GET", "/api/greendocs/arquivo/"), colecao);
    assert_eq!(
        pedir(&s, "GET", "/api/greendocs/arquivo/12345"),
        (502, json!({ "erro": FORA_DO_AR }))
    );
}

#[test]
fn baixados_quebrado_vira_objeto_vazio() {
    let s = subir();
    assert_eq!(pedir(&s, "GET", "/api/arquivos-baixados"), (200, json!({})));
    gravar(s.raiz.join("dados/arquivos-baixados.json"), "{ nao e json");
    assert_eq!(pedir(&s, "GET", "/api/arquivos-baixados"), (200, json!({})));
    let reg = json!({
        "p_exemplo1": { "gd:1001": { "revisao": "A", "arquivo": "02 - Termos/TAP-exemplo-Rev-A.pdf" } },
        "p_exemplo2": {}
    });
    gravar(
        s.raiz.join("dados/arquivos-baixados.json"),
        &reg.to_string(),
    );
    assert_eq!(pedir(&s, "GET", "/api/arquivos-baixados"), (200, reg));
    // outro método: coleções (PUT sem id não existe lá)
    assert_eq!(
        pedir(&s, "PUT", "/api/arquivos-baixados"),
        (405, json!({ "erro": "Método não suportado" }))
    );
}
