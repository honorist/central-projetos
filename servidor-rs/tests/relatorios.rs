//! Report mensal, prévia e slides contra o binário de verdade (server/rotas/reports-apps.mjs), com o ajudante
//! `relatorios` de verdade: os geradores de server/ montam os PPTX com o pptxgenjs do contêiner e o teste confere
//! que o arquivo é um pacote OOXML que o Office abre. A arte da marca é um PNG de 1 pixel numa pasta temporária; o
//! LibreOffice e o pdftoppm da prévia são falsos (nada de Office, PowerPoint ou LibreOffice de verdade aqui).
#![cfg(unix)]

use std::ffi::OsString;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::mpsc;
use std::time::Duration;

use base64::Engine;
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

const PPTX: &str = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
const PNG_B64: &str = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const EXPIROU: &str = "Prévia expirou: gere de novo";
const SEM_SLIDE: &str = "Nenhum slide gerado ainda";

fn png() -> Vec<u8> {
    base64::engine::general_purpose::STANDARD
        .decode(PNG_B64)
        .unwrap()
}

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

fn comando(raiz: &Path, path: Option<&OsString>) -> Command {
    let mut c = Command::new(env!("CARGO_BIN_EXE_central"));
    let nao = raiz.join("inexistente");
    c.env("PORT", "0")
        .env("CENTRAL_DADOS", raiz.join("dados"))
        .env("CENTRAL_LOCAL", raiz.join("local"))
        .env("CENTRAL_LOGS", raiz.join("logs"))
        .env("CENTRAL_DIST", raiz.join("dist"))
        .env("CENTRAL_CONFIG", raiz.join("central.json"))
        .env("CENTRAL_AJUDANTE_DIR", manifesto().join("ajudante"))
        .env("CENTRAL_REPORTS_DIR", raiz.join("reports"))
        .env("CENTRAL_PROGRAMACAO_DIR", raiz.join("programacao"))
        .env("CENTRAL_ORGANOGRAMA", raiz.join("organograma.html"))
        .env("TMPDIR", raiz.join("tmp"))
        .env("GD_MCP_DIR", nao.join("greendocs"))
        .env("HOME", nao.join("perfil"))
        .env_remove("PPTXGEN_DIR")
        .env_remove("CENTRAL_BANCO")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    if let Some(p) = path {
        c.env("PATH", p);
    }
    c
}

fn gravar(alvo: PathBuf, conteudo: impl AsRef<[u8]>) {
    std::fs::create_dir_all(alvo.parent().unwrap()).unwrap();
    std::fs::write(alvo, conteudo).unwrap();
}

/// O node que roda os testes (para o atalho do PATH restrito).
fn node() -> PathBuf {
    let s = Command::new("node")
        .args(["-p", "process.execPath"])
        .output()
        .expect("rodar o node");
    PathBuf::from(String::from_utf8(s.stdout).unwrap().trim())
}

/// Sobe o servidor com a configuração de exemplo, a arte da marca de 1 pixel e um projeto com um item de material.
/// `path`: o PATH do servidor (e dos ajudantes que ele roda); None mantém o do teste.
fn subir_com(path: impl FnOnce(&Path) -> Option<OsString>) -> Servidor {
    let t = tempfile::tempdir().unwrap();
    let raiz = t.path().to_path_buf();
    gravar(raiz.join("dist/index.html"), "<html>front</html>");
    let mut cfg: Value = serde_json::from_str(
        &std::fs::read_to_string(manifesto().join("../config/central.exemplo.json")).unwrap(),
    )
    .unwrap();
    let marca = raiz.join("marca");
    std::fs::create_dir_all(&marca).unwrap();
    for nome in cfg["marca"]["arquivos"].as_object().unwrap().values() {
        let nome = nome.as_str().unwrap();
        if nome.contains('.') {
            gravar(marca.join(nome), png());
        }
    }
    cfg["marca"]["pasta"] = json!(marca);
    // a campainha da ponte no próprio PC (o exemplo não tem ponte.ntfy, e o padrão é o ntfy público)
    cfg["ponte"] = json!({ "ntfy": "http://127.0.0.1:9" });
    gravar(raiz.join("central.json"), cfg.to_string());
    gravar(
        raiz.join("dados/acesso/usuarios.json"),
        format!(
            r#"{{"usuarios":[{{"id":"usuario-teste-1","email":"pessoa@teste.com","nome":"Pessoa editor","papel":"editor","ativo":true,"trocarSenha":false,"criadoEm":"2026-01-01T00:00:00.000Z","sal":"{SAL_NODE}","hash":"{HASH_NODE}","senhaDesde":"2026-01-01T00:00:00.000Z","sessaoVersao":0}},{{"id":"usuario-teste-2","email":"leitor@teste.com","nome":"Pessoa leitor","papel":"leitor","ativo":true,"trocarSenha":false,"criadoEm":"2026-01-01T00:00:00.000Z","sal":"{SAL_NODE}","hash":"{HASH_NODE}","senhaDesde":"2026-01-01T00:00:00.000Z","sessaoVersao":0}}]}}"#
        ),
    );
    gravar(
        raiz.join("dados/projetos/p_mat.json"),
        json!({
            "id": "p_mat", "nome": "Projeto Exemplo A",
            "materiais": { "itens": [{ "id": "m1", "tipo": "tag", "aba": "PEDIDO A", "tagPai": "700-01",
                "campos": { "DESCRICAO": "Item exemplo" } }] },
            "criadoEm": "2026-01-01T00:00:00.000Z", "atualizadoEm": "2026-01-02T00:00:00.000Z",
        })
        .to_string(),
    );
    // páginas do organograma: um projeto com uma pessoa na equipe e um só com nome
    gravar(
        raiz.join("dados/pessoas/pe_um.json"),
        json!({ "id": "pe_um", "nome": "Pessoa Exemplo", "cargo": "Consultor",
            "criadoEm": "2026-01-01T00:00:00.000Z", "atualizadoEm": "2026-01-01T00:00:00.000Z" })
        .to_string(),
    );
    gravar(
        raiz.join("dados/projetos/p_teste1.json"),
        json!({ "id": "p_teste1", "nome": "Projeto Exemplo B",
            "equipe": [{ "pessoaId": "pe_um", "funcao": "Consultor", "area": "Engenharia" }],
            "criadoEm": "2026-01-01T00:00:00.000Z", "atualizadoEm": "2026-01-02T00:00:00.000Z" })
        .to_string(),
    );
    gravar(
        raiz.join("dados/projetos/p_vazio.json"),
        json!({ "id": "p_vazio", "nome": "Projeto Exemplo C",
            "criadoEm": "2026-01-01T00:00:00.000Z", "atualizadoEm": "2026-01-02T00:00:00.000Z" })
        .to_string(),
    );
    gravar(raiz.join("local/segredo-sessao"), format!("{SEGREDO}\n"));
    for p in ["reports", "programacao", "tmp"] {
        std::fs::create_dir_all(raiz.join(p)).unwrap();
    }
    let path = path(&raiz);
    let st = comando(&raiz, None)
        .arg("importar")
        .arg(raiz.join("dados"))
        .status()
        .expect("rodar o importar");
    assert!(st.success(), "importar saiu com {st}");

    let mut filho = comando(&raiz, path.as_ref())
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
        raiz,
        _pasta: t,
    }
}

