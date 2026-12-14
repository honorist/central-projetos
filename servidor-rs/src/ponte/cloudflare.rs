//! Renovação da sessão da Cloudflare Access do sistema de demandas, na nuvem (etapa 10). Quem conduz é a tarefa do
//! Outlook na nuvem, com a chave da ponte (as rotas são de [`super::rotas`], fora da sessão):
//!   1. `POST /api/ponte/cloudflare/pedir` `{ email? }`: o ajudante `cloudflare` (servidor-rs/ajudante/cloudflare.mjs)
//!      abre o login no Chromium da imagem e digita o e-mail; quando o campo do código aparece, responde
//!      `{ situacao: "aguardando-codigo", pedidoEm }` e o navegador fica esperando (até 10 min). Um pedido novo
//!      encerra o anterior.
//!   2. `POST /api/ponte/cloudflare/codigo` `{ codigo }`: o código de 6 dígitos do e-mail que chegou depois de
//!      `pedidoEm`; o ajudante digita, grava a sessão no arquivo do cliente do MCP e a marca `demandas-nuvem.json`,
//!      e a resposta é `{ ok: true, sessaoAte }`.
//!
//! O e-mail é o do corpo, senão `DEMANDAS_EMAIL`, senão a conta do último snapshot do Outlook. O código nunca vai
//! para o log nem para a resposta; o stderr do ajudante é descartado.

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::OnceLock;
use std::time::{Duration, Instant};

use axum::http::StatusCode;
use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader, Lines};
use tokio::process::{Child, ChildStdin, ChildStdout, Command};
use tokio::sync::Mutex;

use super::demandas_nuvem;
use super::ErroPonte;

/// Do pedido até o campo do código (abrir a página, digitar o e-mail, a Cloudflare mandar o e-mail).
const ESPERA_PEDIR: Duration = Duration::from_secs(90);
/// Do código até a sessão gravada.
const ESPERA_CODIGO: Duration = Duration::from_secs(60);
/// O código da Cloudflare vale 10 min; o navegador espera o mesmo.
const VALIDADE: Duration = Duration::from_secs(10 * 60);

pub const SEM_CLIENTE: &str = "O cliente do MCP de demandas não está nesta Central: copie cliente.mjs, demandas.mjs e caminhos.mjs para a pasta do volume (DEMANDAS_MCP_DIR)";
pub const SEM_EMAIL: &str =
    "Sem o e-mail da Cloudflare: mande { email }, defina DEMANDAS_EMAIL ou deixe o Outlook chegar à Central";
pub const SEM_PEDIDO: &str =
    "Nenhuma renovação esperando o código: chame /api/ponte/cloudflare/pedir de novo";
pub const CODIGO_INVALIDO: &str = "O código da Cloudflare tem 6 dígitos";
const SEM_RESPOSTA: &str = "O navegador da renovação não respondeu a tempo";

/// A renovação em curso: o ajudante vivo, esperando o código.
struct Renovacao {
    filho: Child,
    entrada: ChildStdin,
    saida: Lines<BufReader<ChildStdout>>,
    desde: Instant,
}

impl Renovacao {
    /// Encerra o ajudante e o Chromium que ele abriu.
    async fn encerrar(mut self) {
        if let Some(pid) = self.filho.id() {
            crate::processo::matar_arvore(pid, Duration::from_secs(2)).await;
        }
        let _ = self.filho.kill().await;
    }

    /// Manda uma linha e espera a próxima resposta (JSON).
    async fn trocar(&mut self, linha: &Value, espera: Duration) -> Result<Value, String> {
        let mut texto = crate::json_js::texto(linha);
        texto.push('\n');
        self.entrada
            .write_all(texto.as_bytes())
            .await
            .map_err(|_| String::from(SEM_RESPOSTA))?;
        let _ = self.entrada.flush().await;
        self.ler(espera).await
    }

    async fn ler(&mut self, espera: Duration) -> Result<Value, String> {
        match tokio::time::timeout(espera, self.saida.next_line()).await {
            Ok(Ok(Some(l))) => serde_json::from_str(&l).map_err(|_| String::from(SEM_RESPOSTA)),
            _ => Err(SEM_RESPOSTA.into()),
        }
    }
}

fn atual() -> &'static Mutex<Option<Renovacao>> {
    static A: OnceLock<Mutex<Option<Renovacao>>> = OnceLock::new();
    A.get_or_init(|| Mutex::new(None))
}

/// O e-mail da Cloudflare: o do corpo, `DEMANDAS_EMAIL` ou a conta do snapshot do Outlook.
pub fn email_de(corpo: &Value, outlook: Option<&Value>) -> Option<String> {
    let limpo = |v: Option<&str>| {
        v.map(str::trim)
            .filter(|e| e.contains('@') && e.len() <= 200 && !e.chars().any(char::is_whitespace))
            .map(String::from)
    };
    limpo(corpo.get("email").and_then(Value::as_str))
        .or_else(|| limpo(std::env::var("DEMANDAS_EMAIL").ok().as_deref()))
        .or_else(|| limpo(outlook.and_then(|o| o.get("conta")).and_then(Value::as_str)))
}

