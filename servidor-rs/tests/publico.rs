//! Páginas públicas das Orientações sem login (server/rotas/orientacoes.mjs e o GET /orientacoes/:slug de
//! server/server.mjs): conteúdo, anexos, pedido de visita com limite por IP e a página HTML. Sobe o binário de verdade.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpStream;
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::sync::mpsc;
use std::time::Duration;

use serde_json::{json, Value};

const JSON_CENTRAL: [(&str, &str); 2] = [("Content-Type", "application/json"), ("X-Central", "1")];

struct Servidor {
    filho: Child,
    porta: u16,
    _pasta: tempfile::TempDir,
}

impl Drop for Servidor {
    fn drop(&mut self) {
        let _ = self.filho.kill();
        let _ = self.filho.wait();
    }
}

fn comando(raiz: &Path) -> Command {
    let mut c = Command::new(env!("CARGO_BIN_EXE_central"));
    c.env("PORT", "0")
        .env("CENTRAL_DADOS", raiz.join("dados"))
        .env("CENTRAL_LOCAL", raiz.join("local"))
        .env(
            "CENTRAL_CONFIG",
            concat!(
                env!("CARGO_MANIFEST_DIR"),
                "/tests/fixtures/central-minima.json"
            ),
        )
        .env("CENTRAL_LOGS", raiz.join("logs"))
        .env("CENTRAL_DIST", raiz.join("dist"))
        .env_remove("CENTRAL_BANCO")
        .env_remove("CENTRAL_HOST")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    c
}

fn gravar(raiz: &Path, rel: &str, conteudo: &[u8]) {
    let p = raiz.join(rel);
    std::fs::create_dir_all(p.parent().unwrap()).unwrap();
    std::fs::write(p, conteudo).unwrap();
}

/// Semente: as duas páginas (a de visita com o formulário aberto ou não), os padrões do Zeev, anexos inventados e
/// um arquivo fora da pasta de anexos que nunca pode sair.
fn subir(formulario_aberto: bool, opcoes_epi: &[&str]) -> Servidor {
    let t = tempfile::tempdir().unwrap();
    let raiz = t.path();
    gravar(raiz, "dist/index.html", b"<html>front</html>");
    gravar(raiz, "dist/orientacoes.html", b"<html>orientacao</html>");
    gravar(
        raiz,
        "dados/orientacoes/ori_cracha.json",
        r#"{"id":"ori_cracha","titulo":"Crachá inventado","segredoInterno":"nunca sai","criadoEm":"2026-01-01T00:00:00.000Z","atualizadoEm":"2026-01-02T00:00:00.000Z"}"#
            .as_bytes(),
    );
    gravar(
        raiz,
        "dados/orientacoes/ori_visita.json",
        json!({ "id": "ori_visita", "titulo": "Visita inventada", "formularioVisita": formulario_aberto,
                "criadoEm": "2026-01-01T00:00:00.000Z", "atualizadoEm": "2026-01-02T00:00:00.000Z" })
        .to_string()
        .as_bytes(),
    );
    gravar(
        raiz,
        "dados/orientacoes/ori_zeev.json",
        json!({ "id": "ori_zeev", "matricula": "nunca sai", "opcoesEpi": opcoes_epi,
                "criadoEm": "2026-01-01T00:00:00.000Z", "atualizadoEm": "2026-01-02T00:00:00.000Z" })
        .to_string()
        .as_bytes(),
    );
    gravar(
        raiz,
        "dados/orientacoes-anexos/ori_cracha/guia.pdf",
        b"%PDF inventado",
    );
    gravar(
        raiz,
        "dados/orientacoes-anexos/ori_cracha/modelo.xlsx",
        b"planilha",
    );
    gravar(
        raiz,
        "dados/orientacoes-anexos/ori_cracha/não é.pdf",
        b"acento",
    );
    gravar(
        raiz,
        "dados/orientacoes-anexos/ori_cracha/pagina.html",
        b"<script>",
    );
    gravar(
        raiz,
        "dados/orientacoes-anexos/segredo.pdf",
        b"fora da pasta",
    );
    gravar(
        raiz,
        "local/segredo-sessao",
        b"segredo-de-teste-com-mais-de-vinte\n",
    );
    let st = comando(raiz)
        .arg("importar")
        .arg(raiz.join("dados"))
        .status()
        .expect("rodar o importar");
    assert!(st.success(), "importar saiu com {st}");

    let mut filho = comando(raiz).spawn().expect("subir o binário");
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
        _pasta: t,
    }
}

struct Resposta {
    status: u16,
    cabecalhos: String,
    corpo: String,
}