fn subir() -> Servidor {
    subir_com(|_| None)
}

struct Resposta {
    status: u16,
    cabecalhos: String,
    corpo: Vec<u8>,
}

impl Resposta {
    /// O valor do cabeçalho (nome sem diferença de maiúsculas).
    fn cab(&self, nome: &str) -> Option<String> {
        self.cabecalhos.lines().find_map(|l| {
            let (k, v) = l.split_once(':')?;
            k.trim()
                .eq_ignore_ascii_case(nome)
                .then(|| v.trim().to_string())
        })
    }

    fn json(&self) -> Value {
        serde_json::from_slice(&self.corpo)
            .unwrap_or_else(|_| Value::String(String::from_utf8_lossy(&self.corpo).into_owned()))
    }
}

/// Status, cabeçalhos (texto cru) e corpo da resposta.
fn pedir_bytes(s: &Servidor, metodo: &str, caminho: &str, corpo: &str) -> Resposta {
    pedir_como(s, TOKEN_EDITOR, metodo, caminho, corpo)
}

/// O pedido com a sessão de `token` (vazio: sem cookie, o anônimo).
fn pedir_como(s: &Servidor, token: &str, metodo: &str, caminho: &str, corpo: &str) -> Resposta {
    let mut c = TcpStream::connect(("127.0.0.1", s.porta)).expect("conectar");
    c.set_read_timeout(Some(Duration::from_secs(120))).unwrap();
    let cookie = if token.is_empty() {
        String::new()
    } else {
        format!("Cookie: central_sessao={token}\r\n")
    };
    let req = format!(
        "{metodo} {caminho} HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nConnection: close\r\n\
         Content-Type: application/json\r\nX-Central: 1\r\n{cookie}\
         Content-Length: {}\r\n\r\n{corpo}",
        s.porta,
        corpo.len()
    );
    c.write_all(req.as_bytes()).unwrap();
    let mut bruto = Vec::new();
    let _ = c.read_to_end(&mut bruto);
    let fim = bruto
        .windows(4)
        .position(|w| w == b"\r\n\r\n")
        .expect("resposta sem cabeçalho");
    let cabecalhos = String::from_utf8_lossy(&bruto[..fim]).into_owned();
    let status = cabecalhos
        .split_whitespace()
        .nth(1)
        .and_then(|n| n.parse().ok())
        .unwrap_or(0);
    Resposta {
        status,
        cabecalhos,
        corpo: bruto[fim + 4..].to_vec(),
    }
}

fn pedir(s: &Servidor, metodo: &str, caminho: &str, corpo: &str) -> (u16, Value) {
    let r = pedir_bytes(s, metodo, caminho, corpo);
    let v = if r.corpo.is_empty() {
        Value::Null
    } else {
        r.json()
    };
    (r.status, v)
}

fn erro(m: &str) -> Value {
    json!({ "erro": m })
}

/// `decodeURIComponent`
fn decodificar(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::new();
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            out.push(u8::from_str_radix(&s[i + 1..i + 3], 16).unwrap());
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8(out).unwrap()
}

