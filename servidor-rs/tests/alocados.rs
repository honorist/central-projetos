//! Portal dos Alocados contra o binário de verdade (o bloco dos Alocados em server/rotas/integracoes.mjs): opções e
//! leitura de uma OS, escrita de campos e de status. O portal é lido e escrito pelo ajudante alocados.mjs; aqui ele é
//! um falso (CENTRAL_AJUDANTE_DIR) que responde com as mensagens do server/alocados-portal.mjs, e nada sai da máquina.
//! Os casos sem portal configurado, com o ajudante de verdade, ficam no contrato (contrato/casos/alocados.test.mjs).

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

/// O ajudante dos Alocados falso: anota cada pedido em chamadas.jsonl e responde como o portal responderia (os
/// erros com as mensagens de server/alocados-portal.mjs).
const ALOCADOS_FALSO: &str = r#"import fs from "node:fs"
import { atender } from "./comum.mjs"
await atender(async p => {
  fs.appendFileSync(new URL("./chamadas.jsonl", import.meta.url), JSON.stringify(p) + "\n")
  if (p.acao === "opcoes") return { status: ["Aguardando"], disciplinas: [], projetistas: [] }
  if (p.acao === "ler") throw new Error("Portal dos Alocados respondeu 503: fora do ar")
  if (p.acao === "campos") {
    const c = p.campos ?? {}
    if (c.avanco === 150) throw new Error("Avanço deve ir de 0 a 100")
    if (c.previsao === "10/12/2026") throw new Error("Previsão (SLA): use AAAA-MM-DD")
    if (c.status === "Nada") throw new Error("Status inválido: Nada")
    if (c.avanco === 10) return { id: p.os, nome: "OS exemplo", mudancas: [{ campo: "avanco", de: 5, para: 10 }] }
    if (c.avanco === 5) return { id: p.os, nome: "OS exemplo", mudancas: [], semMudanca: true }
    throw new Error("Portal dos Alocados respondeu 500: falhou")
  }
  if (p.acao === "status") {
    if (p.status === "Concluído") return { id: p.os, nome: "OS exemplo", de: "Em Execução", para: "Concluído" }
    throw new Error(`Status inválido: ${p.status}`)
  }
  throw new Error(`ação desconhecida: ${p.acao}`)
})
"#;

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
    std::fs::create_dir_all(raiz.join("ajudante")).unwrap();
    std::fs::copy(
        manifesto().join("ajudante/comum.mjs"),
        raiz.join("ajudante/comum.mjs"),
    )
    .unwrap();
    gravar(raiz.join("ajudante/alocados.mjs"), ALOCADOS_FALSO);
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

