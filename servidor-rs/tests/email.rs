//! E-mail, anexo e rascunho na nuvem contra o binário de verdade (o bloco de `server/rotas/integracoes.mjs`):
//! o Outlook do PC não existe aqui, então ler o e-mail e o anexo dá 502 com o aviso, e o rascunho confere o pedido
//! como o Node (assunto e corpo, anexos só da pasta dos reports) e então dá 502 com o aviso. Nada é criado nem
//! enviado: o binário não fala com o Outlook nem com a Microsoft.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::mpsc;
use std::time::Duration;

use serde_json::{json, Value};

// valores inventados; hash e token gerados pelo Node (server/acesso.mjs), os mesmos de tests/outlook.rs
const SEGREDO: &str = "segredo-de-teste-com-mais-de-vinte";
const SAL_NODE: &str = "ABEiM0RVZneImaq7zN3u/w==";
const HASH_NODE: &str =
    "IWmS8LkAmzr3oa6ELwsWfEXkyHbom56+oKrmHWLGkKQt6hbfiLpNgBz2QcgOM+3qy31l3x5zkWLLMHxlNukF/w==";
// { u: "usuario-teste-1", v: 0, exp: 4102444800000 }
const TOKEN_MASTER: &str = "eyJ1IjoidXN1YXJpby10ZXN0ZS0xIiwidiI6MCwiZXhwIjo0MTAyNDQ0ODAwMDAwfQ.3WvLjkZ-_-31FHMB3LbB0W6A4sgcJSJxE02cc4YN-lY";

const OBRIGATORIOS: &str = "Assunto e corpo são obrigatórios.";
const EMAIL_SO_NO_PC: &str = "O email completo só abre na Central do PC. Abra pelo Outlook.";
const RASCUNHO_SO_NO_PC: &str =
    "O rascunho no Outlook só existe na Central do PC. Use o botão Outlook na web.";

struct Servidor {
    filho: Child,
    porta: u16,
    raiz: PathBuf,
    _pasta: tempfile::TempDir,
}

impl Servidor {
    fn reports(&self) -> PathBuf {
        self.raiz.join("reports")
    }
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
        .env(
            "CENTRAL_CONFIG",
            concat!(
                env!("CARGO_MANIFEST_DIR"),
                "/tests/fixtures/central-minima.json"
            ),
        )
        .env("CENTRAL_REPORTS_DIR", raiz.join("reports"))
        .env("CENTRAL_PROJETOS_DIR", raiz.join("projetos"))
        .env("CENTRAL_CRONOGRAMAS", nao.join("cronogramas"))
        .env("GD_MCP_DIR", nao.join("greendocs"))
        .env("OUTLOOK_MOTOR", nao.join("outlook.js"))
        .env("HOME", nao.join("perfil"))
        .env("NO_PROXY", "127.0.0.1,localhost")
        .env_remove("CENTRAL_BANCO")
        .env_remove("CENTRAL_AGENDA")
        .env_remove("CENTRAL_OUTLOOK_GATILHO_URL")
        .env_remove("CENTRAL_OUTLOOK_GATILHO_TOKEN")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    c
}

fn gravar(alvo: PathBuf, texto: &str) {
    std::fs::create_dir_all(alvo.parent().unwrap()).unwrap();
    std::fs::write(alvo, texto).unwrap();
}

/// Sobe o binário com a pasta dos reports em `<raiz>/reports` (`antes` grava o que precisa estar lá).
fn subir(antes: impl FnOnce(&Path)) -> Servidor {
    let t = tempfile::tempdir().unwrap();
    let raiz = t.path().to_path_buf();
    gravar(raiz.join("dist/index.html"), "<html>front</html>");
    gravar(
        raiz.join("dados/acesso/usuarios.json"),
        &format!(
            r#"{{"usuarios":[{{"id":"usuario-teste-1","email":"master@teste.com","nome":"Pessoa master","papel":"master","ativo":true,"trocarSenha":false,"criadoEm":"2026-01-01T00:00:00.000Z","sal":"{SAL_NODE}","hash":"{HASH_NODE}","senhaDesde":"2026-01-01T00:00:00.000Z","sessaoVersao":0}}]}}"#
        ),
    );
    gravar(raiz.join("local/segredo-sessao"), &format!("{SEGREDO}\n"));
    std::fs::create_dir_all(raiz.join("reports")).unwrap();
    antes(&raiz);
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

fn pedir(s: &Servidor, metodo: &str, caminho: &str, login: bool, corpo: &[u8]) -> (u16, Value) {
    let mut c = TcpStream::connect(("127.0.0.1", s.porta)).expect("conectar");
    c.set_read_timeout(Some(Duration::from_secs(60))).unwrap();
    let cookie = if login {
        format!("Cookie: central_sessao={TOKEN_MASTER}\r\n")
    } else {
        String::new()
    };
    let cab = format!(
        "{metodo} {caminho} HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nConnection: close\r\n\
         Content-Type: application/json\r\nX-Central: 1\r\n{cookie}Content-Length: {}\r\n\r\n",
        s.porta,
        corpo.len()
    );
    c.write_all(cab.as_bytes()).unwrap();
    c.write_all(corpo).unwrap();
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
        serde_json::from_str(corpo).unwrap_or(Value::String(corpo.to_string())),
    )
}