/// As partes de um zip (nome e conteúdo inflado), lidas pelo diretório central.
fn partes_do_zip(zip: &[u8]) -> Vec<(String, Vec<u8>)> {
    let u16_em = |i: usize| u16::from_le_bytes([zip[i], zip[i + 1]]) as usize;
    let u32_em = |i: usize| u32::from_le_bytes(zip[i..i + 4].try_into().unwrap()) as usize;
    assert_eq!(&zip[..4], b"PK\x03\x04", "não é zip");
    let fim = (0..=zip.len() - 22)
        .rev()
        .find(|&i| zip[i..i + 4] == *b"PK\x05\x06")
        .expect("zip sem o fim do diretório central");
    let total = u16_em(fim + 10);
    let mut p = u32_em(fim + 16);
    let mut partes = Vec::new();
    for _ in 0..total {
        assert_eq!(&zip[p..p + 4], b"PK\x01\x02");
        let metodo = u16_em(p + 10);
        let comprimido = u32_em(p + 20);
        let (n, extra, coment) = (u16_em(p + 28), u16_em(p + 30), u16_em(p + 32));
        let local = u32_em(p + 42);
        let nome = String::from_utf8_lossy(&zip[p + 46..p + 46 + n]).into_owned();
        let inicio = local + 30 + u16_em(local + 26) + u16_em(local + 28);
        let dado = &zip[inicio..inicio + comprimido];
        let conteudo = match metodo {
            0 => dado.to_vec(),
            8 => {
                let mut v = Vec::new();
                flate2::read::DeflateDecoder::new(dado)
                    .read_to_end(&mut v)
                    .unwrap();
                v
            }
            m => panic!("método de compressão {m} em {nome}"),
        };
        partes.push((nome, conteudo));
        p += 46 + n + extra + coment;
    }
    partes
}

/// O PPTX tem as partes mínimas e o tipo de apresentação no `[Content_Types].xml`.
fn confere_pptx(zip: &[u8]) {
    let partes = partes_do_zip(zip);
    let nomes: Vec<&str> = partes.iter().map(|(n, _)| n.as_str()).collect();
    for k in [
        "[Content_Types].xml",
        "ppt/presentation.xml",
        "ppt/slides/slide1.xml",
    ] {
        assert!(nomes.contains(&k), "falta {k} em {nomes:?}");
    }
    let tipos = &partes
        .iter()
        .find(|(n, _)| n == "[Content_Types].xml")
        .unwrap()
        .1;
    assert!(String::from_utf8_lossy(tipos).contains("presentationml.presentation.main+xml"));
}

/// 200 de PPTX com o nome dado, gravado dentro de `pasta`, e X-Arquivo só com o nome (o caminho do servidor não
/// sai); devolve o corpo.
fn confere_anexo(r: &Resposta, nome: &str, pasta: &Path) -> Vec<u8> {
    assert_eq!(r.status, 200, "{}", String::from_utf8_lossy(&r.corpo));
    assert_eq!(r.cab("content-type").as_deref(), Some(PPTX));
    assert_eq!(r.cab("cache-control").as_deref(), Some("no-store"));
    assert_eq!(
        r.cab("content-disposition").map(|d| decodificar(&d)),
        Some(format!("attachment; filename*=UTF-8''{nome}"))
    );
    assert_eq!(r.cab("x-content-type-options").as_deref(), Some("nosniff"));
    let x = decodificar(&r.cab("x-arquivo").expect("sem X-Arquivo"));
    assert_eq!(x, nome);
    assert!(achar(pasta, nome), "{nome} fora de {pasta:?}");
    confere_pptx(&r.corpo);
    r.corpo.clone()
}

const REPORT: &str = r#"{"cliente":{"nome":"Cliente Exemplo"},"mes":"2026-01","itens":[]}"#;

#[test]
fn report_gera_pptx_que_abre_no_office() {
    let s = subir();
    let r = pedir_bytes(&s, "POST", "/api/reports/pptx", REPORT);
    assert_eq!(
        r.cab("content-disposition").as_deref(),
        Some("attachment; filename*=UTF-8''Cliente_Exemplo_jan2026.pptx"),
        "{}",
        String::from_utf8_lossy(&r.corpo)
    );
    confere_anexo(&r, "Cliente_Exemplo_jan2026.pptx", &s.raiz.join("reports"));
}

#[test]
fn report_de_projeto_so_com_nome() {
    let s = subir();
    for itens in [
        json!([{ "nome": "Projeto Exemplo A" }]),
        json!([{ "nome": "Estudo Exemplo", "tipo": "fel" }]),
    ] {
        let corpo =
            json!({ "cliente": { "nome": "Cliente Exemplo" }, "mes": "2026-01", "itens": itens });
        let r = pedir_bytes(&s, "POST", "/api/reports/pptx", &corpo.to_string());
        confere_anexo(&r, "Cliente_Exemplo_jan2026.pptx", &s.raiz.join("reports"));
    }
}

#[test]
fn report_com_nome_pedido() {
    let s = subir();
    let corpo = json!({ "cliente": { "nome": "Cliente Exemplo" }, "mes": "2026-01", "itens": [],
        "nomeArquivo": "REPORT_DE_TESTE" });
    let r = pedir_bytes(&s, "POST", "/api/reports/pptx", &corpo.to_string());
    confere_anexo(&r, "REPORT_DE_TESTE.pptx", &s.raiz.join("reports"));
}

#[test]
fn report_recusado_pelo_gerador() {
    let s = subir();
    let url = "/api/reports/pptx";
    assert_eq!(
        pedir(&s, "POST", url, "{}"),
        (500, erro("Cliente sem nome"))
    );
    assert_eq!(
        pedir(
            &s,
            "POST",
            url,
            r#"{"cliente":{"nome":"Cliente Exemplo"},"mes":"janeiro"}"#
        ),
        (500, erro("Mês inválido (esperado AAAA-MM)"))
    );
    assert_eq!(
        pedir(&s, "POST", url, "{x"),
        (
            500,
            erro("Expected property name or '}' in JSON at position 1 (line 1 column 2)")
        )
    );
}

