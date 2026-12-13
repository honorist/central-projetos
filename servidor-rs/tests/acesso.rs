//! Login compatível com o Node: usuário importado de acesso/usuarios.json (hash gerado pelo Node) entra, cookie
//! assinado pelo Node vale, e o portão responde como o de server/server.mjs. Sobe o binário de verdade.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpStream;
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::sync::mpsc;
use std::time::Duration;

// valores inventados; hash e tokens gerados pelo Node (server/acesso.mjs) com eles
const SEGREDO: &str = "segredo-de-teste-com-mais-de-vinte";
const SAL_NODE: &str = "ABEiM0RVZneImaq7zN3u/w==";
const HASH_NODE: &str =
    "IWmS8LkAmzr3oa6ELwsWfEXkyHbom56+oKrmHWLGkKQt6hbfiLpNgBz2QcgOM+3qy31l3x5zkWLLMHxlNukF/w==";
const SENHA: &str = "senha-de-teste-123";
// { u: "usuario-teste-1", v: 0, exp: 4102444800000 }
const TOKEN_EDITOR: &str = "eyJ1IjoidXN1YXJpby10ZXN0ZS0xIiwidiI6MCwiZXhwIjo0MTAyNDQ0ODAwMDAwfQ.3WvLjkZ-_-31FHMB3LbB0W6A4sgcJSJxE02cc4YN-lY";
// { u: "usuario-teste-2", v: 0, exp: 4102444800000, c: false }
const TOKEN_LEITOR: &str = "eyJ1IjoidXN1YXJpby10ZXN0ZS0yIiwidiI6MCwiZXhwIjo0MTAyNDQ0ODAwMDAwLCJjIjpmYWxzZX0.-smg9ErQShdeuPYoCxbXWskJW6UdfWs5lRmemak2GQ8";
const JSON_CENTRAL: [(&str, &str); 2] = [("Content-Type", "application/json"), ("X-Central", "1")];

struct Servidor {
    filho: Child,
    porta: u16,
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
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    c
}

fn subir(raiz: &Path) -> Servidor {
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
    Servidor { filho, porta }
}

struct Resposta {
    status: u16,
    cabecalhos: String,
    corpo: String,
}

impl Resposta {
    fn cookie(&self) -> Option<String> {
        self.cabecalhos
            .lines()
            .find_map(|l| {
                l.strip_prefix("set-cookie: ")
                    .or_else(|| l.strip_prefix("Set-Cookie: "))
            })
            .map(str::to_string)
    }
}

fn pedir(
    porta: u16,
    metodo: &str,
    caminho: &str,
    cabecalhos: &[(&str, &str)],
    corpo: &str,
) -> Resposta {
    let mut s = TcpStream::connect(("127.0.0.1", porta)).expect("conectar");
    s.set_read_timeout(Some(Duration::from_secs(20))).unwrap();
    let mut req =
        format!("{metodo} {caminho} HTTP/1.1\r\nHost: 127.0.0.1:{porta}\r\nConnection: close\r\n");
    for (k, v) in cabecalhos {
        req.push_str(&format!("{k}: {v}\r\n"));
    }
    req.push_str(&format!("Content-Length: {}\r\n\r\n{corpo}", corpo.len()));
    s.write_all(req.as_bytes()).unwrap();
    let mut bruto = Vec::new();
    let _ = s.read_to_end(&mut bruto);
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

fn com<'a>(extra: &[(&'a str, &'a str)]) -> Vec<(&'a str, &'a str)> {
    JSON_CENTRAL.iter().chain(extra).copied().collect()
}

fn usuario(id: &str, email: &str, papel: &str) -> String {
    format!(
        r#"{{"id":"{id}","email":"{email}","nome":"Pessoa {papel}","papel":"{papel}","ativo":true,"trocarSenha":false,"criadoEm":"2026-01-01T00:00:00.000Z","sal":"{SAL_NODE}","hash":"{HASH_NODE}","senhaDesde":"2026-01-01T00:00:00.000Z","sessaoVersao":0}}"#
    )
}

