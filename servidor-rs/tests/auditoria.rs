//! Auditoria (server/auditoria.mjs) contra o binário de verdade: o formato da linha e do arquivo do mês, a lista do
//! mais novo ao mais velho, a linha `escrita` do portão (quem tem login, nunca o leitor barrado nem o anônimo),
//! gravações simultâneas, a pasta que não grava e o 400 do download do GreenDocs sem `feitos`.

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
const TOKEN_EDITOR: &str = "eyJ1IjoidXN1YXJpby10ZXN0ZS0xIiwidiI6MCwiZXhwIjo0MTAyNDQ0ODAwMDAwfQ.3WvLjkZ-_-31FHMB3LbB0W6A4sgcJSJxE02cc4YN-lY";
// { u: "usuario-teste-2", v: 0, exp: 4102444800000, c: false }
const TOKEN_LEITOR: &str = "eyJ1IjoidXN1YXJpby10ZXN0ZS0yIiwidiI6MCwiZXhwIjo0MTAyNDQ0ODAwMDAwLCJjIjpmYWxzZX0.-smg9ErQShdeuPYoCxbXWskJW6UdfWs5lRmemak2GQ8";
/// Chave da ponte inventada (43 caracteres base64url); no disco vai só o sha256 dela, sem tópico (sem campainha).
const CHAVE_PC: &str = "chave-inventada-do-pc-de-teste-0123456789ab";
const EDITOR: &str = "editor@teste.com";

struct Servidor {
    filho: Child,
    porta: u16,
    raiz: PathBuf,
    _pasta: tempfile::TempDir,
}

