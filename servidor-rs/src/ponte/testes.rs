//! Testes da ponte com relógio e campainha falsos: nenhum pedido sai da máquina.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::{Arc, Mutex};

use serde_json::{json, Value};

use super::*;

const NTFY: &str = "http://127.0.0.1:9/";

struct T {
    _pasta: tempfile::TempDir,
    raiz: PathBuf,
    relogio: Arc<AtomicI64>,
    toques: Arc<Mutex<Vec<String>>>,
    falhar: Arc<AtomicBool>,
    ponte: Arc<Ponte>,
}

impl T {
    async fn novo() -> T {
        let pasta = tempfile::tempdir().unwrap();
        let raiz = pasta.path().to_path_buf();
        let relogio = Arc::new(AtomicI64::new(chrono::Utc::now().timestamp_millis()));
        let toques = Arc::new(Mutex::new(Vec::new()));
        let falhar = Arc::new(AtomicBool::new(false));
        let ponte = criar(&raiz, &relogio, &toques, &falhar);
        T {
            _pasta: pasta,
            raiz,
            relogio,
            toques,
            falhar,
            ponte,
        }
    }

    /// Com a chave gerada (sem ela nada vai para a campainha).
    async fn com_chave() -> (T, String, String) {
        let t = T::novo().await;
        let (chave, topico) = t.ponte.gerar_chave().await.unwrap();
        (t, chave, topico)
    }

    /// A mesma pasta, como depois de reiniciar o servidor.
    fn reiniciar(&self) -> Arc<Ponte> {
        criar(&self.raiz, &self.relogio, &self.toques, &self.falhar)
    }

    fn passar(&self, ms: i64) {
        self.relogio.fetch_add(ms, Ordering::SeqCst);
    }

    /// Espera as campainhas que já saíram (são tarefas soltas do tokio).
    async fn toques(&self) -> Vec<String> {
        for _ in 0..20 {
            tokio::task::yield_now().await;
        }
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        self.toques.lock().unwrap().clone()
    }

    fn linhas_do_log(&self, trecho: &str) -> usize {
        let Ok(dir) = std::fs::read_dir(self.raiz.join("logs")) else {
            return 0;
        };
        dir.flatten()
            .map(|e| std::fs::read_to_string(e.path()).unwrap_or_default())
            .map(|t| t.lines().filter(|l| l.contains(trecho)).count())
            .sum()
    }
}

fn criar(
    raiz: &Path,
    relogio: &Arc<AtomicI64>,
    toques: &Arc<Mutex<Vec<String>>>,
    falhar: &Arc<AtomicBool>,
) -> Arc<Ponte> {
    let r = relogio.clone();
    let (tq, f) = (toques.clone(), falhar.clone());
    let tocar: Tocar = Arc::new(move |url: String| {
        tq.lock().unwrap().push(url);
        let falha = f.load(Ordering::SeqCst);
        Box::pin(async move {
            if falha {
                Err(String::from("HTTP 503"))
            } else {
                Ok(())
            }
        })
    });
    Ponte::novo(
        Arquivos::novo(raiz.join("local")),
        Snapshots::novo(raiz.join("dados")),
        NTFY.into(),
        Arc::new(move || r.load(Ordering::SeqCst)),
        tocar,
        Log::novo(raiz.join("logs")),
    )
}

fn pedido<'a>(estado: &'a Value, tarefa: &str) -> &'a Value {
    estado["pedidos"]
        .as_array()
        .unwrap()
        .iter()
        .find(|p| p["tarefa"] == tarefa)
        .unwrap_or_else(|| panic!("sem pedido de {tarefa} em {estado}"))
}

#[tokio::test]
async fn dois_cliques_um_pedido_e_uma_campainha() {
    let (t, _, topico) = T::com_chave().await;
    let a = t.ponte.enfileirar("sap", "SAP").unwrap();
    let b = t.ponte.enfileirar("sap", "SAP").unwrap();
    assert_eq!(a["id"], b["id"]);
    assert_eq!(a["rotulo"], "SAP");
    assert_eq!(a["situacao"], "pendente");
    assert_eq!(a["id"].as_str().unwrap().len(), 16);
    assert_eq!(
        t.toques().await,
        vec![format!("http://127.0.0.1:9/{topico}")]
    );
    // já com o PC: o clique de novo toca para o PC conferir o que roda, sem pedido novo
    t.ponte.proximo(None).unwrap();
    let c = t.ponte.enfileirar("sap", "SAP").unwrap();
    assert_eq!(c["id"], a["id"]);
    assert_eq!(c["situacao"], "rodando");
    assert_eq!(t.toques().await.len(), 2);
    assert_eq!(t.ponte.estado()["pedidos"].as_array().unwrap().len(), 1);
}