const PROGRAMACAO: &str = r#"{
  "inicio": "2026-01-05", "fim": "2026-01-09",
  "contagem": { "concluidos": 1, "parciais": 0, "semana": 1, "backlog": 0, "pendencias": 0 },
  "realizado": [{ "os": "OS-1", "nome": "Projeto Exemplo A", "consultor": "Pessoa Teste 1", "projetista": "Pessoa Teste 2", "prioridade": false, "situacao": "Concluído" }],
  "semana": [{ "os": "OS-2", "nome": "Projeto Exemplo B", "consultor": "Pessoa Teste 1", "projetista": "Pessoa Teste 3", "prioridade": true, "situacao": "Em andamento" }],
  "backlog": [], "pendencias": []
}"#;

const ORGANOGRAMA: &str = r##"{ "titulo": "Equipe de teste", "layout": {
  "largura": 600, "altura": 200,
  "colunas": [{ "x": 0, "w": 280, "area": "Engenharia" }, { "x": 300, "w": 280, "area": "Implantacao" }],
  "linhas": [{ "x1": 140, "y1": 60, "x2": 140, "y2": 100 }],
  "caixas": [{ "x": 10, "y": 50, "w": 260, "h": 60, "funcao": "Consultor", "nome": "Pessoa Teste 1", "empresa": "Empresa Teste", "cor": { "forte": "#16874A", "suave": "#E8F3EC" } }]
} }"##;

#[test]
fn slides_da_programacao_e_do_organograma() {
    let s = subir();
    let r = pedir_bytes(&s, "POST", "/api/programacao/slide", PROGRAMACAO);
    confere_anexo(
        &r,
        "Slide_Programacao_2026-01-05.pptx",
        &s.raiz.join("programacao"),
    );
    let r = pedir_bytes(&s, "POST", "/api/organograma/pptx", ORGANOGRAMA);
    confere_anexo(&r, "Equipe de teste.pptx", &s.raiz.join("tmp"));
    assert_eq!(
        pedir(
            &s,
            "POST",
            "/api/programacao/slide",
            r#"{"inicio":"amanha"}"#
        ),
        (500, erro("Semana inválida"))
    );
    assert_eq!(
        pedir(
            &s,
            "POST",
            "/api/organograma/pptx",
            r#"{"titulo":"Equipe de teste"}"#
        ),
        (500, erro("Organograma vazio."))
    );
    assert_eq!(
        pedir(&s, "POST", "/api/organograma/pptx", "null"),
        (
            500,
            erro("Cannot destructure property 'titulo' of 'object null' as it is null.")
        )
    );
}

#[test]
fn planilha_xlsx_abre_no_office() {
    let s = subir();
    // o modelo feito pelo exceljs do contêiner, achado a partir de server/materiais.mjs
    let materiais = std::fs::canonicalize(manifesto().join("../server/materiais.mjs")).unwrap();
    let modelo = s.raiz.join("dados/materiais/modelos/tag.xlsx");
    std::fs::create_dir_all(modelo.parent().unwrap()).unwrap();
    let script = s.raiz.join("modelo.mjs");
    gravar(
        script.clone(),
        r#"import { createRequire } from "node:module"
const ExcelJS = createRequire(process.argv[2])("exceljs")
const wb = new ExcelJS.Workbook()
const ws = wb.addWorksheet("PEDIDO A")
ws.getCell("C7").value = "TAG PAI"
ws.getCell("D7").value = "DESCRICAO"
ws.getCell("C8").value = "700-00"
ws.getCell("D8").value = "Descrição de exemplo"
await wb.xlsx.writeFile(process.argv[3])
"#,
    );
    let st = Command::new("node")
        .arg(&script)
        .arg(&materiais)
        .arg(&modelo)
        .status()
        .unwrap();
    assert!(st.success(), "o node não gerou o modelo");
    let (status, v) = pedir(
        &s,
        "POST",
        "/api/materiais/planilha",
        r#"{"projetoId":"p_mat","tipo":"tag","ids":["m1"]}"#,
    );
    assert_eq!(status, 200, "{v}");
    let b64 = v["base64"].as_str().expect("sem base64");
    let zip = base64::engine::general_purpose::STANDARD
        .decode(b64)
        .unwrap();
    let nomes: Vec<String> = partes_do_zip(&zip).into_iter().map(|(n, _)| n).collect();
    for k in [
        "[Content_Types].xml",
        "xl/workbook.xml",
        "xl/worksheets/sheet1.xml",
    ] {
        assert!(nomes.iter().any(|n| n == k), "falta {k} em {nomes:?}");
    }
}

/// Pasta com um atalho para o node (o ajudante roda) e mais nada.
fn so_o_node(raiz: &Path) -> PathBuf {
    let bin = raiz.join("so-node");
    std::fs::create_dir_all(&bin).unwrap();
    std::os::unix::fs::symlink(node(), bin.join("node")).unwrap();
    bin
}

fn executavel(alvo: PathBuf, texto: &str) {
    use std::os::unix::fs::PermissionsExt;
    gravar(alvo.clone(), texto);
    std::fs::set_permissions(alvo, std::fs::Permissions::from_mode(0o755)).unwrap();
}

#[test]
fn previa_sem_libreoffice_500() {
    let s = subir_com(|raiz| Some(so_o_node(raiz).into_os_string()));
    assert_eq!(
        pedir(&s, "POST", "/api/reports/previa", REPORT),
        (
            500,
            erro("Este servidor não tem o LibreOffice para gerar a prévia: baixe a apresentação pelo botão do PPTX")
        )
    );
}

