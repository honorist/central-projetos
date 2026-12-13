//! Sistema de demandas (o bloco de demandas de server/rotas/integracoes.mjs e server/demandas-nuvem.mjs) contra o
//! binário de verdade, na nuvem (`CENTRAL_PONTE_NUVEM=1`): todo erro 400, sessão, criar, detalhe e editar pela ponte
//! (com o teste no papel do PC), o "melhorar" validado antes do Claude (que aqui não existe) e os vínculos. Nada chega
//! ao sistema de demandas, à Cloudflare nem a uma IA.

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
const TOKEN_1: &str = "eyJ1IjoidXN1YXJpby10ZXN0ZS0xIiwidiI6MCwiZXhwIjo0MTAyNDQ0ODAwMDAwfQ.3WvLjkZ-_-31FHMB3LbB0W6A4sgcJSJxE02cc4YN-lY";
// { u: "usuario-teste-2", v: 0, exp: 4102444800000, c: false }
const TOKEN_2: &str = "eyJ1IjoidXN1YXJpby10ZXN0ZS0yIiwidiI6MCwiZXhwIjo0MTAyNDQ0ODAwMDAwLCJjIjpmYWxzZX0.-smg9ErQShdeuPYoCxbXWskJW6UdfWs5lRmemak2GQ8";
/// Chave da ponte inventada; no disco vai só o sha256 dela, sem tópico (sem campainha).
const CHAVE_PC: &str = "chave-inventada-do-pc-de-teste-0123456789ab";

const SEM_CHAVE: &str =
    "A ponte com o PC não está configurada: o sistema de demandas só abre na Central do PC do trabalho";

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
        .env("CENTRAL_AJUDANTE_DIR", manifesto().join("ajudante"))
        .env("CENTRAL_PROJETOS_DIR", nao.join("projetos"))
        .env("CENTRAL_CRONOGRAMAS", nao.join("cronogramas"))
        .env("CENTRAL_COFRE", nao.join("cofre.json"))
        .env(
            "CENTRAL_COFRE_COMPARTILHADO",
            nao.join("compartilhados.json"),
        )
        .env("CENTRAL_DIR_CLAUDE", nao.join("dir-claude"))
        // o "melhorar" pede ao Claude, que aqui não existe (e o Groq fica sem chave): nunca uma IA real
        .env_remove("GROQ_API_KEY")
        .env_remove("GROQ_MODEL")
        .env("CLAUDE_EXE", nao.join("claude"))
        .env_remove("DEMANDAS_MCP_DIR")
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

fn usuario(id: &str, email: &str, papel: &str, pode: bool) -> String {
    format!(
        r#"{{"id":"{id}","email":"{email}","nome":"Pessoa {papel}","papel":"{papel}","ativo":true,"trocarSenha":false,"podeComprarZeev":{pode},"criadoEm":"2026-01-01T00:00:00.000Z","sal":"{SAL_NODE}","hash":"{HASH_NODE}","senhaDesde":"2026-01-01T00:00:00.000Z","sessaoVersao":0}}"#
    )
}

