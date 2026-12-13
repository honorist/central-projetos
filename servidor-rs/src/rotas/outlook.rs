//! `GET /api/outlook-auto` (o `estadoOutlookAuto` de server/outlook-auto.mjs): a situação da leitura automática do
//! Outlook. Aqui quem lê é a tarefa na nuvem, de hora em hora pelo horário dela; o servidor só sabe o que viu do
//! botão e das entregas, em memória. As 7 chaves do Node na mesma ordem; `outlookAberto` é sempre `null` (a nuvem
//! não vê o Outlook do PC). `intervaloMin` vem de `CENTRAL_OUTLOOK_AUTO_MIN` (padrão 60, a hora da tarefa) e
//! `intervaloFechadoMin` de `CENTRAL_OUTLOOK_FECHADO_MIN` (padrão 60). Outro método segue para as coleções.

use axum::extract::State;
use axum::response::Response;
use axum::routing::get;
use axum::Router;
use serde_json::{json, Value};

use axum::http::StatusCode;

use crate::app::Estado;
use crate::erro::json as responder;
use crate::js;
use crate::outlook_nuvem::NuvemOutlook;
use crate::rotas::colecoes::despachar;

const SEM_GATILHO: &str = "o Outlook é lido pela tarefa na nuvem; falta configurar o gatilho";
const SEM_CHAVE: &str = "falta gerar a chave da ponte: a tarefa na nuvem não consegue entregar";
const SEM_PONTE: &str =
    "o Outlook é lido pela tarefa na nuvem; esta Central não tem a ponte e não recebe a entrega";

pub fn rotas() -> Router<Estado> {
    let mut r = Router::new();
    // o Node olha só o primeiro pedaço depois de /api
    for caminho in [
        "/api/outlook-auto",
        "/api/outlook-auto/",
        "/api/outlook-auto/{*resto}",
    ] {
        r = r.route(caminho, get(atender).fallback(despachar));
    }
    r
}

/// `Number(process.env[nome] ?? padrao)`.
fn minutos(nome: &str, padrao: f64) -> f64 {
    match std::env::var(nome) {
        Ok(v) => js::numero(Some(&Value::String(v))),
        Err(_) => padrao,
    }
}

async fn atender(State(estado): State<Estado>) -> Response {
    let nuvem = estado.coleta.outlook_nuvem();
    let chave = estado.ponte.as_ref().map(|p| p.tem_chave());
    let corpo = situacao_auto(
        nuvem.as_deref(),
        chave,
        minutos("CENTRAL_OUTLOOK_AUTO_MIN", 60.0),
        minutos("CENTRAL_OUTLOOK_FECHADO_MIN", 60.0),
    );
    responder(StatusCode::OK, &corpo)
}

/// A situação: `ativo` só com o intervalo maior que 0 e a tarefa na nuvem ligada; `motivo` diz o que falta (a
/// ponte, o gatilho, depois a chave da ponte) ou a última falha do disparo. `chave`: `None` sem a ponte (a Central do
/// PC, ou a nuvem sem `CENTRAL_PONTE_NUVEM`), senão se a chave já foi gerada.
pub fn situacao_auto(
    nuvem: Option<&NuvemOutlook>,
    chave: Option<bool>,
    intervalo_min: f64,
    fechado_min: f64,
) -> Value {
    // o "Sem resposta" dos 3 min entra no motivo
    if let Some(n) = nuvem {
        n.conferir_prazo();
    }
    let motivo = match (nuvem, chave) {
        (_, None) => SEM_PONTE.to_string(),              // texto
        (None, _) => SEM_GATILHO.to_string(),            // texto
        (Some(_), Some(false)) => SEM_CHAVE.to_string(), // texto
        (Some(n), Some(true)) => n
            .ultimo_erro()
            .map(|e| format!("falhou: {e}")) // texto
            .unwrap_or_default(),
    };
    json!({
        "ativo": intervalo_min > 0.0 && nuvem.is_some(),
        "intervaloMin": js::numero_json(intervalo_min),
        "intervaloFechadoMin": js::numero_json(fechado_min),
        "outlookAberto": null,
        "ultimaTentativa": nuvem.and_then(NuvemOutlook::ultima_tentativa),
        "ultimoOk": nuvem.and_then(NuvemOutlook::ultimo_ok),
        "motivo": motivo,
    })
}