#[test]
fn duas_previas_ao_mesmo_tempo() {
    let s = subir_com(|raiz| {
        let bin = raiz.join("falsos");
        gravar(raiz.join("um.png"), png());
        executavel(
            bin.join("soffice"),
            r#"#!/bin/sh
# soffice falso: grava <outdir>/<nome>.pdf
while [ $# -gt 0 ]; do
  case "$1" in
    --outdir) shift; saida="$1" ;;
    *) arquivo="$1" ;;
  esac
  shift
done
nome="${arquivo##*/}"
printf 'pdf falso' > "$saida/${nome%.*}.pdf"
"#,
        );
        executavel(
            bin.join("pdftoppm"),
            &format!(
                r#"#!/bin/sh
# pdftoppm falso: o último argumento é o prefixo; duas páginas com o PNG de 1 pixel
for a in "$@"; do prefixo="$a"; done
cat '{png}' > "$prefixo-1.png"
cat '{png}' > "$prefixo-2.png"
"#,
                png = raiz.join("um.png").display()
            ),
        );
        let mut path = bin.into_os_string();
        path.push(":");
        path.push(std::env::var_os("PATH").unwrap_or_default());
        Some(path)
    });
    let s = std::sync::Arc::new(s);
    let fios: Vec<_> = (0..2)
        .map(|_| {
            let s = s.clone();
            std::thread::spawn(move || pedir(&s, "POST", "/api/reports/previa", REPORT))
        })
        .collect();
    let respostas: Vec<(u16, Value)> = fios.into_iter().map(|f| f.join().unwrap()).collect();
    let mut ids = Vec::new();
    for (status, v) in &respostas {
        assert_eq!(*status, 201, "{v}");
        assert_eq!(v["slides"], json!(2), "{v}");
        let id = v["id"].as_str().unwrap().to_string();
        assert_eq!(v, &json!({ "id": id, "slides": 2 }));
        ids.push(id);
    }
    assert_ne!(ids[0], ids[1]);
    for id in &ids {
        for (n, arquivo) in [("1", "slide1.png"), ("002", "slide2.png")] {
            let r = pedir_bytes(&s, "GET", &format!("/api/reports/previa/{id}/{n}"), "");
            assert_eq!(r.status, 200);
            assert_eq!(r.cab("content-type").as_deref(), Some("image/png"));
            assert_eq!(
                r.cab("content-disposition"),
                Some(format!("inline; filename*=UTF-8''{arquivo}"))
            );
            assert_eq!(r.cab("x-arquivo"), None);
            assert_eq!(r.corpo, png());
        }
    }
}

#[test]
fn previa_valida_id_e_numero() {
    let s = subir();
    let base = "/api/reports/previa";
    for c in [
        "zzz/1",
        "aaaaaaaaaaaa/abc",
        "AAAAAAAAAAAA/1",
        "aaaaaaaaaaaa/1234",
    ] {
        assert_eq!(
            pedir(&s, "GET", &format!("{base}/{c}"), ""),
            (400, erro("Prévia inválida")),
            "{c}"
        );
    }
    assert_eq!(
        pedir(&s, "GET", &format!("{base}/aaaaaaaaaaaa/1"), ""),
        (404, erro(EXPIROU))
    );
    gravar(
        s.raiz.join("tmp/central-previa/bbbbbbbbbbbb/slide1.png"),
        png(),
    );
    for n in ["1", "001", "1/resto"] {
        let r = pedir_bytes(&s, "GET", &format!("{base}/bbbbbbbbbbbb/{n}"), "");
        assert_eq!(r.status, 200, "{n}");
        assert_eq!(r.cab("content-type").as_deref(), Some("image/png"));
        assert_eq!(r.corpo, png());
    }
    assert_eq!(
        pedir(&s, "GET", &format!("{base}/bbbbbbbbbbbb/2"), ""),
        (404, erro(EXPIROU))
    );
}

#[test]
fn slide_da_reuniao() {
    let s = subir();
    let url = "/api/status-engenharia/slide";
    assert_eq!(pedir(&s, "GET", url, ""), (404, erro(SEM_SLIDE)));
    let coleta = |slide: Value| {
        gravar(
            s.raiz.join("dados/integracoes/greendocs/ultimo.json"),
            json!({ "data": "2026-01-11", "statusEquipe": { "arquivos": { "slide": slide } } })
                .to_string(),
        )
    };
    let txt = s.raiz.join("slides/status.txt");
    gravar(txt.clone(), "texto");
    coleta(json!(txt));
    assert_eq!(pedir(&s, "GET", url, ""), (404, erro(SEM_SLIDE)));
    coleta(json!(5));
    assert_eq!(pedir(&s, "GET", url, ""), (404, erro(SEM_SLIDE)));
    coleta(json!(s.raiz.join("slides/que-nao-existe.pptx")));
    let (status, v) = pedir(&s, "GET", url, "");
    assert_eq!(status, 404);
    assert!(
        v["erro"]
            .as_str()
            .unwrap()
            .starts_with("Slide não encontrado ("),
        "{v}"
    );
    let pptx = s.raiz.join("slides/Status Semanal.PPTX");
    gravar(pptx.clone(), b"PK\x03\x04 slide de teste");
    coleta(json!(pptx));
    let r = pedir_bytes(&s, "GET", url, "");
    assert_eq!(r.status, 200);
    assert_eq!(r.cab("content-type").as_deref(), Some(PPTX));
    assert_eq!(
        r.cab("content-disposition").as_deref(),
        Some("attachment; filename*=UTF-8''Status%20Semanal.PPTX")
    );
    assert_eq!(r.cab("x-arquivo"), None);
    assert_eq!(r.corpo, b"PK\x03\x04 slide de teste");
}

