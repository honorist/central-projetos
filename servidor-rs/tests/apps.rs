//! Excel da APP, anexos da APP e da Gestão FEL contra o binário de verdade (server/rotas/reports-apps.mjs e o
//! `/fel-anexos/` de server/server.mjs). O Excel sai pelo ajudante: o falso grava um arquivo qualquer e o de verdade
//! (servidor-rs/ajudante/app-xlsx.mjs, que importa server/app-xlsx.mjs) recusa o formato desconhecido antes de
//! procurar o modelo da marca. Nenhum caso sai da máquina.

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

const XLSX: &str = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const APP: &str = "app_teste1";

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

/// `ajudante_falso`: o corpo do `atender` do app-xlsx.mjs falso (os pedidos ficam em chamadas.jsonl).
fn subir_com(ajudante_falso: Option<&str>) -> Servidor {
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
    gravar(
        raiz.join(format!("dados/apps/{APP}.json")),
        &json!({
            "id": APP, "projetoId": "p_teste1", "servico": "Serviço de teste",
            "criadoEm": "2026-01-10T12:00:00.000Z", "atualizadoEm": "2026-01-11T12:00:00.000Z"
        })
        .to_string(),
    );
    let ajudante = if let Some(corpo) = ajudante_falso {
        let comum = std::fs::read_to_string(manifesto().join("ajudante/comum.mjs")).unwrap();
        gravar(raiz.join("ajudante/comum.mjs"), &comum);
        gravar(
            raiz.join("ajudante/app-xlsx.mjs"),
            &format!(
                r#"import fs from "node:fs"
import {{ atender }} from "./comum.mjs"
await atender(async p => {{
  fs.appendFileSync(new URL("./chamadas.jsonl", import.meta.url), JSON.stringify(p) + "\n")
  {corpo}
}})
"#
            ),
        );
        raiz.join("ajudante")
    } else {
        manifesto().join("ajudante")
    };
    let comando = || {
        let mut c = Command::new(env!("CARGO_BIN_EXE_central"));
        let nao = raiz.join("inexistente");
        c.env("PORT", "0")
            .env("CENTRAL_DADOS", raiz.join("dados"))
            .env("CENTRAL_LOCAL", raiz.join("local"))
            .env("CENTRAL_LOGS", raiz.join("logs"))
            .env("CENTRAL_DIST", raiz.join("dist"))
            .env("CENTRAL_CONFIG", raiz.join("central.json"))
            .env("CENTRAL_AJUDANTE_DIR", &ajudante)
            .env("CENTRAL_PONTE_NUVEM", "1")
            .env("TMPDIR", raiz.join("tmp"))
            .env("HOME", nao.join("perfil"))
            .env_remove("CENTRAL_BANCO")
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        c
    };
    std::fs::create_dir_all(raiz.join("tmp")).unwrap();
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

struct Lida {
    status: u16,
    cabecalhos: Vec<(String, String)>,
    corpo: Vec<u8>,
}

impl Lida {
    fn cab(&self, nome: &str) -> Option<&str> {
        self.cabecalhos
            .iter()
            .find(|(n, _)| n == nome)
            .map(|(_, v)| v.as_str())
    }

    fn json(&self) -> Value {
        serde_json::from_slice(&self.corpo)
            .unwrap_or_else(|_| Value::String(String::from_utf8_lossy(&self.corpo).into()))
    }
}

/// Pedido com a sessão do master; o corpo volta cru (sem chunked: o servidor manda Content-Length).
fn pedir(s: &Servidor, metodo: &str, caminho: &str, corpo: &str) -> Lida {
    let mut c = TcpStream::connect(("127.0.0.1", s.porta)).expect("conectar");
    c.set_read_timeout(Some(Duration::from_secs(90))).unwrap();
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
    let fim = bruto
        .windows(4)
        .position(|w| w == b"\r\n\r\n")
        .expect("resposta sem cabeçalho");
    let cab = String::from_utf8_lossy(&bruto[..fim]).into_owned();
    let mut linhas = cab.split("\r\n");
    let status = linhas
        .next()
        .and_then(|l| l.split_whitespace().nth(1))
        .and_then(|n| n.parse().ok())
        .unwrap_or(0);
    let cabecalhos = linhas
        .filter_map(|l| l.split_once(':'))
        .map(|(n, v)| (n.trim().to_ascii_lowercase(), v.trim().to_string()))
        .collect();
    Lida {
        status,
        cabecalhos,
        corpo: bruto[fim + 4..].to_vec(),
    }
}

fn anexo(nome: &str, conteudo: &str) -> String {
    use base64::Engine;
    let b64 = base64::engine::general_purpose::STANDARD.encode(conteudo);
    json!({ "nome": nome, "base64": b64 }).to_string()
}

fn auditoria(s: &Servidor) -> Vec<Value> {
    let dir = s.raiz.join("dados/auditoria");
    let mut linhas = Vec::new();
    for e in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let texto = std::fs::read_to_string(e.path()).unwrap();
        linhas.extend(texto.lines().filter_map(|l| serde_json::from_str(l).ok()));
    }
    linhas
}

