//! Rotas do sistema contra o binário de verdade, na nuvem (`CENTRAL_PONTE_NUVEM=1`): versões, configuração pública,
//! saúde, séries, PCs, diagnóstico e o "Entrar" do Zeev. Os ajudantes de verdade (servidor-rs/ajudante/sistema.mjs,
//! que importa server/) rodam com a configuração de exemplo do repositório; o do diagnóstico é falso. Nenhum caso sai
//! da máquina: a campainha da ponte aponta para uma porta do próprio PC.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::mpsc;
use std::time::Duration;

use serde_json::{json, Value};

// valores inventados; hash e token gerados pelo Node (server/acesso.mjs), os mesmos de tests/ponte.rs
const SEGREDO: &str = "segredo-de-teste-com-mais-de-vinte";
const SAL_NODE: &str = "ABEiM0RVZneImaq7zN3u/w==";
const HASH_NODE: &str =
    "IWmS8LkAmzr3oa6ELwsWfEXkyHbom56+oKrmHWLGkKQt6hbfiLpNgBz2QcgOM+3qy31l3x5zkWLLMHxlNukF/w==";
// { u: "usuario-teste-1", v: 0, exp: 4102444800000 }
const TOKEN_MASTER: &str = "eyJ1IjoidXN1YXJpby10ZXN0ZS0xIiwidiI6MCwiZXhwIjo0MTAyNDQ0ODAwMDAwfQ.3WvLjkZ-_-31FHMB3LbB0W6A4sgcJSJxE02cc4YN-lY";
/// Texto que só existe nos campos secretos da configuração de teste: nunca pode sair numa resposta.
const MARCA_SECRETA: &str = "valor-secreto-de-teste-7c1f";

const COLECOES: [&str; 15] = [
    "projetos",
    "tarefas",
    "notas",
    "pessoas",
    "visoes",
    "descartes",
    "semanas",
    "fixados",
    "clientes",
    "reports",
    "gestaofel",
    "apps",
    "cobrancas",
    "orientacoes",
    "visitas",
];
const FONTES: [&str; 10] = [
    "sap",
    "zeev",
    "greendocs",
    "alocados",
    "engv10",
    "outlook",
    "rainbow",
    "demandas",
    "cronogramas",
    "arquivos",
];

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

/// Como subir: o ajudante falso (corpo do `atender`) ou os de verdade, e o que plantar antes.
#[derive(Default)]
struct Opcoes {
    ajudante_falso: Option<&'static str>,
}

/// A configuração de exemplo do repositório com a campainha no próprio PC e segredos inventados nos campos que a
/// tela nunca pode ver (firebase, termos da varredura).
fn configuracao() -> Value {
    let mut c: Value = serde_json::from_str(
        &std::fs::read_to_string(manifesto().join("../config/central.exemplo.json")).unwrap(),
    )
    .unwrap();
    c["ponte"] = json!({ "ntfy": "http://127.0.0.1:9" });
    c["firebase"]["engv10"]["apiKey"] = json!(MARCA_SECRETA);
    c["firebase"]["alocados"]["apiKey"] = json!(MARCA_SECRETA);
    c["varredura"] = json!({ "termos": [MARCA_SECRETA] });
    c
}