#[tokio::test]
async fn sem_chave_nada_desvia_nem_toca() {
    let t = T::novo().await;
    assert!(!t.ponte.tem_chave());
    assert!(!t.ponte.desviar("sap"));
    assert!(!t.ponte.conferir_chave(&"A".repeat(43)));
    t.ponte.enfileirar("sap", "SAP").unwrap();
    assert!(t.toques().await.is_empty());
}

#[tokio::test]
async fn chave_so_o_hash_no_disco_e_a_anterior_deixa_de_valer() {
    let (t, chave, topico) = T::com_chave().await;
    assert!(formato_de_chave(&chave) && formato_de_chave(&topico) && chave != topico);
    assert!(t.ponte.conferir_chave(&chave));
    assert!(!t.ponte.conferir_chave("curta"));
    let disco = std::fs::read_to_string(t.raiz.join("local/ponte-chave.json")).unwrap();
    assert!(!disco.contains(&chave));
    let v: Value = serde_json::from_str(&disco).unwrap();
    assert_eq!(v["hash"], hex(&Sha256::digest(chave.as_bytes())));
    assert_eq!(v["topico"], topico);
    assert!(disco.starts_with("{\n  \"hash\": ") && disco.ends_with("}\n"));
    let (nova, _) = t.ponte.gerar_chave().await.unwrap();
    assert!(!t.ponte.conferir_chave(&chave));
    assert!(t.ponte.conferir_chave(&nova));
    assert!(
        t.ponte.desviar("sap-rcs") && t.ponte.desviar("rc:123") && t.ponte.desviar("cronogramas")
    );
    assert!(!t.ponte.desviar("zeev") && !t.ponte.desviar("tudo") && !t.ponte.desviar("sap-rodada"));
}

#[tokio::test]
async fn demandas_vao_ao_pc_so_de_reserva() {
    // etapa 10: sem o cliente do MCP e a sessão em dia na nuvem, as demandas vão ao PC; com eles, ficam aqui
    let (t, _, _) = T::com_chave().await;
    assert!(t.ponte.desviar("demandas") && t.ponte.desviar("outlook"));
    if std::env::var_os("DEMANDAS_MCP_DIR").is_some() {
        return;
    }
    let local = t.raiz.join("local");
    let mcp = local.join("mcp-demandas");
    std::fs::create_dir_all(&mcp).unwrap();
    for a in demandas_nuvem::ARQUIVOS_CLIENTE {
        std::fs::write(mcp.join(a), "").unwrap();
    }
    let agora = chrono::Utc::now();
    let iso = |d: chrono::DateTime<chrono::Utc>| d.to_rfc3339();
    let marca =
        json!({ "renovadaEm": iso(agora), "sessaoAte": iso(agora + chrono::Duration::hours(20)) });
    std::fs::write(local.join(demandas_nuvem::ARQ_MARCA), marca.to_string()).unwrap();
    assert!(t.ponte.demandas_na_nuvem());
    assert!(!t.ponte.desviar("demandas") && t.ponte.desviar("outlook"));
    // a nuvem levou "vencida": volta ao PC até a próxima renovação
    let mut m = marca.clone();
    m["vencidaEm"] = json!(iso(agora + chrono::Duration::seconds(1)));
    std::fs::write(local.join(demandas_nuvem::ARQ_MARCA), m.to_string()).unwrap();
    assert!(t.ponte.desviar("demandas"));
    // o snapshot das demandas que o PC manda continua aceito (fonte de reserva)
    assert!(eh_fonte_da_ponte("demandas") && !eh_fonte_da_ponte("zeev"));
}

#[tokio::test]
async fn pendente_sem_pc_em_60s_vira_sem_conexao() {
    let (t, _, _) = T::com_chave().await;
    t.ponte.enfileirar("outlook", "Outlook").unwrap();
    t.passar(PRAZO_PEGAR_MS);
    assert_eq!(pedido(&t.ponte.estado(), "outlook")["situacao"], "pendente");
    t.passar(1);
    let e = t.ponte.estado();
    assert_eq!(pedido(&e, "outlook")["situacao"], "erro");
    assert_eq!(pedido(&e, "outlook")["erro"], SEM_CONEXAO_PC);
    let botoes = t.ponte.estados_das_tarefas();
    assert_eq!(botoes["outlook"]["estado"], "erro");
    assert_eq!(botoes["outlook"]["motivo"], SEM_CONEXAO_PC);
    assert_eq!(botoes["outlook"]["alertas"], json!([SEM_CONEXAO_PC]));
    // o PC que chega depois não pega o pedido vencido
    assert_eq!(t.ponte.proximo(None), None);
}

