//! Sugestão de resposta para um e-mail (server/resposta.mjs e a rota de server/rotas/integracoes.mjs):
//!
//!   POST /api/resposta/<id>   lê o e-mail no Outlook e pede a sugestão à IA em segundo plano (202 com o estado)
//!   outro método              o estado da sugestão do e-mail (200), `{ estado: "parado" }` se nunca pedida
//!
//! A leitura do e-mail (só leitura: nada é enviado nem vira rascunho) e a pergunta à IA ficam com o código de
//! server/, pelo ajudante `ia` (ações `resposta-ler` e `resposta-sugerir`). O estado fica só em memória, como no
//! Node: `{ estado, inicio, texto, erro }`, com as trocas mexendo nas chaves no lugar (o `Object.assign`).
//!
//! O que o Node não tem: o mapa guarda no máximo [`MAX_SUGESTOES`] e-mails (sai primeiro a sugestão terminada
//! mais antiga), para não crescer sem fim. O segundo plano termina sempre: a leitura tem [`PRAZO_LER_EMAIL`] e a
//! IA, [`PRAZO_RESUMO`] (os ajudantes são mortos no prazo).

use std::collections::HashMap;
use std::sync::{MutexGuard, PoisonError};

use axum::extract::{Request, State};
use axum::http::{Method, StatusCode};
use axum::response::Response;
use axum::routing::any;
use axum::Router;
use serde_json::{json, Value};

use crate::acesso::Usuario;
use crate::app::Estado;
use crate::banco::iso;
use crate::erro::json as responder;
use crate::ia::{PRAZO_LER_EMAIL, PRAZO_RESUMO};
use crate::rotas::colecoes::pedacos_do_caminho;

/// Quantos e-mails o mapa das sugestões guarda.
pub const MAX_SUGESTOES: usize = 200;

pub fn rotas() -> Router<Estado> {
    let mut r = Router::new();
    for caminho in [
        "/api/resposta/{id}",
        "/api/resposta/{id}/",
        "/api/resposta/{id}/{*resto}",
    ] {
        r = r.route(caminho, any(atender));
    }
    r
}

/// O `sugestoes` do Node (id -> estado), com a vez de cada pedido: a tarefa de um pedido antigo, cuja entrada já
/// saiu do mapa ou foi recomeçada, não mexe na do novo.
#[derive(Default)]
pub struct Sugestoes {
    mapa: HashMap<String, Sugestao>,
    proxima: u64,
}

struct Sugestao {
    vez: u64,
    estado: Value,
}

fn rodando(v: &Value) -> bool {
    v.get("estado").and_then(Value::as_str) == Some("rodando")
}

/// O `Object.assign(s, campos)`: chave que já existe fica no lugar, a nova vai para o fim.
fn atribuir(s: &mut Value, campos: &[(&str, Value)]) {
    if let Value::Object(m) = s {
        for (k, v) in campos {
            m.insert((*k).into(), v.clone());
        }
    }
}

impl Sugestoes {
    /// Quantos e-mails estão no mapa.
    #[cfg(test)]
    pub fn quantas(&self) -> usize {
        self.mapa.len()
    }

    /// O `estadoSugestao(id)`.
    fn estado(&self, id: &str) -> Value {
        self.mapa
            .get(id)
            .map_or_else(|| json!({ "estado": "parado" }), |s| s.estado.clone())
    }

    /// O começo do `sugerir`: `Err` com o estado se a sugestão do e-mail já está rodando; senão guarda `novo` e
    /// devolve a vez do pedido.
    fn comecar(&mut self, id: &str, novo: Value) -> Result<u64, Value> {
        if let Some(s) = self.mapa.get(id).filter(|s| rodando(&s.estado)) {
            return Err(s.estado.clone());
        }
        self.mapa.remove(id);
        self.abrir_espaco();
        self.proxima += 1;
        let vez = self.proxima;
        self.mapa.insert(id.into(), Sugestao { vez, estado: novo });
        Ok(vez)
    }

    /// Aplica `campos` na sugestão do pedido `vez` (se ela ainda está no mapa).
    fn trocar(&mut self, id: &str, vez: u64, campos: &[(&str, Value)]) {
        if let Some(s) = self.mapa.get_mut(id).filter(|s| s.vez == vez) {
            atribuir(&mut s.estado, campos);
        }
    }

    /// Tira as mais antigas até caber mais uma: primeiro as que já terminaram; só se todas estão rodando, a
    /// mais antiga delas (a tarefa dela segue até o prazo, sem mexer em nada).
    fn abrir_espaco(&mut self) {
        while self.mapa.len() >= MAX_SUGESTOES {
            let saida = self
                .mapa
                .iter()
                .min_by_key(|(_, s)| (rodando(&s.estado), s.vez))
                .map(|(id, _)| id.clone());
            match saida {
                Some(id) => self.mapa.remove(&id),
                None => break,
            };
        }
    }
}