#[test]
fn outro_metodo_vai_para_a_colecao() {
    let s = subir();
    // o roteador das coleções responde pelo registro "pptx" de "reports" (o Node também cai nele)
    let versao = "Mande a versão lida (versao = atualizadoEm) ou forcar: true";
    for (metodo, caminho, mensagem) in [
        ("GET", "/api/reports/pptx", "Id inválido: pptx"),
        ("PUT", "/api/reports/pptx", versao),
        ("GET", "/api/reports/previa", "Id inválido: previa"),
    ] {
        assert_eq!(
            pedir(&s, metodo, caminho, "{}"),
            (400, erro(mensagem)),
            "{metodo} {caminho}"
        );
    }
    // POST com o id da prévia e GET sem o número: a mesma resposta das coleções para outro nome
    for (metodo, caminho, outro) in [
        (
            "POST",
            "/api/reports/previa/aaaaaaaaaaaa",
            "/api/reports/outra/aaaaaaaaaaaa",
        ),
        (
            "GET",
            "/api/reports/previa/aaaaaaaaaaaa",
            "/api/reports/outra/aaaaaaaaaaaa",
        ),
    ] {
        let (st, v) = pedir(&s, metodo, caminho, "{}");
        let (st2, v2) = pedir(&s, metodo, outro, "{}");
        assert_eq!(st, st2, "{metodo} {caminho}");
        assert_eq!(
            v["erro"].as_str().map(|m| m.replace("previa", "outra")),
            v2["erro"].as_str().map(str::to_string),
            "{metodo} {caminho}"
        );
    }
    for caminho in ["/api/programacao/slide", "/api/organograma/pptx"] {
        let outro = format!("{caminho}-outro");
        assert_eq!(
            pedir(&s, "GET", caminho, "").0,
            pedir(&s, "GET", &outro, "").0,
            "{caminho}"
        );
    }
}

// ------------------------------------------------------------------ fotos do report

const FOTOS: &str = "/api/reports/fotos/r_teste1";

fn foto(nome: &str, bytes: &[u8]) -> String {
    json!({ "nome": nome, "base64": base64::engine::general_purpose::STANDARD.encode(bytes) })
        .to_string()
}

/// Os nomes dos arquivos na pasta das fotos do report (ordenados).
fn nomes_na_pasta(s: &Servidor) -> Vec<String> {
    let mut v: Vec<String> = std::fs::read_dir(s.raiz.join("dados/reports-fotos/r_teste1"))
        .map(|l| {
            l.map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
                .collect()
        })
        .unwrap_or_default();
    v.sort();
    v
}

/// A foto volta inline, com o tipo pela extensão e sem `X-Arquivo`.
fn confere_foto(r: &Resposta, nome: &str, tipo: &str) {
    assert_eq!(r.status, 200, "{}", String::from_utf8_lossy(&r.corpo));
    assert_eq!(r.cab("content-type").as_deref(), Some(tipo));
    assert_eq!(r.cab("cache-control").as_deref(), Some("no-store"));
    assert_eq!(
        r.cab("content-disposition").map(|d| decodificar(&d)),
        Some(format!("inline; filename*=UTF-8''{nome}"))
    );
    assert_eq!(r.cab("x-arquivo"), None);
    assert_eq!(r.corpo, png());
}

#[test]
fn fotos_do_report_na_ordem_do_contrato() {
    let s = subir();
    let p = png();
    assert_eq!(
        pedir(&s, "POST", FOTOS, &foto("a.png", b"")),
        (400, erro("Foto vazia"))
    );
    assert_eq!(
        pedir(&s, "POST", FOTOS, &foto("a.gif", &p)),
        (400, erro("A foto precisa ser JPG ou PNG"))
    );
    assert_eq!(
        pedir(
            &s,
            "POST",
            "/api/reports/fotos/xx",
            &foto("foto de teste.png", &p)
        ),
        (400, erro("Report inválido"))
    );
    for esperado in ["foto_de_teste.png", "foto_de_teste_2.png"] {
        assert_eq!(
            pedir(&s, "POST", FOTOS, &foto("foto de teste.png", &p)),
            (201, json!({ "nome": esperado }))
        );
    }
    assert_eq!(
        pedir(&s, "POST", FOTOS, &foto("Foto Ã.jpeg", &p)),
        (201, json!({ "nome": "Foto_A.jpg" }))
    );
    let lida = pedir_bytes(&s, "GET", &format!("{FOTOS}/foto_de_teste.png"), "");
    confere_foto(&lida, "foto_de_teste.png", "image/png");
    let jpg = pedir_bytes(&s, "GET", &format!("{FOTOS}/Foto_A.jpg"), "");
    confere_foto(&jpg, "Foto_A.jpg", "image/jpeg");
    let do_leitor = pedir_como(
        &s,
        TOKEN_LEITOR,
        "GET",
        &format!("{FOTOS}/foto_de_teste.png"),
        "",
    );
    confere_foto(&do_leitor, "foto_de_teste.png", "image/png");
    assert_eq!(
        pedir_como(&s, TOKEN_LEITOR, "POST", FOTOS, &foto("b.png", &p)).status,
        403
    );
    let url = format!("{FOTOS}/foto_de_teste_2.png");
    assert_eq!(pedir_como(&s, TOKEN_LEITOR, "DELETE", &url, "").status, 403);
    assert_eq!(
        pedir(&s, "GET", &format!("{FOTOS}/outra.png"), ""),
        (404, erro("Foto não encontrada"))
    );
    assert_eq!(
        pedir(&s, "GET", &format!("{FOTOS}/outra.txt"), ""),
        (400, erro("Foto inválida"))
    );
    assert_eq!(
        pedir(&s, "DELETE", &format!("{FOTOS}/outra.txt"), ""),
        (400, erro("Foto inválida"))
    );
    assert_eq!(
        pedir(&s, "GET", "/api/reports/fotos/xx/a.png", ""),
        (400, erro("Report inválido"))
    );
    assert_eq!(pedir(&s, "DELETE", &url, ""), (204, Value::Null));
    assert_eq!(
        pedir(&s, "GET", &url, ""),
        (404, erro("Foto não encontrada"))
    );
    assert_eq!(pedir(&s, "DELETE", &url, ""), (204, Value::Null));
    let outra = pedir_bytes(&s, "GET", &format!("{FOTOS}/foto_de_teste.png"), "");
    confere_foto(&outra, "foto_de_teste.png", "image/png");
    assert_eq!(nomes_na_pasta(&s), ["Foto_A.jpg", "foto_de_teste.png"]);
}