fn erro(l: &Lida) -> Value {
    l.json()["erro"].clone()
}

#[test]
fn anexo_app_repetido_vira_2() {
    let s = subir_com(None);
    let url = format!("/api/apps/{APP}/anexo");
    let r = pedir(
        &s,
        "POST",
        &url,
        &anexo("evidencia.txt", "texto da evidencia"),
    );
    assert_eq!(
        (r.status, r.json()),
        (201, json!({ "nome": "evidencia.txt" }))
    );
    let r = pedir(&s, "POST", &url, &anexo("evidencia.txt", "outro texto"));
    assert_eq!(
        (r.status, r.json()),
        (201, json!({ "nome": "evidencia (2).txt" }))
    );
    assert_eq!(
        std::fs::read(
            s.raiz
                .join(format!("dados/apps-anexos/{APP}/evidencia (2).txt"))
        )
        .unwrap(),
        b"outro texto"
    );
    // APP que não existe: 404 antes de ler o corpo
    let r = pedir(
        &s,
        "POST",
        "/api/apps/app_naoexiste/anexo",
        &anexo("a.txt", "x"),
    );
    assert_eq!((r.status, erro(&r)), (404, json!("APP não encontrada")));
    // arquivo vazio
    let r = pedir(&s, "POST", &url, &anexo("vazio.txt", ""));
    assert_eq!((r.status, erro(&r)), (400, json!("Arquivo vazio.")));

    let r = pedir(&s, "GET", &format!("{url}/evidencia%20(2).txt"), "");
    assert_eq!(r.status, 200);
    assert_eq!(r.corpo, b"outro texto");
    assert_eq!(r.cab("content-type"), Some("application/octet-stream"));
    assert_eq!(r.cab("cache-control"), Some("no-store"));
    assert_eq!(r.cab("x-content-type-options"), Some("nosniff"));
    assert_eq!(
        r.cab("content-disposition"),
        Some("attachment; filename*=UTF-8''evidencia%20(2).txt")
    );
    let acoes: Vec<Value> = auditoria(&s)
        .into_iter()
        .filter(|l| l["acao"] == json!("anexo-app"))
        .collect();
    assert_eq!(acoes.len(), 2, "{acoes:?}");
    assert_eq!(acoes[1]["app"], json!(APP));
    assert_eq!(acoes[1]["arquivo"], json!("evidencia (2).txt"));
    assert_eq!(acoes[1]["por"], json!("master@teste.com"));
}