/// Pasta com usuarios.json no formato do Node, importada no banco, e o segredo da sessão de teste em CENTRAL_LOCAL.
fn raiz_com_usuarios_do_node() -> tempfile::TempDir {
    let t = tempfile::tempdir().unwrap();
    let raiz = t.path();
    std::fs::create_dir_all(raiz.join("dist")).unwrap();
    std::fs::write(raiz.join("dist/index.html"), "<html>front</html>").unwrap();
    std::fs::create_dir_all(raiz.join("dados/acesso")).unwrap();
    std::fs::write(
        raiz.join("dados/acesso/usuarios.json"),
        format!(
            r#"{{"usuarios":[{},{}]}}"#,
            usuario("usuario-teste-1", "pessoa@teste.com", "editor"),
            usuario("usuario-teste-2", "leitor@teste.com", "leitor")
        ),
    )
    .unwrap();
    std::fs::create_dir_all(raiz.join("local")).unwrap();
    std::fs::write(raiz.join("local/segredo-sessao"), format!("{SEGREDO}\n")).unwrap();
    let st = comando(raiz)
        .arg("importar")
        .arg(raiz.join("dados"))
        .status()
        .expect("rodar o importar");
    assert!(st.success(), "importar saiu com {st}");
    t
}

#[test]
fn segredos_sao_criados_em_central_local_e_mantidos() {
    let t = tempfile::tempdir().unwrap();
    let ler = |n: &str| std::fs::read_to_string(t.path().join("local").join(n)).unwrap();
    let (segredo, interno) = {
        let _s = subir(t.path());
        (ler("segredo-sessao"), ler("token-interno"))
    };
    assert!(segredo.trim().len() >= 20, "{segredo:?}");
    assert!(interno.trim().len() >= 20, "{interno:?}");
    assert_ne!(segredo, interno);
    let _s = subir(t.path());
    assert_eq!(ler("segredo-sessao"), segredo);
    assert_eq!(ler("token-interno"), interno);
}

#[test]
fn segredo_curto_e_trocado() {
    let t = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(t.path().join("local")).unwrap();
    std::fs::write(t.path().join("local/segredo-sessao"), "curto").unwrap();
    let _s = subir(t.path());
    let novo = std::fs::read_to_string(t.path().join("local/segredo-sessao")).unwrap();
    assert!(novo.trim().len() >= 20, "{novo:?}");
}