#[tokio::test]
async fn rodando_ha_2h_expira() {
    let (t, _, _) = T::com_chave().await;
    t.ponte.enfileirar("sap", "SAP").unwrap();
    let p = t.ponte.proximo(None).unwrap();
    t.passar(PRAZO_PEDIDO_MS);
    assert_eq!(pedido(&t.ponte.estado(), "sap")["situacao"], "rodando");
    t.passar(1);
    assert_eq!(pedido(&t.ponte.estado(), "sap")["erro"], NAO_TERMINOU);
    assert_eq!(
        t.ponte
            .concluir(p["id"].as_str().unwrap(), true, None, None),
        None
    );
}

#[tokio::test]
async fn pc_pede_duas_vezes_nao_reentrega() {
    let (t, _, _) = T::com_chave().await;
    t.ponte.enfileirar("sap", "SAP").unwrap();
    let p = t.ponte.proximo(None).unwrap();
    assert_eq!(p, json!({ "id": p["id"], "tarefa": "sap" }));
    assert_eq!(t.ponte.proximo(None), None);
    let id = p["id"].as_str().unwrap().to_string();
    t.passar(FOLGA_RODANDO_MS + 1);
    assert_eq!(t.ponte.proximo(Some(vec![id])), None);
    assert_eq!(pedido(&t.ponte.estado(), "sap")["situacao"], "rodando");
}

#[tokio::test]
async fn rodando_que_o_pc_nao_tem_cai_depois_de_30s() {
    let (t, _, _) = T::com_chave().await;
    t.ponte.enfileirar("sap", "SAP").unwrap();
    t.ponte.proximo(None).unwrap();
    t.passar(FOLGA_RODANDO_MS);
    t.ponte.proximo(Some(vec![]));
    assert_eq!(pedido(&t.ponte.estado(), "sap")["situacao"], "rodando");
    t.passar(1);
    t.ponte.proximo(Some(vec![]));
    let e = t.ponte.estado();
    assert_eq!(pedido(&e, "sap")["situacao"], "erro");
    assert_eq!(pedido(&e, "sap")["erro"], PC_PAROU);
}

#[tokio::test]
async fn concluir_duas_vezes_404() {
    let (t, _, _) = T::com_chave().await;
    t.ponte.enfileirar("sap", "SAP").unwrap();
    let id = t.ponte.proximo(None).unwrap()["id"]
        .as_str()
        .unwrap()
        .to_string();
    let p = t.ponte.concluir(&id, true, None, None).unwrap();
    assert_eq!(p["situacao"], "ok");
    let chaves: Vec<&str> = p.as_object().unwrap().keys().map(String::as_str).collect();
    assert_eq!(
        chaves,
        [
            "id",
            "tarefa",
            "rotulo",
            "situacao",
            "pedidoEm",
            "iniciadoEm",
            "prazoEm",
            "fimEm"
        ]
    );
    assert_eq!(t.ponte.concluir(&id, true, None, None), None);
    assert_eq!(t.ponte.concluir("0123456789abcdef", true, None, None), None);
    assert_eq!(t.ponte.estados_das_tarefas()["sap"]["estado"], "ok");
}

#[tokio::test]
async fn resultado_acima_de_8mb_vira_erro() {
    let (t, _, _) = T::com_chave().await;
    let id = t.ponte.pedir_acao("demandas:sessao", json!({})).unwrap();
    let p = t.ponte.proximo(None).unwrap();
    assert_eq!(
        p,
        json!({ "id": id, "tarefa": "demandas:sessao", "carga": {} })
    );
    // a string com as aspas passa de 8 MiB em JSON
    let grande = json!("x".repeat(LIMITE_RESULTADO - 1));
    let c = t.ponte.concluir(&id, true, None, Some(grande)).unwrap();
    assert_eq!(c["situacao"], "erro");
    assert_eq!(c["erro"], RESPOSTA_GRANDE);
    assert!(c.get("resultado").is_none() && c.get("carga").is_none());
    let r = t
        .ponte
        .aguardar(&id, std::time::Duration::ZERO)
        .await
        .unwrap();
    assert_eq!(r, json!({ "situacao": "erro", "erro": RESPOSTA_GRANDE }));
    // ação que cabe: o resultado e o resumo do download ficam até alguém ler
    let id2 = t
        .ponte
        .pedir_acao(
            "greendocs:baixar",
            json!({ "projeto": { "id": "p1" }, "docIds": [1, 2, 3] }),
        )
        .unwrap();
    t.ponte.proximo(None).unwrap();
    assert!(t
        .ponte
        .progresso(&id2, &json!({ "feitos": 2.7, "falhas": -1, "total": "3" })));
    let a = t.ponte.andamento("greendocs:baixar", "p1").unwrap();
    assert_eq!(
        (a["feitos"].clone(), a["falhas"].clone(), a["total"].clone()),
        (json!(2), json!(0), json!(3))
    );
    let res = json!({ "feitos": ["a", "b"], "falhas": ["c"] });
    t.ponte
        .concluir(&id2, true, None, Some(res.clone()))
        .unwrap();
    let a = t.ponte.andamento("greendocs:baixar", "p1").unwrap();
    assert_eq!(a["situacao"], "ok");
    assert_eq!(
        (a["feitos"].clone(), a["total"].clone()),
        (json!(2), json!(3))
    );
    let r = t
        .ponte
        .aguardar(&id2, std::time::Duration::ZERO)
        .await
        .unwrap();
    assert_eq!(r, json!({ "situacao": "ok", "resultado": res }));
    assert!(!t.ponte.progresso(&id2, &json!({ "feitos": 1 })));
    assert_eq!(
        t.ponte.pedir_acao("sap", json!({})).unwrap_err().status,
        StatusCode::BAD_REQUEST
    );
    let carga_grande = json!({ "x": "y".repeat(LIMITE_CARGA) });
    assert_eq!(
        t.ponte
            .pedir_acao("sap:abrir", carga_grande)
            .unwrap_err()
            .mensagem,
        "Dados da ação inválidos"
    );
}

