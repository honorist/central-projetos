//! Rainbow contra o binário de verdade (o bloco do Rainbow em server/rotas/integracoes.mjs): contratos avulsos e
//! excluídos, a consulta única (o pedido vai num arquivo da pasta do orquestrador e a tarefa
//! `rainbow-consulta:<id>` aparece em /api/atualizar), a lista das consultas e a lista de nomes do Status
//! Engenharia. Os coletores são o coletor falso dos testes (tests/fixtures/coletores) numa pasta `scripts/`
//! temporária, e o ajudante da coleta é um falso que devolve o ambiente: nada sai da máquina.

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

/// O ajudante da coleta falso: o coletor sobe com o ambiente do servidor e sem pré-requisito.
const COLETA_FALSA: &str = r#"import { atender } from "./comum.mjs"
await atender(async () => ({ env: { ...process.env }, motivo: "" }))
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
    // os coletores da consulta: o coletor falso com os nomes de scripts/ (raiz do app = pasta de trabalho)
    let falso = manifesto().join("tests/fixtures/coletores/coletor-falso.mjs");
    std::fs::create_dir_all(raiz.join("app/scripts")).unwrap();
    for n in ["rainbow-coletar.mjs", "rainbow-consulta-gravar.mjs"] {
        std::fs::copy(&falso, raiz.join("app/scripts").join(n)).unwrap();
    }
    std::fs::create_dir_all(raiz.join("ajudante")).unwrap();
    std::fs::copy(
        manifesto().join("ajudante/comum.mjs"),
        raiz.join("ajudante/comum.mjs"),
    )
    .unwrap();
    gravar(raiz.join("ajudante/coleta.mjs"), COLETA_FALSA);
    std::fs::create_dir_all(raiz.join("tmp")).unwrap();
    let comando = || {
        let mut c = Command::new(env!("CARGO_BIN_EXE_central"));
        let nao = raiz.join("inexistente");
        c.current_dir(raiz.join("app"))
            .env("PORT", "0")
            .env("CENTRAL_DADOS", raiz.join("dados"))
            .env("CENTRAL_LOCAL", raiz.join("local"))
            .env("CENTRAL_LOGS", raiz.join("logs"))
            .env("CENTRAL_DIST", raiz.join("dist"))
            .env("CENTRAL_CONFIG", raiz.join("central.json"))
            .env("CENTRAL_AJUDANTE_DIR", raiz.join("ajudante"))
            .env("CENTRAL_PONTE_NUVEM", "1")
            .env("RAINBOW_MCP_DIR", nao.join("rainbow"))
            .env("HOME", nao.join("perfil"))
            // a pasta de trabalho do orquestrador (`<temp>/central-entrada`) fica dentro do teste
            .env("TMPDIR", raiz.join("tmp"))
            .env("TEMP", raiz.join("tmp"))
            .env("TMP", raiz.join("tmp"))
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

/// O texto do `gravarAtomico` do Node (recuo de 2 e quebra no fim) para dados só em ASCII.
#[allow(clippy::disallowed_methods)] // só compara com o disco, não é saída do servidor
fn atomico(v: &Value) -> String {
    serde_json::to_string_pretty(v).unwrap() + "\n"
}

fn ler(s: &Servidor, rel: &str) -> String {
    std::fs::read_to_string(s.raiz.join(rel)).unwrap_or_default()
}

#[test]
fn avulsos_ausente_lista_vazia() {
    let s = subir();
    for recurso in ["rainbow-avulsos", "rainbow-excluidos"] {
        let url = format!("/api/{recurso}");
        assert_eq!(pedir(&s, "GET", &url, ""), (200, json!({ "lista": [] })));
        // arquivo que não é lista também vale lista vazia
        gravar(s.raiz.join(format!("dados/{recurso}.json")), "{\"a\":1}");
        assert_eq!(pedir(&s, "GET", &url, ""), (200, json!({ "lista": [] })));
        assert_eq!(
            pedir(&s, "PUT", &url, "{\"lista\":[]}"),
            (
                400,
                json!({ "erro": "A lista de contratos precisa ser uma lista" })
            )
        );
        let enviada = r#"[{"contrato":"46-00-000001","valor":10,"fornecedor":" F "},{"contrato":"4600000001"},{"contrato":""}]"#;
        let limpa = json!([{ "contrato": "4600000001", "valor": 10, "fornecedor": "F" }]);
        assert_eq!(
            pedir(&s, "PUT", &url, enviada),
            (200, json!({ "lista": limpa }))
        );
        // gravado como o Node (recuo de 1, sem quebra no fim)
        assert_eq!(
            ler(&s, &format!("dados/{recurso}.json")),
            "[\n {\n  \"contrato\": \"4600000001\",\n  \"valor\": 10,\n  \"fornecedor\": \"F\"\n }\n]"
        );
        assert_eq!(pedir(&s, "GET", &url, ""), (200, json!({ "lista": limpa })));
    }
}

#[test]
fn consulta_cpf_nome_e_contrato_validados() {
    let s = subir();
    let casos = [
        ("{}", "Tipo de consulta inválido."),
        ("{ isto nao e json", "Tipo de consulta inválido."),
        ("null", "Tipo de consulta inválido."),
        (
            r#"{"tipo":"empresa","valor":"Empresa Exemplo"}"#,
            "Tipo de consulta inválido.",
        ),
        (
            r#"{"tipo":"contrato","valor":"12-345"}"#,
            "Informe o número do contrato (6 a 12 dígitos).",
        ),
        (
            r#"{"tipo":"contrato","valor":"1234567890123"}"#,
            "Informe o número do contrato (6 a 12 dígitos).",
        ),
        (
            r#"{"tipo":"pessoa","valor":"Pessoa 12"}"#,
            "CPF precisa ter 11 dígitos; para nome, não use números.",
        ),
        // 11 dígitos com letra no meio não é CPF
        (
            r#"{"tipo":"pessoa","valor":"a12345678901"}"#,
            "CPF precisa ter 11 dígitos; para nome, não use números.",
        ),
        (
            r#"{"tipo":"pessoa","valor":" Ab "}"#,
            "Informe o nome (3 letras ou mais) ou o CPF.",
        ),
        // acento conta como letra depois do NFD: "Éé" são 2 letras
        (
            r#"{"tipo":"pessoa","valor":"Éé"}"#,
            "Informe o nome (3 letras ou mais) ou o CPF.",
        ),
        (
            &format!(r#"{{"tipo":"pessoa","valor":"{}"}}"#, "a".repeat(81)),
            "Informe o nome (3 letras ou mais) ou o CPF.",
        ),
    ];
    for (corpo, msg) in casos {
        assert_eq!(
            pedir(&s, "POST", "/api/rainbow-consulta", corpo),
            (400, json!({ "erro": msg })),
            "{corpo}"
        );
    }
    // nada foi pedido ao orquestrador
    assert!(
        std::fs::read_dir(s.raiz.join("tmp/central-entrada"))
            .map(|d| d
                .flatten()
                .all(|e| !e.file_name().to_string_lossy().ends_with(".pedido.json")))
            .unwrap_or(true),
        "pedido gravado sem validar"
    );
}

/// Espera a tarefa sair de rodando/fila em /api/atualizar (até 30 s).
fn esperar_fim(s: &Servidor, tarefa: &str) -> Value {
    for _ in 0..300 {
        let (st, e) = pedir(s, "GET", "/api/atualizar", "");
        assert_eq!(st, 200);
        let t = &e[tarefa];
        if t.is_object() && t["estado"] != "rodando" && t["estado"] != "fila" {
            return t.clone();
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    panic!("a tarefa {tarefa} não terminou");
}

#[test]
fn consulta_grava_o_pedido_na_pasta_do_orquestrador() {
    let s = subir();
    let casos = [
        (
            r#"{"tipo":"pessoa","valor":" 123.456.789-01 "}"#,
            json!({ "tipo": "pessoa", "valor": "12345678901" }),
        ),
        (
            r#"{"tipo":"pessoa","valor":"  Pessoa Exemplo "}"#,
            json!({ "tipo": "pessoa", "valor": "Pessoa Exemplo" }),
        ),
        (
            r#"{"tipo":"contrato","valor":"46.000-0001"}"#,
            json!({ "tipo": "contrato", "valor": "460000001" }),
        ),
    ];
    for (corpo, pedido) in casos {
        let (st, r) = pedir(&s, "POST", "/api/rainbow-consulta", corpo);
        assert_eq!(st, 202, "{r}");
        let id = r["id"].as_str().unwrap().to_string();
        assert!(
            id.len() == 12
                && id
                    .bytes()
                    .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase()),
            "{id}"
        );
        let tarefa = format!("rainbow-consulta:{id}");
        assert_eq!(r["tarefa"], json!(tarefa));
        assert_eq!(r["rotulo"], "Rainbow · consulta");
        assert_eq!(r["trava"], "rainbow");
        let mut chaves: Vec<&str> = r.as_object().unwrap().keys().map(String::as_str).collect();
        assert_eq!(&chaves[..2], ["id", "tarefa"]);
        chaves.sort_unstable();
        assert_eq!(
            chaves,
            [
                "alertas", "codigo", "estado", "fim", "id", "inicio", "log", "rotulo", "tarefa",
                "trava"
            ]
        );
        // o pedido, gravado como o gravarAtomico do Node, na pasta do orquestrador
        let arq = format!("tmp/central-entrada/rainbow-consulta-{id}.pedido.json");
        let mut esperado = json!({ "id": id });
        esperado
            .as_object_mut()
            .unwrap()
            .extend(pedido.as_object().unwrap().clone());
        assert_eq!(ler(&s, &arq), atomico(&esperado));
        // a tarefa aparece em /api/atualizar e o coletor (falso) recebe o arquivo do pedido
        let fim = esperar_fim(&s, &tarefa);
        assert_eq!(fim["estado"], "ok", "{fim}");
        let execucoes = ler(&s, "app/scripts/execucoes.jsonl");
        let caminho = s.raiz.join(&arq).to_string_lossy().into_owned();
        assert!(
            execucoes.lines().any(|l| {
                let v: Value = serde_json::from_str(l).unwrap();
                v["script"] == "rainbow-coletar.mjs" && v["args"][2] == json!(caminho)
            }),
            "{execucoes}"
        );
    }
}

#[test]
fn delete_de_id_desconhecido_200() {
    let s = subir();
    assert_eq!(
        pedir(&s, "GET", "/api/rainbow-consultas", ""),
        (200, json!({ "lista": [] }))
    );
    gravar(s.raiz.join("dados/rainbow-consultas.json"), "{ nao e json");
    assert_eq!(
        pedir(&s, "GET", "/api/rainbow-consultas", ""),
        (200, json!({ "lista": [] }))
    );
    let lista = json!([
        { "id": "consulta-a", "tipo": "contrato", "busca": "Contrato 4600000001" },
        { "id": "consulta-b", "tipo": "pessoa", "busca": "Pessoa Exemplo" }
    ]);
    gravar(
        s.raiz.join("dados/rainbow-consultas.json"),
        &lista.to_string(),
    );
    // id que não existe: 200 com a lista inteira, e o arquivo regravado no formato do gravarAtomico
    assert_eq!(
        pedir(&s, "DELETE", "/api/rainbow-consultas/nao-existe", ""),
        (200, json!({ "lista": lista }))
    );
    assert_eq!(ler(&s, "dados/rainbow-consultas.json"), atomico(&lista));
    assert_eq!(
        pedir(&s, "DELETE", "/api/rainbow-consultas/consulta-a", ""),
        (200, json!({ "lista": [lista[1].clone()] }))
    );
    assert_eq!(
        pedir(&s, "GET", "/api/rainbow-consultas", ""),
        (200, json!({ "lista": [lista[1].clone()] }))
    );
    // sem arquivo, o DELETE grava a lista vazia
    std::fs::remove_file(s.raiz.join("dados/rainbow-consultas.json")).unwrap();
    assert_eq!(
        pedir(&s, "DELETE", "/api/rainbow-consultas/x", ""),
        (200, json!({ "lista": [] }))
    );
    assert_eq!(ler(&s, "dados/rainbow-consultas.json"), "[]\n");
}

#[test]
fn equipe_normaliza_e_tira_repetido() {
    let s = subir();
    assert_eq!(pedir(&s, "GET", "/api/equipe-status", ""), (200, json!([])));
    assert_eq!(
        pedir(&s, "PUT", "/api/equipe-status", r#"{"nome":"Ana Exemplo"}"#),
        (
            400,
            json!({ "erro": "A lista de nomes precisa ser uma lista" })
        )
    );
    let enviada = r#"[
        {"nome":"  Ana Exemplo ","cargo":"Engenheira","nomesGreenDocs":"Ana E; A. Exemplo\nAna Maria Exemplo"},
        {"nome":"ANA EXEMPLO","cargo":"Repetida"},
        {"nome":"Bruno Exemplo","cargo":"Projetista","nomesGreenDocs":["Bruno E","  ",null,12]},
        {"nome":""},
        {"cargo":"Sem nome"},
        null,
        {"nome":"Caio Exemplo"}
    ]"#;
    let limpa = json!([
        { "nome": "Ana Exemplo", "cargo": "Engenheira", "nomesGreenDocs": ["Ana E", "A. Exemplo", "Ana Maria Exemplo"] },
        { "nome": "Bruno Exemplo", "cargo": "Projetista", "nomesGreenDocs": ["Bruno E", "null", "12"] },
        { "nome": "Caio Exemplo", "cargo": "", "nomesGreenDocs": [] }
    ]);
    assert_eq!(
        pedir(&s, "PUT", "/api/equipe-status", enviada),
        (200, limpa.clone())
    );
    let gravado: Value =
        serde_json::from_str(&ler(&s, "dados/equipe-status.json")).expect("gravado");
    assert_eq!(gravado, limpa);
    assert!(ler(&s, "dados/equipe-status.json").starts_with("[\n {\n  \"nome\""));
    assert_eq!(pedir(&s, "GET", "/api/equipe-status", ""), (200, limpa));
    // arquivo que não é lista: lista vazia
    gravar(s.raiz.join("dados/equipe-status.json"), "{}");
    assert_eq!(pedir(&s, "GET", "/api/equipe-status", ""), (200, json!([])));
}

/// Segredo inventado que o ajudante quebrado escreve no stderr (pendência I1 da onda final).
const SEGREDO_NO_STDERR: &str = "chave-inventada-que-vazaria-0001";

/// O ajudante da coleta (que abre o cofre) quebra escrevendo um segredo no stderr: o log da tarefa, que todo
/// usuário logado lê em /api/atualizar, leva só a mensagem fixa.
#[test]
fn stderr_do_ajudante_da_coleta_nao_vai_no_log_da_tarefa() {
    let s = subir();
    gravar(
        s.raiz.join("ajudante/coleta.mjs"),
        r#"process.stderr.write("Error: chave-inventada-que-vazaria-0001\n", () => process.exit(3))
"#,
    );
    let (st, r) = pedir(
        &s,
        "POST",
        "/api/rainbow-consulta",
        r#"{"tipo":"contrato","valor":"46.000-0001"}"#,
    );
    assert_eq!(st, 202, "{r}");
    let tarefa = r["tarefa"].as_str().unwrap().to_string();
    let fim = esperar_fim(&s, &tarefa);
    assert_eq!(fim["estado"], "erro", "{fim}");
    assert!(
        fim.to_string()
            .contains("O ajudante coleta não respondeu ("),
        "{fim}"
    );
    let (_, tudo) = pedir(&s, "GET", "/api/atualizar", "");
    assert!(!tudo.to_string().contains(SEGREDO_NO_STDERR), "{tudo}");
    for pasta in ["dados", "app/scripts", "logs", "tmp"] {
        for e in walk(&s.raiz.join(pasta)) {
            let texto = std::fs::read_to_string(&e).unwrap_or_default();
            assert!(!texto.contains(SEGREDO_NO_STDERR), "{}", e.display());
        }
    }
}

/// Os arquivos de uma pasta, recursivamente.
fn walk(p: &Path) -> Vec<PathBuf> {
    let mut v = Vec::new();
    if let Ok(d) = std::fs::read_dir(p) {
        for e in d.flatten() {
            let c = e.path();
            if c.is_dir() {
                v.extend(walk(&c));
            } else {
                v.push(c);
            }
        }
    }
    v
}
