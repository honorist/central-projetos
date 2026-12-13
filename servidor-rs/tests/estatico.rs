//! Front, /fel e /marca servidos como o Node (`estatico` e o `despachar` de server/server.mjs): sem ETag, 304 nem
//! 206, assets imutáveis, HEAD com os cabeçalhos do GET, 404 de asset que sumiu, 503 sem build. Sobe o binário.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpStream;
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::sync::mpsc;
use std::time::Duration;

const JSON_CENTRAL: [(&str, &str); 2] = [("Content-Type", "application/json"), ("X-Central", "1")];
const HTML_FRONT: &str = "<html>front principal</html>";
const HTML_FEL: &str = "<html>app fel</html>";

struct Servidor {
    filho: Child,
    porta: u16,
    pasta: tempfile::TempDir,
}

impl Drop for Servidor {
    fn drop(&mut self) {
        let _ = self.filho.kill();
        let _ = self.filho.wait();
    }
}

fn gravar(raiz: &Path, rel: &str, conteudo: &[u8]) {
    let p = raiz.join(rel);
    std::fs::create_dir_all(p.parent().unwrap()).unwrap();
    std::fs::write(p, conteudo).unwrap();
}

fn comando(raiz: &Path) -> Command {
    let mut c = Command::new(env!("CARGO_BIN_EXE_central"));
    c.env("PORT", "0")
        .env("CENTRAL_DADOS", raiz.join("dados"))
        .env("CENTRAL_LOCAL", raiz.join("local"))
        .env("CENTRAL_CONFIG", raiz.join("central.json"))
        .env("CENTRAL_LOGS", raiz.join("logs"))
        .env("CENTRAL_DIST", raiz.join("dist"))
        .env("CENTRAL_FEL_DIST", raiz.join("dist-fel"))
        .env_remove("CENTRAL_BANCO")
        .env_remove("CENTRAL_HOST")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    c
}

const PNG: [u8; 8] = [0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a];

/// Semente: front (com ou sem index.html), app FEL, pasta da marca e um arquivo fora do dist que nunca pode sair.
fn subir(com_index: bool) -> Servidor {
    let t = tempfile::tempdir().unwrap();
    let raiz = t.path();
    if com_index {
        gravar(raiz, "dist/index.html", HTML_FRONT.as_bytes());
    }
    gravar(raiz, "dist/orientacoes.html", b"<html>orientacao</html>");
    gravar(raiz, "dist/assets/index-abc123.js", b"console.log(1)");
    gravar(raiz, "dist/assets/estilo-abc123.css", b"body{}");
    gravar(raiz, "dist/assets/fonte.woff2", b"fonte");
    gravar(raiz, "dist/assets/sem-tipo.xyz", b"xyz");
    gravar(raiz, "dist/assets/MAIUSCULA.JS", b"x");
    gravar(raiz, "segredo.txt", b"nao pode sair");
    gravar(raiz, "dist-fel/index.html", HTML_FEL.as_bytes());
    gravar(raiz, "dist-fel/assets/app-1.js", b"fel()");
    gravar(raiz, "marca/logo.png", &PNG);
    gravar(raiz, "marca/icone.svg", b"<svg/>");
    gravar(raiz, "marca/sem-tipo.dat", b"dados");
    std::fs::create_dir_all(raiz.join("marca/pasta")).unwrap();
    gravar(raiz, "fora.png", b"fora da pasta");
    let cfg = serde_json::json!({
        "ponte": { "ntfy": "http://127.0.0.1:9" },
        "marca": {
            "pasta": raiz.join("marca").to_string_lossy(),
            "arquivos": {
                "logo": "logo.png", "icone": "icone.svg", "dados": "sem-tipo.dat",
                "ausente": "nao-existe.png", "dir": "pasta", "fora": "../fora.png"
            }
        }
    });
    gravar(raiz, "central.json", cfg.to_string().as_bytes());
    std::fs::create_dir_all(raiz.join("dados")).unwrap();
    let st = comando(raiz)
        .arg("importar")
        .arg(raiz.join("dados"))
        .output()
        .expect("importar");
    assert!(
        st.status.success(),
        "{}",
        String::from_utf8_lossy(&st.stderr)
    );
    let mut c = comando(raiz);
    let mut filho = c.spawn().expect("subir o binário");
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
        pasta: t,
    }
}

