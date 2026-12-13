//! Cadastros em arquivo solto contra o binário de verdade (server/divisoes.mjs, server/paradas.mjs,
//! server/contratos-acompanhados.mjs, server/pessoas-importar.mjs, server/cronogramas.mjs e a rota das pastas):
//! o que é lido, o que é gravado (formato no disco igual ao do Node) e as recusas com as mensagens do Node.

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

const AVISO_REDE: &str = "A pasta dos cronogramas fica na rede interna da empresa e não abre neste computador. Abra a Central no PC do trabalho e clique em Atualizar > Cronogramas para trazer a lista e o avanço.";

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

#[test]
fn divisoes_le_normaliza_grava_e_recusa() {
    let s = subir();
    // o gravado sai normalizado: o hífen depois da sigla vira o traço longo
    assert_eq!(
        ed(&s, "GET", "/api/divisoes", ""),
        (
            200,
            json!({ "lista": ["Engenharia", "EMPX \u{2013} Área"] })
        )
    );
    let (st, r) = ed(
        &s,
        "PUT",
        "/api/divisoes",
        r#"{"lista":["Engenharia","  Implantação ","EMPX - Suprimentos","empx-área","ENGENHARIA","Implantacao","","   ",null,7]}"#,
    );
    // null vira "" (sai) e o número vira texto, como o String(d ?? "") do Node
    let lista = json!([
        "Engenharia",
        "Implantação",
        "EMPX \u{2013} Suprimentos",
        "EMPX \u{2013} área",
        "7"
    ]);
    assert_eq!((st, r), (200, json!({ "lista": lista })));
    // JSON.stringify(lista, null, 1), sem quebra de linha no fim
    let disco = std::fs::read_to_string(s.dados("divisoes.json")).unwrap();
    assert_eq!(
        disco,
        "[\n \"Engenharia\",\n \"Implantação\",\n \"EMPX \u{2013} Suprimentos\",\n \"EMPX \u{2013} área\",\n \"7\"\n]"
    );
    assert_eq!(
        ed(&s, "GET", "/api/divisoes", ""),
        (200, json!({ "lista": lista }))
    );
    let longa = format!(r#"{{"lista":["{}"]}}"#, "x".repeat(61));
    for corpo in [r#"{"lista":[]}"#, r#"{"lista":["", "  "]}"#, longa.as_str()] {
        assert_eq!(
            ed(&s, "PUT", "/api/divisoes", corpo),
            (400, erro("Deixe pelo menos uma divisão")),
            "{corpo}"
        );
    }
    for corpo in [r#"{"lista":"Engenharia"}"#, "{}", "[1]", ""] {
        assert_eq!(
            ed(&s, "PUT", "/api/divisoes", corpo),
            (400, erro("As divisões precisam ser uma lista")),
            "{corpo}"
        );
    }
    assert_eq!(ed(&s, "PUT", "/api/divisoes", "{ruim").0, 400);
    assert_eq!(
        pedir(
            &s,
            TOKEN_LEITOR,
            "PUT",
            "/api/divisoes",
            r#"{"lista":["A"]}"#
        ),
        (
            403,
            json!({ "erro": "Seu usuário é só de leitura", "soLeitura": true })
        )
    );
    // sem arquivo (ou com lista vazia, ou ilegível) vale a padrão da configuração
    for conteudo in [None, Some("[]"), Some("{ruim"), Some("{\"a\":1}")] {
        let arq = s.dados("divisoes.json");
        match conteudo {
            None => std::fs::remove_file(&arq).unwrap(),
            Some(t) => std::fs::write(&arq, t).unwrap(),
        }
        assert_eq!(
            ed(&s, "GET", "/api/divisoes", ""),
            (
                200,
                json!({ "lista": ["Engenharia", "Implantação", "EMPX \u{2013} Área"] })
            ),
            "{conteudo:?}"
        );
    }
}

#[test]
fn paradas_versao_validacao_e_data_impossivel() {
    let s = subir();
    let (st, lida) = ed(&s, "GET", "/api/paradas", "");
    assert_eq!(st, 200);
    assert_eq!(
        lida,
        json!({
            "G1": { "inicio": "2026-03-01", "duracaoDias": 10, "projetoIds": ["p_teste1"] },
            "G2": { "projetoIds": [] },
            "atualizadoEm": "2026-01-11T12:00:00.000Z"
        })
    );
    let g1 = r#"{"inicio":"2026-03-01","duracaoDias":"9.5","janelaInicio":"2026-03-02","janelaFim":"2026-03-05","projetoIds":["p_a","p_a"," p_b ","",null,3],"obs":"  obs  ","lixo":1}"#;
    let conflito = erro("As paradas foram alteradas em outro PC; recarregue");
    assert_eq!(
        ed(
            &s,
            "PUT",
            "/api/paradas",
            &format!(r#"{{"paradas":{{"G1":{g1}}}}}"#)
        ),
        (409, conflito.clone())
    );
    let (st, r) = ed(
        &s,
        "PUT",
        "/api/paradas",
        &format!(
            r#"{{"paradas":{{"G1":{g1},"G2":{{"inicio":"2026-06-01","duracaoDias":400}},"G3":{{}}}},"versao":"2026-01-11T12:00:00.000Z"}}"#
        ),
    );
    assert_eq!(st, 200, "{r}");
    let em = r["atualizadoEm"].as_str().unwrap().to_string();
    assert_eq!(em.len(), 24, "{em}");
    assert!(em.ends_with('Z'));
    assert_eq!(
        r,
        json!({
            "G1": { "inicio": "2026-03-01", "duracaoDias": 10, "janelaInicio": "2026-03-02", "janelaFim": "2026-03-05", "projetoIds": ["p_a", "p_b", "3"], "obs": "obs" },
            "G2": { "inicio": "2026-06-01", "projetoIds": [] },
            "atualizadoEm": em
        })
    );
    // JSON.stringify(gravado, null, 1), na ordem das chaves
    let disco = std::fs::read_to_string(s.dados("paradas.json")).unwrap();
    assert!(
        disco.starts_with("{\n \"G1\": {\n  \"inicio\": \"2026-03-01\",\n  \"duracaoDias\": 10,"),
        "{disco}"
    );
    assert!(
        disco.ends_with(&format!("\"atualizadoEm\": \"{em}\"\n}}")),
        "{disco}"
    );
    assert_eq!(ed(&s, "GET", "/api/paradas", ""), (200, r.clone()));
    let v = format!(r#""versao":"{em}""#);
    let casos = [
        (
            r#"{"G1":{"inicio":"2026-03-01","duracaoDias":10,"janelaInicio":"2026-03-02","janelaFim":"2026-04-01"}}"#,
            "A janela de atividade precisa ficar dentro da parada (01/03/2026 a 10/03/2026)",
        ),
        (
            r#"{"G1":{"inicio":"2026-03-01","duracaoDias":10,"janelaInicio":"2026-03-05","janelaFim":"2026-03-02"}}"#,
            "A janela de atividade termina antes de começar",
        ),
        (
            r#"{"G1":{"janelaInicio":"2026-03-02"}}"#,
            "Defina o início e a duração da parada antes da janela de atividade",
        ),
        (r#""G1""#, "Paradas inválidas"),
        ("null", "Paradas inválidas"),
        (
            r#"{"G1":null}"#,
            "Cannot read properties of null (reading 'inicio')",
        ),
    ];
    for (paradas, msg) in casos {
        assert_eq!(
            ed(
                &s,
                "PUT",
                "/api/paradas",
                &format!(r#"{{"paradas":{paradas},{v}}}"#)
            ),
            (400, erro(msg)),
            "{paradas}"
        );
    }
    assert_eq!(
        ed(&s, "PUT", "/api/paradas", &format!("{{{v}}}")),
        (400, erro("Paradas inválidas"))
    );
    // 31 de fevereiro passa (o Date.parse do V8 aceita dia até 31); 32 e mês 13 não são data
    let (st, r) = ed(
        &s,
        "PUT",
        "/api/paradas",
        &format!(
            r#"{{"paradas":{{"G1":{{"inicio":"2026-02-31","duracaoDias":3,"janelaInicio":"2026-03-03"}},"G2":{{"inicio":"2026-02-32","janelaFim":"2026-13-01"}}}},{v}}}"#
        ),
    );
    assert_eq!(st, 200, "{r}");
    assert_eq!(
        r["G1"],
        json!({ "inicio": "2026-02-31", "duracaoDias": 3, "janelaInicio": "2026-03-03", "projetoIds": [] })
    );
    assert_eq!(r["G2"], json!({ "projetoIds": [] }));
    // a janela depois do fim (31/02 + 2 dias = 05/03) é recusada com a data que o V8 calcula
    let v2 = format!(r#""versao":"{}""#, r["atualizadoEm"].as_str().unwrap());
    assert_eq!(
        ed(
            &s,
            "PUT",
            "/api/paradas",
            &format!(
                r#"{{"paradas":{{"G1":{{"inicio":"2026-02-31","duracaoDias":3,"janelaFim":"2026-03-06"}}}},{v2}}}"#
            )
        ),
        (
            400,
            erro("A janela de atividade precisa ficar dentro da parada (31/02/2026 a 05/03/2026)")
        )
    );
    assert_eq!(ed(&s, "PUT", "/api/paradas", "{ruim").0, 400);
    // arquivo ilegível: as vazias, sem versão (qualquer gravação passa)
    std::fs::write(s.dados("paradas.json"), "{ruim").unwrap();
    assert_eq!(
        ed(&s, "GET", "/api/paradas", ""),
        (
            200,
            json!({ "G1": { "projetoIds": [] }, "G2": { "projetoIds": [] } })
        )
    );
}

#[test]
fn contratos_acompanhados_normaliza_e_null_sem_arquivo() {
    let s = subir();
    let url = "/api/contratos-acompanhados";
    assert_eq!(
        ed(&s, "GET", url, ""),
        (
            200,
            json!({ "lista": [{ "contrato": "4000000001", "valor": 1000 }] })
        )
    );
    let corpo = r#"[
      {"contrato":"4000-000.003","valor":"2500.5","fornecedorCodigo":"A200002","fornecedor":"  Fornecedor C  "},
      {"contrato":"4000000003","valor":9},
      {"contrato":4000000004,"valor":-1,"fornecedorCodigo":"","fornecedor":""},
      {"contrato":"4000000005","valor":"1e3"},
      {"contrato":""},{"contrato":"sem digitos"},null,"texto",7
    ]"#;
    let lista = json!([
        { "contrato": "4000000003", "valor": 2500.5, "fornecedorCodigo": "200002", "fornecedor": "Fornecedor C" },
        { "contrato": "4000000004" },
        { "contrato": "4000000005", "valor": 1000 }
    ]);
    assert_eq!(ed(&s, "PUT", url, corpo), (200, json!({ "lista": lista })));
    let disco = std::fs::read_to_string(s.dados("contratos-acompanhados.json")).unwrap();
    assert!(
        disco.starts_with("[\n {\n  \"contrato\": \"4000000003\",\n  \"valor\": 2500.5,"),
        "{disco}"
    );
    assert!(disco.contains("\"valor\": 1000\n"), "{disco}");
    assert!(disco.ends_with("}\n]"), "{disco}");
    assert_eq!(ed(&s, "GET", url, ""), (200, json!({ "lista": lista })));
    assert_eq!(
        ed(&s, "PUT", url, r#"{"contrato":"4000000009"}"#),
        (400, erro("A lista de contratos precisa ser uma lista"))
    );
    assert_eq!(ed(&s, "PUT", url, "{ruim").0, 400);
    // sem arquivo, ou arquivo que não é lista: null (a tela mostra todos)
    std::fs::write(s.dados("contratos-acompanhados.json"), "{}").unwrap();
    assert_eq!(ed(&s, "GET", url, ""), (200, json!({ "lista": null })));
    std::fs::remove_file(s.dados("contratos-acompanhados.json")).unwrap();
    assert_eq!(ed(&s, "GET", url, ""), (200, json!({ "lista": null })));
    assert_eq!(ed(&s, "PUT", url, "[]"), (200, json!({ "lista": [] })));
    assert_eq!(
        std::fs::read_to_string(s.dados("contratos-acompanhados.json")).unwrap(),
        "[]"
    );
}

#[test]
fn cronogramas_pela_ultima_coleta() {
    let s = subir();
    // sem pasta e sem coleta: o aviso da rede interna
    assert_eq!(
        ed(&s, "GET", "/api/cronogramas/arquivos", ""),
        (502, erro(AVISO_REDE))
    );
    assert_eq!(
        ed(&s, "GET", "/api/cronogramas/resumos", ""),
        (
            200,
            json!({ "p_teste1": { "erro": AVISO_REDE }, "p_teste2": { "erro": AVISO_REDE } })
        )
    );
    s.plantar(
        "integracoes/cronogramas/ultimo.json",
        &json!({
            "coletadoEm": "2026-01-11T12:00:00.000Z", "pc": "PC-EXEMPLO", "pasta": "Cronogramas Exemplo",
            "arquivos": ["Exemplo A.mpp", "Exemplo B.mpp"],
            "resumos": { "Exemplo A.mpp": { "previsto": 0.5, "realizado": 0.4, "desvio": -0.1, "dataStatus": "2026-01-11", "curvaPrevista": [0, 0.5], "extra": 1 } },
            "erros": { "Exemplo B.mpp": "O cronograma não abriu (exemplo)" }
        }),
    );
    assert_eq!(
        ed(&s, "GET", "/api/cronogramas/arquivos", ""),
        (
            200,
            json!({
                "pasta": "Cronogramas Exemplo", "arquivos": ["Exemplo A.mpp", "Exemplo B.mpp"],
                "daColeta": { "coletadoEm": "2026-01-11T12:00:00.000Z", "pc": "PC-EXEMPLO" }
            })
        )
    );
    assert_eq!(
        ed(&s, "GET", "/api/cronogramas/resumos", ""),
        (
            200,
            json!({
                "p_teste1": { "previsto": 0.5, "realizado": 0.4, "desvio": -0.1, "dataStatus": "2026-01-11", "curvaPrevista": [0, 0.5] },
                "p_teste2": { "erro": "O cronograma não abriu (exemplo)" }
            })
        )
    );
    // coleta sem a lista de arquivos: o aviso de novo
    s.plantar(
        "integracoes/cronogramas/ultimo.json",
        &json!({ "pc": "PC" }),
    );
    assert_eq!(ed(&s, "GET", "/api/cronogramas/arquivos", "").0, 502);
}

#[test]
fn pessoas_importar_junta_as_fontes() {
    let s = subir();
    let (st, r) = ed(&s, "GET", "/api/pessoas/importar", "");
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["pessoas"], json!([]));
    let fontes = r["fontes"].as_array().unwrap();
    assert_eq!(fontes.len(), 4);
    assert!(
        fontes[0]["erro"].as_str().unwrap().starts_with("ENOENT"),
        "{r}"
    );
    assert!(fontes[1]["fonte"]
        .as_str()
        .unwrap()
        .ends_with("equipe-status.json"));
    assert_eq!(fontes[1]["pessoas"], json!(0));
    assert!(fontes[2]["fonte"]
        .as_str()
        .unwrap()
        .ends_with("equipe_apelidos.json"));
    assert_eq!(fontes[3]["pessoas"], json!(0));

    gravar(
        s.raiz.join("organograma.html"),
        r#"<script>
        const pessoas = [{"id":"a1","nome":"Pessoa Org 1","cargo":"Gerente Exemplo","empresa":"Empresa Exemplo"},
        {"id":"a2","nome":"Pessoa Org 2","cargo":"Comprador","reportaA":"a1","carteira":["x","y"]},
        {"id":"a3","nome":"Pessoa Org 3","reportaA":"o1"},
        {"id":"a4","nome":"Vaga aberta"},{"id":"a5","nome":"Pessoa Org 5","temporario":true},
        {"id":"a6","nome":"Pessoa Org 6","papel":"implantacao","cargo":""},{"id":"a7","nome":"Pessoa Org 1"}];
        const molduras = [{ titulo: 'Equipe de obras', raizes: ['o1', 'o2'] }];
        </script>"#,
    );
    s.plantar(
        "equipe-status.json",
        &json!([
            { "nome": "pessoa org 1", "nomesGreenDocs": ["P. Org Um", "", null] },
            { "nome": "Pessoa Teste 9", "cargo": "Técnico Exemplo", "nomesGreenDocs": [] },
            { "cargo": "sem nome" }
        ]),
    );
    s.plantar(
        "pre-cadastro-orgchart.json",
        &json!([{ "nome": "Pessoa Pre", "cargo": "", "divisao": "Engenharia" }, {}]),
    );
    let (st, r) = ed(&s, "GET", "/api/pessoas/importar", "");
    assert_eq!(st, 200, "{r}");
    assert_eq!(
        r["pessoas"],
        json!([
            { "nome": "Pessoa Org 1", "cargo": "Gerente Exemplo", "empresa": "Empresa Exemplo", "divisao": "Engenharia", "origem": "organograma", "outrosNomes": ["P. Org Um"] },
            { "nome": "Pessoa Org 2", "cargo": "Comprador", "divisao": "EMPX \u{2013} Suprimentos", "origem": "organograma" },
            { "nome": "Pessoa Org 3", "divisao": "Implantação", "origem": "organograma" },
            { "nome": "Pessoa Org 6", "divisao": "Implantação", "origem": "organograma" },
            { "nome": "Pessoa Teste 9", "cargo": "Técnico Exemplo", "outrosNomes": [], "origem": "greendocs" },
            { "nome": "Pessoa Pre", "divisao": "Engenharia", "origem": "orgchart" }
        ])
    );
    let fontes = r["fontes"].as_array().unwrap();
    assert_eq!(fontes[0]["pessoas"], json!(4));
    assert_eq!(fontes[1]["pessoas"], json!(3));
    assert_eq!(fontes[3]["pessoas"], json!(2));
}

#[test]
fn projetos_pastas_do_indice_ou_da_pasta() {
    let s = subir();
    assert_eq!(
        ed(&s, "GET", "/api/projetos-pastas", ""),
        (
            200,
            json!({ "pasta": "projetos", "pastas": [], "daColeta": { "pc": "", "em": null } })
        )
    );
    s.plantar(
        "integracoes/arquivos/ultimo.json",
        &json!({
            "pc": "PC-EXEMPLO", "data": "2026-01-11", "pasta": "01 - Projetos",
            "pastas": { "0001 - A": {}, "0002 - Sem Link": {}, "0002 - sem link": {}, "0002-x": {}, "Modelos": {}, "123 - curto": {} }
        }),
    );
    assert_eq!(
        ed(&s, "GET", "/api/projetos-pastas", ""),
        (
            200,
            json!({
                "pasta": "01 - Projetos",
                "pastas": ["0002-x", "0002 - Sem Link", "0002 - sem link", "0001 - A"],
                "daColeta": { "pc": "PC-EXEMPLO", "em": "2026-01-11" }
            })
        )
    );
    // com a pasta de verdade (o PC): os nomes das subpastas, sem o índice
    for n in ["0003 - C", "0001 - A", "Encerrados"] {
        std::fs::create_dir_all(s.raiz.join("projetos").join(n)).unwrap();
    }
    gravar(s.raiz.join("projetos/0009 - arquivo.txt"), "x");
    let (st, r) = ed(&s, "GET", "/api/projetos-pastas", "");
    assert_eq!(st, 200);
    assert_eq!(r["pastas"], json!(["0003 - C", "0001 - A"]));
    assert!(r["pasta"].as_str().unwrap().ends_with("projetos"));
    assert!(r.get("daColeta").is_none());
}

#[test]
fn metodo_sem_rota_cai_nas_colecoes_e_leitor_le() {
    let s = subir();
    // como no Node: o método que a rota não atende segue para o roteador das coleções
    assert_eq!(
        ed(&s, "DELETE", "/api/divisoes", ""),
        (405, erro("Método não suportado"))
    );
    assert_eq!(
        ed(&s, "POST", "/api/paradas", "{}"),
        (400, erro("Coleção desconhecida: paradas"))
    );
    assert_eq!(
        ed(&s, "PUT", "/api/cronogramas/arquivos", "{}"),
        (
            400,
            erro("Mande a versão lida (versao = atualizadoEm) ou forcar: true")
        )
    );
    assert_eq!(pedir(&s, TOKEN_LEITOR, "GET", "/api/paradas", "").0, 200);
}

#[test]
fn paradas_puts_concorrentes_com_a_mesma_versao_so_um_grava() {
    let s = subir();
    for rodada in 0..10 {
        let (_, lida) = ed(&s, "GET", "/api/paradas", "");
        let corpo = format!(
            r#"{{"paradas":{{"G1":{{"inicio":"2026-03-01","duracaoDias":{}}}}},"versao":"{}"}}"#,
            rodada + 1,
            lida["atualizadoEm"].as_str().unwrap()
        );
        let status: Vec<u16> = std::thread::scope(|e| {
            let fios: Vec<_> = (0..8)
                .map(|_| e.spawn(|| ed(&s, "PUT", "/api/paradas", &corpo).0))
                .collect();
            fios.into_iter().map(|f| f.join().unwrap()).collect()
        });
        let ok = status.iter().filter(|&&c| c == 200).count();
        let conflito = status.iter().filter(|&&c| c == 409).count();
        assert_eq!((ok, conflito), (1, 7), "rodada {rodada}: {status:?}");
    }
}
