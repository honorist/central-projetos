//! Nova compra no Zeev (server/rotas/zeev-compra.mjs) contra o binário de verdade, na nuvem
//! (`CENTRAL_PONTE_NUVEM=1`): a permissão antes do método, os padrões, a RC montada pelo ajudante `zeev-compra` de
//! verdade (com a IA sem chave: o texto modelo) e validar e preencher pela ponte, com o teste no papel do PC. Nada
//! chega ao Zeev, ao MCP do Zeev nem a uma IA: a pasta do MCP é inventada, o Groq fica sem chave e o Claude não
//! existe.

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

const SEM_PERMISSAO: &str = "Seu usuário não monta compras no Zeev";
const SEM_CHAVE: &str =
    "A ponte com o PC não está configurada: a compra no Zeev só abre pela Central do PC do trabalho";
/// `SEM_MCP_ZEEV` de servidor-rs/ajudante/zeev-mcp.mjs: a validação na nuvem sem o MCP do Zeev no volume.
const SEM_MCP_ZEEV: &str = "O código do MCP do Zeev não está nesta Central: falta o preencher.mjs na pasta do MCP (ZEEV_MCP_DIR)";
const PEP: &str = "999-X.00.0.00001.000.04";
const DATAS: &str =
    r#"{"data_remessa":"01/03/2026","inicio_servico":"02/03/2026","termino_servico":"30/05/2026"}"#;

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
        .env("CENTRAL_AJUDANTE_DIR", pasta_ajudante(raiz))
        .env("CENTRAL_PROJETOS_DIR", nao.join("projetos"))
        .env("CENTRAL_CRONOGRAMAS", nao.join("cronogramas"))
        .env("CENTRAL_COFRE", nao.join("cofre.json"))
        .env(
            "CENTRAL_COFRE_COMPARTILHADO",
            nao.join("compartilhados.json"),
        )
        .env("CENTRAL_DIR_CLAUDE", nao.join("dir-claude"))
        // a IA da compra é só o Groq: sem a chave dele (e sem Claude) o texto cai no modelo
        .env_remove("GROQ_API_KEY")
        .env_remove("GROQ_MODEL")
        .env("CLAUDE_EXE", nao.join("claude"))
        .env_remove("ZEEV_MCP_DIR")
        .env_remove("ZEEV_PADROES_COMPRA")
        .env("GD_MCP_DIR", nao.join("greendocs"))
        .env("HOME", nao.join("perfil"))
        .env("NO_PROXY", "127.0.0.1,localhost")
        .env_remove("CENTRAL_BANCO")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    c
}