#[tokio::test]
async fn falha_de_fonte_grava_falha_json() {
    let (t, _, _) = T::com_chave().await;
    t.ponte.enfileirar("outlook", "Outlook").unwrap();
    let id = t.ponte.proximo(None).unwrap()["id"]
        .as_str()
        .unwrap()
        .to_string();
    let p = t
        .ponte
        .concluir(&id, false, Some("falha inventada".into()), None)
        .unwrap();
    assert_eq!(p["erro"], "falha inventada");
    t.ponte.gravado().await;
    let falha: Value = serde_json::from_str(
        &std::fs::read_to_string(t.raiz.join("dados/integracoes/outlook/falha.json")).unwrap(),
    )
    .unwrap();
    assert_eq!(falha["erro"], "falha inventada");
    assert_eq!(falha["pc"], "PC pela ponte");
    // erro vazio vira a mensagem padrão, cortada em 300
    t.ponte.enfileirar("sap", "SAP").unwrap();
    let id = t.ponte.proximo(None).unwrap()["id"]
        .as_str()
        .unwrap()
        .to_string();
    assert_eq!(
        t.ponte
            .concluir(&id, false, Some(String::new()), None)
            .unwrap()["erro"],
        "a coleta falhou no PC"
    );
    t.ponte.enfileirar("sap-rcs", "").unwrap();
    let id = t.ponte.proximo(None).unwrap()["id"]
        .as_str()
        .unwrap()
        .to_string();
    let longo = t
        .ponte
        .concluir(&id, false, Some("e".repeat(400)), None)
        .unwrap();
    assert_eq!(longo["erro"].as_str().unwrap().len(), 300);
    t.ponte.gravado().await;
    // parte do SAP não é fonte: sem falha.json dela
    assert!(!t.raiz.join("dados/integracoes/sap-rcs").exists());
}

#[tokio::test]
async fn fila_cheia_429() {
    let (t, _, _) = T::com_chave().await;
    for _ in 0..LIMITE_PEDIDOS_VIVOS {
        t.ponte.pedir_acao("demandas:criar", json!({})).unwrap();
    }
    let e = t.ponte.pedir_acao("demandas:criar", json!({})).unwrap_err();
    assert_eq!(
        e,
        ErroPonte::novo(StatusCode::TOO_MANY_REQUESTS, MUITOS_PEDIDOS)
    );
    assert_eq!(
        t.ponte.enfileirar("sap", "SAP").unwrap_err().status,
        StatusCode::TOO_MANY_REQUESTS
    );
    // vencidos saem da conta
    t.passar(PRAZO_PEGAR_MS + 1);
    assert!(t.ponte.enfileirar("sap", "SAP").is_ok());
}

#[tokio::test]
async fn historico_fica_em_50_sem_tirar_vivo() {
    let (t, _, _) = T::com_chave().await;
    for i in 0..60 {
        let id = t
            .ponte
            .pedir_acao("demandas:criar", json!({ "n": i }))
            .unwrap();
        t.ponte.proximo(None).unwrap();
        t.ponte.concluir(&id, true, None, None).unwrap();
    }
    t.ponte.enfileirar("sap", "SAP").unwrap();
    t.ponte.gravado().await;
    let fila: Value = serde_json::from_str(
        &std::fs::read_to_string(t.raiz.join("local/ponte-fila.json")).unwrap(),
    )
    .unwrap();
    let l = fila["pedidos"].as_array().unwrap();
    assert_eq!(l.len(), 50);
    assert_eq!(l.last().unwrap()["tarefa"], "sap");
    assert_eq!(t.ponte.estado()["pedidos"].as_array().unwrap().len(), 20);
}

