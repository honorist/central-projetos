//! A campainha da ponte (o `tocarCampainha` padrão de server/ponte.mjs): `POST <ntfy>/<tópico>` com o corpo
//! "pedido" e nada mais, sem seguir redirecionamento, em até 10 s. É a única saída de rede do servidor; o endereço
//! vem de `ponte.ntfy` da configuração (padrão `https://ntfy.sh`, http só no próprio PC, para os testes) e o
//! proxy do ambiente (`HTTP_PROXY`, `HTTPS_PROXY`, `NO_PROXY`) vale, como no Node com `NODE_USE_ENV_PROXY`.

use std::sync::{Arc, OnceLock};
use std::time::Duration;

use super::Tocar;

const PRAZO: Duration = Duration::from_secs(10);
pub const NTFY_PADRAO: &str = "https://ntfy.sh";

fn cliente() -> Result<&'static reqwest::Client, String> {
    static C: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();
    C.get_or_init(|| {
        reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(PRAZO)
            .build()
            .map_err(|e| e.to_string()) // texto
    })
    .as_ref()
    .map_err(Clone::clone)
}

/// A campainha de verdade: erro com o status HTTP quando o serviço não responde 2xx.
pub fn real() -> Tocar {
    Arc::new(|url: String| {
        Box::pin(async move {
            let r = cliente()?
                .post(url)
                .body("pedido")
                .send()
                .await
                .map_err(|e| e.to_string())?; // texto
            if r.status().is_success() {
                Ok(())
            } else {
                Err(format!("HTTP {}", r.status().as_u16())) // texto
            }
        })
    })
}

/// `ponte.ntfy` da configuração como o `lerConfig` do Node confere: objeto `ponte` (ou nada), `ntfy` https (ou
/// http em 127.0.0.1, localhost ou [::1]); sem as barras do fim. Configuração ausente ou ilegível é erro (a subida
/// para, como no Node).
pub fn ntfy_da_config() -> Result<String, String> {
    // sem a configuração o Node nem sobe; aqui a nuvem também para, com a mesma mensagem
    let cfg = crate::config_central::obter()?;
    let arq = std::env::var("CENTRAL_CONFIG").unwrap_or_else(|_| "config/central.json".into());
    let ponte = cfg.get("ponte");
    if ponte.is_some_and(|p| !p.is_object()) {
        return Err(format!("{arq}: o campo ponte precisa ser um objeto")); // texto
    }
    let ntfy = match ponte.and_then(|p| p.get("ntfy")) {
        None | Some(serde_json::Value::Null) => NTFY_PADRAO,
        Some(v) => v.as_str().unwrap_or(""),
    };
    if !endereco_aceito(ntfy) {
        return Err(format!(
            // texto
            "{arq}: o campo ponte.ntfy precisa ser um endereço https://"
        ));
    }
    Ok(ntfy.trim_end_matches('/').into())
}

/// https com algum host, ou http só no próprio PC, pelo analisador WHATWG (o mesmo do `new URL` do Node: a barra invertida vale
/// `/`, o IPv4 curto é normalizado, o esquema e o host perdem a caixa).
fn endereco_aceito(url: &str) -> bool {
    let Ok(u) = reqwest::Url::parse(url) else {
        return false;
    };
    let host = u.host_str().unwrap_or("");
    match u.scheme() {
        "https" => !host.is_empty(),
        "http" => matches!(host, "127.0.0.1" | "localhost" | "[::1]"),
        _ => false,
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn so_https_ou_http_no_proprio_pc() {
        assert!(endereco_aceito("https://ntfy.sh"));
        assert!(endereco_aceito("HTTPS://exemplo.invalid/"));
        assert!(endereco_aceito("http://127.0.0.1:4321"));
        assert!(endereco_aceito("http://localhost/x"));
        assert!(endereco_aceito("http://[::1]:80"));
        assert!(!endereco_aceito("http://exemplo.invalid"));
        assert!(!endereco_aceito("ftp://exemplo.invalid"));
        assert!(!endereco_aceito("ntfy.sh"));
        assert!(!endereco_aceito("https://"));
        // o `\\` é `/` no WHATWG (Node e reqwest): o host é o de fora, não o do `@`
        assert!(!endereco_aceito("http://exemplo.invalid\\@127.0.0.1"));
        assert!(!endereco_aceito("http://usuario@exemplo.invalid"));
        // o `new URL` normaliza o IPv4 curto
        assert!(endereco_aceito("http://127.1:8080"));
    }
}