struct Resposta {
    status: u16,
    cabecalhos: String,
    corpo: String,
}

impl Resposta {
    fn cabecalho(&self, nome: &str) -> Option<String> {
        let prefixo = format!("{}: ", nome.to_ascii_lowercase());
        self.cabecalhos.lines().find_map(|l| {
            l.to_ascii_lowercase()
                .starts_with(&prefixo)
                .then(|| l[prefixo.len()..].to_string())
        })
    }
}

fn pedir(s: &Servidor, metodo: &str, caminho: &str, cab: &[(&str, &str)]) -> Resposta {
    let mut c = TcpStream::connect(("127.0.0.1", s.porta)).expect("conectar");
    c.set_read_timeout(Some(Duration::from_secs(20))).unwrap();
    let mut req = format!(
        "{metodo} {caminho} HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nConnection: close\r\n",
        s.porta
    );
    for (k, v) in cab {
        req.push_str(&format!("{k}: {v}\r\n"));
    }
    req.push_str("Content-Length: 0\r\n\r\n");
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
    pedir(s, "GET", caminho, &[])
}

/// Cria o master pelo próprio PC e devolve o cabeçalho Cookie da sessão dele.
fn entrar(s: &Servidor) -> String {
    let corpo = r#"{"email":"master@teste.com","nome":"Master","senha":"senha-do-master-1"}"#;
    let mut c = TcpStream::connect(("127.0.0.1", s.porta)).unwrap();
    c.set_read_timeout(Some(Duration::from_secs(20))).unwrap();
    let mut req = format!(
        "POST /api/acesso/criar-master HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nConnection: close\r\n",
        s.porta
    );
    for (k, v) in JSON_CENTRAL {
        req.push_str(&format!("{k}: {v}\r\n"));
    }
    req.push_str(&format!("Content-Length: {}\r\n\r\n{corpo}", corpo.len()));
    c.write_all(req.as_bytes()).unwrap();
    let mut bruto = String::new();
    let _ = c.read_to_string(&mut bruto);
    assert!(bruto.starts_with("HTTP/1.1 200"), "{bruto}");
    bruto
        .lines()
        .find_map(|l| {
            l.to_ascii_lowercase()
                .starts_with("set-cookie: ")
                .then(|| l[12..].to_string())
        })
        .expect("Set-Cookie")
        .split(';')
        .next()
        .unwrap()
        .to_string()
}

fn sem_validadores(r: &Resposta) {
    for h in ["etag", "last-modified", "accept-ranges"] {
        assert_eq!(
            r.cabecalho(h),
            None,
            "cabeçalho {h} não existe no Node: {}",
            r.cabecalhos
        );
    }
}

#[test]
fn asset_antigo_404_json() {
    let s = subir(true);
    let r = get(&s, "/assets/index-velho.js");
    assert_eq!(r.status, 404);
    assert_eq!(
        r.corpo,
        r#"{"erro":"Arquivo não existe mais; a Central foi recompilada"}"#
    );
    assert_eq!(r.cabecalho("cache-control").as_deref(), Some("no-store"));
    assert_eq!(
        r.cabecalho("content-type").as_deref(),
        Some("application/json; charset=utf-8")
    );
    // a pasta de assets em si também não é arquivo
    assert_eq!(get(&s, "/assets/").status, 404);
}

#[test]
fn index_sem_cache_e_sem_etag() {
    let s = subir(true);
    for caminho in ["/", "/index.html", "/orientacoes.html"] {
        let r = get(&s, caminho);
        assert_eq!(r.status, 200, "{caminho}");
        assert_eq!(
            r.cabecalho("content-type").as_deref(),
            Some("text/html; charset=utf-8")
        );
        assert_eq!(r.cabecalho("cache-control").as_deref(), Some("no-cache"));
        sem_validadores(&r);
    }
    assert_eq!(get(&s, "/").corpo, HTML_FRONT);
}

