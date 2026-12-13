//! Credenciais dos sistemas (`/api/credenciais`) contra o binário de verdade, na nuvem, com o ajudante de verdade
//! (servidor-rs/ajudante/cofre.mjs, que usa o cofre de server/) num cofre de pasta temporária. Só valores inventados:
//! o segredo de teste nunca pode aparecer numa resposta, no log, na auditoria nem no stderr do servidor. Nenhum caso
//! sai da máquina (a campainha da ponte aponta para uma porta do próprio PC; "Testar" só em sistema que não usa rede).

use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpStream;
use std::path::{Path, PathBuf};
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
const TOKEN_MASTER: &str = "eyJ1IjoidXN1YXJpby10ZXN0ZS0xIiwidiI6MCwiZXhwIjo0MTAyNDQ0ODAwMDAwfQ.3WvLjkZ-_-31FHMB3LbB0W6A4sgcJSJxE02cc4YN-lY";
// { u: "usuario-teste-2", v: 0, exp: 4102444800000, c: false }
const TOKEN_OUTRO: &str = "eyJ1IjoidXN1YXJpby10ZXN0ZS0yIiwidiI6MCwiZXhwIjo0MTAyNDQ0ODAwMDAwLCJjIjpmYWxzZX0.-smg9ErQShdeuPYoCxbXWskJW6UdfWs5lRmemak2GQ8";
/// A senha inventada que vai para o cofre: nunca pode sair do cofre em texto.
const SENHA_FALSA: &str = "senha-inventada-Zq81x";
/// A senha inventada do backup.
const SENHA_BACKUP: &str = "backup-inventado-77k";
const SO_MASTER: &str = "Só o master mexe nas senhas dos sistemas";

struct Servidor {
    filho: Child,
    porta: u16,
    raiz: PathBuf,
    /// A pasta temporária (some com o servidor, a não ser que o teste a tire antes).
    pasta: Option<tempfile::TempDir>,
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

fn usuario(id: &str, email: &str, papel: &str) -> String {
    format!(
        r#"{{"id":"{id}","email":"{email}","nome":"Pessoa {papel}","papel":"{papel}","ativo":true,"trocarSenha":false,"criadoEm":"2026-01-01T00:00:00.000Z","sal":"{SAL_NODE}","hash":"{HASH_NODE}","senhaDesde":"2026-01-01T00:00:00.000Z","sessaoVersao":0}}"#
    )
}

/// A configuração de exemplo do repositório com a campainha no próprio PC.
fn configuracao() -> Value {
    let mut c: Value = serde_json::from_str(
        &std::fs::read_to_string(manifesto().join("../config/central.exemplo.json")).unwrap(),
    )
    .unwrap();
    c["ponte"] = json!({ "ntfy": "http://127.0.0.1:9" });
    c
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
        .env("CENTRAL_AJUDANTE_DIR", manifesto().join("ajudante"))
        .env("CENTRAL_PONTE_NUVEM", "1")
        .env("CENTRAL_COFRE", raiz.join("local/credenciais.json"))
        .env(
            "CENTRAL_COFRE_COMPARTILHADO",
            raiz.join("local/compartilhados.json"),
        )
        .env("CENTRAL_PROJETOS_DIR", nao.join("projetos"))
        .env("CENTRAL_CRONOGRAMAS", nao.join("cronogramas"))
        .env("ZEEV_MCP_DIR", raiz.join("zeev"))
        .env("HOME", nao.join("perfil"))
        .env("NO_PROXY", "127.0.0.1,localhost")
        .env_remove("CENTRAL_BANCO")
        .env_remove("CENTRAL_LINKS_RAPIDOS")
        .env_remove("COFRE_BACKUP_SENHA")
        .stdin(Stdio::null())
        .stdout(Stdio::piped());
    c
}

/// Prepara a pasta (o master e o outro usuário com `papel`) e importa os dados.
fn preparar(raiz: &Path, papel_outro: &str) {
    gravar(raiz.join("dist/index.html"), "<html>front</html>");
    gravar(raiz.join("central.json"), &configuracao().to_string());
    gravar(
        raiz.join("dados/acesso/usuarios.json"),
        &format!(
            r#"{{"usuarios":[{},{}]}}"#,
            usuario("usuario-teste-1", "master@teste.com", "master"),
            usuario("usuario-teste-2", "outro@teste.com", papel_outro)
        ),
    );
    gravar(raiz.join("local/segredo-sessao"), &format!("{SEGREDO}\n"));
    let st = comando(raiz)
        .arg("importar")
        .arg(raiz.join("dados"))
        .stderr(Stdio::null())
        .status()
        .expect("rodar o importar");
    assert!(st.success(), "importar saiu com {st}");
}

/// Sobe o binário na pasta já preparada; o stderr vai para `stderr-<n>.txt` (conferido nos testes de vazamento).
fn ligar(raiz: &Path, pasta: Option<tempfile::TempDir>) -> Servidor {
    let n = std::fs::read_dir(raiz)
        .unwrap()
        .filter_map(|e| e.ok())
        .filter(|e| e.file_name().to_string_lossy().starts_with("stderr-"))
        .count();
    let err = std::fs::File::create(raiz.join(format!("stderr-{n}.txt"))).unwrap();
    let mut filho = comando(raiz)
        .stderr(Stdio::from(err))
        .spawn()
        .expect("subir o binário");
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
        raiz: raiz.to_path_buf(),
        pasta,
    }
}

