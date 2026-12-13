//! De onde a Central aceita pedidos (porta de server/origem.mjs).
//! No PC: só 127.0.0.1, e o Host e o Origin têm de ser locais (contra DNS rebinding e sites de fora).
//! No servidor: CENTRAL_HOST=0.0.0.0 e CENTRAL_HOSTS com o domínio público, aceito no Host e no Origin.
//! Escutando fora do loopback, o Origin só vale do domínio público (um "localhost" no Origin não vem de quem
//! usa o servidor).

use std::collections::HashSet;

use axum::extract::{Request, State};
use axum::http::{header, StatusCode};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use std::sync::Arc;

use crate::erro::Erro;

const LOCAIS: [&str; 3] = ["127.0.0.1", "localhost", "[::1]"];

#[derive(Debug, Clone, Default)]
pub struct Hosts {
    /// Nomes aceitos no Host: os locais e os de CENTRAL_HOSTS.
    pub aceitos: HashSet<String>,
    /// Nomes aceitos no Origin: no loopback os mesmos do Host; fora dele, só os de CENTRAL_HOSTS.
    pub origens: HashSet<String>,
    /// Entradas de CENTRAL_HOSTS que não viraram nome de host (um aviso só, na subida).
    pub invalidos: Vec<String>,
}

/// Tira ponto final e passa a minúsculas (o Host "exemplo.app." é o mesmo nome).
fn normalizar_nome(h: &str) -> String {
    let m = h.to_lowercase();
    m.strip_suffix('.').unwrap_or(&m).to_string()
}

/// `^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$`
fn nome_valido(nome: &str) -> bool {
    !nome.is_empty()
        && nome.split('.').all(|r| {
            let b = r.as_bytes();
            let ok = |c: &u8| c.is_ascii_lowercase() || c.is_ascii_digit();
            (1..=63).contains(&b.len())
                && b.first().is_some_and(ok)
                && b.last().is_some_and(ok)
                && b.iter().all(|c| ok(c) || *c == b'-')
        })
}

/// Tira o esquema (`https://`), se houver.
fn sem_esquema(s: &str) -> &str {
    if let Some(i) = s.find("://") {
        let esq = &s[..i];
        let mut cs = esq.chars();
        if cs.next().is_some_and(|c| c.is_ascii_alphabetic())
            && cs.all(|c| c.is_ascii_alphanumeric() || "+.-".contains(c))
        {
            return &s[i + 3..];
        }
    }
    s
}

/// Tira `:porta` do fim (só dígitos, como `/:\d*$/`).
fn sem_porta(s: &str) -> &str {
    match s.rfind(':') {
        Some(i) if s[i + 1..].bytes().all(|c| c.is_ascii_digit()) => &s[..i],
        _ => s,
    }
}

impl Hosts {
    /// De CENTRAL_HOSTS e CENTRAL_HOST do processo.
    pub fn do_ambiente() -> Hosts {
        let hosts = std::env::var("CENTRAL_HOSTS").unwrap_or_default();
        Hosts::ler(&hosts, &endereco_de_escuta())
    }

    /// `hosts`: o texto de CENTRAL_HOSTS; `escuta`: o endereço em que o servidor escuta.
    pub fn ler(hosts: &str, escuta: &str) -> Hosts {
        let mut extras = HashSet::new();
        let mut invalidos = Vec::new();
        for bruto in hosts.split(',').map(str::trim).filter(|h| !h.is_empty()) {
            let sem = sem_esquema(bruto);
            let sem = sem.split(['/', '?', '#']).next().unwrap_or("");
            let nome = normalizar_nome(sem_porta(sem));
            if nome_valido(&nome) {
                extras.insert(nome);
            } else {
                invalidos.push(bruto.to_string());
            }
        }
        let mut aceitos: HashSet<String> = LOCAIS.iter().map(|s| s.to_string()).collect();
        aceitos.extend(extras.iter().cloned());
        let origens = if eh_loopback(escuta) {
            aceitos.clone()
        } else {
            extras
        };
        Hosts {
            aceitos,
            origens,
            invalidos,
        }
    }
}

/// Endereço em que o servidor escuta: CENTRAL_HOST ou 127.0.0.1.
pub fn endereco_de_escuta() -> String {
    match std::env::var("CENTRAL_HOST") {
        Ok(h) if !h.trim().is_empty() => h.trim().to_string(),
        _ => "127.0.0.1".into(),
    }
}

/// Endereço de loopback (só aí faz sentido a segunda escuta em ::1).
pub fn eh_loopback(host: &str) -> bool {
    ["127.0.0.1", "localhost", "::1"].contains(&host)
}

/// Nome do host de um Host ou de uma autoridade de URL: sem usuário e sem porta, em minúsculas (IPv6 com
/// colchetes). None quando não dá um host (o `new URL` do Node lançaria).
fn nome_da_autoridade(autoridade: &str) -> Option<String> {
    let host = autoridade.rsplit('@').next().unwrap_or("");
    let host = if host.starts_with('[') {
        let fim = host.find(']')?;
        if !host[fim + 1..].is_empty() && !host[fim + 1..].starts_with(':') {
            return None;
        }
        &host[..=fim]
    } else {
        sem_porta(host)
    };
    if host.is_empty() || host.contains([' ', '\t', '<', '>', '^', '|', '%']) {
        return None;
    }
    Some(host.to_lowercase())
}