#[cfg(test)]
mod testes {
    use std::sync::atomic::{AtomicI64, Ordering};
    use std::sync::Arc;

    use super::*;
    use crate::log::Log;
    use crate::outlook_nuvem::{Disparar, SEM_RESPOSTA};

    const T0: i64 = 1_800_000_000_000;

    fn nuvem(
        resposta: Result<(), String>,
    ) -> (Arc<NuvemOutlook>, Arc<AtomicI64>, tempfile::TempDir) {
        let relogio = Arc::new(AtomicI64::new(T0));
        let r = relogio.clone();
        let disparar: Disparar = Arc::new(move || {
            let resposta = resposta.clone();
            Box::pin(async move { resposta })
        });
        let pasta = tempfile::tempdir().unwrap();
        let n = NuvemOutlook::novo(
            disparar,
            Arc::new(move || r.load(Ordering::SeqCst)),
            Log::novo(pasta.path().to_path_buf()),
        );
        (n, relogio, pasta)
    }

    #[test]
    fn sem_nuvem_desligada_com_as_7_chaves() {
        let v = situacao_auto(None, Some(true), 0.0, 60.0);
        assert_eq!(
            v,
            json!({
                "ativo": false,
                "intervaloMin": 0,
                "intervaloFechadoMin": 60,
                "outlookAberto": null,
                "ultimaTentativa": null,
                "ultimoOk": null,
                "motivo": SEM_GATILHO,
            })
        );
        let chaves: Vec<&String> = v.as_object().unwrap().keys().collect();
        assert_eq!(
            chaves,
            [
                "ativo",
                "intervaloMin",
                "intervaloFechadoMin",
                "outlookAberto",
                "ultimaTentativa",
                "ultimoOk",
                "motivo"
            ]
        );
        assert_eq!(crate::json_js::texto(&v["intervaloMin"]), "0");
        // Number("abc") é NaN, que o JSON grava como null; o intervalo quebrado desliga
        let v = situacao_auto(None, Some(true), f64::NAN, 1.5);
        assert_eq!(v["intervaloMin"], Value::Null);
        assert_eq!(v["intervaloFechadoMin"], json!(1.5));
        assert_eq!(v["ativo"], false);
    }

    #[tokio::test]
    async fn sem_ponte_o_motivo_diz_que_nao_recebe() {
        let (n, _, _p) = nuvem(Ok(()));
        assert_eq!(situacao_auto(None, None, 60.0, 60.0)["motivo"], SEM_PONTE);
        let v = situacao_auto(Some(&n), None, 60.0, 60.0);
        assert_eq!(v["motivo"], SEM_PONTE);
        assert!(!SEM_PONTE.contains("chave"));
    }

    #[tokio::test]
    async fn motivo_sem_chave_falha_e_ok() {
        let (n, relogio, _p) = nuvem(Ok(()));
        let v = situacao_auto(Some(&n), Some(false), 60.0, 60.0);
        assert_eq!(v["ativo"], true);
        assert_eq!(v["motivo"], SEM_CHAVE);
        assert_eq!(
            situacao_auto(Some(&n), Some(true), 60.0, 60.0)["motivo"],
            ""
        );
        assert_eq!(
            situacao_auto(Some(&n), Some(true), 0.0, 60.0)["ativo"],
            false
        );
        n.disparar();
        relogio.store(T0 + 181_000, Ordering::SeqCst);
        // o prazo vence na própria leitura da situação
        let v = situacao_auto(Some(&n), Some(true), 60.0, 60.0);
        assert_eq!(v["motivo"], format!("falhou: {SEM_RESPOSTA}"));
        assert_eq!(v["ultimaTentativa"], "2027-01-15T08:00:00.000Z");
        assert_eq!(v["ultimoOk"], Value::Null);
        n.recebido();
        let v = situacao_auto(Some(&n), Some(true), 60.0, 60.0);
        assert_eq!(v["motivo"], "");
        assert_eq!(v["ultimoOk"], "2027-01-15T08:03:01.000Z");
    }
}