/// `validarCodigo`: 6 dígitos (espaços em volta saem).
pub fn validar_codigo(corpo: &Value) -> Result<String, ErroPonte> {
    let c = corpo
        .get("codigo")
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or("");
    if c.len() == 6 && c.bytes().all(|b| b.is_ascii_digit()) {
        Ok(c.to_string()) // texto
    } else {
        Err(ErroPonte::novo(StatusCode::BAD_REQUEST, CODIGO_INVALIDO))
    }
}

fn falhou(m: impl Into<String>) -> ErroPonte {
    ErroPonte::novo(StatusCode::BAD_GATEWAY, &m.into())
}

/// Passo 1: abre o login e espera o campo do código. `local` é a pasta de `CENTRAL_LOCAL`; `pasta_ajudante`, a dos
/// ajudantes.
pub async fn pedir(
    local: &Path,
    pasta_ajudante: &Path,
    email: Option<String>,
    pedido_em: String,
) -> Result<Value, ErroPonte> {
    let dir_mcp = demandas_nuvem::pasta_mcp(local);
    if !demandas_nuvem::cliente_presente(&dir_mcp) {
        return Err(ErroPonte::novo(StatusCode::CONFLICT, SEM_CLIENTE));
    }
    let Some(email) = email else {
        return Err(ErroPonte::novo(StatusCode::CONFLICT, SEM_EMAIL));
    };
    let mut vez = atual().lock().await;
    if let Some(antiga) = vez.take() {
        antiga.encerrar().await;
    }
    let mut r = iniciar(pasta_ajudante)?;
    let primeiro = json!({ "dirMcp": caminho(&dir_mcp), "email": email, "local": caminho(local) });
    match r.trocar(&primeiro, ESPERA_PEDIR).await {
        Ok(v) if v.get("passo").and_then(Value::as_str) == Some("aguardando") => {
            *vez = Some(r);
            Ok(json!({ "situacao": "aguardando-codigo", "pedidoEm": pedido_em }))
        }
        Ok(v) => {
            r.encerrar().await;
            Err(falhou(mensagem_de(&v)))
        }
        Err(m) => {
            r.encerrar().await;
            Err(falhou(m))
        }
    }
}

/// Passo 2: digita o código na renovação em curso.
pub async fn codigo(codigo: &str) -> Result<Value, ErroPonte> {
    let mut vez = atual().lock().await;
    let Some(mut r) = vez.take() else {
        return Err(ErroPonte::novo(StatusCode::CONFLICT, SEM_PEDIDO));
    };
    if r.desde.elapsed() > VALIDADE {
        r.encerrar().await;
        return Err(ErroPonte::novo(StatusCode::CONFLICT, SEM_PEDIDO));
    }
    let resposta = r.trocar(&json!({ "codigo": codigo }), ESPERA_CODIGO).await;
    r.encerrar().await;
    match resposta {
        Ok(v) if v.get("ok") == Some(&Value::Bool(true)) => Ok(
            json!({ "ok": true, "sessaoAte": v.get("sessaoAte").cloned().unwrap_or(Value::Null) }),
        ),
        Ok(v) => Err(falhou(mensagem_de(&v))),
        Err(m) => Err(falhou(m)),
    }
}

fn mensagem_de(v: &Value) -> String {
    v.get("erro")
        .and_then(Value::as_str)
        .map(|m| m.chars().take(300).collect())
        .unwrap_or_else(|| SEM_RESPOSTA.into())
}

fn caminho(p: &Path) -> String {
    p.to_string_lossy().into_owned()
}