#[test]
fn cookie_do_node_vale_e_usuario_do_node_entra() {
    let t = raiz_com_usuarios_do_node();
    let s = subir(t.path());
    let cookie = format!("central_sessao={TOKEN_EDITOR}");
    let r = pedir(s.porta, "GET", "/api/acesso/eu", &[("Cookie", &cookie)], "");
    assert_eq!(r.status, 200, "{}", r.corpo);
    assert!(
        r.corpo.contains("\"email\":\"pessoa@teste.com\""),
        "{}",
        r.corpo
    );
    assert!(r.corpo.contains("\"podeComprarZeev\":false"), "{}", r.corpo);
    assert!(
        !r.corpo.contains("hash") && !r.corpo.contains("sal\""),
        "{}",
        r.corpo
    );

    let corpo = format!(r#"{{"email":"  PESSOA@teste.com ","senha":"{SENHA}"}}"#);
    let r = pedir(s.porta, "POST", "/api/acesso/entrar", &com(&[]), &corpo);
    assert_eq!(r.status, 200, "{}", r.corpo);
    assert!(r.corpo.contains("\"ultimoAcesso\":\""), "{}", r.corpo);
    let c = r.cookie().expect("Set-Cookie");
    let (valor, atributos) = c.split_once("; ").unwrap();
    assert!(
        valor.starts_with("central_sessao=") && valor.len() > 40,
        "{c}"
    );
    assert_eq!(atributos, "HttpOnly; SameSite=Lax; Path=/");
    // o cookie novo também vale
    let r = pedir(s.porta, "GET", "/api/acesso/eu", &[("Cookie", valor)], "");
    assert_eq!(r.status, 200, "{}", r.corpo);

    let corpo = format!(r#"{{"email":"pessoa@teste.com","senha":"{SENHA}","continuar":true}}"#);
    let r = pedir(
        s.porta,
        "POST",
        "/api/acesso/entrar",
        &com(&[("X-Forwarded-Proto", "https")]),
        &corpo,
    );
    assert_eq!(r.status, 200, "{}", r.corpo);
    let c = r.cookie().expect("Set-Cookie");
    assert!(
        c.ends_with("; HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000; Secure"),
        "{c}"
    );

    let r = pedir(
        s.porta,
        "POST",
        "/api/acesso/entrar",
        &com(&[]),
        r#"{"email":"pessoa@teste.com","senha":"senha-errada-1"}"#,
    );
    assert_eq!(r.status, 401);
    assert!(
        r.corpo.contains("E-mail ou senha não conferem"),
        "{}",
        r.corpo
    );
}

#[test]
fn bloqueia_depois_de_cinco_erros() {
    let t = raiz_com_usuarios_do_node();
    let s = subir(t.path());
    for _ in 0..5 {
        let r = pedir(
            s.porta,
            "POST",
            "/api/acesso/entrar",
            &com(&[]),
            r#"{"email":"pessoa@teste.com","senha":"senha-errada-1"}"#,
        );
        assert_eq!(r.status, 401);
    }
    let corpo = format!(r#"{{"email":"pessoa@teste.com","senha":"{SENHA}"}}"#);
    let r = pedir(s.porta, "POST", "/api/acesso/entrar", &com(&[]), &corpo);
    assert_eq!(r.status, 429, "{}", r.corpo);
    assert!(
        r.corpo
            .contains("Muitas tentativas. Tente de novo em 15 min"),
        "{}",
        r.corpo
    );
}

#[test]
fn leitor_so_le() {
    let t = raiz_com_usuarios_do_node();
    let s = subir(t.path());
    let cookie = format!("central_sessao={TOKEN_LEITOR}");
    let r = pedir(s.porta, "GET", "/api/acesso/eu", &[("Cookie", &cookie)], "");
    assert_eq!(r.status, 200, "{}", r.corpo);
    let r = pedir(
        s.porta,
        "POST",
        "/api/qualquer",
        &com(&[("Cookie", Box::leak(cookie.clone().into_boxed_str()))]),
        "{}",
    );
    assert_eq!(r.status, 403, "{}", r.corpo);
    assert_eq!(
        r.corpo,
        r#"{"erro":"Seu usuário é só de leitura","soLeitura":true}"#
    );
    // a própria senha passa do portão (e cai na regra da rota)
    let r = pedir(
        s.porta,
        "POST",
        "/api/acesso/minha-senha",
        &com(&[("Cookie", Box::leak(cookie.into_boxed_str()))]),
        r#"{"atual":"errada-errada","nova":"senha-nova-123"}"#,
    );
    assert_eq!(r.status, 400, "{}", r.corpo);
    assert!(r.corpo.contains("A senha atual não confere"), "{}", r.corpo);
}

#[test]
fn portao_sem_login_e_token_interno() {
    let t = raiz_com_usuarios_do_node();
    let s = subir(t.path());
    let r = pedir(s.porta, "GET", "/api/nao-existe", &[], "");
    assert_eq!(r.status, 401);
    assert_eq!(r.corpo, r#"{"erro":"Entre com seu usuário","login":true}"#);
    let r = pedir(
        s.porta,
        "GET",
        "/api/acesso/eu",
        &[("Cookie", "central_sessao=lixo.lixo")],
        "",
    );
    assert_eq!(r.status, 401);

    let interno = std::fs::read_to_string(t.path().join("local/token-interno")).unwrap();
    let interno = interno.trim();
    let r = pedir(
        s.porta,
        "GET",
        "/api/acesso/eu",
        &[("X-Central-Interno", interno)],
        "",
    );
    assert_eq!(r.status, 200, "{}", r.corpo);
    assert_eq!(r.corpo, r#"{"usuario":{"email":"sistema"}}"#);
    // /api/<qualquer> com login cai nas coleções (como no Node); a rota inexistente é a de um prefixo com roteador
    // próprio
    let r = pedir(
        s.porta,
        "GET",
        "/api/acesso/nao-existe",
        &[("X-Central-Interno", interno)],
        "",
    );
    assert_eq!(r.status, 404, "{}", r.corpo);
    assert!(r.corpo.contains("Rota inexistente"), "{}", r.corpo);
    // atrás de proxy o token interno não vale
    let r = pedir(
        s.porta,
        "GET",
        "/api/acesso/eu",
        &[
            ("X-Central-Interno", interno),
            ("X-Forwarded-For", "203.0.113.9"),
        ],
        "",
    );
    assert_eq!(r.status, 401);
    // token errado também não
    let r = pedir(
        s.porta,
        "GET",
        "/api/acesso/eu",
        &[("X-Central-Interno", "token-errado-com-mais-de-vinte")],
        "",
    );
    assert_eq!(r.status, 401);
    // página protegida sem login volta para a tela de login
    let r = pedir(s.porta, "GET", "/organograma", &[], "");
    assert_eq!(r.status, 302);
    assert!(
        r.cabecalhos.to_lowercase().contains("location: /\n"),
        "{}",
        r.cabecalhos
    );
}

#[test]
fn criar_master_cria_entra_e_so_uma_vez() {
    let t = tempfile::tempdir().unwrap();
    let s = subir(t.path());
    let corpo = r#"{"email":"master@teste.com","nome":"Master","senha":"senha-do-master-1"}"#;
    let r = pedir(
        s.porta,
        "POST",
        "/api/acesso/criar-master",
        &com(&[]),
        corpo,
    );
    assert_eq!(r.status, 200, "{}", r.corpo);
    assert!(r.corpo.contains("\"papel\":\"master\""), "{}", r.corpo);
    assert!(r.corpo.contains("\"podeComprarZeev\":true"), "{}", r.corpo);
    assert!(r.cookie().is_some());
    let r = pedir(
        s.porta,
        "POST",
        "/api/acesso/criar-master",
        &com(&[]),
        corpo,
    );
    assert_eq!(r.status, 403);
    assert!(r.corpo.contains("Já existe um master"), "{}", r.corpo);
}

#[test]
fn criar_master_atras_de_proxy_da_403() {
    let t = tempfile::tempdir().unwrap();
    let s = subir(t.path());
    let corpo = r#"{"email":"master@teste.com","nome":"Master","senha":"senha-do-master-1"}"#;
    // o proxy do Railway sempre põe o X-Forwarded-For; o IP é de documentação (RFC 5737)
    let r = pedir(
        s.porta,
        "POST",
        "/api/acesso/criar-master",
        &com(&[("X-Forwarded-For", "203.0.113.7")]),
        corpo,
    );
    assert_eq!(r.status, 403, "{}", r.corpo);
    assert_eq!(
        r.corpo,
        r#"{"erro":"O master só pode ser criado no próprio PC"}"#
    );
    // nada foi criado: do próprio PC o primeiro master ainda entra
    let r = pedir(
        s.porta,
        "POST",
        "/api/acesso/criar-master",
        &com(&[]),
        corpo,
    );
    assert_eq!(r.status, 200, "{}", r.corpo);
}

#[test]
fn token_interno_com_bom_vale_sem_o_bom() {
    let t = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(t.path().join("local")).unwrap();
    let token = "token-interno-de-teste-com-bom-123";
    // arquivo salvo por um editor do Windows: BOM no começo e CRLF no fim
    std::fs::write(
        t.path().join("local/token-interno"),
        format!("\u{feff}{token}\r\n"),
    )
    .unwrap();
    let s = subir(t.path());
    let r = pedir(
        s.porta,
        "GET",
        "/api/acesso/eu",
        &[("X-Central-Interno", token)],
        "",
    );
    assert_eq!(r.status, 200, "{}", r.corpo);
    assert_eq!(r.corpo, r#"{"usuario":{"email":"sistema"}}"#);
}

// ------------------------------------------------------------------------------------------- etapa 3

/// Cria o master pelo próprio PC e devolve o cabeçalho Cookie da sessão dele.
fn master_logado(s: &Servidor) -> String {
    let corpo = r#"{"email":"master@teste.com","nome":"Master","senha":"senha-do-master-1"}"#;
    let r = pedir(
        s.porta,
        "POST",
        "/api/acesso/criar-master",
        &com(&[]),
        corpo,
    );
    assert_eq!(r.status, 200, "{}", r.corpo);
    cookie_de(&r)
}

/// `central_sessao=...` do Set-Cookie, pronto para o cabeçalho Cookie.
fn cookie_de(r: &Resposta) -> String {
    r.cookie()
        .expect("Set-Cookie")
        .split(';')
        .next()
        .unwrap()
        .to_string()
}

fn id_de(corpo: &str) -> String {
    let v: serde_json::Value = serde_json::from_str(corpo).unwrap();
    v["usuario"]["id"].as_str().unwrap().to_string()
}

#[test]
fn estado_sem_master() {
    let t = tempfile::tempdir().unwrap();
    let s = subir(t.path());
    let r = pedir(s.porta, "GET", "/api/acesso/estado", &[], "");
    assert_eq!(r.status, 200, "{}", r.corpo);
    assert_eq!(r.corpo, r#"{"temMaster":false,"podeCriarMaster":true}"#);
    // atrás de proxy não pode criar o master
    let r = pedir(
        s.porta,
        "GET",
        "/api/acesso/estado",
        &[("X-Forwarded-For", "203.0.113.9")],
        "",
    );
    assert_eq!(r.corpo, r#"{"temMaster":false,"podeCriarMaster":false}"#);
    let cookie = master_logado(&s);
    let r = pedir(s.porta, "GET", "/api/acesso/estado", &[], "");
    assert_eq!(r.corpo, r#"{"temMaster":true,"podeCriarMaster":false}"#);
    let r = pedir(
        s.porta,
        "GET",
        "/api/acesso/estado",
        &[("Cookie", &cookie)],
        "",
    );
    assert_eq!(r.corpo, r#"{"temMaster":true,"podeCriarMaster":false}"#);
}

#[test]
fn sair_limpa_o_cookie() {
    let t = raiz_com_usuarios_do_node();
    let s = subir(t.path());
    let cookie = format!("central_sessao={TOKEN_EDITOR}");
    let r = pedir(
        s.porta,
        "POST",
        "/api/acesso/sair",
        &com(&[("Cookie", &cookie)]),
        "",
    );
    assert_eq!(r.status, 204, "{}", r.corpo);
    assert_eq!(
        r.cookie().as_deref(),
        Some("central_sessao=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0")
    );
    assert_eq!(r.corpo, "");
    // como no Node: sair só apaga o cookie do navegador, a sessão antiga segue valendo no servidor
    let r = pedir(s.porta, "GET", "/api/acesso/eu", &[("Cookie", &cookie)], "");
    assert_eq!(r.status, 200, "{}", r.corpo);
    // sem sessão também responde 204 (rota pública)
    let r = pedir(s.porta, "POST", "/api/acesso/sair", &com(&[]), "");
    assert_eq!(r.status, 204);
}

#[test]
fn sair_de_todos_invalida_cookie_antigo() {
    let t = raiz_com_usuarios_do_node();
    let s = subir(t.path());
    let cookie = format!("central_sessao={TOKEN_EDITOR}");
    let r = pedir(
        s.porta,
        "POST",
        "/api/acesso/sair-de-todos",
        &com(&[("Cookie", &cookie)]),
        "",
    );
    assert_eq!(r.status, 204, "{}", r.corpo);
    assert!(r.cookie().unwrap().contains("Max-Age=0"));
    let r = pedir(s.porta, "GET", "/api/acesso/eu", &[("Cookie", &cookie)], "");
    assert_eq!(r.status, 401, "{}", r.corpo);
    // o leitor também sai dos aparelhos (é escrita da própria conta)
    let cookie = format!("central_sessao={TOKEN_LEITOR}");
    let r = pedir(
        s.porta,
        "POST",
        "/api/acesso/sair-de-todos",
        &com(&[("Cookie", &cookie)]),
        "",
    );
    assert_eq!(r.status, 204, "{}", r.corpo);
    // anônimo: 401
    let r = pedir(s.porta, "POST", "/api/acesso/sair-de-todos", &com(&[]), "");
    assert_eq!(r.status, 401);
}

#[test]
fn sair_de_todos_do_sistema_da_403() {
    let t = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(t.path().join("local")).unwrap();
    let token = "token-interno-de-teste-sair-123";
    std::fs::write(t.path().join("local/token-interno"), token).unwrap();
    let s = subir(t.path());
    let r = pedir(
        s.porta,
        "POST",
        "/api/acesso/sair-de-todos",
        &com(&[("X-Central-Interno", token)]),
        "",
    );
    assert_eq!(r.status, 403, "{}", r.corpo);
    assert_eq!(
        r.corpo,
        r#"{"erro":"Só um usuário logado sai dos aparelhos"}"#
    );
}

#[test]
fn alterar_usuario_muda_papel_e_abas() {
    let t = tempfile::tempdir().unwrap();
    let s = subir(t.path());
    let master = master_logado(&s);
    let h = com(&[("Cookie", &master)]);
    let r = pedir(
        s.porta,
        "POST",
        "/api/acesso/usuarios",
        &h,
        r#"{"email":"alvo@teste.com","nome":"Alvo","senha":"senha-do-alvo-1","papel":"editor"}"#,
    );
    assert_eq!(r.status, 201, "{}", r.corpo);
    let id = id_de(&r.corpo);
    // o alvo entra (precisa trocar a senha, mas /eu vale)
    let r = pedir(
        s.porta,
        "POST",
        "/api/acesso/entrar",
        &com(&[]),
        r#"{"email":"alvo@teste.com","senha":"senha-do-alvo-1"}"#,
    );
    assert_eq!(r.status, 200, "{}", r.corpo);
    let cookie_alvo = cookie_de(&r);
    let url = format!("/api/acesso/usuarios/{id}");

    let r = pedir(s.porta, "PUT", &url, &h, r#"{"nome":"  Alvo Novo  "}"#);
    assert_eq!(r.status, 200, "{}", r.corpo);
    assert!(r.corpo.contains("\"nome\":\"Alvo Novo\""), "{}", r.corpo);
    // só o nome mudou: a sessão do alvo segue valendo
    let r = pedir(
        s.porta,
        "GET",
        "/api/acesso/eu",
        &[("Cookie", &cookie_alvo)],
        "",
    );
    assert_eq!(r.status, 200, "{}", r.corpo);

    let r = pedir(
        s.porta,
        "PUT",
        &url,
        &h,
        r#"{"papel":"leitor","abas":["projetos","hoje"],"podeComprarZeev":true}"#,
    );
    assert_eq!(r.status, 200, "{}", r.corpo);
    assert!(r.corpo.contains("\"papel\":\"leitor\""), "{}", r.corpo);
    assert!(
        r.corpo.contains("\"abas\":[\"hoje\",\"projetos\"]"),
        "{}",
        r.corpo
    );
    assert!(r.corpo.contains("\"podeComprarZeev\":true"), "{}", r.corpo);
    assert!(!r.corpo.contains("sessaoVersao"), "{}", r.corpo);
    // a troca de papel derruba a sessão antiga na hora
    let r = pedir(
        s.porta,
        "GET",
        "/api/acesso/eu",
        &[("Cookie", &cookie_alvo)],
        "",
    );
    assert_eq!(r.status, 401, "{}", r.corpo);

    // abas null volta para todas as telas
    let r = pedir(
        s.porta,
        "PUT",
        &url,
        &h,
        r#"{"papel":"editor","abas":null,"podeComprarZeev":false}"#,
    );
    assert_eq!(r.status, 200, "{}", r.corpo);
    assert!(!r.corpo.contains("\"abas\""), "{}", r.corpo);
}

#[test]
fn alterar_usuario_desativa_e_redefine_senha() {
    let t = tempfile::tempdir().unwrap();
    let s = subir(t.path());
    let master = master_logado(&s);
    let h = com(&[("Cookie", &master)]);
    let r = pedir(
        s.porta,
        "POST",
        "/api/acesso/usuarios",
        &h,
        r#"{"email":"alvo@teste.com","nome":"Alvo","senha":"senha-do-alvo-1"}"#,
    );
    let id = id_de(&r.corpo);
    let url = format!("/api/acesso/usuarios/{id}");
    let entrar = |senha: &str| {
        pedir(
            s.porta,
            "POST",
            "/api/acesso/entrar",
            &com(&[]),
            &format!(r#"{{"email":"alvo@teste.com","senha":"{senha}"}}"#),
        )
    };
    let cookie_alvo = cookie_de(&entrar("senha-do-alvo-1"));
    let r = pedir(s.porta, "PUT", &url, &h, r#"{"ativo":false}"#);
    assert_eq!(r.status, 200, "{}", r.corpo);
    assert!(r.corpo.contains("\"ativo\":false"), "{}", r.corpo);
    let r = pedir(
        s.porta,
        "GET",
        "/api/acesso/eu",
        &[("Cookie", &cookie_alvo)],
        "",
    );
    assert_eq!(r.status, 401, "{}", r.corpo);
    assert_eq!(entrar("senha-do-alvo-1").status, 401);
    let r = pedir(
        s.porta,
        "PUT",
        &url,
        &h,
        r#"{"ativo":true,"senhaNova":"senha-redefinida-1"}"#,
    );
    assert_eq!(r.status, 200, "{}", r.corpo);
    assert!(r.corpo.contains("\"trocarSenha\":true"), "{}", r.corpo);
    assert_eq!(entrar("senha-do-alvo-1").status, 401);
    assert_eq!(entrar("senha-redefinida-1").status, 200);
}

#[test]
fn alterar_usuario_recusa_o_invalido() {
    let t = tempfile::tempdir().unwrap();
    let s = subir(t.path());
    let master = master_logado(&s);
    let h = com(&[("Cookie", &master)]);
    let r = pedir(s.porta, "GET", "/api/acesso/usuarios", &h, "");
    let lista: serde_json::Value = serde_json::from_str(&r.corpo).unwrap();
    let master_id = lista[0]["id"].as_str().unwrap().to_string();
    let r = pedir(
        s.porta,
        "POST",
        "/api/acesso/usuarios",
        &h,
        r#"{"email":"alvo@teste.com","senha":"senha-do-alvo-1"}"#,
    );
    let url = format!("/api/acesso/usuarios/{}", id_de(&r.corpo));
    let caso = |url: &str, corpo: &str, status: u16, msg: &str| {
        let r = pedir(s.porta, "PUT", url, &h, corpo);
        assert_eq!(r.status, status, "{corpo}: {}", r.corpo);
        assert_eq!(r.corpo, format!(r#"{{"erro":"{msg}"}}"#), "{corpo}");
    };
    caso(&url, r#"{"papel":"master"}"#, 400, "Papel inválido");
    caso(&url, r#"{"papel":null}"#, 400, "Papel inválido");
    caso(
        &url,
        r#"{"abas":["nao-existe"]}"#,
        400,
        "Tela desconhecida: nao-existe",
    );
    caso(&url, r#"{"abas":[]}"#, 400, "Escolha pelo menos uma tela");
    caso(&url, r#"{"abas":"hoje"}"#, 400, "Telas inválidas");
    caso(&url, r#"{"ativo":"sim"}"#, 400, "Valor inválido para ativo");
    caso(
        &url,
        r#"{"podeComprarZeev":"sim"}"#,
        400,
        "Valor inválido para podeComprarZeev",
    );
    caso(
        &url,
        r#"{"senhaNova":"curta"}"#,
        400,
        "A senha precisa ter pelo menos 8 caracteres",
    );
    // o Node não recusa trocar o último master por outro caminho: só o próprio master é protegido
    let url_master = format!("/api/acesso/usuarios/{master_id}");
    caso(
        &url_master,
        r#"{"papel":"editor"}"#,
        400,
        "O papel do master não muda",
    );
    caso(
        &url_master,
        r#"{"ativo":false}"#,
        400,
        "O master não pode ser desativado",
    );
    caso(
        "/api/acesso/usuarios/nao-existe",
        r#"{"nome":"x"}"#,
        404,
        "Usuário não encontrado",
    );
    // nada disso mudou o alvo
    let r = pedir(s.porta, "GET", "/api/acesso/usuarios", &h, "");
    assert!(r.corpo.contains("\"papel\":\"editor\""), "{}", r.corpo);
    // corpo que não é objeto
    let r = pedir(s.porta, "PUT", &url, &h, "[1]");
    assert_eq!(r.status, 400, "{}", r.corpo);
    assert_eq!(r.corpo, r#"{"erro":"Pedido inválido"}"#);
}

#[test]
fn leitor_e_editor_nao_alteram_usuario() {
    let t = raiz_com_usuarios_do_node();
    let s = subir(t.path());
    let url = "/api/acesso/usuarios/usuario-teste-1";
    let leitor = format!("central_sessao={TOKEN_LEITOR}");
    let r = pedir(
        s.porta,
        "PUT",
        url,
        &com(&[("Cookie", &leitor)]),
        r#"{"nome":"x"}"#,
    );
    assert_eq!(r.status, 403, "{}", r.corpo);
    assert!(r.corpo.contains("\"soLeitura\":true"), "{}", r.corpo);
    let editor = format!("central_sessao={TOKEN_EDITOR}");
    let r = pedir(
        s.porta,
        "PUT",
        url,
        &com(&[("Cookie", &editor)]),
        r#"{"nome":"x"}"#,
    );
    assert_eq!(r.status, 403, "{}", r.corpo);
    assert_eq!(r.corpo, r#"{"erro":"Só o master gerencia os usuários"}"#);
    let r = pedir(s.porta, "PUT", url, &com(&[]), r#"{"nome":"x"}"#);
    assert_eq!(r.status, 401, "{}", r.corpo);
}