fn subir_com(papel_outro: &str) -> Servidor {
    let t = tempfile::tempdir().unwrap();
    let raiz = t.path().to_path_buf();
    preparar(&raiz, papel_outro);
    ligar(&raiz, Some(t))
}

fn subir() -> Servidor {
    subir_com("editor")
}

fn pedir_como(
    s: &Servidor,
    token: &str,
    metodo: &str,
    caminho: &str,
    corpo: &str,
) -> (u16, String) {
    let mut c = TcpStream::connect(("127.0.0.1", s.porta)).expect("conectar");
    c.set_read_timeout(Some(Duration::from_secs(90))).unwrap();
    let pedido = format!(
        "{metodo} {caminho} HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nConnection: close\r\n\
         Content-Type: application/json\r\nX-Central: 1\r\nCookie: central_sessao={token}\r\n\
         Content-Length: {}\r\n\r\n{corpo}",
        s.porta,
        corpo.len()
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
    (status, corpo.to_string())
}

/// Pedido do master; devolve o status e o corpo em JSON.
fn pedir(s: &Servidor, metodo: &str, caminho: &str, corpo: &str) -> (u16, Value) {
    let (st, texto) = pedir_como(s, TOKEN_MASTER, metodo, caminho, corpo);
    (
        st,
        serde_json::from_str(&texto).unwrap_or(Value::String(texto)),
    )
}

/// O sistema `id` do resumo.
fn sistema<'a>(resumo: &'a Value, id: &str) -> &'a Value {
    resumo["sistemas"]
        .as_array()
        .unwrap()
        .iter()
        .find(|s| s["id"] == json!(id))
        .unwrap_or_else(|| panic!("sem {id} no resumo"))
}

/// O campo `chave` do sistema `id` do resumo.
fn campo<'a>(resumo: &'a Value, id: &str, chave: &str) -> &'a Value {
    sistema(resumo, id)["campos"]
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["chave"] == json!(chave))
        .unwrap_or_else(|| panic!("sem {id}.{chave} no resumo"))
}

/// Todo o texto dos arquivos de uma pasta (recursivo), para procurar vazamento.
fn texto_da_pasta(pasta: &Path) -> String {
    let mut out = String::new();
    let Ok(l) = std::fs::read_dir(pasta) else {
        return out;
    };
    for e in l.flatten() {
        let p = e.path();
        if p.is_dir() {
            out.push_str(&texto_da_pasta(&p));
        } else if let Ok(b) = std::fs::read(&p) {
            out.push_str(&String::from_utf8_lossy(&b));
        }
    }
    out
}

/// As linhas da auditoria, das mais novas às mais velhas.
fn auditoria(s: &Servidor) -> Vec<Value> {
    let (st, l) = pedir(s, "GET", "/api/auditoria", "");
    assert_eq!(st, 200, "{l}");
    l.as_array().unwrap().clone()
}