#[test]
fn anexo_com_pasta_fica_so_o_nome() {
    let s = subir_com(None);
    let url = format!("/api/apps/{APP}/anexo");
    let r = pedir(&s, "POST", &url, &anexo("pasta/de/fora/outro.txt", "x"));
    assert_eq!((r.status, r.json()), (201, json!({ "nome": "outro.txt" })));
    assert!(s
        .raiz
        .join(format!("dados/apps-anexos/{APP}/outro.txt"))
        .is_file());
    // nome com pasta na leitura e id fora da regra: as mensagens do Node, nesta ordem
    let r = pedir(&s, "GET", &format!("{url}/a%2Fb.txt"), "");
    assert_eq!((r.status, erro(&r)), (400, json!("Anexo inválido.")));
    let r = pedir(&s, "GET", "/api/apps/xx/anexo/outro.txt", "");
    assert_eq!((r.status, erro(&r)), (400, json!("APP inválida.")));
    let r = pedir(&s, "GET", &format!("{url}/nao-existe.txt"), "");
    assert_eq!((r.status, erro(&r)), (404, json!("Anexo não encontrado")));
    // PDF abre no navegador
    pedir(&s, "POST", &url, &anexo("foto.pdf", "%PDF-1.4"));
    let r = pedir(&s, "GET", &format!("{url}/foto.pdf"), "");
    assert_eq!(r.cab("content-type"), Some("application/pdf"));
    assert_eq!(
        r.cab("content-disposition"),
        Some("inline; filename*=UTF-8''foto.pdf")
    );
    // remover: lixeira, depois 404
    let r = pedir(&s, "DELETE", &format!("{url}/outro.txt"), "");
    assert_eq!(r.status, 204);
    let lixo: Vec<_> = std::fs::read_dir(s.raiz.join(format!("dados/_lixeira/apps-anexos/{APP}")))
        .unwrap()
        .flatten()
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .collect();
    assert!(
        lixo.len() == 1 && lixo[0].ends_with(" outro.txt"),
        "{lixo:?}"
    );
    let r = pedir(&s, "DELETE", &format!("{url}/outro.txt"), "");
    assert_eq!((r.status, erro(&r)), (404, json!("Anexo não encontrado")));
    assert!(auditoria(&s)
        .iter()
        .any(|l| l["acao"] == json!("anexo-app-removido") && l["arquivo"] == json!("outro.txt")));
    // método que a rota não atende
    let r = pedir(&s, "PUT", &format!("{url}/outro.txt"), "{}");
    assert_eq!((r.status, erro(&r)), (405, json!("Método não suportado")));
}

#[test]
fn exe_e_bat_recusados() {
    let s = subir_com(None);
    let r = pedir(
        &s,
        "POST",
        &format!("/api/apps/{APP}/anexo"),
        &anexo("programa.exe", "MZ"),
    );
    assert_eq!(
        (r.status, erro(&r)),
        (
            400,
            json!("Arquivo .exe não é aceito (programa ou script).")
        )
    );
    let r = pedir(
        &s,
        "POST",
        "/api/gestaofel/fel_f1/anexo",
        &anexo("programa.bat", "x"),
    );
    assert_eq!(
        (r.status, erro(&r)),
        (
            400,
            json!("Arquivo .bat não é aceito (programa ou script).")
        )
    );
    let r = pedir(
        &s,
        "POST",
        "/api/gestaofel/xx/anexo",
        &anexo("proposta.pdf", "x"),
    );
    assert_eq!((r.status, erro(&r)), (400, json!("Estudo inválido.")));
    // JSON quebrado também é 400 (dentro do try da rota)
    let r = pedir(&s, "POST", "/api/gestaofel/fel_f1/anexo", "{ nao");
    assert_eq!(r.status, 400);
}

#[test]
fn fel_delete_ausente_400() {
    let s = subir_com(None);
    let r = pedir(
        &s,
        "DELETE",
        "/api/gestaofel/fel_f1/anexo/nao-existe.pdf",
        "",
    );
    assert_eq!(r.status, 400);
    assert!(
        erro(&r).as_str().is_some_and(|e| e.starts_with("ENOENT")),
        "{:?}",
        r.json()
    );
    // sem o caminho absoluto da pasta do servidor
    assert!(
        !erro(&r)
            .as_str()
            .unwrap()
            .contains(&*s.raiz.to_string_lossy()),
        "{:?}",
        r.json()
    );
    let r = pedir(&s, "DELETE", "/api/gestaofel/xx/anexo/proposta.pdf", "");
    assert_eq!((r.status, erro(&r)), (400, json!("Estudo inválido.")));
    let r = pedir(&s, "GET", "/api/gestaofel/xx/anexos", "");
    assert_eq!((r.status, erro(&r)), (400, json!("Estudo inválido.")));
    // a FEL só serve o anexo por /fel-anexos/; GET aqui é método não suportado
    let r = pedir(&s, "GET", "/api/gestaofel/fel_f1/anexo/proposta.pdf", "");
    assert_eq!((r.status, erro(&r)), (405, json!("Método não suportado")));
    // o resto da Gestão FEL é coleção
    let r = pedir(&s, "GET", "/api/gestaofel/fel_f1", "");
    assert_eq!(r.status, 404);
}