impl Servidor {
    fn auditoria(&self) -> PathBuf {
        self.raiz.join("dados/auditoria")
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
        .env("CENTRAL_CONFIG", raiz.join("central.json"))
        .env("CENTRAL_PONTE_NUVEM", "1")
        .env("CENTRAL_PROJETOS_DIR", nao.join("projetos"))
        .env("CENTRAL_AJUDANTE_DIR", nao.join("ajudante"))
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

fn usuario(id: &str, email: &str, papel: &str) -> String {
    format!(
        r#"{{"id":"{id}","email":"{email}","nome":"Pessoa {papel}","papel":"{papel}","ativo":true,"trocarSenha":false,"criadoEm":"2026-01-01T00:00:00.000Z","sal":"{SAL_NODE}","hash":"{HASH_NODE}","senhaDesde":"2026-01-01T00:00:00.000Z","sessaoVersao":0}}"#
    )
}

fn sha256_hex(t: &str) -> String {
    use sha2::Digest;
    sha2::Sha256::digest(t.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// Editor (usuario-teste-1) e leitor (usuario-teste-2), o projeto p_teste1 com pasta e a chave da ponte.
/// `preparar` mexe na pasta dos dados antes da subida.
fn subir(preparar: impl FnOnce(&Path)) -> Servidor {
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
            usuario("usuario-teste-1", EDITOR, "editor"),
            usuario("usuario-teste-2", "leitor@teste.com", "leitor")
        ),
    );
    gravar(
        raiz.join("dados/projetos/p_teste1.json"),
        r#"{"id":"p_teste1","nome":"Projeto Teste","pasta":"0001 - Projeto Teste","criadoEm":"2026-01-01T00:00:00.000Z","atualizadoEm":"2026-01-02T00:00:00.000Z"}"#,
    );
    gravar(raiz.join("local/segredo-sessao"), &format!("{SEGREDO}\n"));
    gravar(
        raiz.join("local/ponte-chave.json"),
        &format!(r#"{{"hash":"{}"}}"#, sha256_hex(CHAVE_PC)),
    );
    let st = comando(&raiz)
        .arg("importar")
        .arg(raiz.join("dados"))
        .status()
        .expect("rodar o importar");
    assert!(st.success(), "importar saiu com {st}");
    preparar(&raiz.join("dados"));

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

/// Pedido com uma linha de cabeçalho extra (o cookie, a chave ou nada). Devolve status e corpo.
fn pedir(s: &Servidor, extra: &str, metodo: &str, caminho: &str, corpo: &str) -> (u16, Value) {
    let mut c = TcpStream::connect(("127.0.0.1", s.porta)).expect("conectar");
    c.set_read_timeout(Some(Duration::from_secs(30))).unwrap();
    let req = format!(
        "{metodo} {caminho} HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nConnection: close\r\n\
         Content-Type: application/json\r\nX-Central: 1\r\n{extra}Content-Length: {}\r\n\r\n{corpo}",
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
    let valor = if corpo.is_empty() {
        Value::Null
    } else {
        serde_json::from_str(corpo).unwrap_or(Value::String(corpo.to_string()))
    };
    (status, valor)
}

fn editor(s: &Servidor, metodo: &str, caminho: &str, corpo: &str) -> (u16, Value) {
    let extra = format!("Cookie: central_sessao={TOKEN_EDITOR}\r\n");
    pedir(s, &extra, metodo, caminho, corpo)
}

fn leitor(s: &Servidor, metodo: &str, caminho: &str, corpo: &str) -> (u16, Value) {
    let extra = format!("Cookie: central_sessao={TOKEN_LEITOR}\r\n");
    pedir(s, &extra, metodo, caminho, corpo)
}

fn pc(s: &Servidor, metodo: &str, caminho: &str, corpo: &str) -> (u16, Value) {
    let extra = format!("Authorization: Bearer {CHAVE_PC}\r\n");
    pedir(s, &extra, metodo, caminho, corpo)
}

fn lista(s: &Servidor) -> Vec<Value> {
    let (st, v) = editor(s, "GET", "/api/auditoria", "");
    assert_eq!(st, 200, "{v}");
    v.as_array().expect("lista").clone()
}

/// As linhas cruas de todos os arquivos da pasta da auditoria.
fn linhas_do_disco(s: &Servidor) -> Vec<String> {
    let mut out = Vec::new();
    let Ok(l) = std::fs::read_dir(s.auditoria()) else {
        return out;
    };
    for e in l {
        let texto = std::fs::read_to_string(e.unwrap().path()).unwrap();
        out.extend(texto.lines().map(str::to_string));
    }
    out
}

fn gravar_mes(dados: &Path, mes: &str, linhas: &[String]) {
    let mut t = linhas.join("\n");
    t.push('\n');
    gravar(dados.join(format!("auditoria/{mes}.jsonl")), &t);
}

/// PUT de quem não é master na lista de usuários: 403, mas passou pelo portão (gera `escrita`).
const PUT_BARRADO: &str = "/api/acesso/usuarios/usuario-teste-2";

#[test]
fn linha_no_formato_do_node() {
    let s = subir(|_| {});
    let antes = chrono::Utc::now().format("%Y-%m").to_string();
    let (st, _) = editor(&s, "PUT", PUT_BARRADO, r#"{"nome":"x"}"#);
    assert_eq!(st, 403);
    let depois = chrono::Utc::now().format("%Y-%m").to_string();
    let nomes: Vec<String> = std::fs::read_dir(s.auditoria())
        .unwrap()
        .map(|e| e.unwrap().file_name().into_string().unwrap())
        .collect();
    assert_eq!(nomes.len(), 1, "{nomes:?}");
    let mes = nomes[0].strip_suffix(".jsonl").expect("arquivo .jsonl");
    assert!(mes == antes || mes == depois, "{mes}");
    let linhas = linhas_do_disco(&s);
    assert_eq!(linhas.len(), 1, "{linhas:?}");
    let v: Value = serde_json::from_str(&linhas[0]).unwrap();
    let chaves: Vec<&str> = v.as_object().unwrap().keys().map(String::as_str).collect();
    assert_eq!(chaves, ["quando", "acao", "metodo", "rota", "por"]);
    let quando = v["quando"].as_str().unwrap();
    assert!(
        chrono::DateTime::parse_from_rfc3339(quando).is_ok() && quando.ends_with('Z'),
        "{quando}"
    );
    assert_eq!(quando.len(), "2026-12-12T00:00:00.000Z".len(), "{quando}");
    assert_eq!(&quando[..7], mes);
    assert_eq!(
        linhas[0],
        format!(
            r#"{{"quando":"{quando}","acao":"escrita","metodo":"PUT","rota":"{PUT_BARRADO}","por":"{EDITOR}"}}"#
        )
    );
}

#[test]
fn listar_do_mais_novo_ao_mais_velho_entre_meses() {
    let s = subir(|d| {
        gravar_mes(
            d,
            "2026-01",
            &[r#"{"acao":"a1"}"#.into(), r#"{"acao":"a2"}"#.into()],
        );
        gravar_mes(
            d,
            "2026-02",
            &[r#"{"acao":"b1"}"#.into(), r#"{"acao":"b2"}"#.into()],
        );
        gravar(d.join("auditoria/outro.txt"), "{\"acao\":\"fora\"}\n");
    });
    let acoes: Vec<Value> = lista(&s).iter().map(|v| v["acao"].clone()).collect();
    assert_eq!(acoes, [json!("b2"), json!("b1"), json!("a2"), json!("a1")]);
}

#[test]
fn linha_quebrada_pulada() {
    let s = subir(|d| {
        gravar_mes(
            d,
            "2026-03",
            &[
                r#"{"acao":"a"}"#.into(),
                r#"{"acao":"quebr"#.into(),
                String::new(),
                r#"{"acao":"b"}"#.into(),
            ],
        );
    });
    assert_eq!(lista(&s), [json!({ "acao": "b" }), json!({ "acao": "a" })]);
}

#[test]
fn listar_para_em_200() {
    let s = subir(|d| {
        let linhas: Vec<String> = (1..=250).map(|i| format!(r#"{{"n":{i}}}"#)).collect();
        gravar_mes(d, "2026-04", &linhas);
        gravar_mes(d, "2026-03", &[r#"{"n":0}"#.into()]);
    });
    let l = lista(&s);
    assert_eq!(l.len(), 200);
    assert_eq!(l[0], json!({ "n": 250 }));
    assert_eq!(l[199], json!({ "n": 51 }));
}

#[test]
fn escrita_de_quem_tem_login() {
    let s = subir(|_| {});
    let (st, v) = editor(&s, "PUT", PUT_BARRADO, r#"{"nome":"segredo-do-corpo"}"#);
    assert_eq!(
        (st, v),
        (403, json!({ "erro": "Só o master gerencia os usuários" }))
    );
    let l = lista(&s);
    assert_eq!(l.len(), 1, "{l:?}");
    assert_eq!(l[0]["acao"], "escrita");
    assert_eq!(l[0]["metodo"], "PUT");
    assert_eq!(l[0]["rota"], PUT_BARRADO);
    assert_eq!(l[0]["por"], EDITOR);
    // método e rota, nunca o corpo
    assert!(!json!(l).to_string().contains("segredo-do-corpo"));
}

#[test]
fn leitor_barrado_e_anonimo_sem_escrita() {
    let s = subir(|_| {});
    let (st, v) = leitor(&s, "POST", "/api/tarefas", r#"{"dados":{}}"#);
    assert_eq!(st, 403, "{v}");
    assert_eq!(v["soLeitura"], true);
    let (st, _) = pedir(&s, "", "POST", "/api/tarefas", r#"{"dados":{}}"#);
    assert_eq!(st, 401);
    // rota pública (sem usuário): nada
    let (st, _) = pedir(&s, "", "POST", "/api/acesso/sair", "");
    assert_eq!(st, 204);
    // GET de quem tem login: nada
    let (st, _) = leitor(&s, "GET", "/api/tarefas", "");
    assert_eq!(st, 200);
    assert!(linhas_do_disco(&s).is_empty(), "{:?}", linhas_do_disco(&s));
    assert_eq!(lista(&s), Vec::<Value>::new());
}

#[test]
fn cem_registros_simultaneos_linhas_inteiras() {
    let s = std::sync::Arc::new(subir(|_| {}));
    let fios: Vec<_> = (0..100)
        .map(|i| {
            let s = s.clone();
            std::thread::spawn(move || {
                let rota = format!("{PUT_BARRADO}-{i}-{}", "x".repeat(2000));
                editor(&s, "PUT", &rota, "{}").0
            })
        })
        .collect();
    for f in fios {
        assert_eq!(f.join().unwrap(), 403);
    }
    let linhas = linhas_do_disco(&s);
    assert_eq!(linhas.len(), 100);
    let mut rotas: Vec<String> = linhas
        .iter()
        .map(|l| {
            let v: Value = serde_json::from_str(l).unwrap_or_else(|e| panic!("{e}: {l}"));
            assert_eq!(v["acao"], "escrita");
            v["rota"].as_str().unwrap().to_string()
        })
        .collect();
    rotas.sort();
    rotas.dedup();
    assert_eq!(rotas.len(), 100);
}

#[test]
fn pasta_que_nao_grava_so_loga() {
    // `auditoria` é um arquivo: nem a pasta nem a linha podem ser criadas
    let s = subir(|d| gravar(d.join("auditoria"), "não é pasta"));
    let (st, v) = editor(&s, "PUT", "/api/divisoes", r#"{"lista":["Uma","Outra"]}"#);
    assert_eq!((st, v), (200, json!({ "lista": ["Uma", "Outra"] })));
    assert_eq!(lista(&s), Vec::<Value>::new());
    let mut avisos = Vec::new();
    for e in std::fs::read_dir(s.raiz.join("logs")).unwrap() {
        for l in std::fs::read_to_string(e.unwrap().path()).unwrap().lines() {
            let v: Value = serde_json::from_str(l).unwrap();
            if v["origem"] == "auditoria" {
                assert_eq!(v["nivel"], "aviso");
                avisos.push(v["msg"].as_str().unwrap().to_string());
            }
        }
    }
    assert!(
        avisos
            .iter()
            .any(|m| m.starts_with("não registrou escrita: ")),
        "{avisos:?}"
    );
    assert!(
        avisos
            .iter()
            .any(|m| m.starts_with("não registrou divisoes: ")),
        "{avisos:?}"
    );
}

/// A tela pede o download, o PC falso pega o pedido e devolve `resultado`; volta o que a tela recebeu.
fn baixar_com(s: &std::sync::Arc<Servidor>, resultado: Value) -> (u16, Value) {
    let s2 = s.clone();
    let tela = std::thread::spawn(move || {
        editor(
            &s2,
            "POST",
            "/api/projetos/p_teste1/greendocs-desenhos",
            r#"{"docIds":[1,2,3]}"#,
        )
    });
    let mut pedido = Value::Null;
    for _ in 0..100 {
        let (st, v) = pc(s, "GET", "/api/ponte/pedido", "");
        assert_eq!(st, 200, "{v}");
        if !v["pedido"].is_null() {
            pedido = v["pedido"].clone();
            break;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    assert_eq!(pedido["tarefa"], "greendocs:baixar", "{pedido}");
    let id = pedido["id"].as_str().unwrap();
    let fim = json!({ "ok": true, "resultado": resultado }).to_string();
    let (st, _) = pc(s, "POST", &format!("/api/ponte/pedido/{id}"), &fim);
    assert_eq!(st, 200);
    tela.join().unwrap()
}

#[test]
fn download_sem_feitos_400() {
    let s = std::sync::Arc::new(subir(|_| {}));
    assert_eq!(
        baixar_com(&s, json!({})),
        (
            400,
            json!({ "erro": "Cannot read properties of undefined (reading 'length')" })
        )
    );
    assert!(!lista(&s)
        .iter()
        .any(|v| v["acao"] == "greendocs-desenhos-pasta"));
    let r = json!({ "feitos": ["a.pdf", "b.pdf"], "falhas": ["c.pdf"], "pasta": "0001 - Projeto Teste" });
    assert_eq!(baixar_com(&s, r.clone()), (200, r));
    let l = lista(&s);
    let linha = l
        .iter()
        .find(|v| v["acao"] == "greendocs-desenhos-pasta")
        .expect("linha do download");
    let mut sem_quando = linha.clone();
    sem_quando.as_object_mut().unwrap().remove("quando");
    assert_eq!(
        sem_quando,
        json!({ "acao": "greendocs-desenhos-pasta", "projeto": "p_teste1", "baixados": 2, "falhas": 1, "por": EDITOR })
    );
}