/// Repete `ler` até `serve` aceitar.
fn esperar_ate<T>(mut ler: impl FnMut() -> Option<T>) -> T {
    for _ in 0..300 {
        if let Some(v) = ler() {
            return v;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    panic!("a condição não chegou");
}

#[test]
fn gravar_e_resumo_sem_segredo() {
    let mut s = subir();
    let (st, r) = pedir(&s, "GET", "/api/credenciais", "");
    assert_eq!(st, 200, "{r}");
    assert_eq!(campo(&r, "sap", "senha")["definido"], json!(false));
    assert_eq!(r["cifra"], json!("aes-256-gcm"));
    assert!(r["arquivo"].as_str().unwrap().ends_with("credenciais.json"));

    let corpo = json!({ "valores": { "usuario": "usuario-exemplo", "senha": SENHA_FALSA } });
    let (st, texto) = pedir_como(
        &s,
        TOKEN_MASTER,
        "PUT",
        "/api/credenciais/sap",
        &corpo.to_string(),
    );
    assert_eq!(st, 200, "{texto}");
    assert!(!texto.contains(SENHA_FALSA), "a resposta mostrou a senha");
    let r: Value = serde_json::from_str(&texto).unwrap();
    let senha = campo(&r, "sap", "senha");
    assert_eq!(senha["definido"], json!(true));
    assert_eq!(senha["secreto"], json!(true));
    assert!(senha.get("valor").is_none(), "o campo secreto tem valor");
    assert_eq!(
        campo(&r, "sap", "usuario")["valor"],
        json!("usuario-exemplo")
    );
    assert!(sistema(&r, "sap")["salvoEm"].is_string());

    // o resumo depois também não mostra
    let (_, texto) = pedir_como(&s, TOKEN_MASTER, "GET", "/api/credenciais", "");
    assert!(!texto.contains(SENHA_FALSA));
    // erros com a senha no pedido não a devolvem: JSON quebrado e senha de backup que não é texto
    let quebrado = format!(r#"{{"valores":{{"senha":{SENHA_FALSA}}}}}"#);
    let (st, texto) = pedir_como(&s, TOKEN_MASTER, "PUT", "/api/credenciais/sap", &quebrado);
    assert_eq!(st, 400, "{texto}");
    assert!(
        !texto.contains(SENHA_FALSA),
        "o erro do JSON mostrou a senha: {texto}"
    );
    let (st, texto) = pedir_como(
        &s,
        TOKEN_MASTER,
        "POST",
        "/api/credenciais/exportar",
        r#"{"senha":987654321}"#,
    );
    assert_eq!(st, 400, "{texto}");
    assert!(
        !texto.contains("987654321"),
        "o erro mostrou a senha: {texto}"
    );
    let (st, texto) = pedir_como(
        &s,
        TOKEN_MASTER,
        "POST",
        "/api/credenciais/importar",
        &json!({ "senha": SENHA_FALSA, "arquivo": { "tipo": "central-cofre", "sal": "x", "iv": "y", "tag": "z", "dados": "w" } }).to_string(),
    );
    assert_eq!(st, 400, "{texto}");
    assert!(!texto.contains(SENHA_FALSA));

    // no disco a senha fica cifrada; no log, na auditoria e no stderr ela não aparece
    let cofre = std::fs::read_to_string(s.raiz.join("local/credenciais.json")).unwrap();
    assert!(cofre.contains("usuario-exemplo"));
    assert!(
        !cofre.contains(SENHA_FALSA),
        "o cofre guardou a senha em texto"
    );
    let linhas = auditoria(&s);
    assert!(linhas
        .iter()
        .any(|l| l["acao"] == json!("credencial-gravada")));
    let raiz = s.raiz.clone();
    let _pasta = s.pasta.take();
    drop(s);
    for pasta in ["logs", "dados/auditoria"] {
        assert!(
            !texto_da_pasta(&raiz.join(pasta)).contains(SENHA_FALSA),
            "a senha vazou em {pasta}"
        );
    }
    let err = std::fs::read_to_string(raiz.join("stderr-0.txt")).unwrap();
    assert!(!err.contains(SENHA_FALSA), "a senha vazou no stderr");
    assert!(!err.contains("987654321"), "a senha vazou no stderr");
}

#[test]
fn nao_master_403_e_leitor_403_so_leitura() {
    // o editor vê o resumo e não mexe em nada
    let s = subir_com("editor");
    let (st, _) = pedir_como(&s, TOKEN_OUTRO, "GET", "/api/credenciais", "");
    assert_eq!(st, 200);
    for (metodo, caminho, corpo) in [
        (
            "PUT",
            "/api/credenciais/sap",
            r#"{"valores":{"usuario":"x"}}"#,
        ),
        ("DELETE", "/api/credenciais/sap", ""),
        ("POST", "/api/credenciais/sap/testar", "{}"),
        (
            "POST",
            "/api/credenciais/exportar",
            r#"{"senha":"senha-longa-1"}"#,
        ),
        ("POST", "/api/credenciais/importar", "{}"),
        ("POST", "/api/credenciais/qualquer", "{}"),
    ] {
        let (st, texto) = pedir_como(&s, TOKEN_OUTRO, metodo, caminho, corpo);
        assert_eq!(st, 403, "{metodo} {caminho}: {texto}");
        assert_eq!(
            serde_json::from_str::<Value>(&texto).unwrap(),
            json!({ "erro": SO_MASTER })
        );
    }
    // nada foi gravado
    assert!(!s.raiz.join("local/credenciais.json").exists());
    drop(s);

    // o leitor é barrado antes, pela regra de só leitura
    let s = subir_com("leitor");
    let (st, _) = pedir_como(&s, TOKEN_OUTRO, "GET", "/api/credenciais", "");
    assert_eq!(st, 200);
    let (st, texto) = pedir_como(
        &s,
        TOKEN_OUTRO,
        "PUT",
        "/api/credenciais/sap",
        r#"{"valores":{"usuario":"x"}}"#,
    );
    assert_eq!(st, 403, "{texto}");
    let r: Value = serde_json::from_str(&texto).unwrap();
    assert_eq!(r["soLeitura"], json!(true));
    assert!(!s.raiz.join("local/credenciais.json").exists());
}

#[test]
fn constructor_e_naoexiste_400() {
    let s = subir();
    for id in ["constructor", "naoexiste", "__proto__", "ponte"] {
        let (st, r) = pedir(
            &s,
            "PUT",
            &format!("/api/credenciais/{id}"),
            r#"{"valores":{}}"#,
        );
        assert_eq!(st, 400, "{id}: {r}");
        assert_eq!(
            r,
            json!({ "erro": format!("Sistema sem credencial: {id}") })
        );
    }
    let (st, r) = pedir(&s, "DELETE", "/api/credenciais/naoexiste", "");
    assert_eq!(st, 400, "{r}");
    assert_eq!(r, json!({ "erro": "Sistema sem credencial: naoexiste" }));
    // valores que não é objeto
    let (st, r) = pedir(&s, "PUT", "/api/credenciais/sap", r#"{"valores":["x"]}"#);
    assert_eq!(
        (st, r),
        (400, json!({ "erro": "Valores inválidos para SAP." }))
    );
    // testar sistema desconhecido: 200 com a mensagem genérica
    let (st, r) = pedir(&s, "POST", "/api/credenciais/naoexiste/testar", "{}");
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["ok"], Value::Null);
    assert!(r["mensagem"].as_str().unwrap().starts_with("Este sistema"));
    // backup sem senha guardada: o teste diz o que falta, sem rede
    let (st, r) = pedir(&s, "POST", "/api/credenciais/backup/testar", "{}");
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["ok"], json!(false));
    // a ponte é só do PC: no servidor não aparece no resumo
    let (_, r) = pedir(&s, "GET", "/api/credenciais", "");
    assert!(r["sistemas"]
        .as_array()
        .unwrap()
        .iter()
        .all(|x| x["id"] != json!("ponte")));
}

#[test]
fn json_invalido_400() {
    let s = subir();
    let (st, r) = pedir(&s, "PUT", "/api/credenciais/sap", "{ isto nao e json");
    assert_eq!(st, 400, "{r}");
    assert!(r["erro"].as_str().is_some_and(|e| !e.is_empty()), "{r}");
    let (st, r) = pedir(&s, "POST", "/api/credenciais/exportar", "[1,");
    assert_eq!(st, 400, "{r}");
    // corpo null: o erro do JS ao ler o campo
    let (st, r) = pedir(&s, "PUT", "/api/credenciais/sap", "null");
    assert_eq!(
        (st, r),
        (
            400,
            json!({ "erro": "Cannot read properties of null (reading 'valores')" })
        )
    );
    let (st, r) = pedir(&s, "POST", "/api/credenciais/exportar", "null");
    assert_eq!(
        (st, r),
        (
            400,
            json!({ "erro": "Cannot read properties of null (reading 'senha')" })
        )
    );
    let (st, r) = pedir(&s, "POST", "/api/credenciais/importar", "null");
    assert_eq!(
        (st, r),
        (
            400,
            json!({ "erro": "Cannot destructure property 'senha' of '(intermediate value)' as it is null." })
        )
    );
    // PUT sem valores não muda nada e responde o resumo
    let (st, r) = pedir(&s, "PUT", "/api/credenciais/sap", "");
    assert_eq!(st, 200, "{r}");
    assert_eq!(campo(&r, "sap", "usuario")["definido"], json!(false));
}

#[test]
fn exportar_importar_ida_e_volta() {
    let s = subir();
    let corpo = json!({ "valores": { "usuario": "usuario-exemplo", "mandante": "100", "senha": SENHA_FALSA } });
    assert_eq!(
        pedir(&s, "PUT", "/api/credenciais/sap", &corpo.to_string()).0,
        200
    );
    let (st, r) = pedir(
        &s,
        "POST",
        "/api/credenciais/exportar",
        &json!({ "senha": SENHA_BACKUP }).to_string(),
    );
    assert_eq!(st, 200, "{r}");
    let arquivo = r["arquivo"].clone();
    assert_eq!(arquivo["tipo"], json!("central-cofre"));
    assert_eq!(arquivo["versao"], json!(1));
    assert!(!r.to_string().contains(SENHA_FALSA));

    let (st, r) = pedir(&s, "DELETE", "/api/credenciais/sap", "");
    assert_eq!(st, 200, "{r}");
    assert_eq!(campo(&r, "sap", "usuario")["definido"], json!(false));
    assert_eq!(campo(&r, "sap", "senha")["definido"], json!(false));

    let (st, r) = pedir(
        &s,
        "POST",
        "/api/credenciais/importar",
        &json!({ "senha": SENHA_BACKUP, "arquivo": arquivo }).to_string(),
    );
    assert_eq!(st, 200, "{r}");
    assert_eq!(
        campo(&r, "sap", "usuario")["valor"],
        json!("usuario-exemplo")
    );
    assert_eq!(campo(&r, "sap", "mandante")["valor"], json!("100"));
    assert_eq!(campo(&r, "sap", "senha")["definido"], json!(true));
}

#[test]
fn backup_com_senha_errada_e_adulterado_400() {
    let s = subir();
    let (st, r) = pedir(
        &s,
        "POST",
        "/api/credenciais/exportar",
        r#"{"senha":"curta"}"#,
    );
    let curta = json!({ "erro": "Use uma senha de backup com pelo menos 8 caracteres." });
    assert_eq!((st, r), (400, curta.clone()));
    let (st, r) = pedir(&s, "POST", "/api/credenciais/exportar", "{}");
    assert_eq!((st, r), (400, curta));
    let (st, r) = pedir(
        &s,
        "POST",
        "/api/credenciais/exportar",
        &json!({ "senha": SENHA_BACKUP }).to_string(),
    );
    assert_eq!(st, 200);
    let a = r["arquivo"].clone();
    let errada = json!({ "erro": "Senha do backup errada (ou arquivo alterado)." });
    let (st, r) = pedir(
        &s,
        "POST",
        "/api/credenciais/importar",
        &json!({ "senha": "outra-senha-9", "arquivo": a }).to_string(),
    );
    assert_eq!((st, r), (400, errada.clone()));
    let mut adulterado = a.clone();
    adulterado["dados"] = json!("YWR1bHRlcmFkbw==");
    let (st, r) = pedir(
        &s,
        "POST",
        "/api/credenciais/importar",
        &json!({ "senha": SENHA_BACKUP, "arquivo": adulterado }).to_string(),
    );
    assert_eq!((st, r), (400, errada));
    let (st, r) = pedir(
        &s,
        "POST",
        "/api/credenciais/importar",
        &json!({ "senha": SENHA_BACKUP, "arquivo": { "tipo": "outro" } }).to_string(),
    );
    assert_eq!(
        (st, r),
        (
            400,
            json!({ "erro": "Este arquivo não é um backup do cofre da Central." })
        )
    );
}

/// PUTs ao mesmo tempo; devolve os status.
fn juntos(s: &Servidor, pedidos: &[(&str, Value)]) -> Vec<u16> {
    std::thread::scope(|e| {
        let tarefas: Vec<_> = pedidos
            .iter()
            .map(|(id, valores)| {
                let corpo = json!({ "valores": valores }).to_string();
                let caminho = format!("/api/credenciais/{id}");
                e.spawn(move || pedir_como(s, TOKEN_MASTER, "PUT", &caminho, &corpo).0)
            })
            .collect();
        tarefas.into_iter().map(|t| t.join().unwrap()).collect()
    })
}

#[test]
fn duas_gravacoes_simultaneas_entram() {
    let s = subir();
    // campos diferentes do mesmo sistema e de sistemas diferentes, todos de uma vez: sem a trava, um apaga o outro
    let st = juntos(
        &s,
        &[
            ("sap", json!({ "usuario": "usuario-exemplo" })),
            ("sap", json!({ "mandante": "100" })),
            ("sap", json!({ "sistema": "SISTEMA-X" })),
            ("zeev", json!({ "usuario": "usuario-zeev" })),
            ("rainbow", json!({ "usuario": "usuario-rainbow" })),
        ],
    );
    assert!(st.iter().all(|s| *s == 200), "{st:?}");
    let (_, r) = pedir(&s, "GET", "/api/credenciais", "");
    assert_eq!(
        campo(&r, "sap", "usuario")["valor"],
        json!("usuario-exemplo")
    );
    assert_eq!(campo(&r, "sap", "mandante")["valor"], json!("100"));
    assert_eq!(campo(&r, "sap", "sistema")["valor"], json!("SISTEMA-X"));
    assert_eq!(campo(&r, "zeev", "usuario")["valor"], json!("usuario-zeev"));
    assert_eq!(
        campo(&r, "rainbow", "usuario")["valor"],
        json!("usuario-rainbow")
    );
}

#[test]
fn backup_semanal_durante_put() {
    // primeira subida: grava a senha do backup e o usuário do SAP
    let t = tempfile::tempdir().unwrap();
    let raiz = t.path().to_path_buf();
    preparar(&raiz, "editor");
    let s = ligar(&raiz, None);
    let corpo = json!({ "valores": { "senha": SENHA_BACKUP } }).to_string();
    assert_eq!(pedir(&s, "PUT", "/api/credenciais/backup", &corpo).0, 200);
    let corpo = json!({ "valores": { "usuario": "usuario-exemplo" } }).to_string();
    assert_eq!(pedir(&s, "PUT", "/api/credenciais/sap", &corpo).0, 200);
    drop(s);
    let backups = raiz.join("local/backups");
    // segunda subida: o backup semanal roda na subida, junto com as gravações
    let mut s = ligar(&raiz, Some(t));
    let st = juntos(
        &s,
        &[
            ("sap", json!({ "mandante": "100" })),
            ("zeev", json!({ "usuario": "usuario-zeev" })),
        ],
    );
    assert!(st.iter().all(|s| *s == 200), "{st:?}");
    let nome = esperar_ate(|| {
        std::fs::read_dir(&backups).ok()?.flatten().find_map(|e| {
            let n = e.file_name().to_string_lossy().into_owned();
            (n.starts_with("cofre-") && n.ends_with(".json")).then_some(n)
        })
    });
    // o arquivo final abre com a senha do backup e traz o que já estava gravado
    let arquivo: Value = esperar_ate(|| {
        serde_json::from_str(&std::fs::read_to_string(backups.join(&nome)).ok()?).ok()
    });
    assert!(!arquivo.to_string().contains(SENHA_BACKUP));
    let (st, r) = pedir(
        &s,
        "POST",
        "/api/credenciais/importar",
        &json!({ "senha": SENHA_BACKUP, "arquivo": arquivo }).to_string(),
    );
    assert_eq!(st, 200, "{r}");
    assert_eq!(
        campo(&r, "sap", "usuario")["valor"],
        json!("usuario-exemplo")
    );
    // as gravações que correram junto com o backup ficaram
    assert_eq!(campo(&r, "sap", "mandante")["valor"], json!("100"));
    assert_eq!(campo(&r, "zeev", "usuario")["valor"], json!("usuario-zeev"));
    // a trilha tem o backup automático, sem autor, com o nome do arquivo
    let linhas = auditoria(&s);
    let auto = linhas
        .iter()
        .find(|l| l["acao"] == json!("cofre-backup-automatico"))
        .expect("sem a linha do backup automático");
    assert_eq!(auto["arquivo"], json!(nome));
    assert!(auto.get("por").is_none());
    let raiz = s.raiz.clone();
    let _pasta = s.pasta.take();
    drop(s);
    for n in 0..2 {
        let err = std::fs::read_to_string(raiz.join(format!("stderr-{n}.txt"))).unwrap();
        assert!(
            !err.contains(SENHA_BACKUP),
            "a senha do backup vazou no stderr"
        );
    }
    assert!(!texto_da_pasta(&raiz.join("logs")).contains(SENHA_BACKUP));
}

#[test]
fn trilha_da_auditoria_do_cofre() {
    let s = subir();
    let corpo =
        json!({ "valores": { "usuario": "usuario-exemplo", "senha": SENHA_FALSA } }).to_string();
    assert_eq!(pedir(&s, "PUT", "/api/credenciais/sap", &corpo).0, 200);
    assert_eq!(
        pedir(&s, "POST", "/api/credenciais/backup/testar", "{}").0,
        200
    );
    let (st, r) = pedir(
        &s,
        "POST",
        "/api/credenciais/exportar",
        &json!({ "senha": SENHA_BACKUP }).to_string(),
    );
    assert_eq!(st, 200);
    let corpo = json!({ "senha": SENHA_BACKUP, "arquivo": r["arquivo"] }).to_string();
    assert_eq!(
        pedir(&s, "POST", "/api/credenciais/importar", &corpo).0,
        200
    );
    assert_eq!(pedir(&s, "DELETE", "/api/credenciais/sap", "").0, 200);
    // erro não deixa a linha da ação (só a escrita)
    assert_eq!(pedir(&s, "DELETE", "/api/credenciais/naoexiste", "").0, 400);

    let linhas = auditoria(&s);
    let acoes: Vec<Value> = linhas
        .iter()
        .filter(|l| {
            let a = l["acao"].as_str().unwrap_or("");
            a.starts_with("credencial-") || a.starts_with("cofre-")
        })
        .map(|l| {
            let mut l = l.clone();
            l.as_object_mut().unwrap().shift_remove("quando");
            l
        })
        .collect();
    assert_eq!(
        acoes,
        vec![
            json!({ "acao": "credencial-apagada", "sistema": "sap", "por": "master@teste.com" }),
            json!({ "acao": "cofre-restaurado", "por": "master@teste.com" }),
            json!({ "acao": "cofre-backup", "por": "master@teste.com" }),
            json!({ "acao": "credencial-teste", "sistema": "backup", "ok": false, "por": "master@teste.com" }),
            json!({ "acao": "credencial-gravada", "sistema": "sap", "por": "master@teste.com" }),
        ]
    );
    // cada pedido de escrita também deixa a linha da escrita, com método e rota e nunca o corpo
    let escritas = linhas
        .iter()
        .filter(|l| {
            l["acao"] == json!("escrita")
                && l["rota"]
                    .as_str()
                    .is_some_and(|r| r.starts_with("/api/credenciais"))
        })
        .count();
    assert_eq!(escritas, 6);
    let tudo = Value::Array(linhas.clone()).to_string();
    assert!(!tudo.contains(SENHA_FALSA) && !tudo.contains(SENHA_BACKUP));
}