#[test]
fn fel_anexos_falha_404() {
    let s = subir_com(None);
    let url = "/api/gestaofel/fel_f1/anexo";
    let r = pedir(&s, "POST", url, &anexo("proposta.pdf", "%PDF-1.4 proposta"));
    assert_eq!(
        (r.status, r.json()),
        (201, json!({ "nome": "proposta.pdf" }))
    );
    pedir(&s, "POST", url, &anexo("pagina.html", "<script>1</script>"));
    let r = pedir(&s, "GET", "/api/gestaofel/fel_f1/anexos", "");
    assert_eq!(r.status, 200);
    let nomes: Vec<Value> = r
        .json()
        .as_array()
        .unwrap()
        .iter()
        .map(|a| a["nome"].clone())
        .collect();
    assert_eq!(nomes, [json!("pagina.html"), json!("proposta.pdf")]);
    assert_eq!(r.json()[1]["tamanho"], json!(17));

    let r = pedir(&s, "GET", "/fel-anexos/fel_f1/proposta.pdf", "");
    assert_eq!(r.status, 200);
    assert_eq!(r.corpo, b"%PDF-1.4 proposta");
    assert_eq!(r.cab("content-type"), Some("application/pdf"));
    assert_eq!(
        r.cab("content-disposition"),
        Some("inline; filename*=UTF-8''proposta.pdf")
    );
    assert_eq!(r.cab("cache-control"), Some("no-store"));
    assert_eq!(r.cab("x-content-type-options"), Some("nosniff"));
    // HTML enviado sai como o Node: o tipo dele, mas sempre baixado (nunca aberto no domínio da Central)
    let r = pedir(&s, "GET", "/fel-anexos/fel_f1/pagina.html", "");
    assert_eq!(r.status, 200);
    assert_eq!(
        r.cab("content-disposition"),
        Some("attachment; filename*=UTF-8''pagina.html")
    );
    assert_eq!(r.cab("x-content-type-options"), Some("nosniff"));
    // toda falha é o mesmo 404
    for rota in [
        "/fel-anexos/fel_f1/nao-existe.pdf",
        "/fel-anexos/xx/proposta.pdf",
        "/fel-anexos/fel_f1/a%2F..%2Fproposta.pdf",
        "/fel-anexos/fel_f1/programa.exe",
    ] {
        let r = pedir(&s, "GET", rota, "");
        assert_eq!(
            (r.status, erro(&r)),
            (404, json!("Anexo não encontrado")),
            "{rota}"
        );
    }
    let r = pedir(&s, "DELETE", "/api/gestaofel/fel_f1/anexo/proposta.pdf", "");
    assert_eq!(r.status, 204);
    let r = pedir(&s, "GET", "/fel-anexos/fel_f1/proposta.pdf", "");
    assert_eq!(r.status, 404);
    let acoes: Vec<String> = auditoria(&s)
        .iter()
        .filter_map(|l| l["acao"].as_str().map(str::to_string))
        .filter(|a| a.starts_with("anexo-gestaofel"))
        .collect();
    assert_eq!(
        acoes,
        [
            "anexo-gestaofel",
            "anexo-gestaofel",
            "anexo-gestaofel-removido"
        ]
    );
}