fn iniciar(pasta_ajudante: &Path) -> Result<Renovacao, ErroPonte> {
    let script: PathBuf = pasta_ajudante.join("cloudflare.mjs");
    let mut cmd = Command::new("node");
    cmd.arg(&script)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    crate::processo::preparar(&mut cmd);
    let mut filho = cmd
        .spawn()
        .map_err(|e| falhou(format!("Não deu para rodar o node (cloudflare): {e}")))?; // texto
    let (Some(entrada), Some(saida)) = (filho.stdin.take(), filho.stdout.take()) else {
        return Err(falhou(SEM_RESPOSTA));
    };
    Ok(Renovacao {
        filho,
        entrada,
        saida: BufReader::new(saida).lines(),
        desde: Instant::now(),
    })
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn codigo_so_com_6_digitos() {
        assert_eq!(
            validar_codigo(&json!({ "codigo": " 123456 " })).unwrap(),
            "123456"
        );
        for ruim in [
            json!({}),
            json!({ "codigo": 123456 }),
            json!({ "codigo": "12345" }),
            json!({ "codigo": "12345a" }),
            json!({ "codigo": "1234567" }),
        ] {
            let e = validar_codigo(&ruim).unwrap_err();
            assert_eq!(
                (e.status, e.mensagem.as_str()),
                (StatusCode::BAD_REQUEST, CODIGO_INVALIDO)
            );
        }
    }

    #[test]
    fn email_do_corpo_da_variavel_ou_do_outlook() {
        if std::env::var_os("DEMANDAS_EMAIL").is_some() {
            return;
        }
        let outlook = json!({ "conta": "pessoa@exemplo.com" });
        assert_eq!(
            email_de(&json!({ "email": "outra@exemplo.com" }), Some(&outlook)).as_deref(),
            Some("outra@exemplo.com")
        );
        assert_eq!(
            email_de(&json!({}), Some(&outlook)).as_deref(),
            Some("pessoa@exemplo.com")
        );
        assert_eq!(email_de(&json!({ "email": "sem arroba" }), None), None);
        assert_eq!(email_de(&json!({}), None), None);
    }

    /// Um ajudante falso que fala o protocolo de linhas: aguardando, depois ok com a validade.
    fn ajudante_falso(pasta: &Path, corpo: &str) {
        std::fs::create_dir_all(pasta).unwrap();
        std::fs::write(pasta.join("cloudflare.mjs"), corpo).unwrap();
    }

    fn local_com_cliente(t: &Path) -> PathBuf {
        let local = t.join("local");
        let mcp = local.join("mcp-demandas");
        std::fs::create_dir_all(&mcp).unwrap();
        for a in demandas_nuvem::ARQUIVOS_CLIENTE {
            std::fs::write(mcp.join(a), "").unwrap();
        }
        local
    }

    #[tokio::test]
    async fn pedir_e_codigo_pelo_ajudante() {
        if std::env::var_os("DEMANDAS_MCP_DIR").is_some() {
            return;
        }
        let t = tempfile::tempdir().unwrap();
        let ajud = t.path().join("ajudante");
        let local = t.path().join("sem-cliente");
        // sem o cliente do MCP no volume, sem e-mail: 409 antes de abrir qualquer coisa
        let e = pedir(&local, &ajud, Some("a@b.c".into()), "x".into())
            .await
            .unwrap_err();
        assert_eq!(
            (e.status, e.mensagem.as_str()),
            (StatusCode::CONFLICT, SEM_CLIENTE)
        );
        let local = local_com_cliente(t.path());
        let e = pedir(&local, &ajud, None, "x".into()).await.unwrap_err();
        assert_eq!(
            (e.status, e.mensagem.as_str()),
            (StatusCode::CONFLICT, SEM_EMAIL)
        );
        // o ajudante recebe a pasta do MCP e o e-mail; o código chega na segunda linha
        ajudante_falso(
            &ajud,
            r#"import readline from "node:readline"
const it = readline.createInterface({ input: process.stdin })[Symbol.asyncIterator]()
const a = JSON.parse((await it.next()).value)
process.stdout.write(JSON.stringify(a.email === "a@b.c" && a.dirMcp.endsWith("mcp-demandas") ? { passo: "aguardando" } : { ok: false, erro: "pedido errado" }) + "\n")
const b = JSON.parse((await it.next()).value)
process.stdout.write(JSON.stringify(b.codigo === "123456" ? { ok: true, sessaoAte: "2026-12-15T10:00:00.000Z" } : { ok: false, erro: "A Cloudflare recusou o código" }) + "\n")
"#,
        );
        assert_eq!(
            pedir(
                &local,
                &ajud,
                Some("a@b.c".into()),
                "2026-12-14T10:00:00.000Z".into()
            )
            .await
            .unwrap(),
            json!({ "situacao": "aguardando-codigo", "pedidoEm": "2026-12-14T10:00:00.000Z" })
        );
        assert_eq!(
            codigo("123456").await.unwrap(),
            json!({ "ok": true, "sessaoAte": "2026-12-15T10:00:00.000Z" })
        );
        // a renovação acabou: outro código não tem a quem ir
        let e = codigo("123456").await.unwrap_err();
        assert_eq!(
            (e.status, e.mensagem.as_str()),
            (StatusCode::CONFLICT, SEM_PEDIDO)
        );
        // código recusado: 502 com a mensagem do ajudante
        pedir(&local, &ajud, Some("a@b.c".into()), "y".into())
            .await
            .unwrap();
        let e = codigo("654321").await.unwrap_err();
        assert_eq!(
            (e.status, e.mensagem.as_str()),
            (StatusCode::BAD_GATEWAY, "A Cloudflare recusou o código")
        );
        // a página não chegou ao campo do código: 502 com o motivo, nada fica esperando
        ajudante_falso(
            &ajud,
            r#"process.stdout.write(JSON.stringify({ ok: false, erro: "página fora do ar" }) + "\n")"#,
        );
        let e = pedir(&local, &ajud, Some("a@b.c".into()), "z".into())
            .await
            .unwrap_err();
        assert_eq!(
            (e.status, e.mensagem.as_str()),
            (StatusCode::BAD_GATEWAY, "página fora do ar")
        );
        assert_eq!(codigo("123456").await.unwrap_err().mensagem, SEM_PEDIDO);
    }
}
