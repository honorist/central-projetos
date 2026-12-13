//! Notas com IA contra o binário de verdade (server/rotas/reports-apps.mjs e server/atas.mjs), com um ajudante
//! `notas-ia` falso em `CENTRAL_AJUDANTE_DIR`: o que o Rust manda ao ajudante, o que faz com a resposta, a gravação
//! da etiquetagem com a versão lida e as recusas. A IA e o Outlook de verdade não entram aqui.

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

const CONFLITO: &str = "O registro foi alterado em outro lugar (outro PC ou outra aba).";
const VERSAO_A: &str = "2026-01-02T00:00:00.000Z";

struct Servidor {
    filho: Child,
    porta: u16,
    raiz: PathBuf,
    _pasta: tempfile::TempDir,
}

impl Servidor {
    fn ajudante(&self, rel: &str) -> PathBuf {
        self.raiz.join("ajudante").join(rel)
    }

    /// Os pedidos que o ajudante falso recebeu, um por chamada.
    fn chamadas(&self) -> Vec<Value> {
        std::fs::read_to_string(self.ajudante("chamadas.jsonl"))
            .unwrap_or_default()
            .lines()
            .map(|l| serde_json::from_str(l).unwrap())
            .collect()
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
        .env("CENTRAL_AJUDANTE_DIR", raiz.join("ajudante"))
        .env("GD_MCP_DIR", nao.join("greendocs"))
        .env("HOME", nao.join("perfil"))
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

/// O ajudante falso: registra o pedido em `chamadas.jsonl` e depois roda `corpo` (JS, com `p` e `fs`).
fn ajudante_falso(corpo: &str) -> String {
    format!(
        r#"import fs from "node:fs"
import {{ atender }} from "./comum.mjs"
await atender(async p => {{
  fs.appendFileSync(new URL("./chamadas.jsonl", import.meta.url), JSON.stringify(p) + "\n")
  {corpo}
}})
"#
    )
}

/// Sobe o servidor com as notas n_a (tags x e y), n_b (sem tags) e n_c, um projeto e duas pessoas; `falso` é o
/// corpo do ajudante falso (None: sem ajudante nenhum).
fn subir(falso: Option<&str>) -> Servidor {
    let t = tempfile::tempdir().unwrap();
    let raiz = t.path().to_path_buf();
    gravar(raiz.join("dist/index.html"), "<html>front</html>");
    gravar(
        raiz.join("central.json"),
        r#"{"empresa":{"sigla":"EMPX","divisoes":["Engenharia"],"pastaProjetos":"projetos"},"ponte":{"ntfy":"http://127.0.0.1:9"}}"#,
    );
    gravar(
        raiz.join("dados/acesso/usuarios.json"),
        &format!(
            r#"{{"usuarios":[{{"id":"usuario-teste-1","email":"pessoa@teste.com","nome":"Pessoa editor","papel":"editor","ativo":true,"trocarSenha":false,"criadoEm":"2026-01-01T00:00:00.000Z","sal":"{SAL_NODE}","hash":"{HASH_NODE}","senhaDesde":"2026-01-01T00:00:00.000Z","sessaoVersao":0}}]}}"#
        ),
    );
    let reg = |col: &str, id: &str, extra: &str| {
        gravar(
            raiz.join(format!("dados/{col}/{id}.json")),
            &format!(
                r#"{{"id":"{id}"{extra},"criadoEm":"2026-01-01T00:00:00.000Z","atualizadoEm":"{VERSAO_A}"}}"#
            ),
        )
    };
    reg("projetos", "p_teste1", r#","nome":"Projeto Teste""#);
    reg("pessoas", "pe_a", r#","nome":"Pessoa Um""#);
    reg("pessoas", "pe_b", r#","nome":"""#);
    let nota = |id: &str, tags: &str| {
        reg(
            "notas",
            id,
            &format!(r#","titulo":"Reunião {id}","texto":"Texto {id}"{tags}"#),
        )
    };
    nota("n_a", r#","tags":["x","y"]"#);
    nota("n_b", "");
    nota("n_c", r#","tags":[]"#);
    gravar(raiz.join("local/segredo-sessao"), &format!("{SEGREDO}\n"));
    if let Some(corpo) = falso {
        let comum = std::fs::read_to_string(
            Path::new(env!("CARGO_MANIFEST_DIR")).join("ajudante/comum.mjs"),
        )
        .unwrap();
        gravar(raiz.join("ajudante/comum.mjs"), &comum);
        gravar(raiz.join("ajudante/notas-ia.mjs"), &ajudante_falso(corpo));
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

fn pedir(s: &Servidor, metodo: &str, caminho: &str, corpo: &str) -> (u16, Value) {
    let mut c = TcpStream::connect(("127.0.0.1", s.porta)).expect("conectar");
    c.set_read_timeout(Some(Duration::from_secs(30))).unwrap();
    let req = format!(
        "{metodo} {caminho} HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nConnection: close\r\n\
         Content-Type: application/json\r\nX-Central: 1\r\nCookie: central_sessao={TOKEN_EDITOR}\r\n\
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
    let valor = if corpo.is_empty() {
        Value::Null
    } else {
        serde_json::from_str(corpo).unwrap_or_else(|_| Value::String(corpo.into()))
    };
    (status, valor)
}

fn erro(m: &str) -> Value {
    json!({ "erro": m })
}

#[test]
fn organizar_manda_o_contexto_e_devolve_a_resposta() {
    let s = subir(Some(
        r#"return { decisoes: ["d1"], combinados: [], riscos: ["r1"] }"#,
    ));
    let (st, r) = pedir(
        &s,
        "POST",
        "/api/notas/organizar",
        r#"{"texto":"o que aconteceu","projetoId":"p_teste1","data":"2026-05-06"}"#,
    );
    assert_eq!(
        (st, r),
        (
            200,
            json!({ "decisoes": ["d1"], "combinados": [], "riscos": ["r1"] })
        )
    );
    let c = s.chamadas();
    assert_eq!(c.len(), 1);
    assert_eq!(c[0]["acao"], "organizar");
    assert_eq!(c[0]["texto"], "o que aconteceu");
    assert_eq!(c[0]["data"], "2026-05-06");
    assert_eq!(c[0]["projeto"], "Projeto Teste");
    // a pessoa sem nome não entra
    assert_eq!(c[0]["pessoas"], json!(["Pessoa Um"]));
    assert!(c[0]["dados"].as_str().unwrap().ends_with("dados"));

    // data fora do formato ou projeto que não existe: vale hoje e projeto nulo
    let (st, _) = pedir(
        &s,
        "POST",
        "/api/notas/organizar",
        r#"{"texto":"outro","projetoId":"ID RUIM","data":"6/5/2026"}"#,
    );
    assert_eq!(st, 200);
    let c = s.chamadas();
    let hoje = c[1]["data"].as_str().unwrap();
    assert_eq!(hoje.len(), 10);
    assert!(hoje.starts_with("20"), "{hoje}");
    assert_eq!(c[1]["projeto"], Value::Null);
}

#[test]
fn organizar_com_erro_do_ajudante_e_502() {
    let s = subir(Some(r#"throw new Error("IA fora")"#));
    assert_eq!(
        pedir(&s, "POST", "/api/notas/organizar", r#"{"texto":"abc"}"#),
        (502, erro("IA fora"))
    );
}

#[test]
fn uso_da_ia_que_o_ajudante_conta_vai_para_o_ia_uso() {
    // organizar e etiquetar perguntam à IA: o uso que o ajudante contou (ajudante/uso-ia.mjs) é somado no
    // dados/integracoes/ia-uso/<PC>.json, também quando a IA falha; o rascunho não pergunta, não conta
    let s = subir(Some(
        r#"const { anexarUso } = await import("./comum.mjs")
  anexarUso(async () => ({ pc: "pc-teste", registro: { dia: "2026-12-12", pedidos: 1, tokens: 10, groq: null } }))
  if (p.acao === "organizar" && p.texto === "falha") throw new Error("Groq recusou: teste")
  if (p.acao === "organizar") return { decisoes: [], combinados: [], riscos: [] }
  if (p.acao === "rascunho") return { ok: true, para: [] }
  return { ...p.nota, tags: ["x"] }"#,
    ));
    let uso = || std::fs::read_to_string(s.raiz.join("dados/integracoes/ia-uso/pc-teste.json"));
    let (st, _) = pedir(&s, "POST", "/api/notas/organizar", r#"{"texto":"abc"}"#);
    assert_eq!(st, 200);
    assert_eq!(
        pedir(&s, "POST", "/api/notas/organizar", r#"{"texto":"falha"}"#),
        (502, erro("Groq recusou: teste"))
    );
    let (st, _) = pedir(&s, "POST", "/api/notas/n_b/etiquetar", "");
    assert_eq!(st, 200);
    assert_eq!(
        uso().unwrap(),
        "{\n \"dia\": \"2026-12-12\",\n \"pedidos\": 3,\n \"tokens\": 30,\n \"groq\": null\n}"
    );
    let (st, _) = pedir(&s, "POST", "/api/notas/n_b/rascunho", "");
    assert_eq!(st, 200);
    assert!(uso().unwrap().contains("\"pedidos\": 3,"));
}

#[test]
fn sem_ajudante_a_resposta_e_502_com_mensagem() {
    let s = subir(None);
    for (caminho, corpo) in [
        ("/api/notas/organizar", r#"{"texto":"abc"}"#),
        ("/api/notas/n_a/rascunho", "{}"),
        ("/api/notas/n_a/etiquetar", "{}"),
    ] {
        let (st, r) = pedir(&s, "POST", caminho, corpo);
        assert_eq!(st, 502, "{caminho}");
        assert!(
            r["erro"].as_str().is_some_and(|m| !m.is_empty()),
            "{caminho}: {r}"
        );
    }
}

#[test]
fn rascunho_devolve_os_convidados_e_recusa_nota_que_nao_existe() {
    let s = subir(Some(r#"return { ok: true, para: ["Pessoa Dois"] }"#));
    assert_eq!(
        pedir(&s, "POST", "/api/notas/n_a/rascunho", "{}"),
        (200, json!({ "ok": true, "para": ["Pessoa Dois"] }))
    );
    let c = s.chamadas();
    assert_eq!(c.len(), 1);
    assert_eq!(c[0]["acao"], "rascunho");
    assert_eq!(c[0]["nota"]["id"], "n_a");
    assert_eq!(c[0]["nota"]["titulo"], "Reunião n_a");

    // nota que não existe e id mal formado: nem chega ao ajudante
    assert_eq!(
        pedir(&s, "POST", "/api/notas/n_naoexiste/rascunho", "{}"),
        (502, erro("Nota não encontrada."))
    );
    assert_eq!(
        pedir(&s, "POST", "/api/notas/ID%20RUIM/rascunho", "{}"),
        (502, erro("Id inválido: ID RUIM"))
    );
    assert_eq!(s.chamadas().len(), 1, "o ajudante rodou sem nota");
}

#[test]
fn rascunho_com_erro_do_ajudante_e_502() {
    let s = subir(Some(r#"throw new Error("Outlook fora")"#));
    assert_eq!(
        pedir(&s, "POST", "/api/notas/n_a/rascunho", "{}"),
        (502, erro("Outlook fora"))
    );
}

const ETIQUETA: &str =
    r#"return { ...p.nota, tags: ["novo"], texto: p.nota.texto + "\n\nTags: #novo" }"#;

#[test]
fn etiquetar_grava_a_nota_com_a_versao_lida() {
    let s = subir(Some(ETIQUETA));
    let (st, r) = pedir(&s, "POST", "/api/notas/n_a/etiquetar", "{}");
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["tags"], json!(["novo"]));
    assert_eq!(r["titulo"], "Reunião n_a");
    assert_ne!(r["atualizadoEm"], VERSAO_A);
    // o que respondeu é o que ficou gravado
    assert_eq!(pedir(&s, "GET", "/api/notas/n_a", ""), (200, r));
    // o ajudante recebeu a nota e as tags de todas as notas (sem tags e com lista vazia)
    let c = s.chamadas();
    assert_eq!(c[0]["acao"], "etiquetar");
    assert_eq!(c[0]["nota"]["id"], "n_a");
    assert_eq!(c[0]["tagsDasNotas"], json!([["x", "y"], null, []]));
    // as outras notas não mudam
    assert_eq!(
        pedir(&s, "GET", "/api/notas/n_b", "").1["texto"],
        "Texto n_b"
    );
}

#[test]
fn etiquetar_nota_sem_tags_e_ajudante_com_erro() {
    let s = subir(Some(ETIQUETA));
    let (st, r) = pedir(&s, "POST", "/api/notas/n_b/etiquetar", "{}");
    assert_eq!((st, &r["tags"]), (200, &json!(["novo"])));
    assert_eq!(
        pedir(&s, "POST", "/api/notas/n_naoexiste/etiquetar", "{}"),
        (502, erro("Nota não encontrada."))
    );
    assert_eq!(s.chamadas().len(), 1);

    let f = subir(Some(r#"throw new Error("IA fora")"#));
    assert_eq!(
        pedir(&f, "POST", "/api/notas/n_a/etiquetar", "{}"),
        (502, erro("IA fora"))
    );
    assert_eq!(
        pedir(&f, "GET", "/api/notas/n_a", "").1["atualizadoEm"],
        VERSAO_A
    );
}

#[test]
fn etiquetar_com_edicao_no_meio_e_conflito_e_preserva_a_edicao() {
    // o ajudante espera o arquivo `libera`: dá tempo de editar a nota enquanto a "IA" pensa
    let s = subir(Some(&format!(
        r#"const libera = new URL("./libera", import.meta.url)
  while (!fs.existsSync(libera)) await new Promise(r => setTimeout(r, 50))
  {ETIQUETA}"#
    )));
    let (st, r) = std::thread::scope(|e| {
        let pedido = e.spawn(|| pedir(&s, "POST", "/api/notas/n_a/etiquetar", "{}"));
        for _ in 0..200 {
            if !s.chamadas().is_empty() {
                break;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        assert!(!s.chamadas().is_empty(), "o ajudante não foi chamado");
        let (st, _) = pedir(
            &s,
            "PUT",
            "/api/notas/n_a",
            r#"{"dados":{"id":"n_a","titulo":"Editada no meio","texto":"Texto novo","tags":["x","y"]},"forcar":true}"#,
        );
        assert_eq!(st, 200);
        std::fs::write(s.ajudante("libera"), "").unwrap();
        pedido.join().unwrap()
    });
    assert_eq!((st, r), (502, erro(CONFLITO)));
    let (_, nota) = pedir(&s, "GET", "/api/notas/n_a", "");
    assert_eq!(nota["titulo"], "Editada no meio");
    assert_eq!(nota["texto"], "Texto novo");
    assert_eq!(nota["tags"], json!(["x", "y"]));
}