#[test]
fn if_modified_since_nao_da_304() {
    let s = subir(true);
    for caminho in ["/", "/assets/index-abc123.js"] {
        let r = pedir(
            &s,
            "GET",
            caminho,
            &[
                ("If-Modified-Since", "Wed, 01 Jan 2099 00:00:00 GMT"),
                ("If-None-Match", "*"),
            ],
        );
        assert_eq!(r.status, 200, "{caminho}");
        assert!(!r.corpo.is_empty());
    }
}

#[test]
fn range_nao_da_206() {
    let s = subir(true);
    for caminho in ["/", "/assets/index-abc123.js"] {
        let r = pedir(&s, "GET", caminho, &[("Range", "bytes=0-3")]);
        assert_eq!(r.status, 200, "{caminho}");
        assert_eq!(r.cabecalho("content-range"), None);
        sem_validadores(&r);
    }
    assert_eq!(
        pedir(
            &s,
            "GET",
            "/assets/index-abc123.js",
            &[("Range", "bytes=0-3")]
        )
        .corpo,
        "console.log(1)"
    );
}

#[test]
fn asset_immutable_e_js_com_charset() {
    let s = subir(true);
    let imutavel = "public, max-age=31536000, immutable";
    for (caminho, tipo) in [
        ("/assets/index-abc123.js", "text/javascript; charset=utf-8"),
        ("/assets/estilo-abc123.css", "text/css; charset=utf-8"),
        ("/assets/fonte.woff2", "font/woff2"),
        ("/assets/sem-tipo.xyz", "application/octet-stream"),
        // a tabela do Node distingue maiúsculas: .JS não é .js
        ("/assets/MAIUSCULA.JS", "application/octet-stream"),
    ] {
        let r = get(&s, caminho);
        assert_eq!(r.status, 200, "{caminho}");
        assert_eq!(
            r.cabecalho("content-type").as_deref(),
            Some(tipo),
            "{caminho}"
        );
        assert_eq!(
            r.cabecalho("cache-control").as_deref(),
            Some(imutavel),
            "{caminho}"
        );
        sem_validadores(&r);
    }
}

#[test]
fn rota_do_front_da_index() {
    let s = subir(true);
    for caminho in ["/projetos/p_exemplo1", "/assets", "/qualquer/coisa/ai"] {
        let r = get(&s, caminho);
        assert_eq!(r.status, 200, "{caminho}");
        assert_eq!(r.corpo, HTML_FRONT, "{caminho}");
        assert_eq!(r.cabecalho("cache-control").as_deref(), Some("no-cache"));
    }
}

#[test]
fn ponto_ponto_codificado() {
    let s = subir(true);
    // dentro de /assets/: o caminho fica preso na raiz, não acha arquivo e dá o 404 de asset
    let r = get(&s, "/assets/%2e%2e%2f%2e%2e%2fsegredo.txt");
    assert_eq!(r.status, 404);
    assert!(r.corpo.contains("Arquivo não existe mais"));
    // fora de /assets/: cai no index e nunca entrega o segredo
    let r = get(&s, "/%2e%2e%2f%2e%2e%2fsegredo.txt");
    assert_eq!(r.status, 200);
    assert_eq!(r.corpo, HTML_FRONT);
    assert!(!r.corpo.contains("nao pode sair"));
    // o ponto-ponto sem codificar o cliente HTTP real nem manda, mas o servidor também o prende
    let r = get(&s, "/assets/../../segredo.txt");
    assert!(!r.corpo.contains("nao pode sair"));
}

#[test]
fn sem_index_503_texto() {
    let s = subir(false);
    let r = get(&s, "/");
    assert_eq!(r.status, 503);
    assert_eq!(r.corpo, "Front não compilado. Rode: npm run build");
    assert_eq!(
        r.cabecalho("content-type").as_deref(),
        Some("text/plain; charset=utf-8")
    );
    assert_eq!(get(&s, "/projetos/x").status, 503);
    // arquivo que existe continua saindo; asset ausente continua 404
    assert_eq!(get(&s, "/orientacoes.html").status, 200);
    assert_eq!(get(&s, "/assets/nao.js").status, 404);
}