fn comando(raiz: &Path, o: &Opcoes) -> Command {
    let mut c = Command::new(env!("CARGO_BIN_EXE_central"));
    let nao = raiz.join("inexistente");
    let ajudante = if o.ajudante_falso.is_some() {
        raiz.join("ajudante")
    } else {
        manifesto().join("ajudante")
    };
    c.env("PORT", "0")
        .env("CENTRAL_DADOS", raiz.join("dados"))
        .env("CENTRAL_LOCAL", raiz.join("local"))
        .env("CENTRAL_LOGS", raiz.join("logs"))
        .env("CENTRAL_DIST", raiz.join("dist"))
        .env("CENTRAL_CONFIG", raiz.join("central.json"))
        .env("CENTRAL_AJUDANTE_DIR", ajudante)
        .env("CENTRAL_PONTE_NUVEM", "1")
        .env("CENTRAL_COFRE", raiz.join("local/credenciais.json"))
        .env(
            "CENTRAL_COFRE_COMPARTILHADO",
            raiz.join("local/compartilhados.json"),
        )
        .env("CENTRAL_PROJETOS_DIR", nao.join("projetos"))
        .env("CENTRAL_CRONOGRAMAS", nao.join("cronogramas"))
        .env("ZEEV_MCP_DIR", raiz.join("zeev"))
        .env("HOME", nao.join("perfil"))
        .env("NO_PROXY", "127.0.0.1,localhost")
        .env_remove("CENTRAL_BANCO")
        .env_remove("CENTRAL_LINKS_RAPIDOS")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    c
}