/// Pedido como master; `corpo` vai como está (pode não ser JSON).
fn pedir(s: &Servidor, metodo: &str, caminho: &str, corpo: &str) -> (u16, Value) {
    let mut c = TcpStream::connect(("127.0.0.1", s.porta)).expect("conectar");
    c.set_read_timeout(Some(Duration::from_secs(60))).unwrap();
    let pedido = format!(
        "{metodo} {caminho} HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nConnection: close\r\n\
         Content-Type: application/json\r\nX-Central: 1\r\nCookie: central_sessao={TOKEN_MASTER}\r\n\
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
    (
        status,
        serde_json::from_str(corpo).unwrap_or(Value::String(corpo.into())),
    )
}

fn ler(s: &Servidor, rel: &str) -> String {
    std::fs::read_to_string(s.raiz.join(rel)).unwrap_or_default()
}

/// As linhas da auditoria com a ação dada (a pasta `dados/auditoria`, um .jsonl por mês).
fn auditoria(s: &Servidor, acao: &str) -> Vec<Value> {
    let mut linhas = Vec::new();
    if let Ok(d) = std::fs::read_dir(s.raiz.join("dados/auditoria")) {
        for e in d.flatten() {
            let texto = std::fs::read_to_string(e.path()).unwrap_or_default();
            for l in texto.lines() {
                if let Ok(v) = serde_json::from_str::<Value>(l) {
                    if v["acao"] == acao {
                        linhas.push(v);
                    }
                }
            }
        }
    }
    linhas
}

fn chamadas(s: &Servidor) -> Vec<Value> {
    ler(s, "ajudante/chamadas.jsonl")
        .lines()
        .map(|l| serde_json::from_str(l).unwrap())
        .collect()
}

#[test]
fn alocados_leitura_opcoes_200_e_os_502() {
    let s = subir();
    assert_eq!(
        pedir(&s, "GET", "/api/alocados/opcoes", ""),
        (
            200,
            json!({ "status": ["Aguardando"], "disciplinas": [], "projetistas": [] })
        )
    );
    assert_eq!(
        pedir(&s, "GET", "/api/alocados/12345", ""),
        (
            502,
            json!({ "erro": "Portal dos Alocados respondeu 503: fora do ar" })
        )
    );
    assert_eq!(
        chamadas(&s),
        [
            json!({ "acao": "opcoes" }),
            json!({ "acao": "ler", "os": "12345" })
        ]
    );
}

#[test]
fn alocados_validacao_400_e_resto_502() {
    let s = subir();
    let url = "/api/alocados/12345/campos";
    for (corpo, msg) in [
        (r#"{"avanco":150}"#, "Avanço deve ir de 0 a 100"),
        (
            r#"{"previsao":"10/12/2026"}"#,
            "Previsão (SLA): use AAAA-MM-DD",
        ),
        (r#"{"status":"Nada"}"#, "Status inválido: Nada"),
    ] {
        assert_eq!(
            pedir(&s, "POST", url, corpo),
            (400, json!({ "erro": msg })),
            "{corpo}"
        );
    }
    assert_eq!(
        pedir(&s, "POST", url, "{}"),
        (
            502,
            json!({ "erro": "Portal dos Alocados respondeu 500: falhou" })
        )
    );
    // corpo que não é JSON: o erro do lerCorpo não casa com as validações, 502
    let (st, _) = pedir(&s, "POST", url, "{ nao e json");
    assert_eq!(st, 502);
    assert!(auditoria(&s, "alocados-campos").is_empty());
    // sem mudança: 200 sem auditoria
    let sem = json!({ "id": "12345", "nome": "OS exemplo", "mudancas": [], "semMudanca": true });
    assert_eq!(pedir(&s, "POST", url, r#"{"avanco":5}"#), (200, sem));
    assert!(auditoria(&s, "alocados-campos").is_empty());
    // com mudança: 200 e a linha da auditoria com a OS e as mudanças
    let mudancas = json!([{ "campo": "avanco", "de": 5, "para": 10 }]);
    assert_eq!(
        pedir(&s, "POST", url, r#"{"avanco":10}"#),
        (
            200,
            json!({ "id": "12345", "nome": "OS exemplo", "mudancas": mudancas })
        )
    );
    let linhas = auditoria(&s, "alocados-campos");
    assert_eq!(linhas.len(), 1);
    assert_eq!(linhas[0]["os"], "12345");
    assert_eq!(linhas[0]["mudancas"], mudancas);
    assert_eq!(linhas[0]["por"], "master@teste.com");
    // o ajudante recebe a OS do caminho e o corpo como veio
    assert!(chamadas(&s)
        .contains(&json!({ "acao": "campos", "os": "12345", "campos": { "avanco": 10 } })));
}

#[test]
fn alocados_status_tudo_502() {
    let s = subir();
    let url = "/api/alocados/12345/status";
    assert_eq!(
        pedir(&s, "POST", url, r#"{"status":"Nada"}"#),
        (502, json!({ "erro": "Status inválido: Nada" }))
    );
    assert_eq!(
        pedir(&s, "POST", url, "{}"),
        (502, json!({ "erro": "Status inválido: undefined" }))
    );
    assert_eq!(
        pedir(&s, "POST", url, "null"),
        (
            502,
            json!({ "erro": "Cannot destructure property 'status' of '(intermediate value)' as it is null." })
        )
    );
    assert!(auditoria(&s, "alocados-status").is_empty());
    let r =
        json!({ "id": "12345", "nome": "OS exemplo", "de": "Em Execução", "para": "Concluído" });
    assert_eq!(
        pedir(&s, "POST", url, r#"{"status":"Concluído"}"#),
        (200, r)
    );
    let linhas = auditoria(&s, "alocados-status");
    assert_eq!(linhas.len(), 1);
    assert_eq!(linhas[0]["os"], "12345");
    assert_eq!(linhas[0]["de"], "Em Execução");
    assert_eq!(linhas[0]["para"], "Concluído");
    let chaves: Vec<&str> = linhas[0]
        .as_object()
        .unwrap()
        .keys()
        .map(String::as_str)
        .collect();
    assert_eq!(chaves, ["quando", "acao", "os", "de", "para", "por"]);
}

/// Segredo inventado que o ajudante quebrado escreve no stderr (pendência I1 da onda final).
const SEGREDO_NO_STDERR: &str = "chave-inventada-que-vazaria-0001";

#[test]
fn stderr_do_ajudante_nao_vai_no_corpo() {
    let s = subir();
    gravar(
        s.raiz.join("ajudante/alocados.mjs"),
        r#"process.stderr.write("Error: chave-inventada-que-vazaria-0001\n", () => process.exit(3))
"#,
    );
    for (metodo, url, corpo) in [
        ("GET", "/api/alocados/opcoes", ""),
        ("POST", "/api/alocados/12345/campos", r#"{"avanco":10}"#),
    ] {
        let (st, v) = pedir(&s, metodo, url, corpo);
        assert_eq!(st, 502, "{url}: {v}");
        assert!(!v.to_string().contains(SEGREDO_NO_STDERR), "{url}: {v}");
        assert!(
            v["erro"]
                .as_str()
                .is_some_and(|e| e.starts_with("O ajudante alocados não respondeu (")),
            "{url}: {v}"
        );
    }
    let a = Value::from(auditoria(&s, "alocados-campos")).to_string();
    assert!(!a.contains(SEGREDO_NO_STDERR), "{a}");
}