#[test]
fn foto_de_8_mib_passa_e_8_mib_mais_1_nao() {
    let s = subir();
    let mut grande = vec![7u8; 8 * 1024 * 1024];
    assert_eq!(
        pedir(&s, "POST", FOTOS, &foto("grande.png", &grande)),
        (201, json!({ "nome": "grande.png" }))
    );
    assert_eq!(
        std::fs::metadata(s.raiz.join("dados/reports-fotos/r_teste1/grande.png"))
            .unwrap()
            .len(),
        8_388_608
    );
    grande.push(7);
    assert_eq!(
        pedir(&s, "POST", FOTOS, &foto("grande.png", &grande)),
        (400, erro("Foto maior que 8 MB"))
    );
    assert_eq!(nomes_na_pasta(&s), ["grande.png"]);
}

#[test]
fn nome_com_caminho_fica_na_pasta() {
    let s = subir();
    let sentinela = s.raiz.join("dados/reports-fotos/x.png");
    gravar(sentinela.clone(), "sentinela");
    assert_eq!(
        pedir(&s, "POST", FOTOS, &foto("../../x.png", &png())),
        (201, json!({ "nome": "x.png" }))
    );
    assert_eq!(nomes_na_pasta(&s), ["x.png"]);
    for nome in ["..%2Fx.png", "a%5Cb.png", "%2Fetc%2Fx.png"] {
        let url = format!("{FOTOS}/{nome}");
        assert_eq!(
            pedir(&s, "GET", &url, ""),
            (400, erro("Foto inválida")),
            "GET {nome}"
        );
        assert_eq!(
            pedir(&s, "DELETE", &url, ""),
            (400, erro("Foto inválida")),
            "DELETE {nome}"
        );
    }
    assert_eq!(std::fs::read_to_string(&sentinela).unwrap(), "sentinela");
    assert_eq!(nomes_na_pasta(&s), ["x.png"]);
}