/// Hostname do Origin (`new URL(origin).hostname`); None quando não é uma URL com host ("null", "file://").
fn host_do_origin(origin: &str) -> Option<String> {
    let resto = sem_esquema(origin);
    if std::ptr::eq(resto, origin) {
        return None;
    }
    let autoridade = resto.split(['/', '?', '#']).next().unwrap_or("");
    nome_da_autoridade(autoridade)
}

/// Host (do pedido) entre os aceitos, e o Origin (quando vier e não for vazio) entre as origens aceitas.
/// Um Host que nem é nome de host não passa (o portão responde 400 antes, em [`guarda`]).
pub fn permitida(host: &str, origin: Option<&str>, hosts: &Hosts) -> bool {
    let Some(nome) = nome_da_autoridade(host) else {
        return false;
    };
    if !hosts.aceitos.contains(&normalizar_nome(&nome)) {
        return false;
    }
    match origin {
        None | Some("") => true,
        Some(o) => host_do_origin(o).is_some_and(|n| hosts.origens.contains(&normalizar_nome(&n))),
    }
}

/// Primeira guarda do pedido, antes de qualquer rota (a ordem do `tratar` do Node): Host sem nome válido
/// responde 400 "Endereço inválido"; Host ou Origin de fora respondem 403 "Origem não permitida".
pub async fn guarda(State(hosts): State<Arc<Hosts>>, req: Request, next: Next) -> Response {
    let host = match req.uri().authority() {
        Some(a) => a.as_str().to_string(),
        None => match req.headers().get(header::HOST) {
            // sem Host o Node usa "localhost"
            None => "localhost".to_string(),
            Some(v) => v.to_str().unwrap_or("").to_string(),
        },
    };
    if nome_da_autoridade(&host).is_none() {
        return Erro::novo(StatusCode::BAD_REQUEST, "Endereço inválido").into_response();
    }
    let origin = req
        .headers()
        .get(header::ORIGIN)
        .map(|v| v.to_str().unwrap_or("null"));
    if !permitida(&host, origin, &hosts) {
        return Erro::novo(StatusCode::FORBIDDEN, "Origem não permitida").into_response();
    }
    next.run(req).await
}

#[cfg(test)]
mod testes {
    use super::*;

    fn lista(c: &HashSet<String>) -> Vec<String> {
        let mut v: Vec<String> = c.iter().cloned().collect();
        v.sort();
        v
    }

    #[test]
    fn ler_hosts_normaliza() {
        let h = Hosts::ler(
            " HTTPS://Exemplo.App:8443/caminho?x=1 , outro.teste. ,sem-esquema.test:80, a_b.test, ,http://, -x.test, 1.2.3.4",
            "127.0.0.1",
        );
        for esperado in ["exemplo.app", "outro.teste", "sem-esquema.test", "1.2.3.4"] {
            assert!(
                h.aceitos.contains(esperado),
                "{esperado} em {:?}",
                h.aceitos
            );
        }
        for local in ["127.0.0.1", "localhost", "[::1]"] {
            assert!(h.aceitos.contains(local));
        }
        assert_eq!(h.invalidos, vec!["a_b.test", "http://", "-x.test"]);
        assert!(!h.aceitos.contains("a_b.test"));
    }

    #[test]
    fn origens_no_loopback_sao_os_hosts_e_fora_dele_so_os_extras() {
        let no_pc = Hosts::ler("exemplo.app", "127.0.0.1");
        assert_eq!(no_pc.origens, no_pc.aceitos);
        let fora = Hosts::ler("exemplo.app", "0.0.0.0");
        assert_eq!(lista(&fora.origens), vec!["exemplo.app"]);
        assert!(fora.aceitos.contains("localhost"));
        let vazio = Hosts::ler("", "0.0.0.0");
        assert!(vazio.origens.is_empty());
    }

    #[test]
    fn loopback_como_no_node() {
        for h in ["127.0.0.1", "localhost", "::1"] {
            assert!(eh_loopback(h), "{h}");
        }
        for h in ["0.0.0.0", "[::1]", "::", "exemplo.app", ""] {
            assert!(!eh_loopback(h), "{h}");
        }
    }

    #[test]
    fn permitida_confere_host_e_origin() {
        let h = Hosts::ler("Exemplo.App", "127.0.0.1");
        assert!(permitida("127.0.0.1:4310", None, &h));
        assert!(permitida("localhost", None, &h));
        assert!(permitida("[::1]:4310", None, &h));
        assert!(permitida("EXEMPLO.app.:443", None, &h));
        assert!(!permitida("evil.test", None, &h));
        assert!(permitida("localhost:1", Some("http://localhost:5173"), &h));
        assert!(permitida("localhost:1", Some(""), &h));
        assert!(!permitida("localhost:1", Some("https://evil.test"), &h));
        assert!(!permitida("localhost:1", Some("null"), &h));
        assert!(!permitida("localhost:1", Some("file://"), &h));
        let fora = Hosts::ler("exemplo.app", "0.0.0.0");
        assert!(permitida("exemplo.app", Some("https://exemplo.app"), &fora));
        assert!(!permitida(
            "exemplo.app",
            Some("http://localhost:3000"),
            &fora
        ));
        assert!(!permitida("exemplo.app", Some("http://127.0.0.1"), &fora));
    }
}