#[tokio::test]
async fn cancelar_tira_pendente_e_rodando_menos_no_tudo() {
    let (t, _, _) = T::com_chave().await;
    t.ponte.enfileirar("sap", "SAP").unwrap();
    t.ponte.enfileirar("outlook", "Outlook").unwrap();
    t.ponte.proximo(None).unwrap();
    assert!(t.ponte.cancelar("tudo"));
    let e = t.ponte.estado();
    assert_eq!(pedido(&e, "outlook")["situacao"], "cancelado");
    assert_eq!(pedido(&e, "sap")["situacao"], "rodando");
    assert!(!t.ponte.cancelar("tudo"));
    assert!(t.ponte.cancelar("sap"));
    assert_eq!(pedido(&t.ponte.estado(), "sap")["situacao"], "cancelado");
    assert!(!t.ponte.cancelar("sap"));
    // cancelado some dos botões
    let botoes = t.ponte.estados_das_tarefas();
    assert!(botoes.get("sap").is_none() && botoes.get("outlook").is_none());
}

#[tokio::test]
async fn reinicio_rele_a_fila_do_disco() {
    let (t, _, _) = T::com_chave().await;
    t.ponte.enfileirar("outlook", "Outlook").unwrap();
    t.ponte.enfileirar("sap", "SAP").unwrap();
    t.ponte.proximo(None).unwrap();
    t.ponte.gravado().await;
    let texto = std::fs::read_to_string(t.raiz.join("local/ponte-fila.json")).unwrap();
    assert!(
        texto.starts_with("{\n  \"pcVistoEm\": \"") && texto.ends_with("}\n"),
        "{texto}"
    );
    t.passar(PRAZO_PEGAR_MS + 1);
    let nova = t.reiniciar();
    assert!(nova.tem_chave());
    let e = nova.estado();
    assert_eq!(
        e["pcVistoEm"],
        json!(serde_json::from_str::<Value>(&texto).unwrap()["pcVistoEm"])
    );
    // o que o PC pegou segue rodando; o que ninguém pegou em 60 s vira "Sem conexão com o PC"
    assert_eq!(pedido(&e, "outlook")["situacao"], "rodando");
    assert_eq!(pedido(&e, "sap")["erro"], SEM_CONEXAO_PC);
    nova.gravado().await;
    // arquivo estranho é ignorado (fila vazia, como o Node)
    std::fs::write(t.raiz.join("local/ponte-fila.json"), "{ruim").unwrap();
    assert_eq!(t.reiniciar().estado()["pedidos"], json!([]));
}

#[tokio::test]
async fn campainha_fora_loga_uma_vez() {
    let (t, _, _) = T::com_chave().await;
    t.falhar.store(true, Ordering::SeqCst);
    for f in ["sap", "outlook", "demandas"] {
        t.ponte.enfileirar(f, "").unwrap();
    }
    assert_eq!(t.toques().await.len(), 3);
    assert_eq!(t.linhas_do_log("não deu para tocar a campainha do PC"), 1);
    t.falhar.store(false, Ordering::SeqCst);
    t.ponte.enfileirar("cronogramas", "").unwrap();
    t.ponte.enfileirar("arquivos", "").unwrap();
    t.toques().await;
    assert_eq!(t.linhas_do_log("campainha do PC voltou a tocar"), 1);
    // a chave e o tópico nunca vão para o log
    let topico = t.ponte.trava().chave["topico"]
        .as_str()
        .unwrap()
        .to_string();
    assert_eq!(t.linhas_do_log(&topico), 0);
}

#[tokio::test]
async fn sap_ok_supera_erro_velho_de_parte() {
    let (t, _, _) = T::com_chave().await;
    t.ponte.enfileirar("sap-rcs", "").unwrap();
    let id = t.ponte.proximo(None).unwrap()["id"]
        .as_str()
        .unwrap()
        .to_string();
    t.ponte
        .concluir(&id, false, Some("parte falhou".into()), None);
    assert_eq!(t.ponte.estados_das_tarefas()["sap-rcs"]["estado"], "erro");
    t.passar(1000);
    t.ponte.enfileirar("sap", "SAP").unwrap();
    let id = t.ponte.proximo(None).unwrap()["id"]
        .as_str()
        .unwrap()
        .to_string();
    t.passar(1000);
    let ok = t.ponte.concluir(&id, true, None, None).unwrap();
    let b = t.ponte.estados_das_tarefas();
    assert_eq!(
        b["sap-rcs"],
        json!({ "estado": "ok", "inicio": ok["iniciadoEm"], "fim": ok["fimEm"], "alertas": [] })
    );
    // um SAP novo rodando não traz o erro velho de volta
    t.passar(1000);
    t.ponte.enfileirar("sap", "SAP").unwrap();
    t.ponte.proximo(None).unwrap();
    let b = t.ponte.estados_das_tarefas();
    assert_eq!(b["sap-rcs"]["estado"], "ok");
    assert_eq!(b["sap"]["estado"], "ponte");
    assert_eq!(b["sap"]["ponte"]["situacao"], "rodando");
}

