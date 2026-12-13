//! Memória do contêiner por coleta (porte de server/memoria.mjs): fora do Windows o servidor lê o cgroup v2 enquanto
//! cada coleta roda e grava no log o pico do programa (anon) e do cache de arquivo (file). É o que o Railway mede e
//! cobra; serve para escolher o teto do serviço e o limite de heap dos coletores. Só log: medir nunca derruba a coleta.

use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::Value;
use tokio::sync::oneshot;

use crate::log::Log;

const MB: f64 = 1_048_576.0;
const INTERVALO: Duration = Duration::from_secs(5);

/// `{ totalMb, programaMb, cacheMb }` do cgroup v2.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Medida {
    pub total_mb: f64,
    pub programa_mb: f64,
    pub cache_mb: f64,
}

fn mb(bytes: f64) -> f64 {
    crate::js::arredondar(bytes / MB)
}

/// `lerMemoriaCgroup(raiz)`; `None` sem cgroup legível.
pub fn ler_memoria_cgroup(raiz: &Path) -> Option<Medida> {
    let total: f64 = std::fs::read_to_string(raiz.join("memory.current"))
        .ok()?
        .trim()
        .parse()
        .ok()?;
    let stat = std::fs::read_to_string(raiz.join("memory.stat")).ok()?;
    let campo = |nome: &str| {
        stat.lines().find_map(|l| {
            let c: Vec<&str> = l.split_whitespace().collect();
            (c.len() == 2 && c[0] == nome).then(|| c[1].parse::<f64>().ok())?
        })
    };
    let anon = campo("anon")?;
    if !total.is_finite() {
        return None;
    }
    Some(Medida {
        total_mb: mb(total),
        programa_mb: mb(anon),
        cache_mb: mb(campo("file").unwrap_or(0.0)),
    })
}

#[derive(Default)]
struct Pico {
    pico: Option<Medida>,
    juntas: usize,
}

fn amostrar(p: &Mutex<Pico>, rodando: &(dyn Fn() -> usize + Send + Sync)) {
    let m = ler_memoria_cgroup(Path::new("/sys/fs/cgroup"));
    let mut p = p.lock().unwrap_or_else(|e| e.into_inner());
    p.juntas = p.juntas.max(rodando());
    let Some(m) = m else {
        return;
    };
    p.pico = Some(match p.pico {
        None => m,
        Some(a) => Medida {
            total_mb: a.total_mb.max(m.total_mb),
            programa_mb: a.programa_mb.max(m.programa_mb),
            cache_mb: a.cache_mb.max(m.cache_mb),
        },
    });
}

/// A medição de uma coleta: `parar` grava a linha do pico (uma vez só).
pub struct Medicao {
    parar: Option<oneshot::Sender<()>>,
    feito: Option<oneshot::Receiver<()>>,
}

impl Medicao {
    /// Para e grava a linha do pico (espera a última amostra).
    pub async fn parar(mut self) {
        if let Some(tx) = self.parar.take() {
            let _ = tx.send(());
        }
        if let Some(rx) = self.feito.take() {
            let _ = rx.await;
        }
    }
}

/// `iniciarMedicao(tarefa, { rodando })`: amostra agora e a cada 5 s até o `parar`.
pub fn iniciar_medicao(
    tarefa: String,
    rodando: Arc<dyn Fn() -> usize + Send + Sync>,
    log: Log,
) -> Medicao {
    let (tx, mut rx) = oneshot::channel();
    let (feito_tx, feito_rx) = oneshot::channel();
    let pico = Arc::new(Mutex::new(Pico::default()));
    amostrar(&pico, rodando.as_ref());
    tokio::spawn(async move {
        let mut relogio = tokio::time::interval(INTERVALO);
        relogio.tick().await;
        loop {
            tokio::select! {
                _ = &mut rx => break,
                _ = relogio.tick() => amostrar(&pico, rodando.as_ref()),
            }
        }
        amostrar(&pico, rodando.as_ref());
        let p = pico.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(m) = p.pico {
            let n = |x: f64| {
                crate::json_js::numero(&serde_json::Number::from_f64(x).unwrap_or(0.into()))
            };
            log.logar(
                "info",
                "memoria",
                &format!(
                    // texto
                    "{tarefa}: pico programa {} MB, total {} MB, cache {} MB, coletas juntas {}",
                    n(m.programa_mb),
                    n(m.total_mb),
                    n(m.cache_mb),
                    p.juntas
                ),
                Value::Null,
            );
        }
        let _ = feito_tx.send(());
    });
    Medicao {
        parar: Some(tx),
        feito: Some(feito_rx),
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn le_o_cgroup_como_o_node() {
        let t = tempfile::tempdir().unwrap();
        std::fs::write(t.path().join("memory.current"), "209715200\n").unwrap();
        std::fs::write(
            t.path().join("memory.stat"),
            "anon 104857600\nfile 52428800\nkernel 1\n",
        )
        .unwrap();
        assert_eq!(
            ler_memoria_cgroup(t.path()),
            Some(Medida {
                total_mb: 200.0,
                programa_mb: 100.0,
                cache_mb: 50.0
            })
        );
        std::fs::write(t.path().join("memory.stat"), "file 1\n").unwrap();
        assert_eq!(ler_memoria_cgroup(t.path()), None);
    }
}