#[test]
fn head_igual_ao_get_sem_corpo() {
    let s = subir(true);
    let cookie = entrar(&s);
    for caminho in [
        "/",
        "/assets/index-abc123.js",
        "/assets/velho.js",
        "/projetos/x",
    ] {
        let g = get(&s, caminho);
        let h = pedir(&s, "HEAD", caminho, &[]);
        assert_eq!(h.status, g.status, "{caminho}");
        assert_eq!(h.corpo, "", "{caminho}");
        for n in ["content-type", "cache-control", "content-length"] {
            assert_eq!(h.cabecalho(n), g.cabecalho(n), "{caminho} {n}");
        }
        assert_eq!(
            h.cabecalho("content-length"),
            Some(g.corpo.len().to_string())
        );
        sem_validadores(&h);
    }
    // no Node só o GET entra em /fel; o HEAD cai no front principal (a mesma regra vale para o organograma)
    let g = pedir(&s, "GET", "/", &[]);
    for caminho in ["/fel/", "/organograma/geral", "/organograma/projeto/p1"] {
        let h = pedir(&s, "HEAD", caminho, &[("Cookie", &cookie)]);
        assert_eq!(h.status, 200, "{caminho}");
        assert_eq!(h.corpo, "");
        assert_eq!(
            h.cabecalho("content-length"),
            Some(g.corpo.len().to_string()),
            "{caminho}"
        );
        assert_eq!(
            h.cabecalho("cache-control").as_deref(),
            Some("no-cache"),
            "{caminho}"
        );
    }
}

/// Pendência da Task 2 (HEAD em /orientacoes/<slug> devolveria a página): HEAD não leva corpo. Como no Node (só o
/// GET entra no ramo da página), o HEAD cai no front: os cabeçalhos são os do GET do front, a mesma regra do
/// /fel/ e do organograma.
#[test]
fn head_em_pagina_de_orientacao_sem_corpo() {
    let s = subir(true);
    let front = get(&s, "/");
    for caminho in ["/orientacoes/visita", "/orientacoes/cracha/"] {
        let g = get(&s, caminho);
        assert_eq!(g.status, 200, "{caminho}");
        assert_eq!(g.corpo, "<html>orientacao</html>", "{caminho}");
        let h = pedir(&s, "HEAD", caminho, &[]);
        assert_eq!(h.status, g.status, "{caminho}");
        assert_eq!(h.corpo, "", "{caminho}");
        for n in ["content-type", "cache-control", "content-length"] {
            assert_eq!(h.cabecalho(n), front.cabecalho(n), "{caminho} {n}");
        }
    }
}

#[test]
fn post_numa_pagina_recebe_a_pagina() {
    let s = subir(true);
    for metodo in ["POST", "PUT", "DELETE", "PATCH"] {
        let r = pedir(&s, metodo, "/projetos/x", &[]);
        assert_eq!(r.status, 200, "{metodo}");
        assert_eq!(r.corpo, HTML_FRONT, "{metodo}");
        let r = pedir(&s, metodo, "/assets/index-abc123.js", &[]);
        assert_eq!(r.status, 200, "{metodo}");
        assert_eq!(r.corpo, "console.log(1)");
    }
}

#[test]
fn fel_301_com_a_busca() {
    let s = subir(true);
    let cookie = entrar(&s);
    let r = pedir(
        &s,
        "GET",
        "/fel?estudo=FAST1&x=a%20b",
        &[("Cookie", &cookie)],
    );
    assert_eq!(r.status, 301);
    assert_eq!(
        r.cabecalho("location").as_deref(),
        Some("/fel/?estudo=FAST1&x=a%20b")
    );
    let r = pedir(&s, "GET", "/fel", &[("Cookie", &cookie)]);
    assert_eq!(r.status, 301);
    assert_eq!(r.cabecalho("location").as_deref(), Some("/fel/"));
    // anônimo: o portão manda para a página inicial
    assert_eq!(get(&s, "/fel").status, 302);
}

