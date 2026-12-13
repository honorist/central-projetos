//! O gatilho da tarefa do Outlook na nuvem: `POST <URL>` com `Authorization: Bearer <token>`,
//! `anthropic-version`, `anthropic-beta` (os dois que a API das tarefas exige), `Content-Type: application/json` e
//! corpo `{}`, sem seguir redirecionamento, dentro do prazo; 2xx é aceito.
//! A URL e o token vêm só do ambiente (`CENTRAL_OUTLOOK_GATILHO_URL`, `CENTRAL_OUTLOOK_GATILHO_TOKEN`). O token
//! nunca sai daqui: nem no `Debug`, nem em mensagem de erro, nem no log; os erros também não mostram a URL.

use std::sync::Arc;
use std::time::Duration;

use reqwest::header::{HeaderValue, AUTHORIZATION, CONTENT_TYPE};

use super::Disparar;

pub const VAR_URL: &str = "CENTRAL_OUTLOOK_GATILHO_URL";
pub const VAR_TOKEN: &str = "CENTRAL_OUTLOOK_GATILHO_TOKEN";
const VERSAO_API: &str = "2023-06-01";
const BETA_API: &str = "experimental-cc-routine-2026-04-01";
/// O que se lê, no máximo, do corpo de uma recusa (só para achar o `error.type`).
const MAX_CORPO_ERRO: usize = 16 * 1024;
const NAO_RESPONDEU: &str = "a nuvem não respondeu ao disparo";
const SEM_CLIENTE: &str = "o cliente HTTP do disparo não pôde ser criado no servidor";

pub struct Gatilho {
    pub url: reqwest::Url,
    token: String,
}

/// Só o host: o caminho e a busca da URL podem carregar segredo, e o token nunca aparece.
impl std::fmt::Debug for Gatilho {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Gatilho")
            .field("host", &self.url.host_str().unwrap_or(""))
            .field("token", &"<oculto>")
            .finish()
    }
}

/// O host aceito em `http`: só o próprio PC (os testes). Nesses o pedido também vai sem proxy.
fn loopback(u: &reqwest::Url) -> bool {
    matches!(u.host_str(), Some("127.0.0.1" | "localhost"))
}

impl Gatilho {
    /// Nenhuma das duas (ou vazias): `Ok(None)`, o Outlook segue pela ponte. Só uma, URL que não é `https` (salvo
    /// `http` em 127.0.0.1 ou localhost), URL com `usuario:senha@` ou token que não cabe num cabeçalho: `Err` com o
    /// nome da variável, sem o valor de nenhuma das duas.
    pub fn de(url: Option<&str>, token: Option<&str>) -> Result<Option<Gatilho>, String> {
        let url = url.filter(|v| !v.is_empty());
        let token = token.filter(|v| !v.is_empty());
        let (url, token) = match (url, token) {
            (None, None) => return Ok(None),
            (Some(_), None) => {
                return Err(format!(
                    // texto
                    "{VAR_URL} sem {VAR_TOKEN}: defina as duas ou nenhuma"
                ));
            }
            (None, Some(_)) => {
                return Err(format!(
                    // texto
                    "{VAR_TOKEN} sem {VAR_URL}: defina as duas ou nenhuma"
                ));
            }
            (Some(u), Some(t)) => (u, t),
        };
        let aceita = reqwest::Url::parse(url).ok().filter(|u| match u.scheme() {
            "https" => u.host_str().is_some_and(|h| !h.is_empty()),
            "http" => loopback(u),
            _ => false,
        });
        let Some(url) = aceita else {
            return Err(format!(
                // texto
                "{VAR_URL} precisa ser um endereço https:// (http só em 127.0.0.1 ou localhost)"
            ));
        };
        // o segredo vai só no token: credencial no endereço apareceria onde a URL aparece
        if !url.username().is_empty() || url.password().is_some() {
            return Err(format!(
                // texto
                "{VAR_URL} não pode ter usuário ou senha no endereço; o segredo vai em {VAR_TOKEN}"
            ));
        }
        if HeaderValue::from_str(&format!("Bearer {token}")).is_err() {
            // texto
            return Err(format!(
                // texto
                "{VAR_TOKEN} tem caracteres que não cabem num cabeçalho HTTP"
            ));
        }
        Ok(Some(Gatilho {
            url,
            token: token.into(),
        }))
    }