fn master(s: &Servidor, metodo: &str, caminho: &str) -> (u16, Value) {
    pedir(s, metodo, caminho, true, b"")
}

fn rascunho(s: &Servidor, corpo: &Value) -> (u16, Value) {
    pedir(
        s,
        "POST",
        "/api/rascunho",
        true,
        corpo.to_string().as_bytes(),
    )
}

fn com_anexo(anexo: &str) -> Value {
    json!({ "para": "alguem@exemplo.com", "assunto": "Assunto de teste", "html": "<p>texto</p>", "anexos": [anexo] })
}

fn caminho(p: &Path) -> String {
    p.to_string_lossy().into_owned()
}

/// Todos os arquivos debaixo de `pasta`, em ordem.
fn arquivos(pasta: &Path) -> Vec<PathBuf> {
    let mut saida = Vec::new();
    let mut fila = vec![pasta.to_path_buf()];
    while let Some(p) = fila.pop() {
        for e in std::fs::read_dir(&p).into_iter().flatten().flatten() {
            let q = e.path();
            if q.is_dir() {
                fila.push(q);
            } else {
                saida.push(q);
            }
        }
    }
    saida.sort();
    saida
}

/// Os arquivos dos dados, menos a auditoria (a linha `escrita` de cada POST é esperada).
/// Os arquivos de dados, fora a auditoria e o registro deste PC em `_pcs` (o servidor grava na subida e a cada 5
/// min, como o Node).
fn dados_sem_auditoria(s: &Servidor) -> Vec<PathBuf> {
    let auditoria = s.raiz.join("dados/auditoria");
    let pcs = s.raiz.join("dados/_pcs");
    arquivos(&s.raiz.join("dados"))
        .into_iter()
        .filter(|p| !p.starts_with(&auditoria) && !p.starts_with(&pcs))
        .collect()
}

#[test]
fn email_e_anexo_502_com_erro() {
    let s = subir(|_| {});
    for c in [
        "/api/email/id-de-teste",
        "/api/email/id-de-teste/",
        "/api/email/id-de-teste/anexo?nome=planilha.xlsx",
        "/api/email/id-de-teste/anexo",
        "/api/email/id-de-teste/outra/coisa",
    ] {
        let (st, v) = master(&s, "GET", c);
        assert_eq!(st, 502, "{c}: {v}");
        assert_eq!(v, json!({ "erro": EMAIL_SO_NO_PC }), "{c}");
    }
    // sem login: o portão
    let (st, v) = pedir(&s, "GET", "/api/email/id-de-teste", false, b"");
    assert_eq!(st, 401, "{v}");
    let (st, v) = pedir(&s, "GET", "/api/email/id-de-teste/anexo", false, b"");
    assert_eq!(st, 401, "{v}");
}

#[test]
fn email_com_id_especial_502() {
    let s = subir(|_| {});
    // encodeURIComponent("a b/c")
    let (st, v) = master(&s, "GET", "/api/email/a%20b%2Fc");
    assert_eq!(st, 502, "{v}");
    assert_eq!(v, json!({ "erro": EMAIL_SO_NO_PC }));
}

#[test]
fn email_com_metodo_post_vai_para_as_colecoes() {
    let s = subir(|_| {});
    let (st, v) = pedir(&s, "POST", "/api/email/id-de-teste", true, b"{}");
    assert_eq!(st, 405, "{v}");
    assert_eq!(v, json!({ "erro": "Método não suportado" }));
}

#[test]
fn rascunho_sem_assunto_ou_corpo() {
    let s = subir(|_| {});
    for corpo in [
        json!({}),
        json!({ "assunto": "Assunto de teste" }),
        json!({ "html": "<p>texto</p>" }),
        json!({ "assunto": "", "html": "<p>texto</p>" }),
        json!([1, 2]),
        json!(5),
    ] {
        let (st, v) = rascunho(&s, &corpo);
        assert_eq!(st, 502, "{corpo}: {v}");
        assert_eq!(v, json!({ "erro": OBRIGATORIOS }), "{corpo}");
    }
    // corpo vazio vale {}
    let (st, v) = pedir(&s, "POST", "/api/rascunho", true, b"");
    assert_eq!((st, v), (502, json!({ "erro": OBRIGATORIOS })));
    // a falta de assunto vem antes da conferência dos anexos
    let (st, v) = rascunho(&s, &json!({ "assunto": "A", "anexos": ["fora.pptx"] }));
    assert_eq!((st, v), (502, json!({ "erro": OBRIGATORIOS })));
}