impl Resposta {
    fn json(&self) -> Value {
        serde_json::from_str(&self.corpo).unwrap_or(Value::Null)
    }
    fn cabecalho(&self, nome: &str) -> Option<String> {
        let prefixo = format!("{}: ", nome.to_ascii_lowercase());
        self.cabecalhos.lines().find_map(|l| {
            l.to_ascii_lowercase()
                .starts_with(&prefixo)
                .then(|| l[prefixo.len()..].to_string())
        })
    }
}

fn pedir(
    s: &Servidor,
    metodo: &str,
    caminho: &str,
    cabecalhos: &[(&str, &str)],
    corpo: &str,
) -> Resposta {
    let mut c = TcpStream::connect(("127.0.0.1", s.porta)).expect("conectar");
    c.set_read_timeout(Some(Duration::from_secs(20))).unwrap();
    let mut req = format!(
        "{metodo} {caminho} HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nConnection: close\r\n",
        s.porta
    );
    for (k, v) in cabecalhos {
        req.push_str(&format!("{k}: {v}\r\n"));
    }
    req.push_str(&format!("Content-Length: {}\r\n\r\n{corpo}", corpo.len()));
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
    Resposta {
        status,
        cabecalhos: cab.replace("\r\n", "\n"),
        corpo: corpo.to_string(),
    }
}

fn get(s: &Servidor, caminho: &str) -> Resposta {
    pedir(s, "GET", caminho, &[], "")
}

fn visita(s: &Servidor, corpo: &Value) -> Resposta {
    pedir(
        s,
        "POST",
        "/api/publico/visita",
        &JSON_CENTRAL,
        &corpo.to_string(),
    )
}

/// CPF com os dígitos verificadores certos montado na hora (o repositório não guarda CPF válido escrito).
fn cpf(base: &str) -> String {
    let mut d: Vec<u32> = base.chars().map(|c| c.to_digit(10).unwrap()).collect();
    for _ in 0..2 {
        let n = d.len();
        let soma: u32 = d
            .iter()
            .enumerate()
            .map(|(i, x)| x * (n as u32 + 1 - i as u32))
            .sum();
        let r = (soma * 10) % 11;
        d.push(if r == 10 { 0 } else { r });
    }
    d.iter().map(|x| x.to_string()).collect()
}

fn pedido_valido() -> Value {
    json!({
        "empresa": "Empresa Exemplo Ltda",
        "dataInicio": "2099-01-10",
        "dataFim": "2099-01-10",
        "horarioEntrada": "08:00",
        "horarioSaida": "17:00",
        "motivo": "Reunião inventada.",
        "visitantes": [{ "nome": "Pessoa Visitante Um", "nascimento": "1990-01-01", "documento": cpf("123456789"), "email": "v1@exemplo.com" }],
    })
}

fn erro(r: &Resposta) -> Value {
    r.json()["erro"].clone()
}

#[test]
fn slug_desconhecido_404() {
    let s = subir(false, &[]);
    for caminho in [
        "/api/publico/orientacoes/outra",
        "/api/publico/orientacoes/Cracha",
        "/api/publico/orientacoes/outra/anexo/guia.pdf",
        "/api/publico/nao-existe",
        "/api/publico",
        "/api/publico/",
    ] {
        let r = get(&s, caminho);
        assert_eq!(r.status, 404, "{caminho}");
        assert_eq!(r.json(), json!({ "erro": "Rota inexistente" }), "{caminho}");
    }
    let r = pedir(
        &s,
        "DELETE",
        "/api/publico/orientacoes/cracha",
        &JSON_CENTRAL,
        "",
    );
    assert_eq!(
        (r.status, r.json()),
        (404, json!({ "erro": "Rota inexistente" }))
    );
}

#[test]
fn pagina_publica_so_com_campos_de_conteudo() {
    let s = subir(false, &[" EPI um ", "", "EPI um", "EPI dois"]);
    let r = get(&s, "/api/publico/orientacoes/cracha");
    assert_eq!(r.status, 200, "{}", r.corpo);
    assert_eq!(
        r.corpo,
        json!({ "titulo": "Crachá inventado", "etapas": [], "secoes": [], "anexos": [], "formularioVisita": false,
                "atualizadoEm": "2026-01-02T00:00:00.000Z" })
        .to_string()
    );
    assert_eq!(r.cabecalho("cache-control").as_deref(), Some("no-store"));
    let r = get(&s, "/api/publico/orientacoes/visita/");
    assert_eq!(r.status, 200, "{}", r.corpo);
    assert_eq!(r.json()["opcoesEpi"], json!(["EPI um", "EPI dois"]));
    assert!(!r.corpo.contains("nunca sai"), "{}", r.corpo);
}

