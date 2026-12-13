//! Rotas de projeto (server/rotas/projetos-arquivos.mjs) contra o binário de verdade, nos caminhos que o contrato
//! não cobre: projeto inexistente em todas as rotas, o envio de arquivo com a pasta de projetos presente (o modo
//! do PC), o organograma gravado no banco, a ata devolvida como arquivo, o GreenDocs com a ponte configurada e as
//! rotas que no PC vão ao ajudante. O ajudante `projeto` é falso (em `CENTRAL_AJUDANTE_DIR`): registra o pedido em
//! chamadas.jsonl e responde o que o teste mandou.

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
const PASTA: &str = "0001 - Projeto Teste";
const NAO_ENCONTRADO: &str = "Projeto não encontrado";
/// Chave da ponte inventada (43 caracteres base64url); no disco vai só o sha256 dela, sem tópico (sem campainha).
const CHAVE_PC: &str = "chave-inventada-do-pc-de-teste-0123456789ab";

struct Servidor {
    filho: Child,
    porta: u16,
    raiz: PathBuf,
    _pasta: tempfile::TempDir,
}

impl Servidor {
    /// Os pedidos que o ajudante falso recebeu, um por chamada.
    fn chamadas(&self) -> Vec<Value> {
        std::fs::read_to_string(self.raiz.join("ajudante/chamadas.jsonl"))
            .unwrap_or_default()
            .lines()
            .map(|l| serde_json::from_str(l).unwrap())
            .collect()
    }

    fn projetos(&self) -> PathBuf {
        self.raiz.join("projetos")
    }
}

impl Drop for Servidor {
    fn drop(&mut self) {
        let _ = self.filho.kill();
        let _ = self.filho.wait();
    }
}

/// Como subir: com a pasta de projetos no disco (modo do PC) ou sem ela (nuvem), o corpo do ajudante falso
/// e se a ponte tem chave.
#[derive(Default)]
struct Opcoes {
    pasta_de_projetos: bool,
    ajudante: Option<&'static str>,
    ponte_com_chave: bool,
}

fn comando(raiz: &Path, o: &Opcoes) -> Command {
    let mut c = Command::new(env!("CARGO_BIN_EXE_central"));
    let nao = raiz.join("inexistente");
    c.env("PORT", "0")
        .env("CENTRAL_DADOS", raiz.join("dados"))
        .env("CENTRAL_LOCAL", raiz.join("local"))
        .env("CENTRAL_LOGS", raiz.join("logs"))
        .env("CENTRAL_DIST", raiz.join("dist"))
        .env("CENTRAL_CONFIG", raiz.join("central.json"))
        .env("CENTRAL_AJUDANTE_DIR", raiz.join("ajudante"))
        .env("CENTRAL_CRONOGRAMAS", nao.join("cronogramas"))
        .env("HOME", nao.join("perfil"))
        .env_remove("CENTRAL_BANCO")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    if o.pasta_de_projetos {
        c.env("CENTRAL_PROJETOS_DIR", raiz.join("projetos"));
    } else {
        c.env("CENTRAL_PROJETOS_DIR", nao.join("projetos"));
    }
    c
}

fn gravar(alvo: PathBuf, texto: &str) {
    std::fs::create_dir_all(alvo.parent().unwrap()).unwrap();
    std::fs::write(alvo, texto).unwrap();
}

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

