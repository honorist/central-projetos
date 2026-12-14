//! Testes do orquestrador com o coletor falso (tests/fixtures/coletores): uma pasta de scripts temporária com cópias
//! dele nos nomes reais, o modo de cada tarefa no ambiente que o `preparar` de teste devolve. Nenhum sistema real.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::body::Body;
use axum::extract::{FromRef, Request};
use axum::middleware::Next;
use serde_json::{json, Value};
use tower::ServiceExt;

use super::*;
use crate::acesso::Usuario;
use crate::integracoes::Snapshots;
use crate::processo::testes::{morre_logo, vivo};

const COLETORES: [&str; 15] = [
    "sap-coletar.mjs",
    "zeev-coletar.mjs",
    "greendocs-coletar.mjs",
    "alocados-coletar.mjs",
    "engv10-coletar.mjs",
    "outlook-coletar.mjs",
    "rainbow-coletar.mjs",
    "demandas-coletar.mjs",
    "cronogramas-coletar.mjs",
    "arquivos-coletar.mjs",
    "pasta-zeev-medicoes.mjs",
    "pasta-zeev-os.mjs",
    "pasta-greendocs-termos.mjs",
    "pasta-greendocs-conferir.mjs",
    "rainbow-consulta-gravar.mjs",
];
const RODADA_LINUX: [&str; 6] = [
    "zeev",
    "greendocs",
    "alocados",
    "engv10",
    "rainbow",
    "demandas",
];

type Modos = Arc<Mutex<HashMap<String, HashMap<String, String>>>>;

struct Teste {
    _pasta: tempfile::TempDir,
    raiz: PathBuf,
    modos: Modos,
    matar: Matar,
}

impl Teste {
    fn novo() -> Teste {
        let pasta = tempfile::tempdir().unwrap();
        let raiz = pasta.path().to_path_buf();
        let fixtures = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/coletores");
        std::fs::create_dir_all(raiz.join("scripts")).unwrap();
        for n in COLETORES {
            std::fs::copy(
                fixtures.join("coletor-falso.mjs"),
                raiz.join("scripts").join(n),
            )
            .unwrap();
        }
        std::fs::copy(
            fixtures.join("gravar-snapshot.mjs"),
            raiz.join("scripts/gravar-snapshot.mjs"),
        )
        .unwrap();
        Teste {
            _pasta: pasta,
            raiz,
            modos: Arc::default(),
            matar: Arc::new(|pid| Box::pin(processo::matar_arvore(pid, processo::GRACA))),
        }
    }

    /// Ambiente extra da tarefa (`COLETOR_FALSO`, `COLETOR_SAIDA`, `COLETOR_ESPERA`; `MOTIVO` vira o pré-requisito).
    fn modo(&self, tarefa: &str, pares: &[(&str, &str)]) {
        self.modos.lock().unwrap().insert(
            tarefa.into(),
            pares
                .iter()
                .map(|(k, v)| (k.to_string(), v.to_string()))
                .collect(),
        );
    }

    fn opcoes(&self) -> Opcoes {
        let modos = self.modos.clone();
        let preparar: Preparar = Arc::new(move |tarefa, _trava| {
            let extra = modos
                .lock()
                .unwrap()
                .get(&tarefa)
                .cloned()
                .unwrap_or_default();
            Box::pin(async move {
                let mut env: HashMap<String, String> = std::env::vars().collect();
                let motivo = extra.get("MOTIVO").cloned().unwrap_or_default();
                env.extend(extra);
                Ok(Preparo { env, motivo })
            })
        });
        Opcoes {
            scripts: self.raiz.join("scripts"),
            tmp: self.raiz.join("tmp"),
            logs: self.raiz.join("logs"),
            dados: self.raiz.join("dados"),
            raiz: self.raiz.clone(),
            tempo_max: Duration::from_secs(30),
            retentativa: Duration::from_secs(3600),
            serial: false,
            forcar: false,
            preparar,
            matar: self.matar.clone(),
        }
    }

    fn orq(&self) -> Arc<Orquestrador> {
        self.orq_com(|_| {})
    }

    fn orq_com(&self, f: impl FnOnce(&mut Opcoes)) -> Arc<Orquestrador> {
        let mut o = self.opcoes();
        f(&mut o);
        Orquestrador::novo(o, banco())
    }

    fn jsonl(&self, rel: &str) -> Vec<Value> {
        std::fs::read_to_string(self.raiz.join(rel))
            .unwrap_or_default()
            .lines()
            .map(|l| serde_json::from_str(l).unwrap())
            .collect()
    }

    /// Quantas vezes cada coletor subiu.
    fn subidas(&self, script: &str) -> usize {
        self.jsonl("scripts/execucoes.jsonl")
            .iter()
            .filter(|e| e["script"] == script)
            .count()
    }

    /// As chamadas ao gravar-snapshot falso.
    fn chamadas(&self) -> Vec<Value> {
        self.jsonl("scripts/chamadas.jsonl")
    }

    fn rotinas(&self) -> Vec<Value> {
        self.chamadas()
            .into_iter()
            .filter(|c| c["args"][0] == "rotina")
            .collect()
    }

    fn portao(&self) -> PathBuf {
        self.raiz.join("pode-terminar")
    }

    fn abrir_portao(&self) {
        std::fs::write(self.portao(), "").unwrap();
    }
}

fn banco() -> Banco {
    Banco::abrir(Path::new(":memory:")).unwrap()
}

fn estado_de(o: &Orquestrador, t: &str) -> Value {
    o.estado()[t].clone()
}