#[test]
fn anexo_fora_da_lista_404() {
    let s = subir(false, &[]);
    for caminho in [
        "/api/publico/orientacoes/cracha/anexo/pagina.html",
        "/api/publico/orientacoes/cracha/anexo/inexistente.pdf",
        "/api/publico/orientacoes/visita/anexo/guia.pdf",
        "/api/publico/orientacoes/cracha/anexo/GUIA.PDF",
        "/api/publico/orientacoes/cracha/anexo/%20guia.pdf",
        "/api/publico/orientacoes/cracha/anexo/guia.pdf%00",
    ] {
        let r = get(&s, caminho);
        assert_eq!(r.status, 404, "{caminho}");
        assert_eq!(
            r.json(),
            json!({ "erro": "Anexo não encontrado" }),
            "{caminho}"
        );
    }
    let r = get(&s, "/api/publico/orientacoes/cracha/anexo/guia.pdf/mais");
    assert_eq!(
        (r.status, r.json()),
        (404, json!({ "erro": "Rota inexistente" }))
    );
    let r = get(&s, "/api/publico/orientacoes/cracha/anexo/");
    assert_eq!(
        (r.status, r.json()),
        (404, json!({ "erro": "Rota inexistente" }))
    );
}

#[test]
fn anexo_com_barra_codificada_404() {
    let s = subir(false, &[]);
    for caminho in [
        "/api/publico/orientacoes/cracha/anexo/..%2Fsegredo.pdf",
        "/api/publico/orientacoes/cracha/anexo/..%2F..%2Forientacoes-anexos%2Fsegredo.pdf",
        "/api/publico/orientacoes/cracha/anexo/..%5Csegredo.pdf",
    ] {
        let r = get(&s, caminho);
        assert_eq!(r.status, 404, "{caminho}: {}", r.corpo);
        assert_eq!(
            r.json(),
            json!({ "erro": "Anexo não encontrado" }),
            "{caminho}"
        );
    }
}