    /// O único lugar que lê o ambiente (nunca chamado nos testes).
    pub fn do_ambiente() -> Result<Option<Gatilho>, String> {
        let url = std::env::var(VAR_URL).ok();
        let token = std::env::var(VAR_TOKEN).ok();
        Gatilho::de(url.as_deref(), token.as_deref())
    }
}

/// O disparo de verdade. Erro só `"a nuvem respondeu HTTP <código>"` (com ` (<error.type>)` quando a API o manda),
/// `"a nuvem não respondeu ao disparo"` ou, se o
/// cliente HTTP nem pôde ser criado, [`SEM_CLIENTE`]: o texto do `reqwest` traz a URL, por isso não passa adiante.
pub fn real(g: Gatilho, prazo: Duration) -> Disparar {
    let mut b = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(prazo);
    if loopback(&g.url) {
        b = b.no_proxy();
    }
    com_cliente(b.build().ok(), g)
}

/// O disparo com o cliente já montado (`None`: o `build()` falhou, e cada disparo devolve [`SEM_CLIENTE`]).
pub(super) fn com_cliente(cliente: Option<reqwest::Client>, g: Gatilho) -> Disparar {
    // o `de` já conferiu que o cabeçalho é válido; sensível = fora do `Debug` do reqwest
    let auth = HeaderValue::from_str(&format!("Bearer {}", g.token)) // texto
        .ok()
        .map(|mut a| {
            a.set_sensitive(true);
            a
        });
    let url = g.url;
    Arc::new(move || {
        let pedido = match (&cliente, &auth) {
            (Some(c), Some(a)) => Ok(c
                .post(url.clone())
                .header(AUTHORIZATION, a.clone())
                .header(CONTENT_TYPE, "application/json")
                .header("anthropic-version", VERSAO_API)
                .header("anthropic-beta", BETA_API)
                .body("{}")),
            (None, _) => Err(SEM_CLIENTE),
            // não acontece: o `de` já conferiu o cabeçalho
            (_, None) => Err(NAO_RESPONDEU),
        };
        Box::pin(async move {
            let pedido = pedido.map_err(String::from)?;
            let mut r = pedido.send().await.map_err(|_| NAO_RESPONDEU.to_string())?; // texto
            if r.status().is_success() {
                return Ok(());
            }
            let codigo = r.status().as_u16();
            let mut corpo = Vec::new();
            while corpo.len() < MAX_CORPO_ERRO {
                match r.chunk().await {
                    Ok(Some(pedaco)) => corpo.extend_from_slice(&pedaco),
                    _ => break,
                }
            }
            Err(match tipo_do_erro(&corpo) {
                Some(t) => format!("a nuvem respondeu HTTP {codigo} ({t})"), // texto
                None => format!("a nuvem respondeu HTTP {codigo}"),          // texto
            })
        })
    })
}

/// O `error.type` da resposta da API (`{"error":{"type":"invalid_request_error",...}}`), só se for um nome curto
/// em minúsculas e `_`: a `message` e qualquer outro texto ficam de fora, porque podem ecoar o pedido.
fn tipo_do_erro(corpo: &[u8]) -> Option<String> {
    let v: serde_json::Value = serde_json::from_slice(corpo).ok()?;
    let t = v.get("error")?.get("type")?.as_str()?;
    let nome =
        !t.is_empty() && t.len() <= 64 && t.bytes().all(|b| b.is_ascii_lowercase() || b == b'_');
    nome.then(|| t.to_string()) // texto
}