/// Espera a condição no estado (até 20 s).
async fn esperar(o: &Orquestrador, cond: impl Fn(&Value) -> bool) -> Value {
    for _ in 0..400 {
        let e = o.estado();
        if cond(&e) {
            return e;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    panic!(
        "o estado não chegou: {}",
        crate::json_js::texto(&o.estado())
    );
}

async fn esperar_que(cond: impl Fn() -> bool, o_que: &str) {
    for _ in 0..400 {
        if cond() {
            return;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    panic!("não aconteceu: {o_que}");
}

fn terminou(e: &Value, t: &str) -> bool {
    !matches!(e[t]["estado"].as_str(), Some("rodando" | "fila"))
}

/// O pid do neto que o coletor no modo "travar" anunciou no log.
fn neto(e: &Value, t: &str) -> Option<i32> {
    let log = e[t]["log"].as_str()?;
    let i = log.find("NETO ")?;
    log[i + 5..].split_whitespace().next()?.parse().ok()
}

#[tokio::test]
async fn rodada_tudo_roda_cada_fonte_uma_vez_e_grava_a_rotina_no_fim() {
    let t = Teste::novo();
    let o = t.orq();
    let r = o.iniciar("tudo", false).unwrap();
    for f in RODADA_LINUX {
        assert_eq!(r[f]["estado"], "rodando", "{f}");
    }
    // fora do Windows, SAP, Outlook, cronogramas e arquivos ficam fora
    assert_eq!(r["sap"]["estado"], "parado");
    let e = esperar(&o, |e| RODADA_LINUX.iter().all(|f| e[*f]["estado"] == "ok")).await;
    assert_eq!(e["outlook"]["estado"], "parado");
    esperar_que(|| !t.rotinas().is_empty(), "rotina gravada").await;
    tokio::time::sleep(Duration::from_millis(400)).await;
    for f in RODADA_LINUX {
        assert_eq!(t.subidas(&format!("{f}-coletar.mjs")), 1, "{f}");
    }
    // os passos de pasta do OneDrive não rodam fora do Windows
    assert_eq!(t.subidas("pasta-zeev-os.mjs"), 0);
    let gravados: Vec<String> = t
        .chamadas()
        .iter()
        .filter(|c| c["args"][0] != "rotina")
        .map(|c| c["args"][0].as_str().unwrap().to_string())
        .collect();
    let mut esperado: Vec<String> = RODADA_LINUX.iter().map(|f| f.to_string()).collect();
    let mut gravados_ord = gravados.clone();
    gravados_ord.sort();
    esperado.sort();
    assert_eq!(gravados_ord, esperado);
    // uma rotina só, com as fontes da rodada na ordem dela
    let rotinas = t.rotinas();
    assert_eq!(rotinas.len(), 1, "{rotinas:?}");
    let por_fonte = rotinas[0]["rotina"]["porFonte"].as_object().unwrap();
    assert_eq!(por_fonte.keys().collect::<Vec<_>>(), RODADA_LINUX.to_vec());
    assert!(por_fonte.values().all(|v| v == &json!([])));
    assert_eq!(
        rotinas[0]["args"][1],
        t.raiz.join("tmp/rotina.json").to_str().unwrap()
    );
    let texto = std::fs::read_to_string(t.raiz.join("tmp/rotina.json")).unwrap();
    assert!(
        texto.starts_with("{\n \"porFonte\": {\n  \"zeev\": []"),
        "{texto}"
    );
}

#[tokio::test]
async fn segundo_tudo_nao_abre_outro_processo() {
    let t = Teste::novo();
    let portao = t.portao();
    for f in RODADA_LINUX {
        t.modo(f, &[("COLETOR_ESPERA", portao.to_str().unwrap())]);
    }
    let o = t.orq();
    o.iniciar("tudo", false).unwrap();
    esperar_que(
        || {
            RODADA_LINUX
                .iter()
                .all(|f| t.subidas(&format!("{f}-coletar.mjs")) == 1)
        },
        "todos subiram",
    )
    .await;
    let r = o.iniciar("tudo", false).unwrap();
    assert!(RODADA_LINUX.iter().all(|f| r[*f]["estado"] == "rodando"));
    // o mesmo clicado de novo devolve o estado de quem roda
    assert_eq!(o.iniciar("zeev", false).unwrap()["estado"], "rodando");
    t.abrir_portao();
    esperar(&o, |e| RODADA_LINUX.iter().all(|f| e[*f]["estado"] == "ok")).await;
    esperar_que(|| !t.rotinas().is_empty(), "rotina gravada").await;
    tokio::time::sleep(Duration::from_millis(400)).await;
    for f in RODADA_LINUX {
        assert_eq!(t.subidas(&format!("{f}-coletar.mjs")), 1, "{f}");
    }
    assert_eq!(t.rotinas().len(), 1);
}

#[tokio::test]
async fn mesmo_sistema_de_novo_entra_na_fila_e_serial_poe_todos_numa_fila() {
    let t = Teste::novo();
    let portao = t.portao();
    let p = portao.to_str().unwrap();
    t.modo("greendocs", &[("COLETOR_ESPERA", p)]);
    t.modo("zeev", &[("COLETOR_ESPERA", p)]);
    let o = t.orq();
    assert_eq!(o.iniciar("greendocs", false).unwrap()["estado"], "rodando");
    // o Status Engenharia usa a trava do GreenDocs: espera; o Zeev é outro sistema e roda junto
    let st = o.iniciar("status", false).unwrap();
    assert_eq!(
        (st["estado"].as_str(), st["posicao"].as_i64()),
        (Some("fila"), Some(1))
    );
    assert_eq!(st["rotulo"], "Status Engenharia");
    assert_eq!(o.iniciar("zeev", false).unwrap()["estado"], "rodando");
    assert_eq!(o.iniciar("status", false).unwrap()["posicao"], 1);
    t.abrir_portao();
    esperar(&o, |e| {
        ["greendocs", "zeev", "status"]
            .iter()
            .all(|k| e[*k]["estado"] == "ok")
    })
    .await;
    let ordem: Vec<String> = t
        .jsonl("scripts/execucoes.jsonl")
        .iter()
        .filter(|e| e["script"] == "greendocs-coletar.mjs")
        .map(|e| crate::json_js::texto(&e["args"]))
        .collect();
    assert_eq!(ordem.len(), 2);
    assert!(ordem[1].contains("--so-status"), "{ordem:?}");

    // serial: uma fila só, um coletor por vez
    let t = Teste::novo();
    let portao = t.portao();
    t.modo("zeev", &[("COLETOR_ESPERA", portao.to_str().unwrap())]);
    let o = t.orq_com(|o| o.serial = true);
    assert_eq!(o.iniciar("zeev", false).unwrap()["estado"], "rodando");
    let g = o.iniciar("greendocs", false).unwrap();
    assert_eq!(
        (g["estado"].as_str(), g["posicao"].as_i64()),
        (Some("fila"), Some(1))
    );
    assert_eq!(o.iniciar("rainbow", false).unwrap()["posicao"], 2);
    // parar o que está na fila: sai sem rodar
    assert!(o.interromper("rainbow").await);
    assert_eq!(estado_de(&o, "rainbow")["estado"], "parado");
    t.abrir_portao();
    esperar(&o, |e| {
        e["zeev"]["estado"] == "ok" && e["greendocs"]["estado"] == "ok"
    })
    .await;
    let scripts: Vec<String> = t
        .jsonl("scripts/execucoes.jsonl")
        .iter()
        .map(|e| e["script"].as_str().unwrap().to_string())
        .collect();
    assert_eq!(
        scripts,
        vec![
            "zeev-coletar.mjs",
            "gravar-snapshot.mjs",
            "greendocs-coletar.mjs",
            "gravar-snapshot.mjs"
        ]
        .into_iter()
        .filter(|s| *s != "gravar-snapshot.mjs")
        .collect::<Vec<_>>()
    );
    assert_eq!(t.subidas("rainbow-coletar.mjs"), 0);
}

#[tokio::test]
async fn progresso_alertas_e_etapas_no_estado() {
    let t = Teste::novo();
    let portao = t.portao();
    t.modo(
        "zeev",
        &[
            ("COLETOR_ESPERA", portao.to_str().unwrap()),
            (
                "COLETOR_SAIDA",
                "PROGRESSO 1/2 lendo\nALERTA: a\nALERTA: a\nETAPA ler 12\n",
            ),
        ],
    );
    let o = t.orq();
    o.iniciar("zeev", false).unwrap();
    let e = esperar(&o, |e| e["zeev"].get("progresso").is_some()).await;
    assert_eq!(
        e["zeev"]["progresso"],
        json!({ "feito": 1, "total": 2, "texto": "lendo" })
    );
    assert_eq!(e["zeev"]["alertas"], json!(["a"]));
    t.abrir_portao();
    esperar(&o, |e| e["zeev"]["estado"] == "ok").await;
    assert_eq!(o.alertas_da_execucao("zeev"), vec!["Zeev: a"]);
    let h = o.historico_execucoes();
    assert_eq!(h.last().unwrap()["etapas"], json!({ "ler": 12 }));
    // recomeçou do zero: os alertas de antes não valem (o fim sem quebra de linha também é lido)
    t.modo(
        "zeev",
        &[(
            "COLETOR_SAIDA",
            "ALERTA: velho\nALERTAS ZERADOS\nALERTA: novo",
        )],
    );
    o.iniciar("zeev", false).unwrap();
    let e = esperar(&o, |e| {
        e["zeev"]["estado"] == "ok" && e["zeev"]["alertas"] == json!(["novo"])
    })
    .await;
    assert!(e["zeev"]["log"]
        .as_str()
        .unwrap()
        .contains("> zeev-coletar.mjs zeev-direto.json"));
    assert_eq!(o.alertas_da_execucao("zeev"), vec!["Zeev: novo"]);
}

#[tokio::test]
async fn travado_passa_do_tempo_maximo_e_a_arvore_morre() {
    let t = Teste::novo();
    t.modo("greendocs", &[("COLETOR_FALSO", "travar")]);
    let o = t.orq_com(|o| o.tempo_max = Duration::from_millis(1500));
    o.iniciar("greendocs", false).unwrap();
    assert_eq!(o.iniciar("status", false).unwrap()["estado"], "fila");
    let e = esperar(&o, |e| neto(e, "greendocs").is_some()).await;
    let n = neto(&e, "greendocs").unwrap();
    let pid = t.jsonl("scripts/execucoes.jsonl")[0]["pid"]
        .as_i64()
        .unwrap() as i32;
    let trava = t.raiz.join("tmp/trava-greendocs.json");
    let gravada: Value = serde_json::from_str(&std::fs::read_to_string(&trava).unwrap()).unwrap();
    assert_eq!(gravada["pid"], pid);
    assert_eq!(gravada["tarefa"], "greendocs");
    assert_eq!(gravada["servidor"], "rust");
    assert!(gravada["inicioProc"].is_string());
    let e = esperar(&o, |e| e["greendocs"]["estado"] == "erro").await;
    let alerta = "passou de 0.03 min sem terminar; encerrada pela Central";
    assert_eq!(e["greendocs"]["alertas"], json!([alerta]));
    assert!(morre_logo(n).await, "neto {n} vivo");
    assert!(morre_logo(pid).await, "coletor {pid} vivo");
    // a fila do sistema segue: o Status começa e termina; a trava fica solta
    esperar(&o, |e| e["status"]["estado"] == "ok").await;
    assert!(!trava.exists());
    // falha de coleta vai para o falha.json da fonte, com o último alerta
    esperar_que(
        || {
            t.chamadas()
                .iter()
                .any(|c| c["args"] == json!(["greendocs", "--erro", alerta]))
        },
        "falha gravada",
    )
    .await;
    assert!(e["greendocs"]["novaTentativaEm"].is_string());
    assert!(!vivo(n));
}

#[tokio::test]
async fn interromper_marca_interrompido_sem_nova_tentativa() {
    let t = Teste::novo();
    t.modo("zeev", &[("COLETOR_FALSO", "travar")]);
    let o = t.orq_com(|o| o.retentativa = Duration::from_millis(300));
    o.iniciar("zeev", false).unwrap();
    let e = esperar(&o, |e| neto(e, "zeev").is_some()).await;
    let n = neto(&e, "zeev").unwrap();
    assert!(o.interromper("zeev").await);
    let e = estado_de(&o, "zeev");
    assert_eq!(e["estado"], "interrompido");
    assert!(e.get("novaTentativaEm").is_none());
    assert!(e["log"]
        .as_str()
        .unwrap()
        .contains("Interrompida por você na Central; ficou o dado anterior."));
    assert!(morre_logo(n).await, "neto {n} vivo");
    assert_eq!(
        o.alertas_da_execucao("zeev"),
        vec!["Zeev: coleta interrompida por você; ficou o dado anterior"]
    );
    assert!(!o.interromper("zeev").await);
    tokio::time::sleep(Duration::from_millis(800)).await;
    assert_eq!(t.subidas("zeev-coletar.mjs"), 1);
    assert!(!t.chamadas().iter().any(|c| c["args"][1] == "--erro"));
    assert!(!t.raiz.join("tmp/trava-zeev.json").exists());
}

#[tokio::test]
async fn falha_grava_a_falha_e_agenda_nova_tentativa() {
    let t = Teste::novo();
    t.modo("zeev", &[("COLETOR_FALSO", "falhar")]);
    let o = t.orq_com(|o| o.retentativa = Duration::from_millis(1500));
    o.iniciar("zeev", false).unwrap();
    let e = esperar(&o, |e| e["zeev"]["estado"] == "erro").await;
    assert_eq!(e["zeev"]["codigo"], 1);
    assert_eq!(e["zeev"]["alertas"], json!(["rede caiu"]));
    assert!(e["zeev"]["novaTentativaEm"].is_string());
    esperar_que(
        || {
            t.chamadas()
                .iter()
                .any(|c| c["args"] == json!(["zeev", "--erro", "rede caiu"]))
        },
        "falha gravada",
    )
    .await;
    // a nova tentativa roda uma vez só
    esperar_que(|| t.subidas("zeev-coletar.mjs") == 2, "nova tentativa").await;
    let e = esperar(&o, |e| e["zeev"]["estado"] == "erro").await;
    assert!(e["zeev"].get("novaTentativaEm").is_none(), "{}", e["zeev"]);
    tokio::time::sleep(Duration::from_millis(2500)).await;
    assert_eq!(t.subidas("zeev-coletar.mjs"), 2);
}

#[tokio::test]
async fn falha_de_login_nao_tenta_de_novo() {
    let t = Teste::novo();
    t.modo("zeev", &[("COLETOR_FALSO", "login")]);
    let o = t.orq_com(|o| o.retentativa = Duration::from_millis(300));
    o.iniciar("zeev", false).unwrap();
    let e = esperar(&o, |e| e["zeev"]["estado"] == "erro").await;
    assert!(e["zeev"].get("novaTentativaEm").is_none());
    tokio::time::sleep(Duration::from_millis(1000)).await;
    assert_eq!(t.subidas("zeev-coletar.mjs"), 1);
    // a falha de login também vai para o falha.json
    esperar_que(
        || {
            t.chamadas()
                .iter()
                .any(|c| c["args"] == json!(["zeev", "--erro", "a coleta falhou"]))
        },
        "falha gravada",
    )
    .await;
}

#[tokio::test]
async fn sem_pre_requisito_fica_pulado() {
    let motivo =
        "sem a senha do EngV10 no cofre: coleta pulada (grave em Configurar > Senhas dos sistemas)";
    let t = Teste::novo();
    t.modo("engv10", &[("MOTIVO", motivo)]);
    let o = t.orq_com(|o| o.retentativa = Duration::from_millis(200));
    o.iniciar("engv10", false).unwrap();
    let e = esperar(&o, |e| terminou(e, "engv10")).await;
    assert_eq!(e["engv10"]["estado"], "pulado");
    assert_eq!(e["engv10"]["motivo"], motivo);
    assert_eq!(e["engv10"]["alertas"], json!([motivo]));
    assert_eq!(
        o.alertas_da_execucao("engv10"),
        vec![
            format!("EngV10: pulada neste PC ({motivo})"),
            format!("EngV10: {motivo}")
        ]
    );
    tokio::time::sleep(Duration::from_millis(600)).await;
    assert_eq!(t.subidas("engv10-coletar.mjs"), 0);
    // fonte fora da rodada troca só os avisos dela no rotina.json
    esperar_que(|| t.rotinas().len() == 1, "rotina gravada").await;
    assert_eq!(
        t.rotinas()[0]["rotina"]["porFonte"],
        json!({ "engv10": o.alertas_da_execucao("engv10") })
    );
    // CENTRAL_FORCAR_COLETORES: roda mesmo assim
    let o = t.orq_com(|o| o.forcar = true);
    o.iniciar("engv10", false).unwrap();
    esperar(&o, |e| e["engv10"]["estado"] == "ok").await;
    assert_eq!(t.subidas("engv10-coletar.mjs"), 1);
}

/// Pendência da onda final: o pedido da consulta do Rainbow (que pode ter um CPF) que sobrou no tmp (o `iniciar`
/// ou o coletor falhou antes do gravar) sai na limpeza da subida depois de 1 h; o recente e os outros ficam.
#[tokio::test]
async fn limpeza_tira_pedido_velho_da_consulta_do_rainbow() {
    let t = Teste::novo();
    let o = t.orq();
    let tmp = o.pasta_tmp().to_path_buf();
    std::fs::create_dir_all(&tmp).unwrap();
    let grava = |nome: &str, idade: Duration| {
        let c = tmp.join(nome);
        std::fs::write(&c, r#"{"id":"x","tipo":"pessoa","valor":"12345678901"}"#).unwrap();
        let f = std::fs::File::options().write(true).open(&c).unwrap();
        let agora =
            std::time::UNIX_EPOCH + Duration::from_millis(Utc::now().timestamp_millis() as u64);
        f.set_modified(agora - idade).unwrap();
        c
    };
    let velho = grava(
        "rainbow-consulta-0123456789ab.pedido.json",
        Duration::from_secs(2 * 3600),
    );
    let novo = grava(
        "rainbow-consulta-ba9876543210.pedido.json",
        Duration::from_secs(60),
    );
    let outro = grava(
        "rainbow-consulta-0123456789ab.json",
        Duration::from_secs(2 * 3600),
    );
    o.limpar_orfaos().await;
    assert!(!velho.exists());
    assert!(novo.exists());
    assert!(outro.exists());
}

#[tokio::test]
async fn orfao_do_rust_morre_e_trava_do_node_fica() {
    let t = Teste::novo();
    let o = t.orq();
    let dorme = |t: &Teste| {
        processo::iniciar(&processo::Comando {
            programa: "node".into(),
            args: vec!["-e".into(), "setTimeout(() => {}, 60000)".into()],
            cwd: t.raiz.clone(),
            env: None,
        })
        .unwrap()
    };
    let mut orfao = dorme(&t);
    let mut outro = dorme(&t);
    let agora = agora_iso();
    let tmp = t.raiz.join("tmp");
    std::fs::create_dir_all(&tmp).unwrap();
    let grava = |nome: &str, v: Value| std::fs::write(tmp.join(nome), v.to_string()).unwrap();
    grava(
        "trava-zeev.json",
        json!({ "pid": orfao.pid, "tarefa": "zeev", "inicio": agora, "inicioProc": orfao.inicio_proc, "servidor": "rust" }),
    );
    // a do Node (sem a marca), com o processo vivo: nem sinal nem apagar
    grava(
        "trava-sap.json",
        json!({ "pid": outro.pid, "tarefa": "sap", "inicio": agora, "inicioProc": outro.inicio_proc }),
    );
    // do Rust, mas o início do processo não bate (pid reaproveitado): só a trava sai
    grava(
        "trava-rainbow.json",
        json!({ "pid": outro.pid, "tarefa": "rainbow", "inicio": agora, "inicioProc": "1", "servidor": "rust" }),
    );
    let (encerrados, _) = tokio::join!(o.limpar_orfaos(), orfao.esperar());
    assert_eq!(encerrados.len(), 1);
    assert_eq!(encerrados[0]["tarefa"], "zeev");
    assert!(morre_logo(orfao.pid as i32).await);
    assert!(vivo(outro.pid as i32));
    assert!(!tmp.join("trava-zeev.json").exists());
    assert!(!tmp.join("trava-rainbow.json").exists());
    assert!(tmp.join("trava-sap.json").exists());
    let h = o.historico_execucoes();
    assert_eq!(h.len(), 1);
    assert_eq!(h[0]["tarefa"], "zeev");
    assert_eq!(h[0]["estado"], "erro");
    assert_eq!(h[0]["motivo"], "órfão de um servidor que caiu");
    let pid = outro.pid;
    tokio::join!(
        processo::matar_arvore(pid, processo::GRACA),
        outro.esperar()
    );
}

#[tokio::test]
async fn execucao_vai_para_execucoes_json_e_jsonl_do_mes() {
    let t = Teste::novo();
    t.modo("zeev", &[("COLETOR_SAIDA", "ETAPA ler 12\n")]);
    let o = t.orq();
    o.iniciar("zeev", false).unwrap();
    let e = esperar(&o, |e| e["zeev"]["estado"] == "ok").await;
    assert_eq!(e["zeev"]["codigo"], 0);
    let h = o.historico_execucoes();
    let r = h.last().unwrap();
    let chaves: Vec<&String> = r.as_object().unwrap().keys().collect();
    assert_eq!(
        chaves,
        vec![
            "tarefa",
            "inicio",
            "fim",
            "estado",
            "codigo",
            "alertas",
            "etapas",
            "arquivoLog"
        ]
    );
    assert_eq!(r["estado"], "ok");
    let arquivo = PathBuf::from(r["arquivoLog"].as_str().unwrap());
    assert!(arquivo.starts_with(t.raiz.join("logs")));
    let nome = arquivo.file_name().unwrap().to_str().unwrap();
    assert!(
        nome.starts_with("coleta-zeev-")
            && nome.ends_with(".log")
            && nome.len() == "coleta-zeev-20261212T102030.log".len(),
        "{nome}"
    );
    let log = std::fs::read_to_string(&arquivo).unwrap();
    assert!(log.contains("> zeev-coletar.mjs zeev-direto.json"), "{log}");
    assert!(
        log.contains("> gravar-snapshot.mjs zeev zeev-direto.json"),
        "{log}"
    );
    let mes = &r["fim"].as_str().unwrap()[..7];
    let linhas = t.jsonl(&format!("logs/execucoes-{mes}.jsonl"));
    assert_eq!(linhas.len(), 1);
    let l = linhas[0].as_object().unwrap();
    assert_eq!(
        l.keys().take(3).collect::<Vec<_>>(),
        vec!["pc", "duracaoMs", "tarefa"]
    );
    assert!(l["pc"].as_str().is_some_and(|p| !p.is_empty()));
    assert!(l["duracaoMs"].as_i64().is_some_and(|d| d >= 0));
    // a duração da última boa: no estado, no arquivo e depois de reiniciar
    assert!(e["zeev"]["ultimaDuracaoMs"].is_i64());
    assert!(o.ultimas_duracoes().contains_key("zeev"));
    let d: Value =
        serde_json::from_str(&std::fs::read_to_string(t.raiz.join("tmp/duracoes.json")).unwrap())
            .unwrap();
    assert_eq!(d["zeev"], e["zeev"]["ultimaDuracaoMs"]);
    let o2 = t.orq();
    assert_eq!(estado_de(&o2, "zeev")["ultimaDuracaoMs"], d["zeev"]);
    assert_eq!(estado_de(&o2, "zeev")["estado"], "parado");
}

#[tokio::test]
async fn greendocs_ok_poe_pessoas_na_equipe() {
    let t = Teste::novo();
    let b = banco();
    let carlos = b
        .salvar("pessoas", json!({ "nome": "Carlos Pereira" }), None)
        .unwrap();
    let projeto = b
        .salvar(
            "projetos",
            json!({ "nome": "Projeto Teste", "pep": "0504-E9999.9.9.999.01", "equipe": [] }),
            None,
        )
        .unwrap();
    let gd = t.raiz.join("dados/integracoes/greendocs");
    std::fs::create_dir_all(&gd).unwrap();
    std::fs::write(
        gd.join("ultimo.json"),
        r#"{"data":"2026-12-12","itens":[{"bloco":"C"}]}"#,
    )
    .unwrap();
    // o plano que o Node devolveria: uma pessoa nova e as duas na equipe do projeto
    let pedidos: Arc<Mutex<Vec<Value>>> = Arc::default();
    let anota = pedidos.clone();
    let carlos_id = carlos["id"].clone();
    let rodar: equipe::Rodar = Arc::new(move |pedido: Value| {
        anota.lock().unwrap().push(pedido.clone());
        let carlos_id = carlos_id.clone();
        Box::pin(async move {
            let mut p = pedido["projetos"][0].clone();
            let versao = p["atualizadoEm"].clone();
            p["equipe"] = json!([
                { "pessoaId": carlos_id, "origem": "greendocs" },
                { "pessoaId": "novo:1", "origem": "greendocs" }
            ]);
            Ok(json!({
                "ops": [
                    { "colecao": "pessoas", "id": "novo:1", "dados": { "nome": "Nova Pessoa", "empresa": "EMPX", "origem": "greendocs" } },
                    {
                        "colecao": "projetos", "dados": p, "versao": versao,
                        "auditoria": { "acao": "equipe-greendocs", "detalhe": { "projeto": p["id"], "entraram": 2 } }
                    }
                ],
                "resumo": { "projetos": 1, "entraram": 2, "criadas": 1, "duvida": [] }
            }))
        })
    });
    let mut op = t.opcoes();
    op.dados = t.raiz.join("dados");
    let o = Orquestrador::novo(op, b.clone());
    let log = Log::novo(t.raiz.join("logs"));
    let auditoria = crate::auditoria::Auditoria::novo(t.raiz.join("dados"), log.clone());
    equipe::registrar(
        &o,
        b.clone(),
        Snapshots::novo(t.raiz.join("dados")),
        auditoria.clone(),
        log.clone(),
        rodar.clone(),
    );
    o.iniciar("greendocs", false).unwrap();
    esperar(&o, |e| e["greendocs"]["estado"] == "ok").await;
    let id = projeto["id"].as_str().unwrap().to_string();
    let b2 = b.clone();
    esperar_que(
        move || {
            b2.obter("projetos", &id).unwrap().unwrap()["equipe"]
                .as_array()
                .is_some_and(|a| a.len() == 2)
        },
        "equipe gravada",
    )
    .await;
    let p = b
        .obter("projetos", projeto["id"].as_str().unwrap())
        .unwrap()
        .unwrap();
    let nova = b
        .listar("pessoas")
        .unwrap()
        .registros
        .into_iter()
        .find(|x| x["nome"] == "Nova Pessoa")
        .unwrap();
    assert_eq!(nova["origem"], "greendocs");
    assert_eq!(p["equipe"][0]["pessoaId"], carlos["id"]);
    assert_eq!(p["equipe"][1]["pessoaId"], nova["id"]);
    let pedido = pedidos.lock().unwrap()[0].clone();
    assert_eq!(pedido["snapshot"]["itens"], json!([{ "bloco": "C" }]));
    assert_eq!(pedido["pessoas"].as_array().unwrap().len(), 1);
    esperar_que(
        || {
            std::fs::read_dir(t.raiz.join("logs"))
                .unwrap()
                .flatten()
                .any(|f| {
                    std::fs::read_to_string(f.path())
                        .unwrap_or_default()
                        .contains(
                            "2 pessoa(s) entraram em 1 organograma(s), 1 criada(s) no cadastro",
                        )
                })
        },
        "linha do log",
    )
    .await;
    // versão velha: conflito, que só vai ao log (a sincronização para nele)
    // a gravação do projeto sai na auditoria, sem `por` (fora de pedido)
    let a = auditoria.listar(10).await;
    assert_eq!(a.len(), 1, "{a:?}");
    assert_eq!(a[0]["acao"], "equipe-greendocs");
    assert_eq!(a[0]["projeto"], projeto["id"]);
    assert_eq!(a[0]["entraram"], 2);
    assert!(a[0].get("por").is_none());
    let r = equipe::sincronizar(&b, &Snapshots::novo(t.raiz.join("dados")), &auditoria, &log, &{
        let p_velho = projeto.clone();
        let r: equipe::Rodar = Arc::new(move |_| {
            let p = p_velho.clone();
            Box::pin(async move {
                Ok(json!({ "ops": [{ "colecao": "projetos", "dados": p, "versao": p["atualizadoEm"] }], "resumo": {} }))
            })
        });
        r
    })
    .await;
    assert_eq!(r, Err(crate::banco::MSG_CONFLITO.to_string()));
}

/// Um `matar` que não mata nada: o processo sobrevive ao kill (taskkill que falha, estado D, `plano()` sem a árvore).
fn matar_que_falha() -> Matar {
    Arc::new(|_| Box::pin(async {}))
}

/// Encerra de verdade o coletor e o neto que o teste deixou vivos.
async fn limpar(t: &Teste, e: &Value, tarefa: &str) {
    if let Some(n) = neto(e, tarefa) {
        processo::matar_arvore(n as u32, processo::GRACA).await;
    }
    for x in t.jsonl("scripts/execucoes.jsonl") {
        if let Some(p) = x["pid"].as_u64() {
            processo::matar_arvore(p as u32, processo::GRACA).await;
        }
    }
}

#[tokio::test]
async fn parada_nao_espera_para_sempre_o_processo_que_nao_morre() {
    let mut t = Teste::novo();
    t.matar = matar_que_falha();
    t.modo("zeev", &[("COLETOR_FALSO", "travar")]);
    let o = t.orq();
    o.iniciar("zeev", false).unwrap();
    let e = esperar(&o, |e| neto(e, "zeev").is_some()).await;
    let parou = tokio::time::timeout(Duration::from_secs(10), o.interromper("zeev")).await;
    limpar(&t, &e, "zeev").await;
    assert_eq!(parou, Ok(true), "o DELETE ficou preso esperando o processo");
    assert_eq!(estado_de(&o, "zeev")["estado"], "interrompido");
    assert!(!t.raiz.join("tmp/trava-zeev.json").exists());
}

#[tokio::test]
async fn tempo_maximo_nao_espera_para_sempre_o_processo_que_nao_morre() {
    let mut t = Teste::novo();
    t.matar = matar_que_falha();
    t.modo("greendocs", &[("COLETOR_FALSO", "travar")]);
    let o = t.orq_com(|o| o.tempo_max = Duration::from_millis(1000));
    o.iniciar("greendocs", false).unwrap();
    assert_eq!(o.iniciar("status", false).unwrap()["estado"], "fila");
    let e = esperar(&o, |e| neto(e, "greendocs").is_some()).await;
    let mut fim = Value::Null;
    for _ in 0..200 {
        fim = o.estado();
        if fim["greendocs"]["estado"] == "erro" && fim["status"]["estado"] == "ok" {
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    limpar(&t, &e, "greendocs").await;
    assert_eq!(
        fim["greendocs"]["estado"], "erro",
        "o tempo máximo ficou preso esperando o processo"
    );
    // a fila do sistema andou e a trava saiu
    assert_eq!(fim["status"]["estado"], "ok");
    assert!(!t.raiz.join("tmp/trava-greendocs.json").exists());
}

#[test]
fn orfao_no_windows_pelo_vivo_como_o_node() {
    let t = json!({ "pid": 4321, "inicioProc": "77" });
    let sem_inicio = json!({ "pid": 4321 });
    // win32: `vivo(pid)`, sem conferir o início
    assert!(confere_orfao(true, 4321, &sem_inicio, |_| true, |_| None));
    assert!(!confere_orfao(
        true,
        4321,
        &t,
        |_| false,
        |_| Some("77".into())
    ));
    // fora do Windows: só pelo início gravado
    assert!(confere_orfao(
        false,
        4321,
        &t,
        |_| false,
        |_| Some("77".into())
    ));
    assert!(!confere_orfao(
        false,
        4321,
        &t,
        |_| true,
        |_| Some("78".into())
    ));
    assert!(!confere_orfao(
        false,
        4321,
        &sem_inicio,
        |_| true,
        |_| Some("77".into())
    ));
}

#[test]
fn preparo_nao_mostra_o_ambiente_no_debug() {
    let p = Preparo {
        env: HashMap::from([(
            "ZEEV_SENHA".to_string(),
            "segredo-inventado-123".to_string(),
        )]),
        motivo: "falta algo".into(),
    };
    let d = format!("{p:?}");
    assert!(!d.contains("segredo-inventado-123"), "{d}");
    assert!(d.contains("ZEEV_SENHA") && d.contains("falta algo"), "{d}");
}

// ---------------------------------------------------------------------------------------------------- rotas

#[derive(Clone)]
struct EstadoTeste {
    coleta: Arc<Orquestrador>,
    banco: Banco,
    auditoria: crate::auditoria::Auditoria,
}

impl FromRef<EstadoTeste> for crate::auditoria::Auditoria {
    fn from_ref(e: &EstadoTeste) -> Self {
        e.auditoria.clone()
    }
}

impl FromRef<EstadoTeste> for Arc<Orquestrador> {
    fn from_ref(e: &EstadoTeste) -> Self {
        e.coleta.clone()
    }
}

impl FromRef<EstadoTeste> for Banco {
    fn from_ref(e: &EstadoTeste) -> Self {
        e.banco.clone()
    }
}

async fn pedir(o: &Arc<Orquestrador>, metodo: &str, uri: &str) -> (u16, Value) {
    let app = rotas::rotas::<EstadoTeste>()
        .layer(axum::middleware::from_fn(
            |mut req: Request, next: Next| async move {
                req.extensions_mut()
                    .insert(Usuario(json!({ "id": "usuario_teste", "papel": "master" })));
                next.run(req).await
            },
        ))
        .with_state(EstadoTeste {
            coleta: o.clone(),
            banco: banco(),
            // nenhuma rota daqui grava auditoria (só as de projeto): a pasta nem chega a ser criada
            auditoria: crate::auditoria::Auditoria::novo(
                std::env::temp_dir().join("central-coleta-sem-auditoria"),
                Log::novo(std::env::temp_dir().join("central-coleta-sem-log")),
            ),
        });
    let r = app
        .oneshot(
            axum::http::Request::builder()
                .method(metodo)
                .uri(uri)
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    let status = r.status().as_u16();
    let bytes = axum::body::to_bytes(r.into_body(), 1 << 20).await.unwrap();
    (status, serde_json::from_slice(&bytes).unwrap())
}

#[tokio::test]
async fn tarefa_desconhecida_409() {
    let t = Teste::novo();
    let o = t.orq();
    assert_eq!(
        pedir(&o, "POST", "/api/atualizar/naoexiste").await,
        (409, json!({ "erro": "Tarefa desconhecida: naoexiste" }))
    );
    let (s, e) = pedir(&o, "GET", "/api/atualizar").await;
    assert_eq!(s, 200);
    let chaves: Vec<&String> = e.as_object().unwrap().keys().collect();
    assert_eq!(chaves, FONTES.to_vec());
    assert_eq!(
        e["alocados"],
        json!({ "rotulo": "Alocados da contratada", "trava": "alocados", "estado": "parado" })
    );
    assert_eq!(t.subidas("zeev-coletar.mjs"), 0);
}

#[tokio::test]
async fn parar_o_que_nao_roda_409() {
    let t = Teste::novo();
    let o = t.orq();
    for uri in [
        "/api/atualizar/zeev",
        "/api/atualizar/naoexiste",
        "/api/atualizar/tudo",
    ] {
        assert_eq!(
            pedir(&o, "DELETE", uri).await,
            (409, json!({ "erro": "Não está rodando nem na fila." })),
            "{uri}"
        );
    }
}

// ---------------------------------------------------------------------------------------------------- Outlook na nuvem

/// A ponte da nuvem com a campainha falsa (nada sai da máquina), na pasta do teste.
fn ponte_de(t: &Teste) -> Arc<Ponte> {
    let tocar: crate::ponte::Tocar = Arc::new(|_| Box::pin(async { Ok(()) }));
    Ponte::novo(
        Arquivos::novo(t.raiz.join("local")),
        Snapshots::novo(t.raiz.join("dados")),
        "http://127.0.0.1:9/".into(),
        Arc::new(|| Utc::now().timestamp_millis()),
        tocar,
        Log::novo(t.raiz.join("logs")),
    )
}

async fn ponte_com_chave(t: &Teste) -> Arc<Ponte> {
    let p = ponte_de(t);
    p.gerar_chave().await.unwrap();
    p
}

/// Tarefas dos pedidos que a ponte tem para o PC.
fn pedidos_da_ponte(p: &Ponte) -> Vec<String> {
    p.estado()["pedidos"]
        .as_array()
        .unwrap()
        .iter()
        .map(|x| x["tarefa"].as_str().unwrap_or_default().to_string())
        .collect()
}

struct NuvemFalsa {
    nuvem: Arc<NuvemOutlook>,
    relogio: Arc<std::sync::atomic::AtomicI64>,
    chamadas: Arc<std::sync::atomic::AtomicUsize>,
}

/// A tarefa do Outlook na nuvem com um `Disparar` falso que só conta e um relógio falso que começa agora.
fn nuvem_falsa(t: &Teste) -> NuvemFalsa {
    use std::sync::atomic::{AtomicI64, AtomicUsize, Ordering};
    let relogio = Arc::new(AtomicI64::new(Utc::now().timestamp_millis()));
    let chamadas = Arc::new(AtomicUsize::new(0));
    let c = chamadas.clone();
    let disparar: crate::outlook_nuvem::Disparar = Arc::new(move || {
        c.fetch_add(1, Ordering::SeqCst);
        Box::pin(async { Ok(()) })
    });
    let r = relogio.clone();
    let nuvem = NuvemOutlook::novo(
        disparar,
        Arc::new(move || r.load(Ordering::SeqCst)),
        Log::novo(t.raiz.join("logs")),
    );
    NuvemFalsa {
        nuvem,
        relogio,
        chamadas,
    }
}

impl NuvemFalsa {
    fn chamadas(&self) -> usize {
        self.chamadas.load(std::sync::atomic::Ordering::SeqCst)
    }
}

/// Espera as fontes locais da rodada terminarem (para o teste não deixar coletor rodando).
async fn esperar_a_rodada(o: &Orquestrador) {
    esperar(o, |e| RODADA_LINUX.iter().all(|f| terminou(e, f))).await;
}

#[tokio::test]
async fn outlook_com_nuvem_dispara_a_nuvem_e_nao_a_ponte() {
    let t = Teste::novo();
    let o = t.orq();
    let p = ponte_com_chave(&t).await;
    o.usar_ponte(p.clone());
    let n = nuvem_falsa(&t);
    o.usar_outlook_nuvem(n.nuvem.clone());
    assert!(o.outlook_nuvem().is_some());
    let v = o.iniciar("outlook", false).unwrap();
    assert_eq!(v["estado"], "rodando");
    assert_eq!(v["rotulo"], "Outlook");
    assert_eq!(v["trava"], "outlook");
    assert_eq!(v["fim"], Value::Null);
    assert_eq!(v["alertas"], json!([]));
    esperar_que(|| n.chamadas() == 1, "o disparo da nuvem").await;
    assert!(pedidos_da_ponte(&p).is_empty());
    assert_eq!(estado_de(&o, "outlook")["estado"], "rodando");
    // o segundo clique não dispara de novo
    o.iniciar("outlook", false).unwrap();
    tokio::time::sleep(Duration::from_millis(50)).await;
    assert_eq!(n.chamadas(), 1);
    // parar marca interrompido (a tarefa na nuvem não é cancelada)
    assert!(o.interromper("outlook").await);
    assert_eq!(estado_de(&o, "outlook")["estado"], "interrompido");
    assert!(!o.interromper("outlook").await);
}

#[tokio::test]
async fn rodada_tudo_com_nuvem_dispara_uma_vez() {
    let t = Teste::novo();
    let o = t.orq();
    let p = ponte_com_chave(&t).await;
    o.usar_ponte(p.clone());
    let n = nuvem_falsa(&t);
    o.usar_outlook_nuvem(n.nuvem.clone());
    o.iniciar("tudo", false).unwrap();
    o.iniciar("outlook", false).unwrap();
    esperar_que(|| n.chamadas() >= 1, "o disparo da nuvem").await;
    tokio::time::sleep(Duration::from_millis(50)).await;
    assert_eq!(n.chamadas(), 1);
    // o Outlook não vira pedido; as outras fontes do PC viram
    let pedidos = pedidos_da_ponte(&p);
    assert!(!pedidos.contains(&"outlook".to_string()), "{pedidos:?}");
    assert!(pedidos.contains(&"demandas".to_string()), "{pedidos:?}");
    assert_eq!(estado_de(&o, "outlook")["estado"], "rodando");
    esperar_a_rodada(&o).await;
}

#[tokio::test]
async fn rodada_da_agenda_nao_dispara_a_nuvem() {
    let t = Teste::novo();
    let o = t.orq();
    let p = ponte_com_chave(&t).await;
    o.usar_ponte(p.clone());
    let n = nuvem_falsa(&t);
    o.usar_outlook_nuvem(n.nuvem.clone());
    o.iniciar("web", true).unwrap();
    tokio::time::sleep(Duration::from_millis(100)).await;
    assert_eq!(n.chamadas(), 0);
    // só a fonte de reserva vira pedido (etapa 10: a rodada do PC não coleta mais as demandas)
    assert_eq!(pedidos_da_ponte(&p), vec!["demandas".to_string()]);
    assert_eq!(estado_de(&o, "outlook")["estado"], "parado");
    esperar_a_rodada(&o).await;
}

#[tokio::test]
async fn sem_nuvem_outlook_continua_na_ponte() {
    let t = Teste::novo();
    let o = t.orq();
    let p = ponte_com_chave(&t).await;
    o.usar_ponte(p.clone());
    assert!(o.outlook_nuvem().is_none());
    o.iniciar("outlook", false).unwrap();
    assert_eq!(pedidos_da_ponte(&p), vec!["outlook".to_string()]);
    assert_eq!(estado_de(&o, "outlook")["estado"], "ponte");
}

/// O botão pela rota: 202 `rodando`; sem entrega em 3 min, o GET mostra o erro.
#[tokio::test]
async fn botao_mostra_sem_resposta_em_3_min() {
    let t = Teste::novo();
    let o = t.orq();
    let n = nuvem_falsa(&t);
    o.usar_outlook_nuvem(n.nuvem.clone());
    let (s, v) = pedir(&o, "POST", "/api/atualizar/outlook").await;
    assert_eq!(s, 202, "{v}");
    assert_eq!(v["estado"], "rodando");
    esperar_que(|| n.chamadas() == 1, "o disparo da nuvem").await;
    n.relogio
        .fetch_add(181_000, std::sync::atomic::Ordering::SeqCst);
    let (s, e) = pedir(&o, "GET", "/api/atualizar").await;
    assert_eq!(s, 200);
    assert_eq!(e["outlook"]["estado"], "erro");
    assert_eq!(
        e["outlook"]["alertas"],
        json!(["Sem resposta da nuvem em 3 min"])
    );
    assert_eq!(e["outlook"]["rotulo"], "Outlook");
    // o botão volta a disparar
    let (s, v) = pedir(&o, "POST", "/api/atualizar/outlook").await;
    assert_eq!((s, v["estado"].clone()), (202, json!("rodando")));
    esperar_que(|| n.chamadas() == 2, "o segundo disparo").await;
}