#[test]
fn fel_asset_e_rota() {
    let s = subir(true);
    let cookie = entrar(&s);
    let c = [("Cookie", cookie.as_str())];
    let r = pedir(&s, "GET", "/fel/", &c);
    assert_eq!((r.status, r.corpo.as_str()), (200, HTML_FEL));
    assert_eq!(r.cabecalho("cache-control").as_deref(), Some("no-cache"));
    let r = pedir(&s, "GET", "/fel/assets/app-1.js", &c);
    assert_eq!((r.status, r.corpo.as_str()), (200, "fel()"));
    assert_eq!(
        r.cabecalho("cache-control").as_deref(),
        Some("public, max-age=31536000, immutable")
    );
    // rota do app cai no index do app; asset que sumiu é o 404 de sempre
    assert_eq!(pedir(&s, "GET", "/fel/estudo/F1", &c).corpo, HTML_FEL);
    assert_eq!(pedir(&s, "GET", "/fel/assets/velho.js", &c).status, 404);
    // fora da pasta do app
    let r = pedir(&s, "GET", "/fel/%2e%2e%2fdist%2findex.html", &c);
    assert_eq!(r.corpo, HTML_FEL);
    // só o GET entra em /fel/: outro método cai no front principal, como no Node
    assert_eq!(pedir(&s, "POST", "/fel/x", &c).corpo, HTML_FRONT);
    // sem a pasta do app: 503
    std::fs::remove_file(s.pasta.path().join("dist-fel/index.html")).unwrap();
    assert_eq!(pedir(&s, "GET", "/fel/", &c).status, 503);
}

#[test]
fn marca_tipos_e_erros() {
    let s = subir(true);
    let cookie = entrar(&s);
    let c = [("Cookie", cookie.as_str())];
    let r = pedir(&s, "GET", "/marca/logo", &c);
    assert_eq!(r.status, 200);
    assert_eq!(r.cabecalho("content-type").as_deref(), Some("image/png"));
    assert_eq!(
        r.cabecalho("cache-control").as_deref(),
        Some("private, max-age=3600")
    );
    assert_eq!(
        r.cabecalho("x-content-type-options").as_deref(),
        Some("nosniff")
    );
    assert_eq!(r.cabecalho("content-length").as_deref(), Some("8"));
    let r = pedir(&s, "GET", "/marca/icone", &c);
    assert_eq!(
        r.cabecalho("content-type").as_deref(),
        Some("image/svg+xml")
    );
    let r = pedir(&s, "GET", "/marca/dados", &c);
    assert_eq!(
        r.cabecalho("content-type").as_deref(),
        Some("application/octet-stream")
    );
    // chave fora da configuração, arquivo ausente e caminho para fora da pasta: o mesmo 404
    for chave in ["naoexiste", "ausente", "fora"] {
        let r = pedir(&s, "GET", &format!("/marca/{chave}"), &c);
        assert_eq!(r.status, 404, "{chave}");
        assert_eq!(
            r.corpo, r#"{"erro":"Arquivo da marca não configurado"}"#,
            "{chave}"
        );
    }
    // a pasta existe mas não é arquivo: leitura falha
    let r = pedir(&s, "GET", "/marca/dir", &c);
    assert_eq!(r.status, 404);
    assert_eq!(r.corpo, r#"{"erro":"Arquivo da marca não encontrado"}"#);
    // anônimo: 401 de imagem
    let r = get(&s, "/marca/logo");
    assert_eq!(r.status, 401);
    // chave com hífen não é desta rota: cai no front
    let r = pedir(&s, "GET", "/marca/logo-branco", &c);
    assert_eq!((r.status, r.corpo.as_str()), (200, HTML_FRONT));
    // só GET: o POST recebe a página
    assert_eq!(pedir(&s, "POST", "/marca/logo", &c).corpo, HTML_FRONT);
}