fn sha256_hex(t: &str) -> String {
    use sha2::Digest;
    sha2::Sha256::digest(t.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// A configuração de exemplo sem firebase nem IA, com as pastas dos MCPs inventadas.
fn configuracao(raiz: &Path) -> String {
    let mut c: Value = serde_json::from_str(
        &std::fs::read_to_string(manifesto().join("../config/central.exemplo.json")).unwrap(),
    )
    .unwrap();
    let m = c.as_object_mut().unwrap();
    for k in ["firebase", "groq", "ia"] {
        m.remove(k);
    }
    let mcps: serde_json::Map<String, Value> = m["mcps"]
        .as_object()
        .unwrap()
        .keys()
        .map(|k| {
            let p = if k == "zeev" {
                raiz.join("mcp-zeev")
            } else {
                raiz.join("inexistente/mcps").join(k)
            };
            (k.clone(), json!(p))
        })
        .collect();
    m.insert("mcps".into(), Value::Object(mcps));
    m.insert("ponte".into(), json!({ "ntfy": "http://127.0.0.1:9" }));
    c.to_string()
}

/// `usuarios`: o usuario-teste-1 e o usuario-teste-2, com papel e a marca de compra. `com_chave`: a chave da ponte
/// já gerada.
fn subir(usuarios: [(&str, bool); 2], com_chave: bool) -> Servidor {
    let t = tempfile::tempdir().unwrap();
    let raiz = t.path().to_path_buf();
    gravar(raiz.join("dist/index.html"), "<html>front</html>");
    gravar(raiz.join("central.json"), &configuracao(&raiz));
    gravar(
        raiz.join("dados/acesso/usuarios.json"),
        &format!(
            r#"{{"usuarios":[{},{}]}}"#,
            usuario(
                "usuario-teste-1",
                "pessoa1@teste.com",
                usuarios[0].0,
                usuarios[0].1
            ),
            usuario(
                "usuario-teste-2",
                "pessoa2@teste.com",
                usuarios[1].0,
                usuarios[1].1
            )
        ),
    );
    gravar(raiz.join("local/segredo-sessao"), &format!("{SEGREDO}\n"));
    if com_chave {
        gravar(
            raiz.join("local/ponte-chave.json"),
            &format!(r#"{{"hash":"{}"}}"#, sha256_hex(CHAVE_PC)),
        );
    }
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

/// Pedido com uma linha de cabeçalho extra (o cookie ou a chave). Devolve status e corpo.
fn pedir(s: &Servidor, extra: &str, metodo: &str, caminho: &str, corpo: &str) -> (u16, Value) {
    pedir_em(s.porta, extra, metodo, caminho, corpo)
}

fn pedir_em(porta: u16, extra: &str, metodo: &str, caminho: &str, corpo: &str) -> (u16, Value) {
    let mut c = TcpStream::connect(("127.0.0.1", porta)).expect("conectar");
    c.set_read_timeout(Some(Duration::from_secs(120))).unwrap();
    let req = format!(
        "{metodo} {caminho} HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nConnection: close\r\n\
         Content-Type: application/json\r\nX-Central: 1\r\n{extra}Content-Length: {}\r\n\r\n{corpo}",
        porta,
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

fn um(s: &Servidor, metodo: &str, caminho: &str, corpo: &str) -> (u16, Value) {
    pedir(
        s,
        &format!("Cookie: central_sessao={TOKEN_1}\r\n"),
        metodo,
        caminho,
        corpo,
    )
}

fn dois(s: &Servidor, metodo: &str, caminho: &str, corpo: &str) -> (u16, Value) {
    pedir(
        s,
        &format!("Cookie: central_sessao={TOKEN_2}\r\n"),
        metodo,
        caminho,
        corpo,
    )
}

/// O PC: só a chave da ponte.
fn pc(porta: u16, metodo: &str, caminho: &str, corpo: &str) -> (u16, Value) {
    pedir_em(
        porta,
        &format!("Authorization: Bearer {CHAVE_PC}\r\n"),
        metodo,
        caminho,
        corpo,
    )
}

/// As linhas da auditoria (todas as do mês).
fn auditoria(s: &Servidor) -> Vec<Value> {
    let mut out = Vec::new();
    let Ok(l) = std::fs::read_dir(s.raiz.join("dados/auditoria")) else {
        return out;
    };
    for e in l {
        let texto = std::fs::read_to_string(e.unwrap().path()).unwrap();
        out.extend(
            texto
                .lines()
                .map(|l| serde_json::from_str::<Value>(l).unwrap()),
        );
    }
    out
}

/// O teste no papel do PC: pega o próximo pedido, devolve `resposta` e manda o pedido pelo canal.
fn pc_responde(
    porta: u16,
    resposta: Value,
) -> (std::thread::JoinHandle<()>, mpsc::Receiver<Value>) {
    let (tx, rx) = mpsc::channel();
    let laco = std::thread::spawn(move || {
        for _ in 0..600 {
            let (st, v) = pc(porta, "GET", "/api/ponte/pedido", "");
            assert_eq!(st, 200, "{v}");
            if !v["pedido"].is_null() {
                let p = v["pedido"].clone();
                let id = p["id"].as_str().unwrap().to_string();
                let (st, v) = pc(
                    porta,
                    "POST",
                    &format!("/api/ponte/pedido/{id}"),
                    &resposta.to_string(),
                );
                assert_eq!(st, 200, "{v}");
                tx.send(p).unwrap();
                return;
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        panic!("o pedido não chegou à fila");
    });
    (laco, rx)
}

fn sem_chave() -> (u16, Value) {
    (400, json!({ "erro": SEM_CHAVE }))
}

#[test]
fn demandas_sem_chave_400() {
    let s = subir([("master", false), ("leitor", false)], false);
    assert_eq!(um(&s, "GET", "/api/demandas/sessao", ""), sem_chave());
    // ler a sessão é GET: o leitor recebe o mesmo erro
    assert_eq!(dois(&s, "GET", "/api/demandas/sessao", ""), sem_chave());
    assert_eq!(
        um(
            &s,
            "POST",
            "/api/demandas/demandas",
            r#"{"titulo":"Demanda de teste"}"#
        ),
        sem_chave()
    );
    assert_eq!(
        um(&s, "GET", "/api/demandas/demandas/D-001", ""),
        sem_chave()
    );
    assert_eq!(
        um(
            &s,
            "PUT",
            "/api/demandas/demandas/D-001",
            r#"{"titulo":"x","confirmado":true}"#
        ),
        sem_chave()
    );
    // o JSON ruim também é 400 (a mensagem do V8)
    let (st, v) = um(&s, "POST", "/api/demandas/demandas", "{ruim");
    assert_eq!(st, 400, "{v}");
    assert!(
        v["erro"].as_str().is_some_and(|e| e.contains("JSON")),
        "{v}"
    );
    // entrar: audita e recusa (a janela só abre no PC do trabalho)
    assert_eq!(
        um(&s, "POST", "/api/demandas/entrar", ""),
        (
            400,
            json!({ "erro": "O login da Cloudflare abre uma janela no PC: use \"Entrar\" na Central do PC do trabalho" })
        )
    );
    let l: Vec<Value> = auditoria(&s)
        .into_iter()
        .filter(|l| l["acao"] == "demandas-entrar")
        .collect();
    assert_eq!(l.len(), 1);
    let chaves: Vec<&str> = l[0]
        .as_object()
        .unwrap()
        .keys()
        .map(String::as_str)
        .collect();
    assert_eq!(chaves, ["quando", "acao", "por"]);
    // nada foi auditado como criada ou editada
    assert!(auditoria(&s)
        .iter()
        .all(|l| !l["acao"].as_str().unwrap().starts_with("demandas-demanda")));
}

#[test]
fn sessao_vira_acao_demandas_sessao_com_carga_vazia() {
    let s = subir([("master", false), ("leitor", false)], true);
    let (laco, rx) = pc_responde(
        s.porta,
        json!({ "ok": true, "resultado": { "cloudflare": "ok", "sistema": "ok" } }),
    );
    let r = um(&s, "GET", "/api/demandas/sessao", "");
    laco.join().unwrap();
    let p = rx.recv().unwrap();
    assert_eq!(p["tarefa"], "demandas:sessao");
    assert_eq!(p["carga"], json!({}));
    assert_eq!(
        r,
        (
            200,
            json!({ "cloudflare": "ok", "sistema": "ok", "janelaAberta": false })
        )
    );
    // o erro do PC é 400 com a mensagem dele
    let (laco, _rx) = pc_responde(
        s.porta,
        json!({ "ok": false, "erro": "sessão caída no PC" }),
    );
    let r = um(&s, "GET", "/api/demandas/demandas/D-7", "");
    laco.join().unwrap();
    assert_eq!(r, (400, json!({ "erro": "sessão caída no PC" })));
}

#[test]
fn criar_e_editar_auditam_como_o_node() {
    let s = subir([("master", false), ("leitor", false)], true);
    let criada =
        json!({ "criada": true, "demanda": { "codigo": "D-9", "titulo": "Nova", "outro": 1 } });
    let (laco, rx) = pc_responde(s.porta, json!({ "ok": true, "resultado": criada }));
    let r = um(&s, "POST", "/api/demandas/demandas", "null");
    laco.join().unwrap();
    let p = rx.recv().unwrap();
    assert_eq!(
        (p["tarefa"].clone(), p["carga"].clone()),
        (json!("demandas:criar"), json!({}))
    );
    assert_eq!(r, (200, criada));
    let editada =
        json!({ "editada": true, "mudancas": [{ "campo": "titulo" }, { "campo": "descricao" }] });
    let (laco, rx) = pc_responde(s.porta, json!({ "ok": true, "resultado": editada }));
    let r = um(
        &s,
        "PUT",
        "/api/demandas/demandas/D-9",
        r#"{"titulo":"Outro","codigo":"X"}"#,
    );
    laco.join().unwrap();
    let p = rx.recv().unwrap();
    assert_eq!(p["tarefa"], "demandas:editar");
    assert_eq!(p["carga"], json!({ "titulo": "Outro", "codigo": "D-9" }));
    assert_eq!(r, (200, editada));
    // prévia (sem editada): não audita
    let (laco, _rx) = pc_responde(
        s.porta,
        json!({ "ok": true, "resultado": { "editada": false } }),
    );
    assert_eq!(
        um(&s, "PUT", "/api/demandas/demandas/D-9", "{}"),
        (200, json!({ "editada": false }))
    );
    laco.join().unwrap();
    let l: Vec<Value> = auditoria(&s)
        .into_iter()
        .filter(|l| l["acao"].as_str().unwrap().starts_with("demandas-demanda"))
        .collect();
    assert_eq!(l.len(), 2, "{l:?}");
    assert_eq!(
        (
            l[0]["acao"].clone(),
            l[0]["codigo"].clone(),
            l[0]["titulo"].clone()
        ),
        (
            json!("demandas-demanda-criada"),
            json!("D-9"),
            json!("Nova")
        )
    );
    assert_eq!(
        (
            l[1]["acao"].clone(),
            l[1]["codigo"].clone(),
            l[1]["campos"].clone()
        ),
        (
            json!("demandas-demanda-editada"),
            json!("D-9"),
            json!(["titulo", "descricao"])
        )
    );
    assert!(l.iter().all(|x| x["por"] == "pessoa1@teste.com"));
}

#[test]
fn melhorar_sem_titulo_e_descricao_400() {
    let s = subir([("master", false), ("leitor", false)], false);
    let url = "/api/demandas/demandas/D-001/melhorar";
    let escreva = (
        400,
        json!({ "erro": "Escreva ao menos o título ou um rascunho da descrição." }),
    );
    assert_eq!(um(&s, "POST", url, "{}"), escreva);
    assert_eq!(
        um(&s, "POST", url, r#"{"titulo":"  ","descricao":" "}"#),
        escreva
    );
    assert_eq!(um(&s, "POST", url, "null"), escreva);
    // o melhorar roda aqui mesmo (não vai à ponte): sem Claude, o erro dele em 400
    let (st, v) = um(
        &s,
        "POST",
        url,
        r#"{"titulo":"Demanda de teste","descricao":"Rascunho."}"#,
    );
    assert_eq!(st, 400, "{v}");
    assert!(v["erro"].as_str().is_some_and(|e| !e.is_empty()), "{v}");
    assert_ne!(v["erro"], SEM_CHAVE);
    // o leitor não pede melhoria (POST)
    assert_eq!(
        dois(&s, "POST", url, r#"{"titulo":"x"}"#),
        (
            403,
            json!({ "erro": "Seu usuário é só de leitura", "soLeitura": true })
        )
    );
}

#[test]
fn vinculos_ordem_numerica_e_apagar() {
    let s = subir([("master", false), ("editor", false)], false);
    let url = "/api/demandas/vinculos";
    assert_eq!(um(&s, "GET", url, ""), (200, json!({})));
    let sem_id = (400, json!({ "erro": "Vínculo sem o id da demanda." }));
    assert_eq!(um(&s, "PUT", url, r#"{"projetoId":"p_exemplo1"}"#), sem_id);
    assert_eq!(
        um(&s, "PUT", url, r#"{"demandaId":"abc","projetoId":"p1"}"#),
        sem_id
    );
    assert_eq!(
        um(&s, "PUT", url, r#"{"demandaId":"1.5","projetoId":"p1"}"#),
        sem_id
    );
    let (st, v) = um(&s, "PUT", url, "{ruim");
    assert_eq!(st, 400, "{v}");
    let chaves = |v: &Value| -> Vec<String> { v.as_object().unwrap().keys().cloned().collect() };
    let (st, v) = um(
        &s,
        "PUT",
        url,
        r#"{"demandaId":"12","projetoId":"p_exemplo1"}"#,
    );
    assert_eq!((st, v), (200, json!({ "12": "p_exemplo1" })));
    // id numérico também vale; as chaves saem em ordem numérica, como o objeto do JS
    let (st, v) = um(
        &s,
        "PUT",
        url,
        r#"{"demandaId":7,"projetoId":"p_exemplo2"}"#,
    );
    assert_eq!(st, 200, "{v}");
    assert_eq!(chaves(&v), ["7", "12"]);
    assert_eq!(v, json!({ "7": "p_exemplo2", "12": "p_exemplo1" }));
    let disco = std::fs::read_to_string(s.raiz.join("dados/demandas-vinculos.json")).unwrap();
    assert_eq!(
        disco,
        "{\n  \"7\": \"p_exemplo2\",\n  \"12\": \"p_exemplo1\"\n}\n"
    );
    // projeto vazio desfaz; o editor também vincula
    let (st, v) = um(&s, "PUT", url, r#"{"demandaId":"7","projetoId":""}"#);
    assert_eq!((st, v), (200, json!({ "12": "p_exemplo1" })));
    let (st, v) = dois(
        &s,
        "PUT",
        url,
        r#"{"demandaId":"3","projetoId":"p_exemplo3"}"#,
    );
    assert_eq!(st, 200, "{v}");
    assert_eq!(chaves(&v), ["3", "12"]);
    let (st, v) = um(&s, "GET", url, "");
    assert_eq!(st, 200);
    assert_eq!(chaves(&v), ["3", "12"]);
    // arquivo escrito à mão fora de ordem: o GET devolve como o JSON.parse do JS
    gravar(
        s.raiz.join("dados/demandas-vinculos.json"),
        r#"{"x":"a","40":"b","5":"c"}"#,
    );
    let (_, v) = um(&s, "GET", url, "");
    assert_eq!(chaves(&v), ["5", "40", "x"]);
}
