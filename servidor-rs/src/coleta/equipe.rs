//! Pessoas do GreenDocs no organograma do projeto (o `quandoFonteTerminarOk` de server/server.mjs com o
//! `sincronizarEquipesGd` de server/equipe-greendocs.mjs). Depois de cada coleta boa do GreenDocs, quem está com
//! documento do projeto ou já mexeu entra na equipe, marcado "via GreenDocs" (nunca tira ninguém).
//!
//! A regra é do Node e roda nele: o ajudante `equipe-greendocs.mjs` recebe projetos, pessoas e o snapshot, roda o
//! `sincronizarEquipesGd` com um armazém que só anota, e devolve as gravações na ordem em que o Node as faria (pessoa
//! nova com um id provisório, projeto com a versão lida). O Rust grava no banco nessa ordem; o primeiro erro
//! (conflito de versão, por exemplo) para tudo e vai ao log, como a promessa rejeitada do Node.

use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

use serde_json::{json, Map, Value};

use super::{Futuro, Orquestrador};
use crate::ajudante;
use crate::auditoria::Auditoria;
use crate::banco::colecoes::VersaoLida;
use crate::banco::Banco;
use crate::integracoes::Snapshots;
use crate::js;
use crate::log::Log;

/// Quem roda o ajudante (o real chama `ajudante/equipe-greendocs.mjs`; os testes passam outro).
pub type Rodar = Arc<dyn Fn(Value) -> Futuro<Result<Value, String>> + Send + Sync>;

const PRAZO: Duration = Duration::from_secs(120);

/// O ajudante de verdade.
pub fn rodar_ajudante() -> Rodar {
    Arc::new(|pedido| {
        Box::pin(async move {
            ajudante::rodar("equipe-greendocs", &pedido, PRAZO)
                .await
                .map_err(|f| f.mensagem)
        })
    })
}

/// Liga a sincronização ao fim de cada GreenDocs `ok`.
pub fn registrar(
    orq: &Orquestrador,
    banco: Banco,
    snapshots: Snapshots,
    auditoria: Auditoria,
    log: Log,
    rodar: Rodar,
) {
    orq.quando_fonte_terminar_ok(Box::new(move |tarefa| {
        if tarefa != "greendocs" {
            return;
        }
        let (banco, snapshots, auditoria, log, rodar) = (
            banco.clone(),
            snapshots.clone(),
            auditoria.clone(),
            log.clone(),
            rodar.clone(),
        );
        tokio::spawn(async move {
            // erro de quem ouve não derruba o servidor nem a rodada
            if let Err(m) = sincronizar(&banco, &snapshots, &auditoria, &log, &rodar).await {
                log.logar(
                    "erro",
                    "coleta",
                    &format!("depois de {tarefa}: {m}"), // texto
                    Value::Null,
                );
            }
        });
    }));
}

/// Uma sincronização: lê o snapshot e o cadastro, pede o plano ao Node e grava.
pub async fn sincronizar(
    banco: &Banco,
    snapshots: &Snapshots,
    auditoria: &Auditoria,
    log: &Log,
    rodar: &Rodar,
) -> Result<(), String> {
    let (b, s) = (banco.clone(), snapshots.clone());
    let lido =
        tokio::task::spawn_blocking(move || -> Result<Option<(Value, Value, Value)>, String> {
            let snap = s
                .snapshot("greendocs", "ultimo")
                .map_err(|e| e.mensagem)?
                .unwrap_or(Value::Null);
            if !js::verdadeiro(snap.get("itens")) {
                return Ok(None);
            }
            let projetos = b.listar("projetos").map_err(|e| e.to_string())?.registros; // texto
            let pessoas = b.listar("pessoas").map_err(|e| e.to_string())?.registros; // texto
            Ok(Some((snap, Value::Array(projetos), Value::Array(pessoas))))
        })
        .await
        .map_err(|e| e.to_string())??; // texto
    let Some((snapshot, projetos, pessoas)) = lido else {
        return Ok(());
    };
    let plano =
        rodar(json!({ "projetos": projetos, "pessoas": pessoas, "snapshot": snapshot })).await?;
    let b = banco.clone();
    let p = plano.clone();
    let (aplicado, eventos) = tokio::task::spawn_blocking(move || {
        let mut eventos = Vec::new();
        let r = aplicar(&b, &p, &mut eventos);
        (r, eventos)
    })
    .await
    .map_err(|e| e.to_string())?; // texto
                                  // as gravações que entraram antes de um erro ficam auditadas, como os `auditar` já feitos no Node
    for (acao, detalhe) in eventos {
        auditoria.registrar(&acao, detalhe, None).await;
    }
    aplicado?;
    let r = plano.get("resumo").cloned().unwrap_or(Value::Null);
    let n = |k: &str| js::texto(r.get(k));
    let duvida: Vec<String> = r
        .get("duvida")
        .and_then(Value::as_array)
        .map(|a| a.iter().map(|d| js::texto(Some(d))).collect())
        .unwrap_or_default();
    let mais = if duvida.is_empty() {
        String::new()
    } else {
        format!("; em dúvida: {}", duvida.join(", ")) // texto
    };
    log.logar(
        "info",
        "equipe-greendocs",
        &format!(
            // texto
            "{} pessoa(s) entraram em {} organograma(s), {} criada(s) no cadastro{mais}",
            n("entraram"),
            n("projetos"),
            n("criadas")
        ),
        Value::Null,
    );
    Ok(())
}

/// Troca os ids provisórios das pessoas criadas nesta rodada pelos ids do banco.
fn trocar_ids(dados: &mut Map<String, Value>, ids: &HashMap<String, String>) {
    let Some(Value::Array(equipe)) = dados.get_mut("equipe") else {
        return;
    };
    for m in equipe.iter_mut() {
        if let Some(Value::String(id)) = m.get_mut("pessoaId") {
            if let Some(real) = ids.get(id.as_str()) {
                *id = real.clone();
            }
        }
    }
}

/// Grava as operações do plano na ordem; para no primeiro erro. A auditoria de cada op gravada vai a `eventos`.
pub fn aplicar(
    banco: &Banco,
    plano: &Value,
    eventos: &mut Vec<(String, Value)>,
) -> Result<(), String> {
    let mut ids: HashMap<String, String> = HashMap::new();
    let ops = plano
        .get("ops")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    for op in ops {
        let colecao = op.get("colecao").and_then(Value::as_str).unwrap_or("");
        let mut dados = match op.get("dados") {
            Some(Value::Object(m)) => m.clone(),
            _ => Map::new(),
        };
        if colecao == "pessoas" {
            // salvar sem id cria (o id provisório é só do plano)
            let provisorio = op
                .get("id")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string(); // texto
            dados.remove("id");
            let nova = banco
                .salvar("pessoas", Value::Object(dados), None)
                .map_err(|e| e.to_string())?; // texto
            if let Some(id) = nova.get("id").and_then(Value::as_str) {
                ids.insert(provisorio, id.to_string()); // texto
            }
            continue;
        }
        trocar_ids(&mut dados, &ids);
        let lida = match op.get("versao") {
            None => VersaoLida::Nenhuma,
            Some(Value::String(v)) => VersaoLida::Texto(v),
            Some(_) => VersaoLida::NaoTexto,
        };
        banco
            .salvar_lida(colecao, Value::Object(dados), lida)
            .map_err(|e| e.to_string())?; // texto
        if let Some(a) = op.get("auditoria") {
            let acao = js::texto_ou_vazio(a.get("acao"));
            eventos.push((acao, a.get("detalhe").cloned().unwrap_or(json!({}))));
        }
    }
    Ok(())
}