#[test]
fn xlsx_formato_desconhecido_400() {
    let s = subir_com(None);
    let r = pedir(&s, "GET", "/api/apps/app_naoexiste/xlsx", "");
    assert_eq!((r.status, erro(&r)), (404, json!("APP não encontrada")));
    let r = pedir(
        &s,
        "GET",
        &format!("/api/apps/{APP}/xlsx?formato=outro"),
        "",
    );
    assert_eq!(
        (r.status, erro(&r)),
        (
            400,
            json!("Formato desconhecido: outro (use oficial ou pasta).")
        )
    );
    assert_eq!(r.cab("cache-control"), Some("no-store"));
}

#[test]
fn xlsx_pelo_ajudante_falso() {
    let s = subir_com(Some(
        r#"const dir = fs.mkdtempSync(process.env.TMPDIR + "/central-app-xlsx-")
  const arquivo = dir + "/app.xlsx"
  fs.writeFileSync(arquivo, "PK-falso")
  return { arquivo, nome: "APP - Serviço de teste (FR-PC-0309).xlsx" }"#,
    ));
    let r = pedir(&s, "GET", &format!("/api/apps/{APP}/xlsx"), "");
    assert_eq!(r.status, 200, "{:?}", r.json());
    assert_eq!(r.corpo, b"PK-falso");
    assert_eq!(r.cab("content-type"), Some(XLSX));
    assert_eq!(r.cab("cache-control"), Some("no-store"));
    assert_eq!(
        r.cab("content-disposition"),
        Some(
            "attachment; filename*=UTF-8''APP%20-%20Servi%C3%A7o%20de%20teste%20(FR-PC-0309).xlsx"
        )
    );
    let chamadas = std::fs::read_to_string(s.raiz.join("ajudante/chamadas.jsonl")).unwrap();
    let p: Value = serde_json::from_str(chamadas.lines().next().unwrap()).unwrap();
    assert_eq!(p["formato"], json!("oficial"));
    assert_eq!(p["app"]["id"], json!(APP));
    assert_eq!(p["app"]["servico"], json!("Serviço de teste"));
    // o arquivo temporário não fica
    let sobras: Vec<_> = std::fs::read_dir(s.raiz.join("tmp"))
        .unwrap()
        .flatten()
        .map(|e| e.file_name())
        .collect();
    assert!(sobras.is_empty(), "{sobras:?}");
    let linha = auditoria(&s)
        .into_iter()
        .find(|l| l["acao"] == json!("app-xlsx"))
        .expect("linha app-xlsx");
    assert_eq!(linha["app"], json!(APP));
    assert_eq!(linha["projeto"], json!("p_teste1"));
    assert_eq!(linha["formato"], json!("oficial"));
    // formato pela busca
    let r = pedir(
        &s,
        "GET",
        &format!("/api/apps/{APP}/xlsx?formato=pasta"),
        "",
    );
    assert_eq!(r.status, 200);
    let chamadas = std::fs::read_to_string(s.raiz.join("ajudante/chamadas.jsonl")).unwrap();
    let p: Value = serde_json::from_str(chamadas.lines().nth(1).unwrap()).unwrap();
    assert_eq!(p["formato"], json!("pasta"));
}

/// Segredo inventado que o ajudante quebrado escreve no stderr (pendência I1 da onda final).
const SEGREDO_NO_STDERR: &str = "chave-inventada-que-vazaria-0001";

#[test]
fn xlsx_stderr_do_ajudante_nao_vai_no_corpo() {
    let s = subir_com(Some(
        r#"await new Promise(ok => process.stderr.write("Error: chave-inventada-que-vazaria-0001\\n", ok)); process.exit(3)"#,
    ));
    let r = pedir(&s, "GET", &format!("/api/apps/{APP}/xlsx"), "");
    let corpo = String::from_utf8_lossy(&r.corpo).into_owned();
    assert_eq!(r.status, 400, "{corpo}");
    assert!(!corpo.contains(SEGREDO_NO_STDERR), "{corpo}");
    assert!(
        corpo.contains("O ajudante app-xlsx não respondeu ("),
        "{corpo}"
    );
    // nem na auditoria
    let a = Value::from(auditoria(&s)).to_string();
    assert!(!a.contains(SEGREDO_NO_STDERR), "{a}");
}