#[test]
fn rascunho_corpo_invalido_502() {
    let s = subir(|_| {});
    let (st, v) = pedir(&s, "POST", "/api/rascunho", true, b"{ruim");
    assert_eq!(st, 502, "{v}");
    assert_eq!(
        v,
        json!({ "erro": "Expected property name or '}' in JSON at position 1 (line 1 column 2)" })
    );
    // null: o destructuring do parâmetro no Node
    let (st, v) = pedir(&s, "POST", "/api/rascunho", true, b"null");
    assert_eq!(st, 502, "{v}");
    assert_eq!(
        v,
        json!({ "erro": "Cannot destructure property 'para' of 'object null' as it is null." })
    );
}

#[test]
fn rascunho_anexo_fora_da_pasta() {
    let s = subir(|_| {});
    let (st, v) = rascunho(&s, &com_anexo("relatorio-inventado.pptx"));
    assert_eq!(st, 502, "{v}");
    assert_eq!(
        v,
        json!({ "erro": "Anexo fora da pasta dos reports: relatorio-inventado.pptx" })
    );
}

#[test]
fn rascunho_anexo_com_ponto_ponto_sai_da_pasta() {
    let s = subir(|r| gravar(r.join("fora.pptx"), "pptx inventado"));
    let anexo = format!("{}/../fora.pptx", caminho(&s.reports()));
    let (st, v) = rascunho(&s, &com_anexo(&anexo));
    assert_eq!(st, 502, "{v}");
    assert_eq!(
        v,
        json!({ "erro": "Anexo fora da pasta dos reports: fora.pptx" })
    );
    // pasta vizinha que começa igual também fica de fora (a barra no fim da raiz)
    let vizinha = format!("{}-outra/x.pptx", caminho(&s.reports()));
    let (st, v) = rascunho(&s, &com_anexo(&vizinha));
    assert_eq!(st, 502, "{v}");
    assert_eq!(
        v,
        json!({ "erro": "Anexo fora da pasta dos reports: x.pptx" })
    );
}

#[test]
fn rascunho_anexo_que_nao_e_pptx_recusado() {
    let s = subir(|r| gravar(r.join("reports/notas.txt"), "texto inventado"));
    let anexo = caminho(&s.reports().join("notas.txt"));
    let (st, v) = rascunho(&s, &com_anexo(&anexo));
    assert_eq!(st, 502, "{v}");
    assert_eq!(
        v,
        json!({ "erro": "Anexo fora da pasta dos reports: notas.txt" })
    );
}

#[test]
fn rascunho_anexo_inexistente() {
    let s = subir(|_| {});
    let anexo = caminho(&s.reports().join("nao-existe.pptx"));
    let (st, v) = rascunho(&s, &com_anexo(&anexo));
    assert_eq!(st, 502, "{v}");
    assert_eq!(
        v,
        json!({ "erro": "Anexo não encontrado: nao-existe.pptx" })
    );
}

#[test]
fn rascunho_anexos_que_nao_sao_lista_de_textos() {
    let s = subir(|_| {});
    for anexos in [json!("um.pptx"), json!([1]), json!({ "length": 1 })] {
        let corpo = json!({ "assunto": "A", "html": "<p>b</p>", "anexos": anexos });
        let (st, v) = rascunho(&s, &corpo);
        assert_eq!(st, 502, "{anexos}: {v}");
        assert_eq!(v, json!({ "erro": "Anexos inválidos." }), "{anexos}");
    }
    // o que o Node trata como sem anexo (`!anexos?.length`)
    for anexos in [json!([]), json!(null), json!(""), json!(0), json!({})] {
        let corpo = json!({ "assunto": "A", "html": "<p>b</p>", "anexos": anexos });
        let (st, v) = rascunho(&s, &corpo);
        assert_eq!(st, 502, "{anexos}: {v}");
        assert_eq!(v, json!({ "erro": RASCUNHO_SO_NO_PC }), "{anexos}");
    }
}

#[test]
fn rascunho_valido_502_sem_criar_nada() {
    let s = subir(|r| gravar(r.join("reports/Report Mensal.PPTX"), "pptx inventado"));
    let antes = (arquivos(&s.reports()), dados_sem_auditoria(&s));
    // sem anexo
    let (st, v) = rascunho(
        &s,
        &json!({ "para": "alguem@exemplo.com", "assunto": "Assunto de teste", "html": "<p>texto</p>" }),
    );
    assert_eq!(st, 502, "{v}");
    assert_eq!(v, json!({ "erro": RASCUNHO_SO_NO_PC }));
    // com o PPTX da pasta dos reports (extensão em maiúsculas vale) e caminho com `.` no meio
    let anexo = format!("{}/./Report Mensal.PPTX", caminho(&s.reports()));
    let (st, v) = rascunho(&s, &com_anexo(&anexo));
    assert_eq!(st, 502, "{v}");
    assert_eq!(v, json!({ "erro": RASCUNHO_SO_NO_PC }));
    // nada mudou nos reports nem nos dados
    assert_eq!(antes, (arquivos(&s.reports()), dados_sem_auditoria(&s)));
}
