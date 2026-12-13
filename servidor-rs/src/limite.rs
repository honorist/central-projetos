//! Limite de pedidos por origem (IP) e no total, em janela deslizante (`criarLimite` de server/orientacoes.mjs).
//! Guardado em memória: some no reinício, o que basta contra abuso casual (o formulário só grava um pedido para
//! o usuário conferir).

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Instant;

/// Um relógio em milissegundos (o `Date.now` do Node), trocável nos testes.
pub type Relogio = Arc<dyn Fn() -> i64 + Send + Sync>;

pub struct Limite {
    por_origem: usize,
    total: usize,
    janela_ms: i64,
    agora: Relogio,
    estado: Mutex<Estado>,
}

#[derive(Default)]
struct Estado {
    vezes: HashMap<String, Vec<i64>>,
    todas: Vec<i64>,
}

impl Limite {
    /// Os números do Node: 5 por origem e 60 no total por hora.
    pub fn padrao() -> Limite {
        let inicio = Instant::now();
        Limite::novo(
            5,
            60,
            3_600_000,
            Arc::new(move || inicio.elapsed().as_millis() as i64),
        )
    }

    pub fn novo(por_origem: usize, total: usize, janela_ms: i64, agora: Relogio) -> Limite {
        Limite {
            por_origem,
            total,
            janela_ms,
            agora,
            estado: Mutex::new(Estado::default()),
        }
    }

    /// true = pode; false = passou do limite. Só conta quando pode.
    pub fn tentar(&self, origem: &str) -> bool {
        let t = (self.agora)();
        let janela = self.janela_ms;
        let mut e = self.estado.lock().unwrap_or_else(|p| p.into_inner());
        e.todas.retain(|x| t - x < janela);
        let mut da_origem: Vec<i64> = e
            .vezes
            .get(origem)
            .map(|v| v.iter().copied().filter(|x| t - x < janela).collect())
            .unwrap_or_default();
        if da_origem.len() >= self.por_origem || e.todas.len() >= self.total {
            // Recusado sem histórico na janela: não guarda entrada (senão o mapa cresce sem limite).
            if da_origem.is_empty() {
                e.vezes.remove(origem);
            } else {
                e.vezes.insert(origem.to_string(), da_origem);
            }
            return false;
        }
        da_origem.push(t);
        e.todas.push(t);
        e.vezes.insert(origem.to_string(), da_origem);
        if e.vezes.len() > 5000 {
            e.vezes.retain(|_, v| v.iter().any(|x| t - x < janela));
        }
        true
    }
}

#[cfg(test)]
mod testes {
    use super::*;
    use std::sync::atomic::{AtomicI64, Ordering};

    fn com_relogio(por_origem: usize, total: usize) -> (Limite, Arc<AtomicI64>) {
        let t = Arc::new(AtomicI64::new(0));
        let t2 = t.clone();
        (
            Limite::novo(
                por_origem,
                total,
                1000,
                Arc::new(move || t2.load(Ordering::SeqCst)),
            ),
            t,
        )
    }

    #[test]
    fn por_origem_e_janela_deslizante() {
        let (l, t) = com_relogio(2, 60);
        assert!(l.tentar("a"));
        t.store(500, Ordering::SeqCst);
        assert!(l.tentar("a"));
        assert!(!l.tentar("a"));
        assert!(l.tentar("b"), "outra origem tem a própria conta");
        // o primeiro sai da janela em 1000; o segundo só em 1500
        t.store(1000, Ordering::SeqCst);
        assert!(l.tentar("a"));
        assert!(!l.tentar("a"));
        t.store(2500, Ordering::SeqCst);
        assert!(l.tentar("a"));
    }

    #[test]
    fn total_vale_para_todas_as_origens() {
        let (l, _) = com_relogio(5, 3);
        assert!(l.tentar("a"));
        assert!(l.tentar("b"));
        assert!(l.tentar("c"));
        assert!(!l.tentar("d"));
    }

    #[test]
    fn recusado_nao_conta() {
        let (l, t) = com_relogio(1, 60);
        assert!(l.tentar("a"));
        for _ in 0..5 {
            assert!(!l.tentar("a"));
        }
        t.store(1000, Ordering::SeqCst);
        assert!(l.tentar("a"));
    }

    #[test]
    fn recusado_de_origem_nova_nao_cresce_o_mapa() {
        let (l, _) = com_relogio(5, 3);
        assert!(l.tentar("a"));
        assert!(l.tentar("b"));
        assert!(l.tentar("c"));
        let antes = l.estado.lock().unwrap().vezes.len();
        for i in 0..200 {
            assert!(!l.tentar(&format!("novo-{i}")));
        }
        let depois = l.estado.lock().unwrap().vezes.len();
        assert_eq!(
            antes, depois,
            "pedido recusado sem histórico não guarda entrada"
        );
    }
}
