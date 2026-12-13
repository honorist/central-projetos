//! As rotas de texto da IA contra o binário de verdade (server/rotas/integracoes.mjs, texto-diretoria.mjs e
//! reports-apps.mjs). Com um ajudante `ia` falso em `CENTRAL_AJUDANTE_DIR`: o que o Rust valida antes, o que manda ao
//! ajudante e o que faz com a resposta. Com o `ia.mjs` de verdade: só o Claude falso (CLAUDE_EXE), nunca uma IA real.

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

const VERSAO_A: &str = "2026-01-02T00:00:00.000Z";

/// O que o ajudante `ia` é neste teste.
enum Modo<'a> {
    /// Nenhum ajudante.
    Sem,
    /// O corpo do ajudante falso.
    Falso(&'a str),
    /// O `ia.mjs` de verdade, com o Claude falso.
    Real,
}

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

    /// Os argumentos de cada chamada ao Claude falso.
    fn args_do_claude(&self) -> Vec<Value> {
        std::fs::read_to_string(self.raiz.join("falso/pedidos.jsonl"))
            .unwrap_or_default()
            .lines()
            .map(|l| serde_json::from_str::<Value>(l).unwrap()["args"].clone())
            .collect()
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
        .env_remove("GROQ_API_KEY")
        .env_remove("GROQ_MODEL")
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

/// Sobe o servidor com um projeto e a APP `app_a` (três linhas, duas com a mesma etapa).
fn subir(modo: Modo) -> Servidor {
    let t = tempfile::tempdir().unwrap();
    let raiz = t.path().to_path_buf();
    gravar(raiz.join("dist/index.html"), "<html>front</html>");
    gravar(
        raiz.join("central.json"),
        r#"{"empresa":{"nome":"Empresa Teste","sigla":"EMPX","divisoes":["Engenharia"],"pastaProjetos":"projetos"},"ponte":{"ntfy":"http://127.0.0.1:9"}}"#,
    );
    gravar(
        raiz.join("dados/acesso/usuarios.json"),
        &format!(
            r#"{{"usuarios":[{{"id":"usuario-teste-1","email":"pessoa@teste.com","nome":"Pessoa editor","papel":"editor","ativo":true,"trocarSenha":false,"criadoEm":"2026-01-01T00:00:00.000Z","sal":"{SAL_NODE}","hash":"{HASH_NODE}","senhaDesde":"2026-01-01T00:00:00.000Z","sessaoVersao":0}}]}}"#
        ),
    );
    gravar(
        raiz.join("dados/apps/app_a.json"),
        &format!(
            r#"{{"id":"app_a","servico":"Serviço de teste","local":"Local de teste","linhas":[{{"etapa":"Montagem","problema":"a"}},{{"etapa":"Içamento","problema":"b"}},{{"etapa":"Montagem","problema":"c"}},{{"etapa":""}}],"criadoEm":"2026-01-01T00:00:00.000Z","atualizadoEm":"{VERSAO_A}"}}"#
        ),
    );
    gravar(raiz.join("local/segredo-sessao"), &format!("{SEGREDO}\n"));
    let manifesto = Path::new(env!("CARGO_MANIFEST_DIR"));
    let mut real = false;
    match modo {
        Modo::Sem => {}
        Modo::Falso(corpo) => {
            let comum = std::fs::read_to_string(manifesto.join("ajudante/comum.mjs")).unwrap();
            gravar(raiz.join("ajudante/comum.mjs"), &comum);
            gravar(raiz.join("ajudante/ia.mjs"), &ajudante_falso(corpo));
        }
        Modo::Real => {
            real = true;
            // a configuração completa de exemplo do repositório (o ia.mjs de server/ exige empresa.nome e outros)
            let mut exemplo: serde_json::Value = serde_json::from_str(
                &std::fs::read_to_string(manifesto.join("../config/central.exemplo.json")).unwrap(),
            )
            .unwrap();
            // a campainha da ponte no próprio PC (o exemplo não tem ponte.ntfy, e o padrão é o ntfy público)
            exemplo["ponte"] = serde_json::json!({ "ntfy": "http://127.0.0.1:9" });
            gravar(raiz.join("central.json"), &exemplo.to_string());
        }
    }
    let st = comando(&raiz)
        .arg("importar")
        .arg(raiz.join("dados"))
        .status()
        .expect("rodar o importar");
    assert!(st.success(), "importar saiu com {st}");

    let mut cmd = comando(&raiz);
    if real {
        // o ia.mjs de verdade, de server/, com um Claude falso: nunca uma IA real
        let exe = raiz.join("bin/claude");
        std::fs::create_dir_all(raiz.join("bin")).unwrap();
        std::fs::create_dir_all(raiz.join("falso")).unwrap();
        std::fs::copy(manifesto.join("tests/fixtures/claude-falso.mjs"), &exe).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&exe, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        cmd.env("CENTRAL_AJUDANTE_DIR", manifesto.join("ajudante"))
            .env("CLAUDE_EXE", &exe)
            .env("CLAUDE_FALSO_DIR", raiz.join("falso"))
            .env("CENTRAL_DIR_CLAUDE", raiz.join("dir-claude"))
            .env("CENTRAL_COFRE", raiz.join("local/credenciais.json"))
            .env(
                "CENTRAL_COFRE_COMPARTILHADO",
                raiz.join("local/compartilhados.json"),
            );
    }
    let mut filho = cmd.spawn().expect("subir o binário");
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
    c.set_read_timeout(Some(Duration::from_secs(60))).unwrap();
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

const GROQ: &str = "Limite grátis do Groq atingido (tokens por dia). Volta por volta das 14:05.";

#[test]
fn qual_e_uso_repassam_o_ajudante() {
    let s = subir(Modo::Falso(
        r#"return p.acao === "uso" ? { motor: "groq", hoje: { pedidos: 2 } } : { motor: "groq", modelo: "m" }"#,
    ));
    assert_eq!(
        pedir(&s, "GET", "/api/ia/qual", ""),
        (200, json!({ "motor": "groq", "modelo": "m" }))
    );
    assert_eq!(
        pedir(&s, "GET", "/api/ia/uso/", ""),
        (200, json!({ "motor": "groq", "hoje": { "pedidos": 2 } }))
    );
    let c = s.chamadas();
    assert_eq!(
        (c[0]["acao"].clone(), c[1]["acao"].clone()),
        (json!("qual"), json!("uso"))
    );
    assert!(c[0]["dados"].as_str().unwrap().ends_with("dados"));
    // o método que a rota não atende segue para as coleções (não chega ao ajudante)
    assert_ne!(pedir(&s, "DELETE", "/api/ia/qual", "").0, 200);
    assert_eq!(s.chamadas().len(), 2);
}

#[test]
fn melhorar_valida_antes_do_ajudante() {
    let s = subir(Modo::Falso(r#"return { html: p.html, motor: "claude" }"#));
    let sem = erro("Sem texto para melhorar.");
    for corpo in [
        "{}",
        r#"{"html":"   "}"#,
        r#"{"html":42}"#,
        r#"{"html":null}"#,
        "[]",
        "42",
    ] {
        assert_eq!(
            pedir(&s, "POST", "/api/ia/melhorar", corpo),
            (400, sem.clone()),
            "{corpo}"
        );
    }
    assert_eq!(
        pedir(&s, "POST", "/api/ia/melhorar", "null"),
        (
            502,
            erro("Cannot destructure property 'html' of '(intermediate value)' as it is null.")
        )
    );
    let (st, r) = pedir(&s, "POST", "/api/ia/melhorar", "{ruim");
    assert_eq!(st, 502);
    assert!(r["erro"].as_str().is_some_and(|m| !m.is_empty()), "{r}");
    assert!(
        s.chamadas().is_empty(),
        "o ajudante rodou sem pedido válido"
    );
}

#[test]
fn melhorar_60000_passa_e_60001_nao() {
    let s = subir(Modo::Falso(r#"return { html: p.html, motor: "claude" }"#));
    let html = "a".repeat(60000);
    let (st, r) = pedir(
        &s,
        "POST",
        "/api/ia/melhorar",
        &format!(r#"{{"html":"{html}"}}"#),
    );
    assert_eq!((st, r["html"].as_str().map(str::len)), (200, Some(60000)));
    assert_eq!(s.chamadas().len(), 1);
    // 30.001 emojis são 60.002 unidades UTF-16 (o length do JS), embora tenham só 30.001 caracteres
    let emojis = "😀".repeat(30001);
    assert_eq!(
        pedir(
            &s,
            "POST",
            "/api/ia/melhorar",
            &format!(r#"{{"html":"{emojis}"}}"#)
        ),
        (400, erro("Texto longo demais para a IA."))
    );
    assert_eq!(s.chamadas().len(), 1);
}

#[test]
fn diretoria_valida_no_rust() {
    let s = subir(Modo::Falso(r#"return { texto: "ok" }"#));
    let url = "/api/texto/diretoria";
    for corpo in [
        r#"{"campo":"x","texto":"a"}"#,
        r#"{"texto":"a"}"#,
        "null",
        "42",
        "{}",
    ] {
        assert_eq!(
            pedir(&s, "POST", url, corpo),
            (400, erro("Campo inválido")),
            "{corpo}"
        );
    }
    for corpo in [
        r#"{"campo":"destaque"}"#,
        r#"{"campo":"riscos","texto":"  "}"#,
    ] {
        assert_eq!(
            pedir(&s, "POST", url, corpo),
            (400, erro("Escreva o texto antes de pedir a melhoria")),
            "{corpo}"
        );
    }
    let longo = "a".repeat(4001);
    assert_eq!(
        pedir(
            &s,
            "POST",
            url,
            &format!(r#"{{"campo":"destaque","texto":"{longo}"}}"#)
        ),
        (400, erro("Texto longo demais (máximo 4000 caracteres)"))
    );
    let (st, _) = pedir(&s, "POST", url, "{ruim");
    assert_eq!(st, 502);
    // o V8 cita o início do texto: o que tem "longo" ou "Escreva" na mensagem é 400, como no Node
    for corpo in ["longo", "Escreva"] {
        let (st, r) = pedir(&s, "POST", url, corpo);
        assert_eq!(st, 400, "{corpo}: {r}");
        assert!(r["erro"].as_str().unwrap().contains(corpo), "{r}");
    }
    assert!(s.chamadas().is_empty());
    let ok = "a".repeat(4000);
    assert_eq!(
        pedir(
            &s,
            "POST",
            url,
            &format!(r#"{{"campo":"apoio","texto":"{ok}"}}"#)
        ),
        (200, json!({ "texto": "ok" }))
    );
    let c = s.chamadas();
    assert_eq!(
        (c[0]["acao"].clone(), c[0]["corpo"]["campo"].clone()),
        (json!("diretoria"), json!("apoio"))
    );
}

#[test]
fn diretoria_erro_do_ajudante_400_ou_502() {
    let s = subir(Modo::Falso(r#"throw new Error(p.corpo.texto)"#));
    let url = "/api/texto/diretoria";
    for (texto, esperado) in [
        ("Texto inválido do ajudante", 400),
        ("Escreva mais", 400),
        ("longo demais", 400),
        ("IA fora", 502),
    ] {
        let corpo = format!(r#"{{"campo":"destaque","texto":"{texto}"}}"#);
        assert_eq!(
            pedir(&s, "POST", url, &corpo),
            (esperado, erro(texto)),
            "{texto}"
        );
    }
}

#[test]
fn riscos_manda_o_contexto_da_app() {
    let s = subir(Modo::Falso(
        r#"return p.acao === "riscos" ? { linhas: [], motor: "claude" } : { problema: "p", motor: "claude" }"#,
    ));
    let (st, r) = pedir(
        &s,
        "POST",
        "/api/apps/ia/riscos",
        r#"{"appId":"app_a","atividade":"  Trocar uma válvula de teste  "}"#,
    );
    assert_eq!((st, r), (200, json!({ "linhas": [], "motor": "claude" })));
    let (st, r) = pedir(
        &s,
        "POST",
        "/api/apps/ia/melhorar/",
        r#"{"appId":"app_a","linha":{"problema":"Queda","etapa":"Montagem"}}"#,
    );
    assert_eq!(
        (st, r),
        (200, json!({ "problema": "p", "motor": "claude" }))
    );
    let c = s.chamadas();
    let ctx = json!({ "servico": "Serviço de teste", "local": "Local de teste", "etapas": ["Montagem", "Içamento"] });
    assert_eq!(c[0]["acao"], "riscos");
    assert_eq!(c[0]["atividade"], "Trocar uma válvula de teste");
    assert_eq!(c[0]["ctx"], ctx);
    assert_eq!(c[1]["acao"], "melhorar-risco");
    assert_eq!(c[1]["linha"]["problema"], "Queda");
    assert_eq!(c[1]["ctx"], ctx);
}

#[test]
fn app_inexistente_ctx_vazio() {
    let s = subir(Modo::Falso(r#"return { linhas: [], motor: "claude" }"#));
    for corpo in [
        r#"{"appId":"app_naoexiste","atividade":"x"}"#,
        r#"{"appId":"ID RUIM","atividade":"x"}"#,
        r#"{"atividade":"x"}"#,
    ] {
        let (st, _) = pedir(&s, "POST", "/api/apps/ia/riscos", corpo);
        assert_eq!(st, 200, "{corpo}");
    }
    for c in s.chamadas() {
        assert_eq!(c["ctx"], json!({ "etapas": [] }));
    }
}

#[test]
fn apps_valida_antes_do_ajudante() {
    let s = subir(Modo::Falso(r#"return { linhas: [], motor: "claude" }"#));
    let riscos = "/api/apps/ia/riscos";
    let melhorar = "/api/apps/ia/melhorar";
    for corpo in ["42", "{ruim", "null", r#""texto""#] {
        for url in [riscos, melhorar] {
            assert_eq!(
                pedir(&s, "POST", url, corpo),
                (400, erro("Pedido inválido.")),
                "{url} {corpo}"
            );
        }
    }
    for corpo in ["{}", r#"{"atividade":"   "}"#, "[]"] {
        assert_eq!(
            pedir(&s, "POST", riscos, corpo),
            (400, erro("Descreva a atividade.")),
            "{corpo}"
        );
    }
    let longo = "a".repeat(12001);
    assert_eq!(
        pedir(&s, "POST", riscos, &format!(r#"{{"atividade":"{longo}"}}"#)),
        (400, erro("Texto longo demais (máximo 12.000 caracteres)."))
    );
    let sem = erro("Escreva o problema potencial antes de melhorar.");
    for corpo in [
        "{}",
        r#"{"linha":{"etapa":"x"}}"#,
        r#"{"linha":{"problema":"  "}}"#,
        r#"{"linha":"x"}"#,
    ] {
        assert_eq!(
            pedir(&s, "POST", melhorar, corpo),
            (400, sem.clone()),
            "{corpo}"
        );
    }
    assert!(s.chamadas().is_empty());
}

#[test]
fn limite_do_groq_chega_a_tela() {
    let s = subir(Modo::Falso(&format!(r#"throw new Error("{GROQ}")"#)));
    for (url, corpo) in [
        ("/api/ia/melhorar", r#"{"html":"<p>x</p>"}"#),
        (
            "/api/texto/diretoria",
            r#"{"campo":"destaque","texto":"x"}"#,
        ),
        ("/api/apps/ia/riscos", r#"{"atividade":"x"}"#),
        ("/api/apps/ia/melhorar", r#"{"linha":{"problema":"x"}}"#),
    ] {
        assert_eq!(pedir(&s, "POST", url, corpo), (502, erro(GROQ)), "{url}");
    }
}

#[test]
fn uso_responde_com_a_fila_ocupada() {
    // o melhorar demora 3 s; o uso, pedido no meio, volta antes (os pedidos correm juntos)
    let s = subir(Modo::Falso(
        r#"if (p.acao === "melhorar") { await new Promise(r => setTimeout(r, 3000)); return { html: p.html, motor: "claude" } }
  return { motor: "claude" }"#,
    ));
    let inicio = std::time::Instant::now();
    let ((st_m, _), (st_u, _), uso_em) = std::thread::scope(|e| {
        let m = e.spawn(|| pedir(&s, "POST", "/api/ia/melhorar", r#"{"html":"<p>x</p>"}"#));
        for _ in 0..200 {
            if !s.chamadas().is_empty() {
                break;
            }
            std::thread::sleep(Duration::from_millis(25));
        }
        let u = pedir(&s, "GET", "/api/ia/uso", "");
        let uso_em = inicio.elapsed();
        (m.join().unwrap(), u, uso_em)
    });
    assert_eq!((st_m, st_u), (200, 200));
    assert!(inicio.elapsed() >= Duration::from_secs(3));
    assert!(
        uso_em < Duration::from_millis(2500),
        "o uso esperou: {uso_em:?}"
    );
}

#[test]
fn melhorar_com_claude_falso_200() {
    let s = subir(Modo::Real);
    std::fs::write(
        s.raiz.join("falso/resposta.txt"),
        "<p>Bom dia, tudo certo?</p>",
    )
    .unwrap();
    assert_eq!(
        pedir(&s, "POST", "/api/ia/melhorar", r#"{"html":"<p>oi</p>"}"#),
        (
            200,
            json!({ "html": "<p>Bom dia, tudo certo?</p>", "motor": "claude" })
        )
    );
    assert_eq!(s.args_do_claude().len(), 1);
}

#[test]
fn riscos_com_claude_falso_200() {
    let s = subir(Modo::Real);
    std::fs::write(
        s.raiz.join("falso/resposta.txt"),
        "{\"linhas\":[{\"etapa\":\"Montagem\",\"fase\":\"execucao\",\"problema\":\"Queda \u{2014} de peça\",\"p\":2,\"g\":3,\"motivo\":\"m\",\"causa\":\"c\",\"acao\":\"a\"},{\"etapa\":\"Içamento\",\"fase\":\"execucao\",\"problema\":\"Pinça solta\",\"p\":1,\"g\":4,\"motivo\":\"m\",\"causa\":\"c\",\"acao\":\"a\"}]}",
    )
    .unwrap();
    let (st, r) = pedir(
        &s,
        "POST",
        "/api/apps/ia/riscos",
        r#"{"appId":"app_a","atividade":"Trocar uma válvula de teste"}"#,
    );
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["motor"], "claude");
    let linhas = r["linhas"].as_array().unwrap();
    assert_eq!(linhas.len(), 2);
    assert!(!linhas[0]["problema"].as_str().unwrap().contains('\u{2014}'));
    assert_eq!(linhas[1]["problema"], "Pinça solta");
}

#[test]
fn sem_claude_e_sem_chave_502() {
    // sem ajudante nenhum: as rotas de IA respondem 502 com texto, sem demorar
    let s = subir(Modo::Sem);
    let inicio = std::time::Instant::now();
    for (url, corpo) in [
        ("/api/ia/melhorar", r#"{"html":"<p>x</p>"}"#),
        (
            "/api/texto/diretoria",
            r#"{"campo":"destaque","texto":"x"}"#,
        ),
        ("/api/apps/ia/riscos", r#"{"atividade":"x"}"#),
        ("/api/apps/ia/melhorar", r#"{"linha":{"problema":"x"}}"#),
    ] {
        let (st, r) = pedir(&s, "POST", url, corpo);
        assert_eq!(st, 502, "{url}");
        assert!(
            r["erro"].as_str().is_some_and(|m| !m.is_empty()),
            "{url}: {r}"
        );
    }
    assert!(inicio.elapsed() < Duration::from_secs(10));
}

#[test]
fn claude_inexistente_502_e_qual_diz_claude() {
    // o ia.mjs de verdade, com CLAUDE_EXE que não existe
    let s = subir(Modo::Real);
    std::fs::remove_file(s.raiz.join("bin/claude")).unwrap();
    assert_eq!(
        pedir(&s, "GET", "/api/ia/qual", ""),
        (200, json!({ "motor": "claude" }))
    );
    let inicio = std::time::Instant::now();
    for (url, corpo) in [
        ("/api/ia/melhorar", r#"{"html":"<p>x</p>"}"#),
        (
            "/api/texto/diretoria",
            r#"{"campo":"destaque","texto":"x"}"#,
        ),
        ("/api/apps/ia/riscos", r#"{"atividade":"x"}"#),
        ("/api/apps/ia/melhorar", r#"{"linha":{"problema":"x"}}"#),
    ] {
        let (st, r) = pedir(&s, "POST", url, corpo);
        assert_eq!(st, 502, "{url}");
        assert!(
            r["erro"].as_str().is_some_and(|m| !m.is_empty()),
            "{url}: {r}"
        );
    }
    assert!(inicio.elapsed() < Duration::from_secs(10));
}

// ------------------------------------------------------------------ sugestão de resposta (server/resposta.mjs)

/// O ajudante falso da sugestão: `resposta-ler` devolve um e-mail inventado; `resposta-sugerir` roda `sugerir` (JS).
fn ajudante_da_resposta(sugerir: &str) -> String {
    format!(
        r#"if (p.acao === "resposta-ler") {{ if (p.id === "fora") throw new Error("Outlook fora do ar"); await new Promise(r => setTimeout(r, p.id === "lento" ? 1500 : 0)); return {{ id: p.id, assunto: "Assunto inventado", corpo: "Corpo inventado." }} }}
  if (p.acao === "resposta-sugerir") {{ {sugerir} }}
  throw new Error("ação inesperada")"#
    )
}

/// Pede o GET da sugestão até sair do `rodando` (no máximo `segundos`).
fn esperar_sugestao(s: &Servidor, id: &str, segundos: u64) -> Value {
    let fim = std::time::Instant::now() + Duration::from_secs(segundos);
    loop {
        let (st, r) = pedir(s, "GET", &format!("/api/resposta/{id}"), "");
        assert_eq!(st, 200);
        if r["estado"] != "rodando" || std::time::Instant::now() > fim {
            return r;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
}

fn chaves(v: &Value) -> Vec<&str> {
    v.as_object()
        .map(|m| m.keys().map(String::as_str).collect())
        .unwrap_or_default()
}

#[test]
fn resposta_parado_e_outro_id_parado() {
    let s = subir(Modo::Falso(&ajudante_da_resposta(
        r#"return { texto: "x" }"#,
    )));
    let parado = json!({ "estado": "parado" });
    assert_eq!(
        pedir(&s, "GET", "/api/resposta/email-de-teste", ""),
        (200, parado.clone())
    );
    // qualquer método que não é POST devolve o estado
    assert_eq!(
        pedir(&s, "PUT", "/api/resposta/email-de-teste", "{}"),
        (200, parado.clone())
    );
    assert_eq!(
        pedir(&s, "GET", "/api/resposta/email-de-teste/", ""),
        (200, parado.clone())
    );
    assert_eq!(pedir(&s, "POST", "/api/resposta/fora", "").0, 202);
    assert_eq!(
        pedir(&s, "GET", "/api/resposta/outro-email", ""),
        (200, parado)
    );
}

#[test]
fn resposta_outlook_fora_202_com_erro() {
    let s = subir(Modo::Falso(&ajudante_da_resposta(
        r#"return { texto: "x" }"#,
    )));
    let (st, r) = pedir(&s, "POST", "/api/resposta/fora", "");
    assert_eq!(st, 202, "{r}");
    assert_eq!(chaves(&r), ["estado", "inicio", "texto", "erro"]);
    assert_eq!(r["estado"], "erro");
    assert_eq!(r["texto"], "");
    assert_eq!(r["erro"], "Outlook fora do ar");
    let inicio = r["inicio"].as_str().unwrap();
    assert!(
        inicio.len() == 24 && inicio.ends_with('Z') && inicio.as_bytes()[19] == b'.',
        "{inicio}"
    );
    let (st, g) = pedir(&s, "GET", "/api/resposta/fora", "");
    assert_eq!(st, 200);
    assert_eq!(g, r);
    assert_eq!(chaves(&g), chaves(&r));
    // o pedido ao ajudante
    let c = s.chamadas();
    assert_eq!(c.len(), 1);
    assert_eq!(c[0]["acao"], "resposta-ler");
    assert_eq!(c[0]["id"], "fora");
}

#[test]
fn resposta_rodando_depois_ok() {
    let s = subir(Modo::Falso(&ajudante_da_resposta(
        r#"await new Promise(r => setTimeout(r, 1000)); return { texto: "Prezado, recebido. " + p.email.assunto }"#,
    )));
    let (st, r) = pedir(&s, "POST", "/api/resposta/email-de-teste", "");
    assert_eq!(st, 202);
    assert_eq!(chaves(&r), ["estado", "inicio", "texto", "erro"]);
    assert_eq!(r["estado"], "rodando");
    assert_eq!(r["erro"], Value::Null);
    std::thread::sleep(Duration::from_secs(2));
    let (st, g) = pedir(&s, "GET", "/api/resposta/email-de-teste", "");
    assert_eq!(st, 200);
    assert_eq!(chaves(&g), ["estado", "inicio", "texto", "erro"]);
    assert_eq!(g["estado"], "ok");
    assert_eq!(g["texto"], "Prezado, recebido. Assunto inventado");
    assert_eq!(g["inicio"], r["inicio"]);
    assert_eq!(g["erro"], Value::Null);
    // o e-mail lido vai inteiro para a sugestão
    let c = s.chamadas();
    assert_eq!(c[1]["acao"], "resposta-sugerir");
    assert_eq!(
        c[1]["email"],
        json!({ "id": "email-de-teste", "assunto": "Assunto inventado", "corpo": "Corpo inventado." })
    );
}

#[test]
fn dois_posts_um_ajudante() {
    let s = subir(Modo::Falso(&ajudante_da_resposta(
        r#"await new Promise(r => setTimeout(r, 1000)); return { texto: "ok" }"#,
    )));
    let (a, b) = std::thread::scope(|e| {
        let a = e.spawn(|| pedir(&s, "POST", "/api/resposta/lento", ""));
        for _ in 0..200 {
            if !s.chamadas().is_empty() {
                break;
            }
            std::thread::sleep(Duration::from_millis(25));
        }
        let b = pedir(&s, "POST", "/api/resposta/lento", "");
        (a.join().unwrap(), b)
    });
    assert_eq!((a.0, b.0), (202, 202));
    assert_eq!(b.1["estado"], "rodando");
    assert_eq!(a.1["estado"], "rodando");
    assert_eq!(a.1["inicio"], b.1["inicio"]);
    let lidas = s
        .chamadas()
        .iter()
        .filter(|c| c["acao"] == "resposta-ler")
        .count();
    assert_eq!(lidas, 1);
    assert_eq!(esperar_sugestao(&s, "lento", 10)["estado"], "ok");
}

#[test]
fn resposta_limite_do_groq_vira_erro() {
    let s = subir(Modo::Falso(&ajudante_da_resposta(&format!(
        r#"throw new Error("{GROQ}")"#
    ))));
    assert_eq!(pedir(&s, "POST", "/api/resposta/email-de-teste", "").0, 202);
    let g = esperar_sugestao(&s, "email-de-teste", 10);
    assert_eq!(chaves(&g), ["estado", "inicio", "texto", "erro"]);
    assert_eq!(g["estado"], "erro");
    assert_eq!(g["erro"], GROQ);
    assert_eq!(g["texto"], "");
}

#[test]
fn resposta_ia_lenta_vira_erro() {
    // a mensagem do limite de tempo do Node (perguntarClaude); o prazo do próprio ajudante é de ia::testes
    let s = subir(Modo::Falso(&ajudante_da_resposta(
        r#"throw new Error("O Claude demorou demais para responder.")"#,
    )));
    assert_eq!(pedir(&s, "POST", "/api/resposta/email-de-teste", "").0, 202);
    let g = esperar_sugestao(&s, "email-de-teste", 10);
    assert_eq!(g["estado"], "erro");
    assert_eq!(g["erro"], "O Claude demorou demais para responder.");
    // um POST novo depois do erro recomeça
    let (st, r) = pedir(&s, "POST", "/api/resposta/email-de-teste", "");
    assert_eq!((st, r["estado"].clone()), (202, json!("rodando")));
}

// ------------------------------------------------------------------ resumo de FAST (server/resumo-fast.mjs)

const RESUMO: &str = "{\n  \"texto\": \"Resumo inventado do estudo.\",\n  \"geradoEm\": \"2026-01-11T10:00:00.000Z\"\n}\n";

/// A coleta do EngV10 inventada do contrato (FASTs 904 e 902).
const ENGV10: &str = r#"{"data":"2026-01-11","coletadoEm":"2026-01-11T10:00:00.000Z","fasts":[{"numero":904,"titulo":"Estudo com escopo","descricao":"Escopo inventado para o teste.","businessCase":{"secoes":[]}},{"numero":902,"titulo":"Estudo ja resumido","descricao":"Escopo inventado."}]}"#;

#[test]
fn resumo_guardado_sem_ajudante() {
    let s = subir(Modo::Falso(r#"throw new Error("não devia chamar")"#));
    gravar(s.raiz.join("dados/resumos-fast/902.json"), RESUMO);
    let guardado: Value = serde_json::from_str(RESUMO).unwrap();
    assert_eq!(
        pedir(&s, "GET", "/api/resumo-fast/902", ""),
        (200, guardado.clone())
    );
    assert_eq!(
        pedir(&s, "GET", "/api/resumo-fast/0902", ""),
        (200, guardado.clone())
    );
    assert_eq!(
        pedir(&s, "POST", "/api/resumo-fast/902", ""),
        (200, guardado.clone())
    );
    assert_eq!(
        pedir(&s, "POST", "/api/resumo-fast/902/", ""),
        (200, guardado)
    );
    // nada guardado ou arquivo que não é JSON: null
    assert_eq!(
        pedir(&s, "GET", "/api/resumo-fast/901", ""),
        (200, Value::Null)
    );
    gravar(s.raiz.join("dados/resumos-fast/905.json"), "{ruim");
    assert_eq!(
        pedir(&s, "GET", "/api/resumo-fast/905", ""),
        (200, Value::Null)
    );
    assert!(s.chamadas().is_empty());
}

#[test]
fn resumo_refazer_grava_com_formato_do_node() {
    let s = subir(Modo::Falso(
        r#"return { texto: "Resumo novo \u2713 de " + p.numero, geradoEm: "2026-12-12T10:00:00.000Z" }"#,
    ));
    gravar(s.raiz.join("dados/resumos-fast/902.json"), RESUMO);
    let snap: Value = serde_json::from_str(ENGV10).unwrap();
    gravar(s.raiz.join("dados/integracoes/engv10/ultimo.json"), ENGV10);
    let (st, r) = pedir(&s, "POST", "/api/resumo-fast/902?refazer=1", "");
    let novo =
        json!({ "texto": "Resumo novo \u{2713} de 902", "geradoEm": "2026-12-12T10:00:00.000Z" });
    assert_eq!((st, &r), (200, &novo));
    assert_eq!(
        std::fs::read_to_string(s.raiz.join("dados/resumos-fast/902.json")).unwrap(),
        "{\n  \"texto\": \"Resumo novo \u{2713} de 902\",\n  \"geradoEm\": \"2026-12-12T10:00:00.000Z\"\n}\n"
    );
    let c = s.chamadas();
    assert_eq!(c.len(), 1);
    assert_eq!(c[0]["acao"], "resumo-fast");
    assert_eq!(c[0]["numero"], "902");
    assert_eq!(c[0]["engv10"], snap);
    // sem arquivo guardado, o POST sem refazer também pede, e o "0903" grava em 903.json
    let (st, _) = pedir(&s, "POST", "/api/resumo-fast/0903", "");
    assert_eq!(st, 200);
    assert!(s.raiz.join("dados/resumos-fast/903.json").exists());
    // sem snapshot, o pedido leva null
    std::fs::remove_file(s.raiz.join("dados/integracoes/engv10/ultimo.json")).unwrap();
    pedir(&s, "POST", "/api/resumo-fast/906", "");
    assert_eq!(s.chamadas()[2]["engv10"], Value::Null);
}

#[test]
fn resumo_erro_502_sem_gravar() {
    let msg = "FAST 901 não está na última coleta do EngV10.";
    let s = subir(Modo::Falso(&format!(r#"throw new Error("{msg}")"#)));
    assert_eq!(
        pedir(&s, "POST", "/api/resumo-fast/901", ""),
        (502, erro(msg))
    );
    assert_eq!(
        pedir(&s, "POST", "/api/resumo-fast/901?refazer=1", ""),
        (502, erro(msg))
    );
    assert!(!s.raiz.join("dados/resumos-fast").exists());
}

#[test]
fn resumo_sem_claude_502_e_nada_gravado() {
    let s = subir(Modo::Real);
    std::fs::remove_file(s.raiz.join("bin/claude")).unwrap();
    gravar(s.raiz.join("dados/integracoes/engv10/ultimo.json"), ENGV10);
    let (st, r) = pedir(&s, "POST", "/api/resumo-fast/904", "");
    assert_eq!(st, 502, "{r}");
    assert!(r["erro"].as_str().is_some_and(|m| !m.is_empty()), "{r}");
    assert_eq!(chaves(&r), ["erro"]);
    assert_eq!(
        pedir(&s, "GET", "/api/resumo-fast/904", ""),
        (200, Value::Null)
    );
    assert!(!s.raiz.join("dados/resumos-fast/904.json").exists());
}

/// Segredo inventado que o ajudante quebrado escreve no stderr (pendência I1 da onda final).
const SEGREDO_NO_STDERR: &str = "chave-inventada-que-vazaria-0001";

#[test]
fn stderr_do_ajudante_nao_vai_no_corpo() {
    let s = subir(Modo::Falso(
        r#"await new Promise(ok => process.stderr.write("Error: chave-inventada-que-vazaria-0001\\n", ok)); process.exit(3)"#,
    ));
    for (metodo, url, corpo) in [
        ("GET", "/api/ia/qual", ""),
        ("POST", "/api/ia/melhorar", r#"{"html":"texto"}"#),
    ] {
        let (st, v) = pedir(&s, metodo, url, corpo);
        assert!(st >= 400, "{url}: {st} {v}");
        assert!(!v.to_string().contains(SEGREDO_NO_STDERR), "{url}: {v}");
        assert!(
            v["erro"]
                .as_str()
                .is_some_and(|e| e.starts_with("O ajudante ia não respondeu (")),
            "{url}: {v}"
        );
    }
}