/// Projetos: p_teste1 com a pasta e o cronograma ligados, p_teste2 sem pasta, p_teste3 com uma pasta que não
/// está no disco, p_teste4 com um nome de pasta que tenta sair de "01 - Projetos". Pessoa pe_a no cadastro.
fn subir(o: Opcoes) -> Servidor {
    let t = tempfile::tempdir().unwrap();
    let raiz = t.path().to_path_buf();
    gravar(raiz.join("dist/index.html"), "<html>front</html>");
    gravar(
        raiz.join("central.json"),
        r#"{"empresa":{"sigla":"EMPX","divisoes":["Engenharia","Implantação"],"pastaProjetos":"projetos"},"ponte":{"ntfy":"http://127.0.0.1:9"}}"#,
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
    reg(
        "projetos",
        "p_teste1",
        &format!(r#","nome":"Projeto Teste","pasta":"{PASTA}","cronograma":"C.mpp""#),
    );
    reg("projetos", "p_teste2", r#","nome":"Projeto Sem Pasta""#);
    reg(
        "projetos",
        "p_teste3",
        r#","nome":"Projeto Sumido","pasta":"0009 - Sumiu""#,
    );
    reg(
        "projetos",
        "p_teste4",
        r#","nome":"Projeto Fora","pasta":"../fora""#,
    );
    reg(
        "pessoas",
        "pe_a",
        r#","nome":"Pessoa Um","empresa":"Empresa A""#,
    );
    gravar(raiz.join("local/segredo-sessao"), &format!("{SEGREDO}\n"));
    if o.ponte_com_chave {
        gravar(
            raiz.join("local/ponte-chave.json"),
            &format!(r#"{{"hash":"{}"}}"#, sha256_hex(CHAVE_PC)),
        );
    }
    std::fs::create_dir_all(raiz.join("projetos").join(PASTA).join("Docs")).unwrap();
    if let Some(corpo) = o.ajudante {
        let comum = std::fs::read_to_string(
            Path::new(env!("CARGO_MANIFEST_DIR")).join("ajudante/comum.mjs"),
        )
        .unwrap();
        gravar(raiz.join("ajudante/comum.mjs"), &comum);
        gravar(raiz.join("ajudante/projeto.mjs"), &ajudante_falso(corpo));
    }
    let st = comando(&raiz, &o)
        .arg("importar")
        .arg(raiz.join("dados"))
        .status()
        .expect("rodar o importar");
    assert!(st.success(), "importar saiu com {st}");

    let mut filho = comando(&raiz, &o).spawn().expect("subir o binário");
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

/// Status, cabeçalhos (texto cru) e corpo da resposta.
fn pedir_bruto(s: &Servidor, metodo: &str, caminho: &str, corpo: &str) -> (u16, String, Vec<u8>) {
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
    let fim = bruto
        .windows(4)
        .position(|w| w == b"\r\n\r\n")
        .expect("resposta sem cabeçalho");
    let cab = String::from_utf8_lossy(&bruto[..fim]).into_owned();
    let status = cab
        .split_whitespace()
        .nth(1)
        .and_then(|n| n.parse().ok())
        .unwrap_or(0);
    (status, cab, bruto[fim + 4..].to_vec())
}

fn pedir(s: &Servidor, metodo: &str, caminho: &str, corpo: &str) -> (u16, Value) {
    let (status, _, corpo) = pedir_bruto(s, metodo, caminho, corpo);
    let texto = String::from_utf8_lossy(&corpo).into_owned();
    let valor = if texto.is_empty() {
        Value::Null
    } else {
        serde_json::from_str(&texto).unwrap_or(Value::String(texto))
    };
    (status, valor)
}

fn sha256_hex(t: &str) -> String {
    use sha2::Digest;
    sha2::Sha256::digest(t.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// O PC falso: fala com a ponte pelas rotas da chave.
fn pc(s: &Servidor, metodo: &str, caminho: &str, corpo: &str) -> (u16, Value) {
    let mut c = TcpStream::connect(("127.0.0.1", s.porta)).expect("conectar");
    c.set_read_timeout(Some(Duration::from_secs(30))).unwrap();
    let req = format!(
        "{metodo} {caminho} HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nConnection: close\r\n\
         Content-Type: application/json\r\nX-Central: 1\r\nAuthorization: Bearer {CHAVE_PC}\r\n\
         Content-Length: {}\r\n\r\n{corpo}",
        s.porta,
        corpo.len()
    );
    c.write_all(req.as_bytes()).unwrap();
    let mut bruto = Vec::new();
    let _ = c.read_to_end(&mut bruto);
    let texto = String::from_utf8_lossy(&bruto).into_owned();
    let (cab, corpo) = texto
        .split_once("\r\n\r\n")
        .expect("resposta sem cabeçalho");
    let status = cab
        .split_whitespace()
        .nth(1)
        .and_then(|n| n.parse().ok())
        .unwrap_or(0);
    (status, serde_json::from_str(corpo).unwrap_or(Value::Null))
}

/// O PC falso pega o próximo pedido da fila (espera até 10 s).
fn pc_pega(s: &Servidor) -> Value {
    for _ in 0..100 {
        let (st, v) = pc(s, "GET", "/api/ponte/pedido", "");
        assert_eq!(st, 200, "{v}");
        if !v["pedido"].is_null() {
            return v["pedido"].clone();
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    panic!("nenhum pedido chegou à fila em 10 s");
}

fn erro(m: &str) -> Value {
    json!({ "erro": m })
}

/// As 14 rotas de projeto: método, ação e corpo.
const ROTAS: [(&str, &str, &str); 14] = [
    ("GET", "arquivos", ""),
    ("GET", "pasta", ""),
    ("POST", "abrir", "{}"),
    ("GET", "sharepoint", ""),
    ("GET", "status-onedrive", ""),
    ("GET", "conteudo", ""),
    ("GET", "novidades", ""),
    ("GET", "greendocs-desenhos", ""),
    ("POST", "greendocs-desenhos", r#"{"docIds":[1]}"#),
    ("GET", "greendocs-andamento", ""),
    ("POST", "arquivo", r#"{"nome":"a.txt","base64":"YQ=="}"#),
    ("POST", "ata-implantacao", "{}"),
    ("PUT", "organograma", "{}"),
    ("GET", "cronograma", ""),
];

#[test]
fn projeto_inexistente_e_404_em_todas_as_rotas_nos_dois_modos() {
    for pasta_de_projetos in [false, true] {
        let s = subir(Opcoes {
            pasta_de_projetos,
            ajudante: Some(r#"return { nunca: true }"#),
            ..Opcoes::default()
        });
        for (metodo, acao, corpo) in ROTAS {
            let caminho = format!("/api/projetos/p_naoexiste/{acao}");
            let esperado = if acao == "cronograma" {
                erro("Projeto sem cronograma ligado")
            } else {
                erro(NAO_ENCONTRADO)
            };
            assert_eq!(
                pedir(&s, metodo, &caminho, corpo),
                (404, esperado),
                "{metodo} {caminho} (pasta de projetos: {pasta_de_projetos})"
            );
        }
        assert!(s.chamadas().is_empty(), "o ajudante não pode rodar");
    }
}

#[test]
fn envio_de_arquivo_grava_so_dentro_da_pasta_do_projeto() {
    let s = subir(Opcoes {
        pasta_de_projetos: true,
        ..Opcoes::default()
    });
    let base = s.projetos().join(PASTA);
    let url = "/api/projetos/p_teste1/arquivo";
    let enviar = |corpo: Value| pedir(&s, "POST", url, &corpo.to_string());

    let (st, r) = enviar(json!({ "nome": "Nota.txt", "base64": "dGV4dG8=" }));
    assert_eq!(st, 201, "{r}");
    assert_eq!(r["nome"], "Nota.txt");
    assert_eq!(
        PathBuf::from(r["arquivo"].as_str().unwrap()),
        base.join("Nota.txt")
    );
    assert_eq!(std::fs::read(base.join("Nota.txt")).unwrap(), b"texto");

    // nada é sobrescrito: o mesmo nome vira "(2)"
    let (st, r) = enviar(json!({ "nome": "Nota.txt", "base64": "b3V0cm8=" }));
    assert_eq!((st, r["nome"].clone()), (201, json!("Nota (2).txt")));
    assert_eq!(std::fs::read(base.join("Nota.txt")).unwrap(), b"texto");
    assert_eq!(std::fs::read(base.join("Nota (2).txt")).unwrap(), b"outro");

    // nome com pasta: só o nome fica, dentro da pasta do projeto
    let (st, r) = enviar(json!({ "nome": "../../fora.txt", "base64": "YQ==" }));
    assert_eq!((st, r["nome"].clone()), (201, json!("fora.txt")));
    assert!(base.join("fora.txt").exists());

    // na subpasta pedida
    let (st, r) = enviar(json!({ "nome": "Planta.pdf", "base64": "YQ==", "dir": "Docs" }));
    assert_eq!(st, 201, "{r}");
    assert!(base.join("Docs/Planta.pdf").exists());

    // recusas, com a mensagem do Node
    let casos = [
        (
            json!({ "nome": "virus.exe", "base64": "YQ==" }),
            "Arquivo .exe não é aceito (programa ou script).",
        ),
        (
            json!({ "nome": "script.PS1", "base64": "YQ==" }),
            "Arquivo .ps1 não é aceito (programa ou script).",
        ),
        (
            json!({ "nome": "...", "base64": "YQ==" }),
            "Nome de arquivo inválido.",
        ),
        (json!({ "nome": "a.txt", "base64": "" }), "Arquivo vazio."),
        (json!({ "nome": "a.txt" }), "Arquivo vazio."),
        (
            json!({ "nome": "a.txt", "base64": "YQ==", "dir": "../.." }),
            "Arquivo fora da pasta do projeto.",
        ),
        (
            json!({ "nome": "a.txt", "base64": "YQ==", "dir": "Docs/../../x" }),
            "Arquivo fora da pasta do projeto.",
        ),
        (
            json!({ "nome": "a.txt", "base64": "YQ==", "dir": "/tmp" }),
            "Arquivo inválido.",
        ),
        (
            json!({ "nome": "a.txt", "base64": "YQ==", "dir": "c:x" }),
            "Arquivo inválido.",
        ),
        (
            json!({ "nome": "a.txt", "base64": "YQ==", "dir": "Nada" }),
            "Subpasta não encontrada.",
        ),
    ];
    for (corpo, msg) in casos {
        assert_eq!(enviar(corpo.clone()), (400, erro(msg)), "{corpo}");
    }
    assert_eq!(
        pedir(&s, "POST", url, "null"),
        (
            400,
            erro("Cannot destructure property 'nome' of '(intermediate value)' as it is null.")
        )
    );
    assert_eq!(
        pedir(
            &s,
            "POST",
            "/api/projetos/p_teste3/arquivo",
            r#"{"nome":"a.txt","base64":"YQ=="}"#
        ),
        (
            400,
            erro("A pasta \"0009 - Sumiu\" não está mais em 01 - Projetos.")
        )
    );
    assert_eq!(
        pedir(
            &s,
            "POST",
            "/api/projetos/p_teste4/arquivo",
            r#"{"nome":"a.txt","base64":"YQ=="}"#
        ),
        (400, erro("Pasta do projeto inválida."))
    );

    // nada fora da pasta do projeto: em "projetos" só ela, e nada solto na raiz do teste
    let nomes: Vec<String> = std::fs::read_dir(s.projetos())
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    assert_eq!(nomes, [PASTA]);
    assert!(!s.raiz.join("fora.txt").exists());
    assert!(!s.raiz.join("x").exists());
}

#[cfg(unix)]
#[test]
fn subpasta_que_e_atalho_para_fora_e_recusada() {
    let s = subir(Opcoes {
        pasta_de_projetos: true,
        ..Opcoes::default()
    });
    let fora = s.raiz.join("fora");
    std::fs::create_dir_all(&fora).unwrap();
    std::os::unix::fs::symlink(&fora, s.projetos().join(PASTA).join("atalho")).unwrap();
    assert_eq!(
        pedir(
            &s,
            "POST",
            "/api/projetos/p_teste1/arquivo",
            r#"{"nome":"a.txt","base64":"YQ==","dir":"atalho"}"#
        ),
        (400, erro("Arquivo fora da pasta do projeto."))
    );
    assert_eq!(std::fs::read_dir(&fora).unwrap().count(), 0);
}

#[test]
fn na_nuvem_o_envio_e_recusado_e_metodo_sem_rota_responde_so_no_pc() {
    let s = subir(Opcoes::default());
    assert_eq!(
        pedir(
            &s,
            "POST",
            "/api/projetos/p_teste1/arquivo",
            r#"{"nome":"a.txt","base64":"YQ=="}"#
        ),
        (
            400,
            erro("Enviar arquivo só na Central do PC; aqui na nuvem, arraste direto na pasta do SharePoint (botão SharePoint).")
        )
    );
    // ação de arquivos com o método que ela não atende: pela lista do PC é "só no PC"
    assert_eq!(
        pedir(&s, "POST", "/api/projetos/p_teste1/arquivos", "{}"),
        (
            400,
            erro("Só na Central do PC: aqui na nuvem a lista vem do PC do trabalho e os arquivos abrem no SharePoint.")
        )
    );
    // abrir com corpo null: o desestruturar do Node falha dentro do try
    assert_eq!(
        pedir(&s, "POST", "/api/projetos/p_teste1/abrir", "null"),
        (
            400,
            erro("Cannot destructure property 'rel' of '(intermediate value)' as it is null.")
        )
    );
}

#[test]
fn organograma_grava_a_equipe_e_a_pessoa_nova() {
    let s = subir(Opcoes {
        ajudante: Some(
            r#"if (p.org?.falhar) throw new Error("falhou no Node")
  if (p.org?.invalido) return { equipe: [{ funcao: "Sem id" }], ajustes: {}, novas: [], atualizar: [] }
  return {
    equipe: [{ pessoaId: "pe_a", funcao: "Consultor" }, { pessoaId: "novo:tmp1", funcao: "Projetista", reportaA: "pe_a" }],
    ajustes: { "novo:tmp1": { ajuste: { dx: 8 } } },
    novas: [{ tmp: "novo:tmp1", nome: "Pessoa Nova", empresa: "Empresa B", divisao: "Engenharia" }],
    atualizar: [{ id: "pe_a", nome: "Pessoa Um Renomeada" }, { id: "pe_sumida", nome: "X" }],
  }"#,
        ),
        ..Opcoes::default()
    });
    let url = "/api/projetos/p_teste1/organograma";
    let org = json!({ "pessoas": [{ "id": "tmp1", "nome": "Pessoa Nova" }] });
    assert_eq!(
        pedir(&s, "PUT", url, &org.to_string()),
        (200, json!({ "ok": true, "pessoas": 2, "novas": 1 }))
    );

    // o que foi ao ajudante: o corpo, o projeto, o cadastro e as divisões da configuração
    let c = s.chamadas();
    assert_eq!(c.len(), 1);
    assert_eq!(c[0]["acao"], "organograma");
    assert_eq!(c[0]["org"], org);
    assert_eq!(c[0]["projeto"]["id"], "p_teste1");
    assert_eq!(c[0]["cadastro"][0]["id"], "pe_a");
    assert_eq!(c[0]["divisoes"], json!(["Engenharia", "Implantação"]));

    let (_, pessoas) = pedir(&s, "GET", "/api/pessoas", "");
    let regs = pessoas["registros"].as_array().unwrap();
    assert_eq!(regs.len(), 2);
    let nova = regs.iter().find(|p| p["nome"] == "Pessoa Nova").unwrap();
    assert_eq!(nova["origem"], "organograma");
    assert_eq!(nova["empresa"], "Empresa B");
    assert_eq!(nova["divisao"], "Engenharia");
    let id_nova = nova["id"].as_str().unwrap().to_string();
    assert_ne!(id_nova, "novo:tmp1");
    let a = regs.iter().find(|p| p["id"] == "pe_a").unwrap();
    assert_eq!(a["nome"], "Pessoa Um Renomeada");
    assert_eq!(a["empresa"], "Empresa A");

    let (_, p) = pedir(&s, "GET", "/api/projetos/p_teste1", "");
    assert_eq!(
        p["equipe"],
        json!([
            { "pessoaId": "pe_a", "funcao": "Consultor" },
            { "pessoaId": id_nova, "funcao": "Projetista", "reportaA": "pe_a" }
        ])
    );
    assert_eq!(
        p["organogramaAjustes"],
        json!({ id_nova.clone(): { "ajuste": { "dx": 8 } } })
    );
    assert_eq!(p["pasta"], PASTA);

    // equipe que o esquema recusa: 400 e o projeto fica como estava
    let (st, r) = pedir(&s, "PUT", url, r#"{"invalido":true}"#);
    assert_eq!(st, 400, "{r}");
    assert!(r["erro"].as_str().unwrap().contains("pessoaId"), "{r}");
    let (_, depois) = pedir(&s, "GET", "/api/projetos/p_teste1", "");
    assert_eq!(depois["equipe"], p["equipe"]);

    // erro do código do Node: 500 com a mensagem
    assert_eq!(
        pedir(&s, "PUT", url, r#"{"falhar":true}"#),
        (500, erro("falhou no Node"))
    );
    // JSON ruim: 400 sem chamar o ajudante
    let antes = s.chamadas().len();
    let (st, _) = pedir(&s, "PUT", url, "{ruim");
    assert_eq!(st, 400);
    assert_eq!(s.chamadas().len(), antes);
}

#[test]
fn ata_devolve_o_arquivo_gerado() {
    let s = subir(Opcoes {
        ajudante: Some(
            r#"if (p.celulas?.falhar) throw new Error("Falta o arquivo da marca")
  return { arquivo: "/pasta/0001 - Projeto Teste/13 - Implantação/Ata KOM interno.xlsx", nome: "Ata KOM interno.xlsx", base64: "UEsDBA==" }"#,
        ),
        ..Opcoes::default()
    });
    let url = "/api/projetos/p_teste1/ata-implantacao";
    let (st, cab, corpo) = pedir_bruto(
        &s,
        "POST",
        url,
        r#"{"celulas":{"A":{}},"hoje":"2026-01-12"}"#,
    );
    assert_eq!(st, 200, "{cab}");
    assert_eq!(corpo, b"PK\x03\x04");
    let cab = cab.to_lowercase();
    assert!(cab.contains(
        "content-type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    ));
    assert!(
        cab.contains("content-disposition: attachment; filename*=utf-8''ata%20kom%20interno.xlsx")
    );
    // só o nome: o caminho inteiro mostraria a pasta do servidor a quem está logado
    assert!(
        cab.lines()
            .any(|l| l.trim() == "x-arquivo: ata%20kom%20interno.xlsx"),
        "{cab}"
    );
    assert!(cab.contains("cache-control: no-store"));
    let c = s.chamadas();
    assert_eq!(c[0]["acao"], "ata");
    assert_eq!(c[0]["pasta"], PASTA);
    assert_eq!(c[0]["hoje"], "2026-01-12");
    assert_eq!(c[0]["celulas"], json!({ "A": {} }));
    assert_eq!(c[0]["projeto"]["id"], "p_teste1");

    // data fora do formato: vale hoje
    let (st, _, _) = pedir_bruto(&s, "POST", url, r#"{"celulas":{},"hoje":"12/01/2026"}"#);
    assert_eq!(st, 200);
    let hoje = s.chamadas()[1]["hoje"].as_str().unwrap().to_string();
    assert_eq!(hoje.len(), 10);
    assert!(hoje.starts_with("20"), "{hoje}");

    // tudo o que falha dentro do try é 500 com a mensagem
    assert_eq!(
        pedir(&s, "POST", url, r#"{"celulas":{"falhar":1}}"#),
        (500, erro("Falta o arquivo da marca"))
    );
    assert_eq!(
        pedir(&s, "POST", url, "null"),
        (
            500,
            erro("Cannot destructure property 'celulas' of '(intermediate value)' as it is null.")
        )
    );
    assert_eq!(
        pedir(&s, "POST", "/api/projetos/p_teste2/ata-implantacao", "{}"),
        (
            400,
            erro("Ligue a pasta do projeto (OneDrive) na configuração do projeto.")
        )
    );
}

#[test]
fn greendocs_com_a_ponte_confere_o_corpo_antes_da_fila() {
    let s = subir(Opcoes {
        ponte_com_chave: true,
        ..Opcoes::default()
    });
    let url = "/api/projetos/p_teste1/greendocs-desenhos";
    assert_eq!(
        pedir(&s, "POST", url, r#"{"docIds":[]}"#),
        (400, erro("Escolha ao menos um documento."))
    );
    assert_eq!(
        pedir(&s, "POST", url, "null"),
        (
            400,
            erro("Cannot destructure property 'docIds' of '(intermediate value)' as it is null.")
        )
    );
    // nada foi pedido ao PC, e sem download a barra fica vazia
    assert_eq!(
        pc(&s, "GET", "/api/ponte/pedido", ""),
        (200, json!({ "pedido": null }))
    );
    assert_eq!(
        pedir(&s, "GET", "/api/projetos/p_teste1/greendocs-andamento", ""),
        (200, json!({ "andamento": null }))
    );
}

#[test]
fn previa_pela_ponte_devolve_o_resultado_do_pc() {
    let s = std::sync::Arc::new(subir(Opcoes {
        ponte_com_chave: true,
        ..Opcoes::default()
    }));
    let s2 = s.clone();
    let tela = std::thread::spawn(move || {
        pedir(&s2, "GET", "/api/projetos/p_teste1/greendocs-desenhos", "")
    });
    let p = pc_pega(&s);
    assert_eq!(p["tarefa"], "greendocs:previa");
    // projetoParaPonte: só id, nome e pasta (sem pep, filhos nem projetos do GreenDocs)
    assert_eq!(
        p["carga"],
        json!({ "projeto": { "id": "p_teste1", "nome": "Projeto Teste", "pasta": PASTA } })
    );
    let previa = json!({ "documentos": [{ "id": 7, "nome": "Desenho inventado" }] });
    let fim = json!({ "ok": true, "resultado": previa });
    let (st, _) = pc(
        &s,
        "POST",
        &format!("/api/ponte/pedido/{}", p["id"].as_str().unwrap()),
        &fim.to_string(),
    );
    assert_eq!(st, 200);
    assert_eq!(tela.join().unwrap(), (200, previa));

    // o PC falhou: 400 com a mensagem dele
    let s2 = s.clone();
    let tela = std::thread::spawn(move || {
        pedir(&s2, "GET", "/api/projetos/p_teste1/greendocs-desenhos", "")
    });
    let p = pc_pega(&s);
    let fim = json!({ "ok": false, "erro": "GreenDocs fora do ar" });
    pc(
        &s,
        "POST",
        &format!("/api/ponte/pedido/{}", p["id"].as_str().unwrap()),
        &fim.to_string(),
    );
    assert_eq!(tela.join().unwrap(), (400, erro("GreenDocs fora do ar")));
}

#[test]
fn andamento_mostra_o_progresso_do_pc() {
    let s = std::sync::Arc::new(subir(Opcoes {
        ponte_com_chave: true,
        ..Opcoes::default()
    }));
    let s2 = s.clone();
    let tela = std::thread::spawn(move || {
        pedir(
            &s2,
            "POST",
            "/api/projetos/p_teste1/greendocs-desenhos",
            r#"{"docIds":[1,2,3]}"#,
        )
    });
    let p = pc_pega(&s);
    assert_eq!(p["tarefa"], "greendocs:baixar");
    assert_eq!(p["carga"]["docIds"], json!([1, 2, 3]));
    assert_eq!(p["carga"]["projeto"]["id"], "p_teste1");
    let id = p["id"].as_str().unwrap().to_string();
    let (st, _) = pc(
        &s,
        "POST",
        &format!("/api/ponte/progresso/{id}"),
        r#"{"feitos":2,"falhas":0,"total":3}"#,
    );
    assert_eq!(st, 200);
    let (st, v) = pedir(&s, "GET", "/api/projetos/p_teste1/greendocs-andamento", "");
    assert_eq!(st, 200);
    let a = &v["andamento"];
    assert_eq!(a["situacao"], "rodando");
    assert_eq!(
        (a["feitos"].clone(), a["falhas"].clone(), a["total"].clone()),
        (json!(2), json!(0), json!(3))
    );
    assert!(a["inicio"].is_string());
    // outro projeto não vê o download deste
    reg_sem_download(&s);
    let r = json!({ "feitos": ["a.pdf", "b.pdf"], "falhas": ["c.pdf"], "pasta": PASTA });
    pc(
        &s,
        "POST",
        &format!("/api/ponte/pedido/{id}"),
        &json!({ "ok": true, "resultado": r }).to_string(),
    );
    assert_eq!(tela.join().unwrap(), (200, r));
    let (_, v) = pedir(&s, "GET", "/api/projetos/p_teste1/greendocs-andamento", "");
    assert_eq!(v["andamento"]["situacao"], "ok");
    assert_eq!(v["andamento"]["feitos"], 2);
    assert_eq!(v["andamento"]["total"], 3);
    assert!(v["andamento"]["fim"].is_string());
}

/// p_teste3 (outro projeto com pasta) não tem download: a barra dele fica vazia.
fn reg_sem_download(s: &Servidor) {
    assert_eq!(
        pedir(s, "GET", "/api/projetos/p_teste3/greendocs-andamento", ""),
        (200, json!({ "andamento": null }))
    );
}

#[test]
fn no_pc_as_rotas_de_arquivos_vao_ao_ajudante() {
    let s = subir(Opcoes {
        pasta_de_projetos: true,
        ajudante: Some(
            r#"if (p.rel === "Nada") throw new Error("Subpasta não encontrada.")
  return { eco: p.acao }"#,
        ),
        ..Opcoes::default()
    });
    let base = "/api/projetos/p_teste1";
    let casos = [
        ("GET", "arquivos", "", "arquivos"),
        (
            "GET",
            "pasta?rel=Docs%5CA+B&desde=2026-01-03T00%3A00%3A00.000Z",
            "",
            "pasta",
        ),
        ("GET", "novidades?desde=", "", "novidades"),
        ("GET", "sharepoint?rel=Leiame.txt", "", "sharepoint"),
        ("GET", "status-onedrive", "", "status-onedrive"),
        ("GET", "conteudo?q=relat%C3%B3rio", "", "conteudo"),
        (
            "POST",
            "abrir",
            r#"{"rel":"Leiame.txt","mostrar":true}"#,
            "abrir",
        ),
    ];
    for (metodo, resto, corpo, acao) in casos {
        assert_eq!(
            pedir(&s, metodo, &format!("{base}/{resto}"), corpo),
            (200, json!({ "eco": acao })),
            "{metodo} {resto}"
        );
    }
    let c = s.chamadas();
    assert_eq!(c.len(), casos.len());
    for p in &c {
        assert_eq!(p["pasta"], PASTA, "{p}");
    }
    assert_eq!(c[1]["rel"], "Docs\\A B");
    assert_eq!(c[1]["desde"], "2026-01-03T00:00:00.000Z");
    assert_eq!(c[2]["desde"], Value::Null);
    assert_eq!(c[3]["rel"], "Leiame.txt");
    assert_eq!(c[4]["rel"], "");
    assert_eq!(c[5]["q"], "relatório");
    assert_eq!(
        (c[6]["rel"].clone(), c[6]["mostrar"].clone()),
        (json!("Leiame.txt"), json!(true))
    );

    // o erro do código do Node é 400 com a mensagem (o catch da rota)
    assert_eq!(
        pedir(&s, "GET", &format!("{base}/pasta?rel=Nada"), ""),
        (400, erro("Subpasta não encontrada."))
    );
    // projeto sem pasta ligada não chega ao ajudante
    let antes = s.chamadas().len();
    assert_eq!(
        pedir(&s, "GET", "/api/projetos/p_teste2/arquivos", ""),
        (
            400,
            erro("Ligue a pasta do projeto (OneDrive) na configuração do projeto.")
        )
    );
    assert_eq!(s.chamadas().len(), antes);
}

/// Segredo inventado que o ajudante quebrado escreve no stderr (pendência I1 da onda final).
const SEGREDO_NO_STDERR: &str = "chave-inventada-que-vazaria-0001";

#[test]
fn stderr_do_ajudante_nao_vai_no_corpo() {
    let s = subir(Opcoes {
        ajudante: Some(
            r#"await new Promise(ok => process.stderr.write("Error: chave-inventada-que-vazaria-0001\\n", ok)); process.exit(3)"#,
        ),
        ..Opcoes::default()
    });
    let (st, _, corpo) = pedir_bruto(
        &s,
        "POST",
        "/api/projetos/p_teste1/ata-implantacao",
        r#"{"celulas":{}}"#,
    );
    let corpo = String::from_utf8_lossy(&corpo).into_owned();
    assert_eq!(st, 500, "{corpo}");
    assert!(!corpo.contains(SEGREDO_NO_STDERR), "{corpo}");
    assert!(
        corpo.contains("O ajudante projeto não respondeu ("),
        "{corpo}"
    );
}