#[test]
fn pdf_inline_xlsx_attachment() {
    let s = subir(false, &[]);
    let csp = "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox";
    let r = get(&s, "/api/publico/orientacoes/cracha/anexo/guia.pdf");
    assert_eq!(r.status, 200);
    assert_eq!(r.corpo, "%PDF inventado");
    assert_eq!(
        r.cabecalho("content-type").as_deref(),
        Some("application/pdf")
    );
    assert_eq!(
        r.cabecalho("content-disposition").as_deref(),
        Some("inline; filename*=UTF-8''guia.pdf")
    );
    assert_eq!(
        r.cabecalho("cache-control").as_deref(),
        Some("public, max-age=300")
    );
    assert_eq!(
        r.cabecalho("x-content-type-options").as_deref(),
        Some("nosniff")
    );
    assert_eq!(r.cabecalho("content-security-policy").as_deref(), Some(csp));
    // trailing slash: o pedaço 7 vazio não conta como segmento a mais
    let r = get(&s, "/api/publico/orientacoes/cracha/anexo/modelo.xlsx/");
    assert_eq!(r.status, 200);
    assert_eq!(
        r.cabecalho("content-type").as_deref(),
        Some("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
    );
    assert_eq!(
        r.cabecalho("content-disposition").as_deref(),
        Some("attachment; filename*=UTF-8''modelo.xlsx")
    );
    let r = get(
        &s,
        "/api/publico/orientacoes/cracha/anexo/n%C3%A3o%20%C3%A9.pdf",
    );
    assert_eq!(r.status, 200, "{}", r.corpo);
    assert_eq!(
        r.cabecalho("content-disposition").as_deref(),
        Some("inline; filename*=UTF-8''n%C3%A3o%20%C3%A9.pdf")
    );
}

#[test]
fn visita_formulario_fechado_404() {
    let s = subir(false, &[]);
    let r = visita(&s, &pedido_valido());
    assert_eq!(r.status, 404);
    assert_eq!(erro(&r), json!("O formulário de visita não está aberto"));
}

#[test]
fn visita_valida_201() {
    let s = subir(true, &[]);
    let r = visita(&s, &pedido_valido());
    assert_eq!(r.status, 201, "{}", r.corpo);
    assert_eq!(r.json(), json!({ "ok": true }));
    // sem cabeçalho da Central: o 403 da guarda vem antes
    let r = pedir(
        &s,
        "POST",
        "/api/publico/visita",
        &[],
        &pedido_valido().to_string(),
    );
    assert_eq!(r.status, 403);
}

#[test]
fn visita_isca_marca_suspeito() {
    // a gravação com `suspeito` é conferida no contrato (GET /api/visitas pede login); aqui só o 201
    let s = subir(true, &[]);
    let mut p = pedido_valido();
    p["site"] = json!("http://spam.exemplo");
    let r = visita(&s, &p);
    assert_eq!((r.status, r.json()), (201, json!({ "ok": true })));
}

#[test]
fn visita_alem_do_limite_429() {
    let s = subir(true, &[]);
    // inválido não conta
    let mut ruim = pedido_valido();
    ruim["empresa"] = json!("");
    for _ in 0..6 {
        assert_eq!(visita(&s, &ruim).status, 400);
    }
    for i in 0..5 {
        let r = visita(&s, &pedido_valido());
        assert_eq!(r.status, 201, "pedido {i}: {}", r.corpo);
    }
    let r = visita(&s, &pedido_valido());
    assert_eq!(r.status, 429);
    assert_eq!(
        erro(&r),
        json!(
            "Muitos pedidos seguidos. Tente de novo em uma hora ou fale com o contato da página."
        )
    );
    // o inválido continua 400 (a validação vem antes do limite)
    assert_eq!(visita(&s, &ruim).status, 400);
}

#[test]
fn visita_corpo_grande_413() {
    let s = subir(true, &[]);
    let grande = format!("{{\"motivo\":\"{}\"}}", "a".repeat(33 * 1024));
    let r = pedir(&s, "POST", "/api/publico/visita", &JSON_CENTRAL, &grande);
    assert_eq!(r.status, 413);
    assert_eq!(erro(&r), json!("Pedido grande demais"));
}

#[test]
fn visita_valida_datas_e_horarios_com_as_mensagens_do_node() {
    let s = subir(true, &["EPI um"]);
    let casos: Vec<(Value, &str)> = vec![
        (json!({}), "Informe a empresa ou instituição"),
        (json!({ "empresa": "X" }), "Escolha o tipo da EPI"),
        (
            json!({ "empresa": "X", "tipoEpi": "EPI um", "dataInicio": "2099-02-30" }),
            "Informe a data da visita",
        ),
        (
            json!({ "empresa": "X", "tipoEpi": "EPI um", "dataInicio": "2099-01-10", "dataFim": "2099-01-09" }),
            "A data de fim não pode ser antes da de início",
        ),
        (
            json!({ "empresa": "X", "tipoEpi": "EPI um", "dataInicio": "2020-01-10" }),
            "A data da visita já passou",
        ),
        (
            json!({ "empresa": "X", "tipoEpi": "EPI um", "dataInicio": "2099-01-10", "horarioEntrada": "24:00", "horarioSaida": "10:00" }),
            "Informe os horários de entrada e de saída (HH:MM)",
        ),
        (
            json!({ "empresa": "X", "tipoEpi": "EPI um", "dataInicio": "2099-01-10", "horarioEntrada": "10:00", "horarioSaida": "10:00" }),
            "O horário de saída precisa ser depois do de entrada",
        ),
    ];
    for (corpo, msg) in casos {
        let r = visita(&s, &corpo);
        assert_eq!((r.status, erro(&r)), (400, json!(msg)), "{corpo}");
    }
    // saída antes da entrada vale quando a visita passa de um dia
    let mut p = pedido_valido();
    p["tipoEpi"] = json!("EPI um");
    p["dataFim"] = json!("2099-01-11");
    p["horarioSaida"] = json!("07:00");
    let r = visita(&s, &p);
    assert_eq!(r.status, 201, "{}", r.corpo);
}

#[test]
fn pagina_html_da_orientacao() {
    let s = subir(false, &[]);
    let r = get(&s, "/orientacoes/cracha");
    assert_eq!(r.status, 200);
    assert_eq!(r.corpo, "<html>orientacao</html>");
    assert_eq!(
        r.cabecalho("content-type").as_deref(),
        Some("text/html; charset=utf-8")
    );
    assert_eq!(r.cabecalho("cache-control").as_deref(), Some("no-cache"));
    assert_eq!(
        r.cabecalho("x-content-type-options").as_deref(),
        Some("nosniff")
    );
    assert_eq!(
        r.cabecalho("referrer-policy").as_deref(),
        Some("no-referrer")
    );
    assert_eq!(
        get(&s, "/orientacoes/visita/").corpo,
        "<html>orientacao</html>"
    );
    let r = get(&s, "/orientacoes/outra");
    assert_eq!(
        (r.status, r.json()),
        (404, json!({ "erro": "Página não encontrada" }))
    );
    // fora da regra (maiúscula) e outro método caem no front
    assert_eq!(get(&s, "/orientacoes/Cracha").corpo, "<html>front</html>");
    let r = pedir(&s, "POST", "/orientacoes/cracha", &JSON_CENTRAL, "{}");
    assert_eq!((r.status, r.corpo.as_str()), (200, "<html>front</html>"));
}