#[test]
fn ordem_das_mensagens() {
    let s = subir();
    assert_eq!(
        pedir(&s, "POST", FOTOS, r#"{"nome":"a.gif","base64":""}"#),
        (400, erro("Foto vazia"))
    );
    assert_eq!(
        pedir(&s, "POST", "/api/reports/fotos/xx", &foto("a.gif", &png())),
        (400, erro("Report inválido"))
    );
    assert_eq!(
        pedir(&s, "POST", FOTOS, "null"),
        (
            400,
            erro("Cannot destructure property 'nome' of 'object null' as it is null.")
        )
    );
    assert_eq!(
        pedir(&s, "POST", FOTOS, "{"),
        (
            400,
            erro("Expected property name or '}' in JSON at position 1 (line 1 column 2)")
        )
    );
    // corpo vazio é `{}`: sem base64, foto vazia
    assert_eq!(pedir(&s, "POST", FOTOS, ""), (400, erro("Foto vazia")));
}

#[test]
fn dois_envios_do_mesmo_nome_juntos() {
    let s = subir();
    let corpo = foto("a.png", &png());
    let nomes: Vec<Value> = std::thread::scope(|t| {
        let h: Vec<_> = (0..2)
            .map(|_| t.spawn(|| pedir(&s, "POST", FOTOS, &corpo)))
            .collect();
        h.into_iter()
            .map(|h| {
                let (st, v) = h.join().unwrap();
                assert_eq!(st, 201, "{v}");
                v["nome"].clone()
            })
            .collect()
    });
    let mut nomes: Vec<&str> = nomes.iter().map(|v| v.as_str().unwrap()).collect();
    nomes.sort();
    assert_eq!(nomes, ["a.png", "a_2.png"]);
    assert_eq!(nomes_na_pasta(&s), ["a.png", "a_2.png"]);
}

// ------------------------------------------------------------------------------------------ páginas do organograma

/// O organograma.html mínimo do contrato (contrato/casos/relatorios.test.mjs), só com o que a página procura.
const ORGANOGRAMA_HTML: &str = r#"<!doctype html><html><head><title>Organograma de teste</title></head><body>
<button id="btn-ajustar">Ajustar</button>
<script>
const GRUPOS_VISUAIS = [
  { nome: "x" },
];
function rotuloCabecalho(pessoa) {
  return pessoa.grupo || ROTULOS_PAPEL[pessoa.papel] || pessoa.papel;
}
</script></body></html>
"#;

fn plantar_organograma(s: &Servidor, html: &str) {
    gravar(s.raiz.join("organograma.html"), html);
}

/// 200 com a página HTML (tipo, `no-store`) e o trecho no corpo.
fn confere_pagina(r: &Resposta, trecho: &str) {
    let corpo = String::from_utf8_lossy(&r.corpo);
    assert_eq!(r.status, 200, "{corpo}");
    assert_eq!(
        r.cab("content-type").as_deref(),
        Some("text/html; charset=utf-8")
    );
    assert_eq!(r.cab("cache-control").as_deref(), Some("no-store"));
    assert!(corpo.contains(trecho), "sem {trecho:?} em {corpo}");
}

/// 500 com `{ erro }` em texto e a resposta inteira (a conexão não cai).
fn confere_erro_500(r: &Resposta) {
    assert_eq!(r.status, 500);
    let v = r.json();
    assert!(v["erro"].as_str().is_some_and(|e| !e.is_empty()), "{v}");
    assert_eq!(v.as_object().map(|o| o.len()), Some(1), "{v}");
}

#[test]
fn pagina_geral() {
    let s = subir();
    plantar_organograma(&s, ORGANOGRAMA_HTML);
    let r = pedir_bytes(&s, "GET", "/organograma/geral", "");
    confere_pagina(&r, "Organograma de teste");
    confere_pagina(&r, "pessoa.cargo || pessoa.grupo");
    let r = pedir_como(&s, TOKEN_LEITOR, "GET", "/organograma/geral", "");
    confere_pagina(&r, "Organograma de teste");
}

/// O anônimo vai ao front (o portão; `/organograma` é página protegida), com os cabeçalhos do index.html do Node.
#[test]
fn anonimo_recebe_o_front() {
    let s = subir();
    plantar_organograma(&s, ORGANOGRAMA_HTML);
    for caminho in ["/organograma/geral", "/organograma/projeto/p_teste1"] {
        let r = pedir_como(&s, "", "GET", caminho, "");
        assert_eq!((r.status, r.cab("location").as_deref()), (302, Some("/")));
    }
    // o fetch segue o 302: o front vem com o tipo e o cache do index.html do Node
    let r = pedir_como(&s, "", "GET", "/", "");
    assert_eq!(r.status, 200);
    assert_eq!(String::from_utf8_lossy(&r.corpo), "<html>front</html>");
    assert_eq!(
        r.cab("content-type").as_deref(),
        Some("text/html; charset=utf-8")
    );
    assert_eq!(r.cab("cache-control").as_deref(), Some("no-cache"));
}

#[test]
fn pagina_geral_sem_arquivo_500() {
    let s = subir();
    confere_erro_500(&pedir_bytes(&s, "GET", "/organograma/geral", ""));
}

#[test]
fn pagina_do_projeto() {
    let s = subir();
    plantar_organograma(&s, ORGANOGRAMA_HTML);
    let r = pedir_bytes(&s, "GET", "/organograma/projeto/p_teste1", "");
    confere_pagina(&r, "a equipe do projeto p_teste1");
    confere_pagina(&r, "Pessoa Exemplo");
    confere_pagina(&r, "pessoa.cargo || pessoa.grupo");
    let r = pedir_como(&s, TOKEN_LEITOR, "GET", "/organograma/projeto/p_teste1", "");
    confere_pagina(&r, "a equipe do projeto p_teste1");
    // mais de um pedaço não é a página: segue para o front
    let r = pedir_bytes(&s, "GET", "/organograma/projeto/p_teste1/x", "");
    assert_eq!(String::from_utf8_lossy(&r.corpo), "<html>front</html>");
}

#[test]
fn pagina_de_projeto_sem_dados() {
    let s = subir();
    plantar_organograma(&s, ORGANOGRAMA_HTML);
    let r = pedir_bytes(&s, "GET", "/organograma/projeto/p_vazio", "");
    confere_pagina(&r, "a equipe do projeto p_vazio");
    confere_pagina(&r, "Projeto Exemplo C");
}

#[test]
fn projeto_invalido_ou_ausente() {
    let s = subir();
    assert_eq!(
        pedir(&s, "GET", "/organograma/projeto/nao", ""),
        (400, erro("Id inválido: nao"))
    );
    assert_eq!(
        pedir(&s, "GET", "/organograma/projeto/p_naoexiste", ""),
        (404, erro("Projeto não encontrado"))
    );
    confere_erro_500(&pedir_bytes(&s, "GET", "/organograma/projeto/p_teste1", ""));
}

#[test]
fn html_mudado_500() {
    let s = subir();
    plantar_organograma(
        &s,
        "<html><head></head><body><script></script></body></html>",
    );
    assert_eq!(
        pedir(&s, "GET", "/organograma/projeto/p_teste1", ""),
        (
            500,
            erro("O organograma.html mudou: não achei GRUPOS_VISUAIS.")
        )
    );
}

/// Se há um arquivo `nome` em `pasta` ou nas subpastas.
fn achar(pasta: &Path, nome: &str) -> bool {
    std::fs::read_dir(pasta).is_ok_and(|d| {
        d.flatten().any(|e| {
            let c = e.path();
            if c.is_dir() {
                achar(&c, nome)
            } else {
                e.file_name().to_string_lossy() == nome
            }
        })
    })
}
