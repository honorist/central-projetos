//! Quadro do projeto contra o binário de verdade (server/quadros.mjs): desenho lido e gravado com a versão,
//! imagens coladas com a recusa de quem não é imagem, cópias das 11h/16h e id malformado, com o formato no disco
//! igual ao do Node.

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

struct Servidor {
    filho: Child,
    porta: u16,
    raiz: PathBuf,
    _pasta: tempfile::TempDir,
}

impl Servidor {
    fn dados(&self, rel: &str) -> PathBuf {
        self.raiz.join("dados").join(rel)
    }

    #[allow(clippy::disallowed_methods)] // semeia fixture no disco, não é saída do servidor
    fn plantar(&self, rel: &str, v: &Value) {
        let alvo = self.dados(rel);
        std::fs::create_dir_all(alvo.parent().unwrap()).unwrap();
        std::fs::write(alvo, serde_json::to_string_pretty(v).unwrap() + "\n").unwrap();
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
        .env("CENTRAL_PROJETOS_DIR", raiz.join("projetos"))
        .env("CENTRAL_CRONOGRAMAS", nao.join("cronogramas"))
        .env("CENTRAL_ORGANOGRAMA", raiz.join("organograma.html"))
        .env("GD_MCP_DIR", nao.join("greendocs"))
        .env("HOME", nao.join("perfil"))
        .env_remove("CENTRAL_BANCO")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    c
}

fn usuario(id: &str, email: &str, papel: &str) -> String {
    format!(
        r#"{{"id":"{id}","email":"{email}","nome":"Pessoa {papel}","papel":"{papel}","ativo":true,"trocarSenha":false,"criadoEm":"2026-01-01T00:00:00.000Z","sal":"{SAL_NODE}","hash":"{HASH_NODE}","senhaDesde":"2026-01-01T00:00:00.000Z","sessaoVersao":0}}"#
    )
}

fn gravar(alvo: PathBuf, texto: &str) {
    std::fs::create_dir_all(alvo.parent().unwrap()).unwrap();
    std::fs::write(alvo, texto).unwrap();
}

/// Editor e leitor, três projetos (um concluído), a configuração inventada e os arquivos soltos da semente.
fn subir() -> Servidor {
    let t = tempfile::tempdir().unwrap();
    let raiz = t.path().to_path_buf();
    gravar(raiz.join("dist/index.html"), "<html>front</html>");
    gravar(
        raiz.join("central.json"),
        r#"{"empresa":{"sigla":"EMPX","divisoes":["Engenharia","Implantação","EMPX \u2013 Área"],"pastaProjetos":"projetos"},"mcps":{"greendocs":"inexistente/greendocs"},"ponte":{"ntfy":"http://127.0.0.1:9"}}"#,
    );
    gravar(
        raiz.join("dados/acesso/usuarios.json"),
        &format!(
            r#"{{"usuarios":[{},{}]}}"#,
            usuario("usuario-teste-1", "pessoa@teste.com", "editor"),
            usuario("usuario-teste-2", "leitor@teste.com", "leitor")
        ),
    );
    let projeto = |id: &str, extra: &str| {
        gravar(
            raiz.join(format!("dados/projetos/{id}.json")),
            &format!(
                r#"{{"id":"{id}","nome":"Projeto {id}","status":"Em andamento"{extra},"criadoEm":"2026-01-01T00:00:00.000Z","atualizadoEm":"2026-01-02T00:00:00.000Z"}}"#
            ),
        )
    };
    projeto("p_teste1", r#","cronograma":"Exemplo A.mpp""#);
    projeto("p_teste2", r#","cronograma":"Exemplo B.mpp""#);
    projeto(
        "p_teste3",
        r#","cronograma":"Exemplo A.mpp","status":"Concluído""#,
    );
    projeto("p_teste4", "");
    gravar(
        raiz.join("dados/divisoes.json"),
        r#"["Engenharia", "EMPX - Área"]"#,
    );
    gravar(
        raiz.join("dados/paradas.json"),
        r#"{"G1":{"inicio":"2026-03-01","duracaoDias":10,"projetoIds":["p_teste1"]},"atualizadoEm":"2026-01-11T12:00:00.000Z"}"#,
    );
    gravar(
        raiz.join("dados/contratos-acompanhados.json"),
        r#"[{"contrato":"4000000001","valor":1000}]"#,
    );
    gravar(raiz.join("local/segredo-sessao"), &format!("{SEGREDO}\n"));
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

/// Pedido com o cookie do `token` e os cabeçalhos da Central; devolve o status e o corpo (JSON, ou Null se vazio).
fn pedir(s: &Servidor, token: &str, metodo: &str, caminho: &str, corpo: &str) -> (u16, Value) {
    let mut c = TcpStream::connect(("127.0.0.1", s.porta)).expect("conectar");
    c.set_read_timeout(Some(Duration::from_secs(20))).unwrap();
    let req = format!(
        "{metodo} {caminho} HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nConnection: close\r\n\
         Content-Type: application/json\r\nX-Central: 1\r\nCookie: central_sessao={token}\r\n\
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

fn ed(s: &Servidor, metodo: &str, caminho: &str, corpo: &str) -> (u16, Value) {
    pedir(s, TOKEN_EDITOR, metodo, caminho, corpo)
}

fn erro(m: &str) -> Value {
    json!({ "erro": m })
}

fn semear(s: &Servidor) {
    s.plantar(
        "quadros/p_exemplo1/cena.json",
        &json!({"projeto":"p_exemplo1","elementos":[{"id":"e1","type":"rectangle"}],"fundo":{},"criadoEm":"2026-01-01T00:00:00.000Z","atualizadoEm":"2026-01-02T00:00:00.000Z"}),
    );
    s.plantar(
        "quadros/p_exemplo1/imagens/img_exemplo1.json",
        &json!({"id":"img_exemplo1","mimeType":"image/png","dataURL":"data:image/png;base64,iVBORw0KGgo=","created":1768000000000_u64}),
    );
}

#[test]
fn le_o_desenho_e_recusa_id_ruim_e_metodo() {
    let s = subir();
    semear(&s);
    let (st, v) = ed(&s, "GET", "/api/quadro/p_exemplo1", "");
    assert_eq!(st, 200);
    assert_eq!(v["elementos"], json!([{"id":"e1","type":"rectangle"}]));
    assert_eq!(v["atualizadoEm"], "2026-01-02T00:00:00.000Z");
    assert_eq!(
        ed(&s, "GET", "/api/quadro/p_exemplo3", ""),
        (404, erro("Projeto ainda sem quadro"))
    );
    assert_eq!(
        ed(&s, "GET", "/api/quadro/x_1", ""),
        (400, erro("Projeto inválido."))
    );
    assert_eq!(
        ed(&s, "GET", "/api/quadro/p_A", ""),
        (400, erro("Projeto inválido."))
    );
    assert_eq!(
        ed(&s, "DELETE", "/api/quadro/p_exemplo1", ""),
        (405, erro("Método não suportado"))
    );
    assert_eq!(
        ed(&s, "GET", "/api/quadro/p_exemplo1/outra", ""),
        (405, erro("Método não suportado"))
    );
    assert_eq!(
        pedir(
            &s,
            TOKEN_LEITOR,
            "PUT",
            "/api/quadro/p_exemplo1",
            r#"{"elementos":[]}"#
        )
        .0,
        403
    );
}

#[test]
fn grava_com_versao_conflito_forcar_e_copia() {
    let s = subir();
    semear(&s);
    let url = "/api/quadro/p_exemplo1";
    let corpo =
        r#"{"elementos":[{"id":"e2"}],"fundo":{"grade":true},"versao":"2026-01-02T00:00:00.000Z"}"#;
    // sem a versão lida: 409 com o desenho atual
    let (st, v) = ed(&s, "PUT", url, r#"{"elementos":[]}"#);
    assert_eq!(st, 409);
    assert_eq!(v["atual"]["projeto"], "p_exemplo1");
    assert_eq!(
        v["erro"],
        "O registro foi alterado em outro lugar (outro PC ou outra aba)."
    );
    let (st, v) = ed(&s, "PUT", url, corpo);
    assert_eq!(st, 200);
    assert_eq!(v["fundo"], json!({"grade":true}));
    assert_eq!(v["criadoEm"], "2026-01-01T00:00:00.000Z");
    assert_ne!(v["atualizadoEm"], "2026-01-02T00:00:00.000Z");
    let chaves: Vec<_> = v.as_object().unwrap().keys().cloned().collect();
    assert_eq!(
        chaves,
        ["projeto", "elementos", "fundo", "criadoEm", "atualizadoEm"]
    );
    // no disco: 2 espaços e quebra de linha no fim
    let texto = std::fs::read_to_string(s.dados("quadros/p_exemplo1/cena.json")).unwrap();
    assert!(
        texto.starts_with("{\n  \"projeto\": \"p_exemplo1\""),
        "{texto}"
    );
    assert!(texto.ends_with("}\n"));
    // a versão velha agora é conflito; forcar passa por cima
    assert_eq!(ed(&s, "PUT", url, corpo).0, 409);
    assert_eq!(
        ed(&s, "PUT", url, r#"{"elementos":[],"forcar":true}"#).0,
        200
    );
    // a cópia do desenho da semente ficou guardada pelo atualizadoEm dele
    let (st, v) = ed(&s, "GET", &format!("{url}/versoes"), "");
    assert_eq!(st, 200);
    let ultima = v.as_array().unwrap().last().unwrap();
    assert_eq!(ultima["versao"], "2026-01-02T00-00-00-000Z");
    assert_eq!(
        ultima["registro"]["elementos"],
        json!([{"id":"e1","type":"rectangle"}])
    );
    // primeiro desenho de um projeto, mesmo sem cadastro
    assert_eq!(
        ed(&s, "PUT", "/api/quadro/p_novo9", r#"{"elementos":[]}"#).0,
        200
    );
    assert!(s.dados("quadros/p_novo9/cena.json").exists());
    assert_eq!(
        ed(&s, "GET", "/api/quadro/p_novo9/versoes", ""),
        (200, json!([]))
    );
}

#[test]
fn put_recusa_elementos_sem_lista_corpo_ruim_e_id_ruim() {
    let s = subir();
    semear(&s);
    let url = "/api/quadro/p_exemplo1";
    for c in [r#"{"elementos":"x","forcar":true}"#, r#"{"forcar":true}"#] {
        assert_eq!(
            ed(&s, "PUT", url, c),
            (400, erro("elementos tem de ser uma lista.")),
            "{c}"
        );
    }
    assert_eq!(
        ed(
            &s,
            "PUT",
            "/api/quadro/x_1",
            r#"{"elementos":[],"forcar":true}"#
        ),
        (400, erro("Projeto inválido."))
    );
    assert_eq!(ed(&s, "PUT", url, "{ruim").0, 400);
    assert_eq!(
        ed(&s, "PUT", url, "null"),
        (
            500,
            erro(
                "Cannot destructure property 'elementos' of '(intermediate value)' as it is null."
            )
        )
    );
}

#[test]
fn imagens_coladas_com_limite_de_tipo_e_id() {
    let s = subir();
    semear(&s);
    let url = "/api/quadro/p_exemplo1/imagem";
    let img = r#"{"id":"img_novo1","mimeType":"image/png","dataURL":"data:image/png;base64,iVBORw0KGgo=","created":1768000000001}"#;
    assert_eq!(
        ed(&s, "POST", url, img),
        (201, json!({"id":"img_novo1","nova":true}))
    );
    let texto =
        std::fs::read_to_string(s.dados("quadros/p_exemplo1/imagens/img_novo1.json")).unwrap();
    assert_eq!(
        texto,
        "{\n  \"id\": \"img_novo1\",\n  \"mimeType\": \"image/png\",\n  \"dataURL\": \"data:image/png;base64,iVBORw0KGgo=\",\n  \"created\": 1768000000001\n}\n"
    );
    // a mesma imagem de novo não regrava
    let outra = img.replace("iVBORw0KGgo=", "AAAA");
    assert_eq!(
        ed(&s, "POST", url, &outra),
        (201, json!({"id":"img_novo1","nova":false}))
    );
    let (st, v) = ed(&s, "GET", "/api/quadro/p_exemplo1/imagens", "");
    assert_eq!(st, 200);
    let chaves: Vec<_> = v.as_object().unwrap().keys().cloned().collect();
    assert_eq!(chaves, ["img_exemplo1", "img_novo1"]);
    assert_eq!(
        v["img_novo1"]["dataURL"],
        "data:image/png;base64,iVBORw0KGgo="
    );
    // só imagem; id de imagem e de projeto com a forma certa
    let so = erro("Só imagens podem ser coladas no quadro.");
    assert_eq!(
        ed(
            &s,
            "POST",
            url,
            r#"{"id":"img_n2","dataURL":"data:text/html;base64,AAAA"}"#
        ),
        (400, so.clone())
    );
    assert_eq!(ed(&s, "POST", url, r#"{"id":"img_n3"}"#), (400, so));
    assert_eq!(
        ed(
            &s,
            "POST",
            url,
            r#"{"id":"../fora","dataURL":"data:image/png;base64,AA"}"#
        ),
        (400, erro("Imagem inválida."))
    );
    assert_eq!(
        ed(&s, "POST", "/api/quadro/x_1/imagem", img),
        (400, erro("Projeto inválido."))
    );
    assert_eq!(ed(&s, "POST", url, "{ruim").0, 400);
    assert_eq!(pedir(&s, TOKEN_LEITOR, "POST", url, img).0, 403);
    assert_eq!(
        ed(&s, "GET", "/api/quadro/p_exemplo3/imagens", ""),
        (200, json!({}))
    );
}

#[test]
fn puts_concorrentes_com_a_mesma_versao_so_um_grava() {
    let s = subir();
    semear(&s);
    let porta = s.porta;
    let tokens = (0..6).map(|i| {
        std::thread::spawn(move || {
            let mut c = TcpStream::connect(("127.0.0.1", porta)).unwrap();
            let corpo = format!(r#"{{"elementos":[{{"id":"t{i}"}}],"versao":"2026-01-02T00:00:00.000Z"}}"#);
            let req = format!(
                "PUT /api/quadro/p_exemplo1 HTTP/1.1\r\nHost: 127.0.0.1:{porta}\r\nConnection: close\r\nContent-Type: application/json\r\nX-Central: 1\r\nCookie: central_sessao={TOKEN_EDITOR}\r\nContent-Length: {}\r\n\r\n{corpo}",
                corpo.len()
            );
            c.write_all(req.as_bytes()).unwrap();
            let mut b = String::new();
            c.read_to_string(&mut b).unwrap();
            b.split_whitespace().nth(1).unwrap().to_string()
        })
    });
    let codigos: Vec<String> = tokens
        .collect::<Vec<_>>()
        .into_iter()
        .map(|h| h.join().unwrap())
        .collect();
    assert_eq!(
        codigos.iter().filter(|c| *c == "200").count(),
        1,
        "{codigos:?}"
    );
    assert_eq!(
        codigos.iter().filter(|c| *c == "409").count(),
        5,
        "{codigos:?}"
    );
}

#[test]
fn decimais_longos_gravam_como_o_json_stringify() {
    let s = subir();
    // (entrada, o que JSON.stringify(JSON.parse(entrada)) escreve no Node)
    let casos = [
        ("0.30000000000000004", "0.30000000000000004"),
        ("123.45678901234567", "123.45678901234567"),
        ("-0.1234567890123456789", "-0.12345678901234568"),
        ("2.2250738585072011e-308", "2.225073858507201e-308"),
        ("0.1000000000000000055511151231257827", "0.1"),
        ("5e-324", "5e-324"),
        ("1e-7", "1e-7"),
    ];
    for (i, (entrada, esperado)) in casos.iter().enumerate() {
        let url = format!("/api/quadro/p_dec{i}");
        let corpo = format!(r#"{{"elementos":[{{"x":{entrada}}}]}}"#);
        assert_eq!(ed(&s, "PUT", &url, &corpo).0, 200, "{entrada}");
        let texto =
            std::fs::read_to_string(s.dados(&format!("quadros/p_dec{i}/cena.json"))).unwrap();
        assert!(
            texto.contains(&format!("\"x\": {esperado}\n")),
            "{entrada}: esperado {esperado}, gravado:\n{texto}"
        );
    }
}
