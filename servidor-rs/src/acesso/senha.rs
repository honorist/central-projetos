//! Senhas com scrypt, iguais a `hashSenha` e `conferirSenha` de server/acesso.mjs: N=16384, r=8, p=1,
//! 64 bytes, sal de 16 bytes, os dois em base64 padrão.

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use rand::RngCore;
use serde_json::Value;

use super::{base64_tolerante, iguais_em_tempo_constante};

/// Sal e hash em base64 padrão, como ficam no usuarios.json do Node.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Hash {
    pub sal: String,
    pub hash: String,
}

impl Hash {
    /// O par `{sal, hash}` guardado no documento do usuário (None se faltar algum dos dois).
    pub fn do_doc(doc: &Value) -> Option<Hash> {
        Some(Hash {
            sal: doc.get("sal")?.as_str()?.to_string(),   // texto
            hash: doc.get("hash")?.as_str()?.to_string(), // texto
        })
    }
}

/// scrypt com os parâmetros do Node (`crypto.scryptSync` padrão: N=16384, r=8, p=1).
fn derivar(senha: &[u8], sal: &[u8], tamanho: usize) -> Option<Vec<u8>> {
    // o `len` dos parâmetros só vale para o formato PHC; o tamanho da saída é o do buffer
    let params = scrypt::Params::new(14, 8, 1, 64).ok()?;
    let mut saida = vec![0u8; tamanho];
    scrypt::scrypt(senha, sal, &params, &mut saida).ok()?;
    Some(saida)
}

/// Sal novo de 16 bytes e hash de 64 bytes.
pub fn hash(senha: &str) -> Hash {
    let mut sal = [0u8; 16];
    rand::thread_rng().fill_bytes(&mut sal);
    let h = derivar(senha.as_bytes(), &sal, 64).expect("scrypt com parâmetros fixos sempre roda");
    Hash {
        sal: STANDARD.encode(sal),
        hash: STANDARD.encode(h),
    }
}

/// A senha confere com o par guardado? Deriva com o tamanho do hash guardado e compara em tempo constante.
pub fn conferir(senha: &str, h: &Hash) -> bool {
    let esperado = base64_tolerante(&h.hash);
    if esperado.is_empty() {
        return false;
    }
    let sal = base64_tolerante(&h.sal);
    match derivar(senha.as_bytes(), &sal, esperado.len()) {
        Some(obtido) => iguais_em_tempo_constante(&obtido, &esperado),
        None => false,
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    // gerado pelo Node: crypto.scryptSync("senha-de-teste-123", <sal 00112233...eeff>, 64)
    const SAL_NODE: &str = "ABEiM0RVZneImaq7zN3u/w==";
    const HASH_NODE: &str =
        "IWmS8LkAmzr3oa6ELwsWfEXkyHbom56+oKrmHWLGkKQt6hbfiLpNgBz2QcgOM+3qy31l3x5zkWLLMHxlNukF/w==";

    #[test]
    fn hash_do_node_confere() {
        let h = Hash {
            sal: SAL_NODE.into(),
            hash: HASH_NODE.into(),
        };
        assert!(conferir("senha-de-teste-123", &h));
        assert!(!conferir("senha-de-teste-124", &h));
        assert!(!conferir("", &h));
    }

    #[test]
    fn hash_novo_tem_sal_de_16_bytes_e_confere() {
        let h = hash("outra-senha-de-teste");
        assert_eq!(base64_tolerante(&h.sal).len(), 16);
        assert_eq!(base64_tolerante(&h.hash).len(), 64);
        assert!(conferir("outra-senha-de-teste", &h));
        assert!(!conferir("outra-senha-de-teste!", &h));
        assert_ne!(hash("outra-senha-de-teste").sal, h.sal);
    }
}