fn subir_com(o: Opcoes, plantar: impl FnOnce(&Path)) -> Servidor {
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
    if let Some(corpo) = o.ajudante_falso {
        let comum = std::fs::read_to_string(manifesto().join("ajudante/comum.mjs")).unwrap();
        gravar(raiz.join("ajudante/comum.mjs"), &comum);
        gravar(
            raiz.join("ajudante/sistema.mjs"),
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
    }
    plantar(&raiz);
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

fn subir() -> Servidor {
    subir_com(Opcoes::default(), |_| {})
}

/// Pedido com a sessão do master; devolve o status, o corpo cru e o corpo em JSON.
fn pedir_texto(s: &Servidor, metodo: &str, caminho: &str, corpo: &str) -> (u16, String) {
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
    let texto = String::from_utf8_lossy(&bruto).into_owned();
    let (cab, corpo) = texto.split_once("\r\n\r\n").unwrap_or((&texto, ""));
    let status = cab
        .split_whitespace()
        .nth(1)
        .and_then(|n| n.parse().ok())
        .unwrap_or(0);
    (status, corpo.to_string())
}

fn pedir(s: &Servidor, metodo: &str, caminho: &str, corpo: &str) -> (u16, Value) {
    let (st, texto) = pedir_texto(s, metodo, caminho, corpo);
    (
        st,
        serde_json::from_str(&texto).unwrap_or(Value::String(texto)),
    )
}

/// `Math.round(mtimeMs)` do arquivo.
fn mtime_ms(arq: &Path) -> i64 {
    let t = std::fs::metadata(arq).unwrap().modified().unwrap();
    let d = t.duration_since(std::time::UNIX_EPOCH).unwrap();
    (d.as_nanos() as f64 / 1e6).round() as i64
}

/// Repete `ler` até `serve` aceitar (sem pausa fixa longa).
fn esperar_ate(mut ler: impl FnMut() -> Value, serve: impl Fn(&Value) -> bool) -> Value {
    for _ in 0..100 {
        let v = ler();
        if serve(&v) {
            return v;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    panic!("a condição não chegou");
}

#[test]
fn versoes_tem_as_fontes_e_a_maior() {
    let s = subir_com(Opcoes::default(), |raiz| {
        gravar(
            raiz.join("dados/integracoes/sap/ultimo.json"),
            r#"{"data":"2026-01-05"}"#,
        );
        gravar(raiz.join("dados/integracoes/rotina.json"), "{}");
    });
    let (st, v) = pedir(&s, "GET", "/api/versoes", "");
    assert_eq!(st, 200, "{v}");
    let mut esperadas: Vec<String> = COLECOES.iter().map(|c| c.to_string()).collect();
    esperadas.extend(FONTES.iter().map(|f| format!("integracoes:{f}")));
    esperadas.push("integracoes".into());
    let chaves: Vec<String> = v.as_object().unwrap().keys().cloned().collect();
    assert_eq!(chaves, esperadas);
    assert!(COLECOES.iter().all(|c| v[c] == json!(0)), "{v}");
    let sap = mtime_ms(&s.raiz.join("dados/integracoes/sap/ultimo.json"));
    let rotina = mtime_ms(&s.raiz.join("dados/integracoes/rotina.json"));
    assert_eq!(v["integracoes:sap"], json!(sap));
    assert_eq!(v["integracoes:zeev"], json!(0));
    assert_eq!(v["integracoes"], json!(sap.max(rotina)));
    // gravar numa coleção sobe a versão dela na hora (o contador do banco não espera o cache)
    let (st, n) = pedir(&s, "POST", "/api/notas", r#"{"dados":{"titulo":"a"}}"#);
    assert_eq!(st, 201, "{n}");
    let (_, v) = pedir(&s, "GET", "/api/versoes", "");
    // o contador começa na hora em ms (não volta se o banco for trocado por uma cópia)
    assert!(
        v["notas"].as_i64().is_some_and(|n| n > 1_700_000_000_000),
        "{v}"
    );
    assert_eq!(v["projetos"], json!(0));
}

#[test]
fn config_publica_sem_segredo() {
    let s = subir();
    let (st, texto) = pedir_texto(&s, "GET", "/api/config", "");
    assert_eq!(st, 200, "{texto}");
    assert!(
        !texto.contains(MARCA_SECRETA),
        "segredo na resposta: {texto}"
    );
    let v: Value = serde_json::from_str(&texto).unwrap();
    let chaves: Vec<&str> = v.as_object().unwrap().keys().map(String::as_str).collect();
    assert_eq!(
        chaves,
        [
            "empresa",
            "contratada",
            "demandas",
            "fornecedores",
            "sistemas",
            "gestaoFel",
            "pessoas",
            "linksRapidos",
            "noPc",
            "sapPelaPonte"
        ]
    );
    assert_eq!(
        (&v["noPc"], &v["sapPelaPonte"]),
        (&json!(false), &json!(true))
    );
    for fora in ["mcps", "firebase", "marca", "varredura", "zeev", "ponte"] {
        assert!(v.get(fora).is_none(), "{fora} não pode sair");
    }
    // o diagnóstico de verdade também não mostra segredo da configuração
    let (st, texto) = pedir_texto(&s, "GET", "/api/diagnostico", "");
    assert_eq!(st, 200, "{texto}");
    assert!(
        !texto.contains(MARCA_SECRETA),
        "segredo no diagnóstico: {texto}"
    );
    let d: Value = serde_json::from_str(&texto).unwrap();
    assert_eq!(d["itens"][0]["nome"], json!("Node.js"));
    assert_eq!(d["itens"][1]["nome"], json!("Pasta de dados"));
    assert_eq!(d["itens"][1]["ok"], json!(true));
}

#[test]
fn saude_com_cronogramas_plantado() {
    let s = subir_com(Opcoes::default(), |raiz| {
        gravar(
            raiz.join("dados/integracoes/cronogramas/ultimo.json"),
            r#"{"data":"2026-01-05","coletadoEm":"2026-01-05T10:00:00.000Z","itens":[]}"#,
        );
        gravar(
            raiz.join("dados/integracoes/cronogramas/2026-01-05.json"),
            r#"{"data":"2026-01-05","coletadoEm":"2026-01-05T10:00:00.000Z","itens":[]}"#,
        );
    });
    let (st, v) = pedir(&s, "GET", "/api/saude", "");
    assert_eq!(st, 200, "{v}");
    let chaves: Vec<&str> = v.as_object().unwrap().keys().map(String::as_str).collect();
    assert_eq!(chaves, FONTES);
    let tamanho: u64 = ["ultimo.json", "2026-01-05.json"]
        .iter()
        .map(|n| {
            std::fs::metadata(s.raiz.join("dados/integracoes/cronogramas").join(n))
                .unwrap()
                .len()
        })
        .sum();
    assert_eq!(
        v["cronogramas"],
        json!({
            "ultimaOk": "2026-01-05T10:00:00.000Z", "ultimaFalha": null, "execucoes": 0, "taxaFalha": null,
            "duracaoMediaMs": null, "bytes": tamanho, "dias": 1, "ok": true, "erro": null,
        })
    );
    assert_eq!(
        v["sap"],
        json!({
            "ultimaOk": null, "ultimaFalha": null, "execucoes": 0, "taxaFalha": null, "duracaoMediaMs": null,
            "bytes": 0, "dias": 0, "ok": null, "erro": null,
        })
    );
}

#[test]
fn series_vazias_e_com_um_ponto() {
    let s = subir();
    assert_eq!(pedir(&s, "GET", "/api/series/sap", ""), (200, json!([])));
    assert_eq!(
        pedir(&s, "GET", "/api/series/greendocs", ""),
        (200, json!([]))
    );
    gravar(
        s.raiz.join("dados/integracoes/sap/2026-01-05.json"),
        &json!({
            "data": "2026-01-05", "cambio": 5.5,
            "peps": [{ "pep": "PEP-EXEMPLO-1", "budget": 1000, "real": 100, "compromisso": 50, "saldo": 850, "moeda": "BRL", "extra": 1 }],
            "rcs": [],
            "contratos": [{ "contrato": "4600000001", "valorFixado": 1500, "totalPedidos": 2, "aFornecer": 700, "validadeFim": "2027-01-01" }],
        })
        .to_string(),
    );
    gravar(
        s.raiz.join("dados/integracoes/greendocs/2026-01-05.json"),
        r#"{"data":"2026-01-05","itens":[]}"#,
    );
    let (st, v) = pedir(&s, "GET", "/api/series/sap", "");
    assert_eq!(st, 200, "{v}");
    assert_eq!(
        v,
        json!([{
            "data": "2026-01-05", "cambio": 5.5,
            "peps": [{ "pep": "PEP-EXEMPLO-1", "budget": 1000, "real": 100, "compromisso": 50, "saldo": 850, "moeda": "BRL" }],
            "rcs": [],
            "contratos": [{ "contrato": "4600000001", "valor": 1500, "totalPedidos": 2, "aFornecer": 700, "validadeFim": "2027-01-01" }],
        }])
    );
    let (st, v) = pedir(&s, "GET", "/api/series/greendocs", "");
    assert_eq!(st, 200, "{v}");
    assert_eq!(
        v,
        json!([{
            "data": "2026-01-05", "parados": 0,
            "pilha": [{ "rotulo": "Com a Empresa Exemplo", "valor": 0 }, { "rotulo": "Com fornecedor", "valor": 0 }],
            "porProjeto": [],
        }])
    );
}

#[test]
fn pcs_tem_este_primeiro() {
    let registro = |pc: &str| {
        json!({
            "pc": pc, "visto": "2026-01-05T10:00:00.000Z", "servidorDesde": "2026-01-05T09:00:00.000Z",
            "memoriaLivreGB": 1.5, "memoriaTotalGB": 8, "coletas": {}, "backupCofre": null,
        })
        .to_string()
    };
    let s = subir_com(Opcoes::default(), |raiz| {
        // dois PCs inventados, a trava da coleta e um diagnóstico (esses dois não são registro de PC)
        gravar(raiz.join("dados/_pcs/PC-ZULU.json"), &registro("PC-ZULU"));
        gravar(raiz.join("dados/_pcs/PC-ALFA.json"), &registro("PC-ALFA"));
        gravar(raiz.join("dados/_pcs/coletor.json"), r#"{"pid":1}"#);
        gravar(
            raiz.join("dados/_pcs/PC-ALFA-diagnostico.json"),
            r#"{"pc":"PC-ALFA","itens":[]}"#,
        );
        gravar(raiz.join("dados/_pcs/quebrado.json"), "{ nao e json");
    });
    let lista = esperar_ate(
        || pedir(&s, "GET", "/api/pcs", "").1,
        |l| l.as_array().is_some_and(|a| a.len() == 3),
    );
    let l = lista.as_array().unwrap();
    assert_eq!(l[0]["este"], json!(true));
    let mut chaves: Vec<&str> = l[0]
        .as_object()
        .unwrap()
        .keys()
        .map(String::as_str)
        .collect();
    chaves.sort();
    assert_eq!(
        chaves,
        [
            "backupCofre",
            "coletas",
            "este",
            "memoriaLivreGB",
            "memoriaTotalGB",
            "pc",
            "servidorDesde",
            "visto"
        ]
    );
    let este = l[0]["pc"].as_str().unwrap().to_string();
    assert!(s.raiz.join(format!("dados/_pcs/{este}.json")).exists());
    assert!(l[0]["memoriaTotalGB"].as_f64().unwrap() > 0.0, "{}", l[0]);
    assert_eq!(
        (&l[1]["pc"], &l[1]["este"], &l[2]["pc"], &l[2]["este"]),
        (
            &json!("PC-ALFA"),
            &json!(false),
            &json!("PC-ZULU"),
            &json!(false)
        )
    );
}

#[test]
fn diagnostico_pelo_ajudante_falso() {
    let s = subir_com(
        Opcoes {
            ajudante_falso: Some(
                r#"return { pc: "PC-TESTE", quando: "2026-01-05T10:00:00.000Z", ok: false, falhas: 1, itens: [{ nome: "Node.js", ok: false, detalhe: "v0" }] }"#,
            ),
        },
        |_| {},
    );
    let (st, v) = pedir(&s, "GET", "/api/diagnostico", "");
    assert_eq!(st, 200, "{v}");
    assert_eq!(
        v,
        json!({ "pc": "PC-TESTE", "quando": "2026-01-05T10:00:00.000Z", "ok": false, "falhas": 1, "itens": [{ "nome": "Node.js", "ok": false, "detalhe": "v0" }] })
    );
    let chamadas: Vec<Value> = std::fs::read_to_string(s.raiz.join("ajudante/chamadas.jsonl"))
        .unwrap()
        .lines()
        .map(|l| serde_json::from_str(l).unwrap())
        .collect();
    let d: Vec<&Value> = chamadas
        .iter()
        .filter(|c| c["acao"] == json!("diagnostico"))
        .collect();
    assert_eq!(d.len(), 1, "{chamadas:?}");
    assert_eq!(d[0]["dados"], json!(s.raiz.join("dados").to_string_lossy()));
    assert_eq!(d[0]["porta"], json!(0));
    // erro do ajudante: 500 com a mensagem
    let s = subir_com(
        Opcoes {
            ajudante_falso: Some(r#"throw new Error("diagnóstico quebrou")"#),
        },
        |_| {},
    );
    assert_eq!(
        pedir(&s, "GET", "/api/diagnostico", ""),
        (500, json!({ "erro": "diagnóstico quebrou" }))
    );
}

#[test]
fn zeev_entrar_200_sem_processo() {
    // o login manual do Zeev deixaria uma marca se rodasse: na nuvem nada sobe
    let s = subir_com(Opcoes::default(), |raiz| {
        gravar(
            raiz.join("zeev/login-manual.mjs"),
            r#"import fs from "node:fs"; fs.writeFileSync(new URL("./rodou.txt", import.meta.url), "sim")"#,
        );
    });
    assert_eq!(
        pedir(&s, "POST", "/api/sessoes/zeev/entrar", "{}"),
        (200, json!({ "iniciado": true }))
    );
    assert_eq!(pedir(&s, "GET", "/api/sessoes", ""), (200, json!([])));
    std::thread::sleep(Duration::from_millis(1500));
    assert!(!s.raiz.join("zeev/rodou.txt").exists());
}
