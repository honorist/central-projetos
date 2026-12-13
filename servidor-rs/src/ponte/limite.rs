//! Tentativas erradas da chave da ponte por endereço (`criarLimite` de server/rotas/ponte.mjs): passou de 10 em
//! 15 min, 429 até a janela acabar. A chave certa passa mesmo com o endereço bloqueado (a rota confere a chave
//! antes): quem erra muito não tranca o PC de verdade atrás do mesmo proxy. A chave tem 32 bytes aleatórios; o
//! limite é para o log e o processador, não contra adivinhação. Fica em memória, como no Node.

use std::collections::HashMap;
use std::sync::Mutex;

use crate::limite::Relogio;

pub const TENTATIVAS: u32 = 10;
pub const JANELA_MS: i64 = 15 * 60_000;
/// Passou disto, os endereços com a janela vencida saem (o mapa não cresce sem fim).
const MAX_ENDERECOS: usize = 5000;

/// Erros de um endereço: quantos e desde quando.
#[derive(Clone, Copy)]
struct Erros {
    n: u32,
    desde: i64,
}

pub struct LimitePonte {
    agora: Relogio,
    erros: Mutex<HashMap<String, Erros>>,
}

impl LimitePonte {
    pub fn novo(agora: Relogio) -> LimitePonte {
        LimitePonte {
            agora,
            erros: Mutex::new(HashMap::new()),
        }
    }

    fn vivo(&self, r: Option<&Erros>, t: i64) -> bool {
        r.is_some_and(|r| t - r.desde < JANELA_MS)
    }

    /// O endereço já errou 10 vezes nesta janela?
    pub fn bloqueado(&self, end: &str) -> bool {
        let t = (self.agora)();
        let erros = self.erros.lock().unwrap_or_else(|e| e.into_inner());
        let r = erros.get(end);
        self.vivo(r, t) && r.is_some_and(|r| r.n >= TENTATIVAS)
    }

    /// Mais um erro do endereço (a janela começa no primeiro).
    pub fn errou(&self, end: &str) {
        let t = (self.agora)();
        let mut erros = self.erros.lock().unwrap_or_else(|e| e.into_inner());
        if self.vivo(erros.get(end), t) {
            if let Some(r) = erros.get_mut(end) {
                r.n += 1;
            }
        } else {
            erros.insert(String::from(end), Erros { n: 1, desde: t });
        }
        if erros.len() > MAX_ENDERECOS {
            erros.retain(|_, r| t - r.desde < JANELA_MS);
        }
    }
}

#[cfg(test)]
mod testes {
    use super::*;
    use std::sync::atomic::{AtomicI64, Ordering};
    use std::sync::Arc;

    #[test]
    fn dez_erros_bloqueiam_ate_a_janela_acabar() {
        let t = Arc::new(AtomicI64::new(1_000));
        let r = t.clone();
        let l = LimitePonte::novo(Arc::new(move || r.load(Ordering::SeqCst)));
        for _ in 0..9 {
            l.errou("10.0.0.1");
        }
        assert!(!l.bloqueado("10.0.0.1"));
        l.errou("10.0.0.1");
        assert!(l.bloqueado("10.0.0.1"));
        assert!(!l.bloqueado("10.0.0.2"));
        t.fetch_add(JANELA_MS, Ordering::SeqCst);
        assert!(!l.bloqueado("10.0.0.1"));
        // a janela nova começa do zero
        l.errou("10.0.0.1");
        assert!(!l.bloqueado("10.0.0.1"));
    }
}