#[tokio::test]
async fn snapshot_mais_velho_409_e_data_longe_400() {
    let t = T::novo().await;
    let hoje = data_local(t.relogio.load(Ordering::SeqCst));
    let ontem = data_local(t.relogio.load(Ordering::SeqCst) - DIA_MS);
    let snap = |d: &str| json!({ "snapshot": { "data": d, "emails": [] } });
    let r = t
        .ponte
        .receber_snapshot(
            "outlook",
            &json!({ "snapshot": { "data": hoje }, "alertas": ["Outlook: aviso"] }),
            true,
        )
        .await
        .unwrap();
    assert_eq!(r, json!({ "gravado": true }));
    let rotina: Value = serde_json::from_str(
        &std::fs::read_to_string(t.raiz.join("dados/integracoes/rotina.json")).unwrap(),
    )
    .unwrap();
    assert_eq!(rotina["porFonte"]["outlook"], json!(["Outlook: aviso"]));
    let e = t
        .ponte
        .receber_snapshot("outlook", &snap(&ontem), true)
        .await
        .unwrap_err();
    assert_eq!(
        e,
        ErroPonte::novo(
            StatusCode::CONFLICT,
            "Snapshot mais velho que o atual da fonte"
        )
    );
    let longe = |m: &str| ErroPonte::novo(StatusCode::BAD_REQUEST, m);
    assert_eq!(
        t.ponte
            .receber_snapshot("outlook", &snap("2020-01-01"), true)
            .await,
        Err(longe("Snapshot com data longe de hoje"))
    );
    let depois = data_local(t.relogio.load(Ordering::SeqCst) + 2 * DIA_MS);
    assert_eq!(
        t.ponte
            .receber_snapshot("outlook", &snap(&depois), true)
            .await,
        Err(longe("Snapshot com data longe de hoje"))
    );
    assert_eq!(
        t.ponte
            .receber_snapshot("outlook", &snap("2026-02-30"), true)
            .await,
        Err(longe("Snapshot sem data válida"))
    );
    assert_eq!(
        t.ponte
            .receber_snapshot("outlook", &json!({ "snapshot": "x" }), true)
            .await,
        Err(longe("Corpo sem o snapshot"))
    );
    assert_eq!(
        t.ponte
            .receber_snapshot("outlook", &Value::Null, true)
            .await,
        Err(longe("Corpo sem o snapshot"))
    );
    let alertas = json!({ "snapshot": { "data": hoje }, "alertas": [1] });
    assert_eq!(
        t.ponte.receber_snapshot("outlook", &alertas, true).await,
        Err(longe("Alertas inválidos"))
    );
    assert_eq!(
        t.ponte.receber_snapshot("zeev", &snap(&hoje), true).await,
        Err(ErroPonte::novo(
            StatusCode::NOT_FOUND,
            "Fonte fora da ponte"
        ))
    );
    // o mesmo conteúdo não é regravado; o PC foi visto
    assert_eq!(
        t.ponte
            .receber_snapshot("outlook", &json!({ "snapshot": { "data": hoje } }), true)
            .await,
        Ok(json!({ "gravado": false }))
    );
    assert!(t.ponte.estado()["pcVistoEm"].is_string());
}

