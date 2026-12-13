//! A tarefa do Outlook na nuvem (sem PC): o botão "Atualizar Outlook" chama o gatilho da tarefa agendada na nuvem,
//! que lê o Outlook e entrega o snapshot pela rota da ponte (`POST /api/ponte/snapshot/outlook?de=nuvem`). Aqui
//! fica só o estado dessa tarefa, no formato das execuções (`{ estado, inicio, fim, alertas }`):
//! - dois cliques seguidos disparam uma vez só (o segundo devolve o `rodando` que já existe);
//! - sem entrega em 3 min do clique, o `rodando` vira `erro` com "Sem resposta da nuvem em 3 min". O prazo é
//!   conferido na leitura, pelo relógio injetado, sem temporizador; depois dele o botão dispara de novo;
//! - o gatilho que falha vira `erro` com o texto dele (que nunca traz o token nem a URL);
//! - a entrega põe `ok`, mesmo atrasada ou sem disparo.
//!
//! Toda mudança de estado acontece sob um `Mutex` só, sem E/S dentro dele (o log vem depois).

pub mod gatilho;
#[cfg(test)]
mod testes;

use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

use chrono::{DateTime, SecondsFormat, Utc};
use serde_json::{json, Value};

use tokio::runtime::Handle;

use crate::coleta::Futuro;
use crate::limite::Relogio;
use crate::log::Log;

/// Chama o gatilho uma vez; o erro é o texto que vai para os alertas.
pub type Disparar = Arc<dyn Fn() -> Futuro<Result<(), String>> + Send + Sync>;

pub const PRAZO_RESPOSTA_MS: i64 = 180_000;
pub const PRAZO_DISPARO: Duration = Duration::from_secs(15);
pub const SEM_RESPOSTA: &str = "Sem resposta da nuvem em 3 min";
const ORIGEM: &str = "outlook-nuvem";

struct Tarefa {
    estado: &'static str,
    inicio: i64,
    fim: Option<i64>,
    alertas: Vec<String>,
}

#[derive(Default)]
struct Interno {
    tarefa: Option<Tarefa>,
    /// Sobe a cada disparo: o erro que chega de um disparo velho não mexe no estado do novo.
    geracao: u64,
    ultima_tentativa: Option<i64>,
    ultimo_ok: Option<i64>,
    ultimo_erro: Option<String>,
}

pub struct NuvemOutlook {
    disparar: Disparar,
    agora: Relogio,
    log: Log,
    /// O runtime de quem criou: o disparo chamado de uma thread fora dele (sem `Handle::current`) ainda sobe nele.
    runtime: Option<Handle>,
    interno: Mutex<Interno>,
}

const SEM_RUNTIME: &str = "o disparo não achou onde rodar no servidor";

/// `new Date(ms).toISOString()`.
fn iso(ms: i64) -> String {
    DateTime::<Utc>::from_timestamp_millis(ms)
        .unwrap_or_default()
        .to_rfc3339_opts(SecondsFormat::Millis, true)
}

fn valor(t: &Tarefa) -> Value {
    json!({
        "estado": t.estado,
        "inicio": iso(t.inicio),
        "fim": t.fim.map(iso),
        "alertas": t.alertas,
    })
}

impl NuvemOutlook {
    pub fn novo(disparar: Disparar, agora: Relogio, log: Log) -> Arc<NuvemOutlook> {
        Arc::new(NuvemOutlook {
            disparar,
            agora,
            log,
            runtime: Handle::try_current().ok(),
            interno: Mutex::new(Interno::default()),
        })
    }