/// Os ajudantes de verdade, ou os falsos do teste quando ele grava a pasta `ajudante/`.
fn pasta_ajudante(raiz: &Path) -> PathBuf {
    let falsa = raiz.join("ajudante");
    if falsa.is_dir() {
        falsa
    } else {
        manifesto().join("ajudante")
    }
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

/// A configuração de exemplo sem firebase nem IA, com as pastas dos MCPs inventadas (a do Zeev em `mcp-zeev`).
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
/// já gerada. Sempre o projeto p_zeev1 (PEP raiz 999-X.00.0.00001).
fn subir(usuarios: [(&str, bool); 2], com_chave: bool) -> Servidor {
    subir_com(usuarios, com_chave, None)
}

/// [`subir`] com um zeev-compra.mjs falso (`ajudante`, o script inteiro) no lugar do de verdade.
fn subir_com(usuarios: [(&str, bool); 2], com_chave: bool, ajudante: Option<&str>) -> Servidor {
    let t = tempfile::tempdir().unwrap();
    let raiz = t.path().to_path_buf();
    if let Some(script) = ajudante {
        let comum = std::fs::read_to_string(manifesto().join("ajudante/comum.mjs")).unwrap();
        gravar(raiz.join("ajudante/comum.mjs"), &comum);
        gravar(raiz.join("ajudante/zeev-compra.mjs"), script);
    }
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
    gravar(
        raiz.join("dados/projetos/p_zeev1.json"),
        r#"{"id":"p_zeev1","nome":"Projeto Zeev Exemplo","pep":"999-X.00.0.00001","criadoEm":"2026-01-01T00:00:00.000Z","atualizadoEm":"2026-01-02T00:00:00.000Z"}"#,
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

/// O formulário rc-capex inventado da pasta do MCP: as chaves que a tela de padrões aceita.
fn plantar_formulario(s: &Servidor) {
    gravar(
        s.raiz.join("mcp-zeev/processos/rc-capex.json"),
        r#"{"campos":[{"chave":"gestor_tecnico"},{"chave":"conta_contabil"},{"chave":"organizacao_compra"}],"tabelas":[{"campos":[{"chave":"codigo_servico"},{"chave":"contrato_sap"},{"chave":"projeto"}]}]}"#,
    );
}

/// Padrões prontos (gravados no disco, como o PUT faria).
fn plantar_padroes(s: &Servidor) {
    gravar(
        s.raiz.join("dados/zeev/padroes-compra.json"),
        r#"{"servicos":[],"equipamento":{"gestor_tecnico":"Gestor de Teste","conta_contabil":"12345","organizacao_compra":"CR11"}}"#,
    );
}

/// A RC que a Central monta para o projeto (equipamento, um item).
fn rc_montada(s: &Servidor) -> Value {
    let (st, v) = um(
        s,
        "POST",
        "/api/zeev/compra/gerar",
        &format!(
            r#"{{"projetoId":"p_zeev1","pep":"{PEP}","tipo":"equipamento","itens":[{{"descricao":"Valvula de teste","quantidade":"2","valor":"1.500,50","codigoMaterial":"MAT-001"}}],"datas":{DATAS}}}"#
        ),
    );
    assert_eq!(st, 200, "{v}");
    v["rc"].clone()
}

fn pedido_de(rc: &Value) -> String {
    json!({ "rc": rc, "projetoId": "p_zeev1", "pep": PEP }).to_string()
}

#[test]
fn leitor_e_editor_sem_permissao_403_mesmo_no_get() {
    let s = subir([("editor", false), ("leitor", false)], false);
    let sem = json!({ "erro": SEM_PERMISSAO });
    for caminho in [
        "/api/zeev/compra/padroes",
        "/api/zeev/compra/qualquer",
        "/api/zeev/compra",
    ] {
        assert_eq!(um(&s, "GET", caminho, ""), (403, sem.clone()), "{caminho}");
        assert_eq!(
            dois(&s, "GET", caminho, ""),
            (403, sem.clone()),
            "{caminho}"
        );
    }
    assert_eq!(
        um(&s, "PUT", "/api/zeev/compra/padroes", "{}"),
        (403, sem.clone())
    );
    assert_eq!(
        um(&s, "POST", "/api/zeev/compra/gerar", "{}"),
        (403, sem.clone())
    );
    // a escrita do leitor para antes, no portão
    assert_eq!(
        dois(&s, "POST", "/api/zeev/compra/gerar", "{}"),
        (
            403,
            json!({ "erro": "Seu usuário é só de leitura", "soLeitura": true })
        )
    );
    // o editor com a marca passa; o caminho desconhecido é 405 (só depois da permissão)
    let s = subir([("editor", true), ("leitor", false)], false);
    assert_eq!(
        um(&s, "GET", "/api/zeev/compra/padroes", ""),
        (200, json!({ "servicos": [], "equipamento": {} }))
    );
    assert_eq!(
        um(&s, "DELETE", "/api/zeev/compra/padroes", ""),
        (405, json!({ "erro": "Rota inexistente" }))
    );
    assert_eq!(dois(&s, "GET", "/api/zeev/compra/padroes", ""), (403, sem));
}

#[test]
fn padroes_campo_desconhecido_400() {
    let s = subir([("master", false), ("leitor", false)], false);
    plantar_formulario(&s);
    let url = "/api/zeev/compra/padroes";
    assert_eq!(
        um(
            &s,
            "PUT",
            url,
            r#"{"servicos":[],"equipamento":{"campo_x":"1"}}"#
        ),
        (400, json!({ "erro": "Campo desconhecido: campo_x" }))
    );
    assert_eq!(
        um(&s, "PUT", url, r#"{"servicos":[{"final":"04"}]}"#),
        (400, json!({ "erro": "Dê um nome à empresa 1" }))
    );
    assert_eq!(
        um(
            &s,
            "PUT",
            url,
            r#"{"servicos":[{"nome":"Empresa Teste","final":"04"},{"nome":"EMPRESA teste","final":"01"}]}"#
        ),
        (400, json!({ "erro": "Empresa repetida: EMPRESA teste" }))
    );
    assert_eq!(
        um(
            &s,
            "PUT",
            url,
            r#"{"servicos":[{"nome":"Empresa Teste","final":"09"}]}"#
        ),
        (
            400,
            json!({ "erro": "Final do PEP inválido em Empresa Teste" })
        )
    );
    assert!(auditoria(&s)
        .iter()
        .all(|l| l["acao"] != "zeev-compra-padroes"));
    // grava: campos vazios saem, o resto aparado
    let (st, v) = um(
        &s,
        "PUT",
        url,
        r#"{"servicos":[{"nome":" Empresa Teste ","final":"04","gestor_tecnico":" G ","conta_contabil":""}],"equipamento":{"conta_contabil":12345}}"#,
    );
    let esperado = json!({
        "servicos": [{ "nome": "Empresa Teste", "final": "04", "gestor_tecnico": "G" }],
        "equipamento": { "conta_contabil": "12345" }
    });
    assert_eq!((st, &v), (200, &esperado));
    // como o gravarAtomico: JSON com 2 espaços e a quebra no fim
    let disco = std::fs::read_to_string(s.raiz.join("dados/zeev/padroes-compra.json")).unwrap();
    assert_eq!(disco, format!("{:#}\n", esperado));
    assert_eq!(um(&s, "GET", url, ""), (200, esperado));
    let l: Vec<Value> = auditoria(&s)
        .into_iter()
        .filter(|l| l["acao"] == "zeev-compra-padroes")
        .collect();
    assert_eq!(l.len(), 1);
    assert_eq!(l[0]["por"], "pessoa1@teste.com");
    // o arquivo do formato antigo (um serviço só) vira uma empresa
    gravar(
        s.raiz.join("dados/zeev/padroes-compra.json"),
        r#"{"servico":{"gestor_tecnico":"G"},"equipamento":{"conta_contabil":"1"}}"#,
    );
    assert_eq!(
        um(&s, "GET", url, ""),
        (
            200,
            json!({ "servicos": [{ "nome": "Serviço", "final": "04", "gestor_tecnico": "G" }], "equipamento": { "conta_contabil": "1" } })
        )
    );
}

#[test]
fn padroes_sem_formulario_do_mcp_500() {
    let s = subir([("master", false), ("leitor", false)], false);
    let (st, v) = um(
        &s,
        "PUT",
        "/api/zeev/compra/padroes",
        r#"{"servicos":[],"equipamento":{}}"#,
    );
    assert_eq!(st, 500, "{v}");
    assert!(v["erro"].as_str().is_some_and(|e| !e.is_empty()), "{v}");
    assert!(!s.raiz.join("dados/zeev/padroes-compra.json").exists());
    // corpo que não é JSON: o 400 do V8, antes do formulário
    let (st, v) = um(&s, "PUT", "/api/zeev/compra/padroes", "{ruim");
    assert_eq!(st, 400, "{v}");
}

#[test]
fn gerar_sem_ia_usa_texto_modelo() {
    let s = subir([("master", false), ("leitor", false)], false);
    plantar_padroes(&s);
    let url = "/api/zeev/compra/gerar";
    assert_eq!(
        um(&s, "POST", url, r#"{"projetoId":"p_naoexiste"}"#),
        (404, json!({ "erro": "Projeto não encontrado" }))
    );
    assert_eq!(
        um(&s, "POST", url, "{}"),
        (404, json!({ "erro": "Projeto não encontrado" }))
    );
    // as validações do Node, pelo ajudante
    assert_eq!(
        um(
            &s,
            "POST",
            url,
            r#"{"projetoId":"p_zeev1","pep":"999-X.00"}"#
        ),
        (
            400,
            json!({ "erro": "Informe o PEP completo da compra, até o último nível (ex.: 000-X.00.0.00000.000.00)" })
        )
    );
    assert_eq!(
        um(
            &s,
            "POST",
            url,
            &format!(
                r#"{{"projetoId":"p_zeev1","pep":"{PEP}","tipo":"equipamento","itens":[{{"descricao":"V","quantidade":"muitas","valor":"1"}}]}}"#
            )
        ),
        (400, json!({ "erro": "Item 1: quantidade inválida" }))
    );
    let (st, v) = um(
        &s,
        "POST",
        url,
        &format!(
            r#"{{"projetoId":"p_zeev1","pep":"{PEP}","tipo":"equipamento","itens":[{{"descricao":"Valvula de teste","quantidade":"2","valor":"1.500,50","codigoMaterial":"MAT-001"}}],"datas":{DATAS}}}"#
        ),
    );
    assert_eq!(st, 200, "{v}");
    assert_eq!(v["motorTexto"], "modelo");
    assert!(
        v["avisoTexto"]
            .as_str()
            .unwrap()
            .starts_with("Texto modelo: a IA não respondeu ("),
        "{v}"
    );
    assert_eq!(
        v["textos"],
        json!({ "justificativa": "Aquisição de Valvula de teste para o projeto Projeto Zeev Exemplo.", "descricoes": ["Valvula de teste"] })
    );
    let valores = &v["rc"]["valores"];
    assert_eq!(valores["tipo_requisicao"], "ZRDT");
    assert_eq!(valores["data_remessa"], "01/03/2026");
    assert_eq!(valores["conta_contabil"], "12345");
    assert!(
        valores["justificativa"]
            .as_str()
            .unwrap()
            .ends_with(&format!(
                "\n\nProjeto : Projeto Zeev Exemplo\nPEP : {PEP}\nConsultor : Ana"
            )),
        "{v}"
    );
    assert_eq!(
        v["rc"]["linhas"],
        json!([{ "codigo_material": "MAT-001", "quantidade": "2", "preco": "1.500,50", "moeda": "BRL", "elemento_pep": PEP }])
    );
    // gerar não grava nada nem audita
    assert!(auditoria(&s)
        .iter()
        .all(|l| !l["acao"].as_str().unwrap().starts_with("zeev-compra")));
}

#[test]
fn validar_sem_mcp_e_preencher_sem_chave_500() {
    let s = subir([("master", false), ("leitor", false)], false);
    plantar_padroes(&s);
    let rc = rc_montada(&s);
    // etapa 10: validar roda na nuvem pelo ajudante (aqui sem o MCP do Zeev: a mensagem fixa); preencher vai ao PC
    for (acao, erro) in [("validar", SEM_MCP_ZEEV), ("preencher", SEM_CHAVE)] {
        let url = format!("/api/zeev/compra/{acao}"); // texto
        assert_eq!(
            um(&s, "POST", &url, &pedido_de(&rc)),
            (500, json!({ "erro": erro })),
            "{acao}"
        );
        // a conferência vem antes da ponte
        let mut outra = rc.clone();
        outra["processo"] = json!("outro");
        assert_eq!(
            um(&s, "POST", &url, &pedido_de(&outra)),
            (400, json!({ "erro": "Só RC-CAPEX passa por aqui" }))
        );
        let mut sem_bloco = rc.clone();
        sem_bloco["valores"]["justificativa"] = json!("Texto sem o bloco.");
        assert_eq!(
            um(&s, "POST", &url, &pedido_de(&sem_bloco)),
            (
                400,
                json!({ "erro": "A justificativa perdeu o bloco final (Projeto / PEP / Consultor)" })
            )
        );
        assert_eq!(
            um(
                &s,
                "POST",
                &url,
                &json!({ "rc": rc, "projetoId": "p_naoexiste", "pep": PEP }).to_string()
            ),
            (404, json!({ "erro": "Projeto não encontrado" }))
        );
    }
    assert!(auditoria(&s)
        .iter()
        .all(|l| l["acao"] != "zeev-compra-preenchida"));
}

#[test]
fn preencher_carga_grande_demais() {
    let s = subir([("master", false), ("leitor", false)], true);
    plantar_padroes(&s);
    let mut rc = rc_montada(&s);
    // `1e20` vai no corpo com 4 caracteres e na carga com 21 (o JSON.stringify do JS): o corpo cabe nos 64 KB e a
    // carga da ponte, `{ rc }`, passa deles
    let n = 11_000;
    rc["extra"] = json!([]);
    let corpo = pedido_de(&rc).replace(
        r#""extra":[]"#,
        &format!(r#""extra":[{}]"#, vec!["1e20"; n].join(",")),
    );
    assert!(corpo.len() < 64 * 1024, "{}", corpo.len());
    assert_eq!(
        um(&s, "POST", "/api/zeev/compra/preencher", &corpo),
        (
            500,
            json!({ "erro": "A compra ficou grande demais para a ponte: encurte a justificativa" })
        )
    );
    // nada foi para a fila
    assert_eq!(
        pc(s.porta, "GET", "/api/ponte/pedido", ""),
        (200, json!({ "pedido": null }))
    );
}

#[test]
fn preencher_pela_ponte_devolve_o_pc() {
    let s = subir([("master", false), ("leitor", false)], true);
    plantar_padroes(&s);
    let rc = rc_montada(&s);
    let porta = s.porta;
    let resultado =
        json!({ "ok": true, "preenchidos": ["centro"], "vazios": [], "aviso_final": "confira" });
    // o teste no papel do PC: pega o pedido e devolve o resultado
    let (tx, rx) = mpsc::channel();
    let devolver = resultado.clone();
    let laco = std::thread::spawn(move || {
        for _ in 0..600 {
            let (st, v) = pc(porta, "GET", "/api/ponte/pedido", "");
            assert_eq!(st, 200, "{v}");
            if !v["pedido"].is_null() {
                let p = v["pedido"].clone();
                let id = p["id"].as_str().unwrap().to_string();
                let corpo = json!({ "ok": true, "resultado": devolver }).to_string();
                let (st, v) = pc(porta, "POST", &format!("/api/ponte/pedido/{id}"), &corpo);
                assert_eq!(st, 200, "{v}");
                tx.send(p).unwrap();
                return;
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        panic!("o pedido não chegou à fila");
    });
    let (st, v) = um(&s, "POST", "/api/zeev/compra/preencher", &pedido_de(&rc));
    laco.join().unwrap();
    let p = rx.recv().unwrap();
    assert_eq!(p["tarefa"], "zeev:preencher");
    assert_eq!(p["carga"], json!({ "rc": rc }));
    assert_eq!((st, v), (200, resultado));
    let l: Vec<Value> = auditoria(&s)
        .into_iter()
        .filter(|l| l["acao"] == "zeev-compra-preenchida")
        .collect();
    assert_eq!(l.len(), 1, "{l:?}");
    let chaves: Vec<&str> = l[0]
        .as_object()
        .unwrap()
        .keys()
        .map(String::as_str)
        .collect();
    assert_eq!(
        chaves,
        ["quando", "acao", "projetoId", "tipo", "total", "ok", "por"]
    );
    assert_eq!(l[0]["projetoId"], "p_zeev1");
    assert_eq!(l[0]["tipo"], "ZRDT");
    assert_eq!(l[0]["total"], json!(3001));
    assert_eq!(l[0]["ok"], true);
    assert_eq!(l[0]["por"], "pessoa1@teste.com");
}

/// Segredo inventado que o ajudante quebrado escreve no stderr (pendência I1 da onda final).
const SEGREDO_NO_STDERR: &str = "chave-inventada-que-vazaria-0001";

#[test]
fn stderr_do_ajudante_nao_vai_no_corpo() {
    let s = subir_com(
        [("master", false), ("leitor", false)],
        false,
        Some(
            r#"process.stderr.write("Error: chave-inventada-que-vazaria-0001\n", () => process.exit(3))
"#,
        ),
    );
    let (st, v) = um(
        &s,
        "PUT",
        "/api/zeev/compra/padroes",
        r#"{"servicos":[],"equipamento":{}}"#,
    );
    assert_eq!(st, 500, "{v}");
    assert!(!v.to_string().contains(SEGREDO_NO_STDERR), "{v}");
    assert!(
        v["erro"]
            .as_str()
            .is_some_and(|e| e.starts_with("O ajudante zeev-compra não respondeu (")),
        "{v}"
    );
    let a = Value::from(auditoria(&s)).to_string();
    assert!(!a.contains(SEGREDO_NO_STDERR), "{a}");
}