/// Dois envios ao mesmo tempo, o mais velho chegando por último à gravação: o mais novo fica e o velho leva o 409.
/// A trava do ultimo.json fica presa pelo teste até os dois envios estarem esperando por ela, o novo primeiro.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn envios_juntos_o_mais_velho_nao_passa_por_cima() {
    let t = T::novo().await;
    let agora = t.relogio.load(Ordering::SeqCst);
    let (hoje, ontem) = (data_local(agora), data_local(agora - DIA_MS));
    let dados = Arquivos::novo(t.raiz.join("dados"));
    let (soltar_tx, soltar_rx) = std::sync::mpsc::channel::<()>();
    let (presa_tx, presa_rx) = std::sync::mpsc::channel::<()>();
    let trava = std::thread::spawn(move || {
        dados
            .com_trava("integracoes/outlook/ultimo.json", || {
                presa_tx.send(()).unwrap();
                soltar_rx.recv().unwrap();
            })
            .unwrap();
    });
    presa_rx.recv().unwrap();
    let envio = |d: String| {
        let p = t.ponte.clone();
        tokio::spawn(async move {
            p.receber_snapshot(
                "outlook",
                &json!({ "snapshot": { "data": d, "de": d } }),
                true,
            )
            .await
        })
    };
    let novo = envio(hoje.clone());
    tokio::time::sleep(std::time::Duration::from_millis(300)).await;
    let velho = envio(ontem.clone());
    tokio::time::sleep(std::time::Duration::from_millis(300)).await;
    soltar_tx.send(()).unwrap();
    trava.join().unwrap();
    assert_eq!(novo.await.unwrap(), Ok(json!({ "gravado": true })));
    assert_eq!(
        velho.await.unwrap(),
        Err(ErroPonte::novo(
            StatusCode::CONFLICT,
            "Snapshot mais velho que o atual da fonte"
        ))
    );
    let ultimo: Value = serde_json::from_str(
        &std::fs::read_to_string(t.raiz.join("dados/integracoes/outlook/ultimo.json")).unwrap(),
    )
    .unwrap();
    assert_eq!(ultimo["data"], json!(hoje));
}

/// A entrega da tarefa na nuvem (`do_pc == false`) grava igual, mas o PC não aparece como visto.
#[tokio::test]
async fn snapshot_da_nuvem_nao_marca_o_pc_visto() {
    let (t, _, _) = T::com_chave().await;
    let hoje = data_local(t.relogio.load(Ordering::SeqCst));
    assert_eq!(t.ponte.estado()["pcVistoEm"], Value::Null);
    assert_eq!(
        t.ponte
            .receber_snapshot("outlook", &json!({ "snapshot": { "data": hoje } }), false)
            .await,
        Ok(json!({ "gravado": true }))
    );
    assert_eq!(t.ponte.estado()["pcVistoEm"], Value::Null);
    // depois de reiniciar também não (nada foi para a fila em disco)
    assert_eq!(t.reiniciar().estado()["pcVistoEm"], Value::Null);
    let ultimo: Value = serde_json::from_str(
        &std::fs::read_to_string(t.raiz.join("dados/integracoes/outlook/ultimo.json")).unwrap(),
    )
    .unwrap();
    assert_eq!(ultimo["data"], json!(hoje));
    // erro da nuvem também não marca
    assert!(t
        .ponte
        .receber_snapshot("outlook", &json!({}), false)
        .await
        .is_err());
    assert_eq!(t.ponte.estado()["pcVistoEm"], Value::Null);
    // a do PC marca
    t.ponte
        .receber_snapshot("outlook", &json!({ "snapshot": { "data": hoje } }), true)
        .await
        .unwrap();
    assert!(t.ponte.estado()["pcVistoEm"].is_string());
}

#[test]
fn datas_de_calendario() {
    assert!(data_real("2026-02-28") && data_real("2024-02-29"));
    assert!(!data_real("2026-02-30") && !data_real("2026-13-01") && !data_real("0050-01-01"));
    assert!(!data_real("2026-1-01") && !data_real("2026-01-01x") && !data_real("２026-01-01"));
}

#[test]
fn acoes_iguais_as_do_node() {
    // o PC (Node) atende a fila: as duas listas têm de ser a mesma, na mesma ordem
    let arq = Path::new(env!("CARGO_MANIFEST_DIR")).join("../server/ponte.mjs");
    let texto = std::fs::read_to_string(&arq).expect("ler server/ponte.mjs");
    let linha = texto
        .lines()
        .find(|l| l.starts_with("export const ACOES_PONTE = ["))
        .expect("ACOES_PONTE no ponte.mjs");
    let dentro = &linha[linha.find('[').unwrap() + 1..linha.rfind(']').unwrap()];
    let node: Vec<&str> = dentro
        .split(',')
        .map(|s| s.trim().trim_matches('"'))
        .filter(|s| !s.is_empty())
        .collect();
    assert_eq!(node, ACOES_PONTE.to_vec());
}

// ------------------------------------------------------------------------------------------------ bruto da nuvem

/// O ajudante de verdade (servidor-rs/ajudante) com a configuração de exemplo do repositório (valores inventados).
fn ajudante_e_config() -> (PathBuf, Vec<(String, Option<std::ffi::OsString>)>) {
    let manifesto = Path::new(env!("CARGO_MANIFEST_DIR"));
    let config = manifesto.join("../config/central.exemplo.json");
    (
        manifesto.join("ajudante"),
        vec![("CENTRAL_CONFIG".into(), Some(config.into_os_string()))],
    )
}