    fn travar(&self) -> MutexGuard<'_, Interno> {
        self.interno.lock().unwrap_or_else(|p| p.into_inner())
    }

    /// O `rodando` com mais de 3 min vira `erro` com [`SEM_RESPOSTA`]. Devolve true quando venceu agora (o aviso
    /// vai ao log por quem chamou, fora da trava).
    fn vencer(e: &mut Interno, agora: i64) -> bool {
        let Some(t) = e.tarefa.as_mut() else {
            return false;
        };
        if t.estado != "rodando" || agora - t.inicio <= PRAZO_RESPOSTA_MS {
            return false;
        }
        t.estado = "erro";
        t.fim = Some(agora);
        t.alertas = vec![SEM_RESPOSTA.into()];
        e.ultimo_erro = Some(SEM_RESPOSTA.into());
        true
    }

    fn avisar_sem_resposta(&self) {
        self.log.logar("aviso", ORIGEM, SEM_RESPOSTA, Value::Null);
    }

    /// O clique no botão: com um `rodando` dentro do prazo devolve o estado sem chamar o gatilho; senão marca
    /// `rodando` e chama o gatilho em segundo plano. Devolve o estado da tarefa depois do clique.
    pub fn disparar(self: &Arc<Self>) -> Value {
        let agora = (self.agora)();
        let (venceu, geracao, v) = {
            let mut e = self.travar();
            let venceu = Self::vencer(&mut e, agora);
            if let Some(t) = e.tarefa.as_ref().filter(|t| t.estado == "rodando") {
                let v = valor(t);
                drop(e);
                if venceu {
                    self.avisar_sem_resposta();
                }
                return v;
            }
            let t = Tarefa {
                estado: "rodando",
                inicio: agora,
                fim: None,
                alertas: Vec::new(),
            };
            let v = valor(&t);
            e.tarefa = Some(t);
            e.geracao += 1;
            e.ultima_tentativa = Some(agora);
            (venceu, e.geracao, v)
        };
        if venceu {
            self.avisar_sem_resposta();
        }
        // o runtime de quem chama (a rota, a rodada) ou, de uma thread fora dele, o de quem criou; sem nenhum, o
        // disparo vira erro em vez de derrubar a thread
        let Some(rt) = Handle::try_current().ok().or_else(|| self.runtime.clone()) else {
            self.falhou(geracao, SEM_RUNTIME.into());
            return self.estado_da_tarefa().unwrap_or(v);
        };
        let eu = Arc::clone(self);
        let chamada = (self.disparar)();
        rt.spawn(async move {
            if let Err(msg) = chamada.await {
                eu.falhou(geracao, msg);
            }
        });
        v
    }

    /// O gatilho recusou ou não respondeu: `erro` com o texto, se o disparo ainda é o que está rodando.
    fn falhou(&self, geracao: u64, msg: String) {
        let agora = (self.agora)();
        let mudou = {
            let mut e = self.travar();
            let atual = e.geracao == geracao;
            match e.tarefa.as_mut() {
                Some(t) if atual && t.estado == "rodando" => {
                    t.estado = "erro";
                    t.fim = Some(agora);
                    t.alertas = vec![msg.clone()];
                    e.ultimo_erro = Some(msg.clone());
                    true
                }
                _ => false,
            }
        };
        if mudou {
            self.log.logar(
                "aviso",
                ORIGEM,
                &format!("o disparo da tarefa do Outlook falhou: {msg}"), // texto
                Value::Null,
            );
        }
    }

    /// A entrega chegou pela ponte (mesmo atrasada ou sem disparo): `ok`, fim agora, sem alertas; o início é o do
    /// disparo em andamento, ou agora quando não há um.
    pub fn recebido(&self) {
        let agora = (self.agora)();
        let mut e = self.travar();
        let inicio = e
            .tarefa
            .as_ref()
            .filter(|t| t.estado == "rodando")
            .map_or(agora, |t| t.inicio);
        e.tarefa = Some(Tarefa {
            estado: "ok",
            inicio,
            fim: Some(agora),
            alertas: Vec::new(),
        });
        e.ultimo_ok = Some(agora);
        e.ultimo_erro = None;
    }

    /// A parada pedida na tela: o `rodando` vira `interrompido` (a tarefa na nuvem não é cancelada). true quando
    /// havia algo rodando.
    pub fn interromper(&self) -> bool {
        let agora = (self.agora)();
        let (venceu, parou) = {
            let mut e = self.travar();
            let venceu = Self::vencer(&mut e, agora);
            let parou = match e.tarefa.as_mut() {
                Some(t) if t.estado == "rodando" => {
                    t.estado = "interrompido";
                    t.fim = Some(agora);
                    true
                }
                _ => false,
            };
            (venceu, parou)
        };
        if venceu {
            self.avisar_sem_resposta();
        }
        parou
    }

    /// Só confere o prazo de 3 min (o `rodando` vencido vira `erro`), para quem lê `ultimo_erro` sem o estado.
    pub fn conferir_prazo(&self) {
        let venceu = Self::vencer(&mut self.travar(), (self.agora)());
        if venceu {
            self.avisar_sem_resposta();
        }
    }

    /// O estado da tarefa para a tela (`None` antes do primeiro clique ou entrega), com o prazo já conferido.
    pub fn estado_da_tarefa(&self) -> Option<Value> {
        let agora = (self.agora)();
        let (venceu, v) = {
            let mut e = self.travar();
            let venceu = Self::vencer(&mut e, agora);
            (venceu, e.tarefa.as_ref().map(valor))
        };
        if venceu {
            self.avisar_sem_resposta();
        }
        v
    }

    pub fn ultima_tentativa(&self) -> Option<String> {
        self.travar().ultima_tentativa.map(iso)
    }

    pub fn ultimo_ok(&self) -> Option<String> {
        self.travar().ultimo_ok.map(iso)
    }

    pub fn ultimo_erro(&self) -> Option<String> {
        self.travar().ultimo_erro.clone()
    }
}