async fn atender(State(estado): State<Estado>, _eu: Usuario, req: Request) -> Response {
    let id = pedacos_do_caminho(req.uri().path())
        .and_then(|p| p.get(3).cloned())
        .unwrap_or_default();
    if req.method() == Method::POST {
        return responder(StatusCode::ACCEPTED, &sugerir(&estado, id).await);
    }
    let atual = travar(&estado).estado(&id);
    responder(StatusCode::OK, &atual)
}

fn travar(estado: &Estado) -> MutexGuard<'_, Sugestoes> {
    estado
        .ia
        .sugestoes
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
}

/// O `sugerir(id)` do Node. A leitura do e-mail e a pergunta à IA correm numa tarefa própria: quem desiste do
/// pedido não deixa a sugestão presa em "rodando". O POST espera só a leitura, como o `await outlook(...)`.
async fn sugerir(estado: &Estado, id: String) -> Value {
    let novo = json!({
        "estado": "rodando",
        "inicio": iso(estado.banco.relogio().agora()),
        "texto": "",
        "erro": null,
    });
    let vez = match travar(estado).comecar(&id, novo.clone()) {
        Ok(vez) => vez,
        Err(atual) => return atual,
    };
    let (tx, rx) = tokio::sync::oneshot::channel();
    let estado = estado.clone();
    let mut local = novo.clone();
    tokio::spawn(async move {
        let ler = json!({ "acao": "resposta-ler", "dados": estado.dados, "id": id });
        let email = match estado.ia.sem_uso("ia", &ler, PRAZO_LER_EMAIL).await {
            Ok(email) => email,
            Err(f) => {
                let campos = [("estado", json!("erro")), ("erro", json!(f.mensagem))];
                travar(&estado).trocar(&id, vez, &campos);
                atribuir(&mut local, &campos);
                let _ = tx.send(local);
                return;
            }
        };
        let _ = tx.send(local.clone());
        let pedido = json!({ "acao": "resposta-sugerir", "dados": estado.dados, "email": email });
        let campos = match estado.ia.perguntar("ia", &pedido, PRAZO_RESUMO).await {
            Ok(r) => [
                ("estado", json!("ok")),
                ("texto", r.get("texto").cloned().unwrap_or(Value::Null)),
            ],
            Err(f) => [("estado", json!("erro")), ("erro", json!(f.mensagem))],
        };
        travar(&estado).trocar(&id, vez, &campos);
    });
    rx.await.unwrap_or(novo)
}

#[cfg(test)]
mod testes {
    use super::*;

    fn estado_de(e: &str) -> Value {
        json!({ "estado": e, "inicio": "2026-12-12T10:00:00.000Z", "texto": "", "erro": null })
    }

    #[test]
    fn rodando_devolve_o_mesmo_e_terminado_recomeca() {
        let mut s = Sugestoes::default();
        let vez = s.comecar("a", estado_de("rodando")).unwrap();
        assert_eq!(
            s.comecar("a", estado_de("rodando")),
            Err(estado_de("rodando"))
        );
        s.trocar("a", vez, &[("estado", json!("ok")), ("texto", json!("t"))]);
        let pronto = s.estado("a");
        let chaves: Vec<&String> = pronto.as_object().unwrap().keys().collect();
        assert_eq!(chaves, ["estado", "inicio", "texto", "erro"]);
        assert_eq!(pronto["texto"], "t");
        // recomeçado, a tarefa antiga não mexe no novo
        let nova = s.comecar("a", estado_de("rodando")).unwrap();
        s.trocar("a", vez, &[("estado", json!("erro"))]);
        assert_eq!(s.estado("a")["estado"], "rodando");
        s.trocar("a", nova, &[("estado", json!("erro"))]);
        assert_eq!(s.estado("a")["estado"], "erro");
        assert_eq!(s.estado("b"), json!({ "estado": "parado" }));
    }

    #[test]
    fn o_mapa_nao_cresce_sem_fim() {
        let mut s = Sugestoes::default();
        // a primeira fica rodando; as outras terminam
        s.comecar("rodando", estado_de("rodando")).unwrap();
        for i in 0..MAX_SUGESTOES * 3 {
            let id = format!("e{i}"); // texto
            let vez = s.comecar(&id, estado_de("rodando")).unwrap();
            s.trocar(&id, vez, &[("estado", json!("ok"))]);
        }
        assert_eq!(s.mapa.len(), MAX_SUGESTOES);
        // sai primeiro a terminada mais antiga: a que roda e as mais novas ficam
        assert_eq!(s.estado("rodando")["estado"], "rodando");
        let ultimo = format!("e{}", MAX_SUGESTOES * 3 - 1); // texto
        assert_eq!(s.estado(&ultimo)["estado"], "ok");
        assert_eq!(s.estado("e0"), json!({ "estado": "parado" }));
        // todas rodando: sai a mais antiga
        let mut s = Sugestoes::default();
        for i in 0..=MAX_SUGESTOES {
            s.comecar(&format!("r{i}"), estado_de("rodando")).unwrap(); // texto
        }
        assert_eq!(s.mapa.len(), MAX_SUGESTOES);
        assert_eq!(s.estado("r0"), json!({ "estado": "parado" }));
    }
}