#[tokio::test]
async fn bruto_do_outlook_vira_o_snapshot_selecionado_e_grava_igual() {
    let (t, _, _) = T::com_chave().await;
    let hoje = data_local(t.relogio.load(Ordering::SeqCst));
    let (pasta, ambiente) = ajudante_e_config();
    let corpo = json!({
        "bruto": {
            "conta": "ana@exemplo.com",
            "emails": [
                { "id": "m1", "subject": "Favor revisar", "senderName": "Fulano Teste",
                  "sender": "fulano@exemplo.com", "receivedDateTime": "2026-12-10T10:00:00", "isRead": false },
                { "id": "m2", "subject": "Aviso", "senderName": "no-reply",
                  "sender": "noreply@exemplo.com", "receivedDateTime": "2026-12-10T09:00:00", "isRead": false }
            ],
            "enviados": [],
            "agenda": [{ "id": "e1", "subject": "Reunião", "start": "2026-12-11T14:00:00", "end": "2026-12-11T15:00:00" }]
        },
        "alertas": ["aviso inventado"]
    });
    let pronto = t
        .ponte
        .snapshot_do_bruto("outlook", &corpo, &pasta, &ambiente)
        .await
        .unwrap();
    assert_eq!(pronto["alertas"], json!(["aviso inventado"]));
    assert!(pronto.get("bruto").is_none());
    let s = &pronto["snapshot"];
    assert_eq!(s["data"], json!(hoje));
    assert_eq!(s["ok"], true);
    assert_eq!(s["conta"], "ana@exemplo.com");
    assert_eq!(s["naoLidos"], 2);
    let ids: Vec<&str> = s["emails"]
        .as_array()
        .unwrap()
        .iter()
        .map(|e| e["id"].as_str().unwrap())
        .collect();
    assert_eq!(ids, ["m1"]);
    assert_eq!(s["emails"][0]["motivos"], json!(["pede retorno"]));
    assert_eq!(s["agenda"][0]["inicio"], "2026-12-11 14:00");
    assert_eq!(s["enviados"], json!([]));
    // e grava pelo mesmo caminho do `{ snapshot }`
    assert_eq!(
        t.ponte.receber_snapshot("outlook", &pronto, false).await,
        Ok(json!({ "gravado": true }))
    );
    let ultimo: Value = serde_json::from_str(
        &std::fs::read_to_string(t.raiz.join("dados/integracoes/outlook/ultimo.json")).unwrap(),
    )
    .unwrap();
    assert_eq!(ultimo["emails"][0]["id"], "m1");
}

#[tokio::test]
async fn bruto_malformado_400_sem_rodar_o_ajudante() {
    let (t, _, _) = T::com_chave().await;
    // pasta sem ajudante: se a conferência deixasse passar, o erro seria outro (500)
    let pasta = t.raiz.join("sem-ajudante");
    let ruim = |m: &str| Err(ErroPonte::novo(StatusCode::BAD_REQUEST, m));
    for (corpo, esperado) in [
        (json!({ "bruto": [] }), ruim("Bruto do Outlook inválido")),
        (json!({ "bruto": "x" }), ruim("Bruto do Outlook inválido")),
        (
            json!({ "bruto": { "conta": 1 } }),
            ruim("Bruto do Outlook inválido: conta precisa ser texto"),
        ),
        (
            json!({ "bruto": { "emails": {} } }),
            ruim("Bruto do Outlook inválido: emails precisa ser uma lista de objetos"),
        ),
        (
            json!({ "bruto": { "agenda": [1] } }),
            ruim("Bruto do Outlook inválido: agenda precisa ser uma lista de objetos"),
        ),
        (
            json!({ "bruto": { "enviados": [null] } }),
            ruim("Bruto do Outlook inválido: enviados precisa ser uma lista de objetos"),
        ),
    ] {
        assert_eq!(
            t.ponte
                .snapshot_do_bruto("outlook", &corpo, &pasta, &[])
                .await,
            esperado,
            "{corpo}"
        );
    }
    assert_eq!(
        t.ponte
            .snapshot_do_bruto("sap", &json!({ "bruto": {} }), &pasta, &[])
            .await,
        ruim("Só o Outlook aceita o bruto")
    );
    assert_eq!(
        t.ponte
            .snapshot_do_bruto("zeev", &json!({ "bruto": {} }), &pasta, &[])
            .await,
        Err(ErroPonte::novo(
            StatusCode::NOT_FOUND,
            "Fonte fora da ponte"
        ))
    );
    // ajudante que falha: 500 com mensagem fixa
    assert_eq!(
        t.ponte
            .snapshot_do_bruto("outlook", &json!({ "bruto": {} }), &pasta, &[])
            .await,
        Err(ErroPonte::novo(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Não deu para montar o snapshot do Outlook"
        ))
    );
}
