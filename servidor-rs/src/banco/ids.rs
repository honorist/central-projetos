//! Ids novos no formato do Node (`novoId` de server/armazem.mjs): prefixo da coleção, `_`, milissegundos em
//! base 36 e 6 dígitos hexadecimais sorteados.

use std::collections::hash_map::RandomState;
use std::hash::{BuildHasher, Hasher};
use std::sync::atomic::{AtomicU64, Ordering};

/// Prefixo de id de cada coleção (`PREFIXO` do Node).
pub const PREFIXOS: [(&str, &str); 15] = [
    ("projetos", "p"),
    ("tarefas", "t"),
    ("notas", "n"),
    ("pessoas", "u"),
    ("visoes", "v"),
    ("descartes", "d"),
    ("semanas", "s"),
    ("fixados", "f"),
    ("clientes", "c"),
    ("reports", "r"),
    ("gestaofel", "fel"),
    ("apps", "app"),
    ("cobrancas", "cob"),
    ("orientacoes", "ori"),
    ("visitas", "vis"),
];

/// Prefixo da coleção; "x" para coleção sem prefixo, como `PREFIXO[colecao] ?? "x"`.
pub fn prefixo(colecao: &str) -> &'static str {
    PREFIXOS
        .iter()
        .find(|(c, _)| *c == colecao)
        .map(|(_, p)| *p)
        .unwrap_or("x")
}

/// Id novo com o relógio do sistema (`Date.now()`).
#[cfg_attr(not(test), allow(dead_code))]
pub fn novo(colecao: &str) -> String {
    novo_em(colecao, chrono::Utc::now().timestamp_millis())
}

/// Id novo para o instante `ms` (milissegundos desde 1970).
pub fn novo_em(colecao: &str, ms: i64) -> String {
    format!(
        "{}_{}{}",
        prefixo(colecao),
        base36(ms.max(0) as u64),
        hex6()
    )
}

fn base36(mut n: u64) -> String {
    const DIGITOS: &[u8; 36] = b"0123456789abcdefghijklmnopqrstuvwxyz";
    if n == 0 {
        return "0".into();
    }
    let mut out = Vec::new();
    while n > 0 {
        out.push(DIGITOS[(n % 36) as usize]);
        n /= 36;
    }
    out.reverse();
    String::from_utf8(out).unwrap_or_default()
}

/// 3 bytes sorteados em hexadecimal (`crypto.randomBytes(3).toString("hex")`). A semente vem do
/// RandomState (chaves do sistema operacional), misturada com o relógio e um contador.
fn hex6() -> String {
    static CONTADOR: AtomicU64 = AtomicU64::new(0);
    let mut h = RandomState::new().build_hasher();
    let nanos = chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0);
    h.write_i64(nanos);
    h.write_u64(CONTADOR.fetch_add(1, Ordering::Relaxed));
    format!("{:06x}", h.finish() & 0xff_ffff)
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn id_novo_no_formato_do_node() {
        // (1765500000000).toString(36) no Node
        let id = novo_em("projetos", 1_765_500_000_000);
        assert!(id.starts_with("p_mj2546io"), "{id}");
        assert_eq!(id.len(), "p_mj2546io".len() + 6);
        assert!(id["p_mj2546io".len()..]
            .chars()
            .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase()));
        assert!(novo("gestaofel").starts_with("fel_"));
        assert!(novo("desconhecida").starts_with("x_"));
        assert_ne!(novo("notas"), novo("notas"));
        assert_eq!(base36(0), "0");
    }
}
