use std::sync::atomic::{AtomicI64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::http::{HeaderMap, Method, StatusCode};
use axum::response::IntoResponse;
use serde_json::Value;

use super::gatilho::{self, Gatilho};
use super::*;
use crate::coleta::Futuro;
use crate::log::Log;

const TOKEN: &str = "token-de-teste";
const T0: i64 = 1_800_000_000_000;

struct Cena {
    nuvem: Arc<NuvemOutlook>,
    relogio: Arc<AtomicI64>,
    chamadas: Arc<AtomicUsize>,
    _pasta: tempfile::TempDir,
}

/// `NuvemOutlook` com relógio falso e um `Disparar` falso que conta as chamadas e devolve `resposta`.
fn cena(resposta: Result<(), String>) -> Cena {
    let relogio = Arc::new(AtomicI64::new(T0));
    let chamadas = Arc::new(AtomicUsize::new(0));
    let r = relogio.clone();
    let c = chamadas.clone();
    let disparar: Disparar = Arc::new(move || -> Futuro<Result<(), String>> {
        c.fetch_add(1, Ordering::SeqCst);
        let resposta = resposta.clone();
        Box::pin(async move { resposta })
    });
    let pasta = tempfile::tempdir().unwrap();
    let nuvem = NuvemOutlook::novo(
        disparar,
        Arc::new(move || r.load(Ordering::SeqCst)),
        Log::novo(pasta.path().to_path_buf()),
    );
    Cena {
        nuvem,
        relogio,
        chamadas,
        _pasta: pasta,
    }
}

fn iso(ms: i64) -> String {
    chrono::DateTime::<chrono::Utc>::from_timestamp_millis(ms)
        .unwrap()
        .to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

/// Espera (até 1 s) o estado da tarefa chegar a `alvo`.
async fn esperar_estado(n: &NuvemOutlook, alvo: &str) -> Value {
    for _ in 0..100 {
        if let Some(v) = n.estado_da_tarefa() {
            if v["estado"] == alvo {
                return v;
            }
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    panic!("o estado não chegou a {alvo}: {:?}", n.estado_da_tarefa());
}

/// Espera (até 1 s) o `Disparar` falso ter sido chamado `n` vezes.
async fn esperar_chamadas(c: &AtomicUsize, n: usize) {
    for _ in 0..100 {
        if c.load(Ordering::SeqCst) >= n {
            return;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    panic!("o gatilho não foi chamado {n} vezes");
}

// ------------------------------------------------------------------------------------------------ estado

#[tokio::test]
async fn dois_cliques_um_disparo() {
    let c = cena(Ok(()));
    let a = c.nuvem.disparar();
    c.relogio.fetch_add(5_000, Ordering::SeqCst);
    let b = c.nuvem.disparar();
    esperar_chamadas(&c.chamadas, 1).await;
    tokio::time::sleep(Duration::from_millis(50)).await;
    assert_eq!(c.chamadas.load(Ordering::SeqCst), 1);
    assert_eq!(a["estado"], "rodando");
    assert_eq!(b["estado"], "rodando");
    assert_eq!(a["inicio"], b["inicio"]);
    assert_eq!(a["inicio"], iso(T0));
    assert_eq!(a["fim"], Value::Null);
    assert_eq!(a["alertas"], serde_json::json!([]));
    assert_eq!(c.nuvem.ultima_tentativa(), Some(iso(T0)));
}

#[tokio::test]
async fn sem_entrega_em_3_min_vira_sem_resposta() {
    let c = cena(Ok(()));
    c.nuvem.disparar();
    esperar_chamadas(&c.chamadas, 1).await;
    c.relogio.store(T0 + 179_000, Ordering::SeqCst);
    assert_eq!(c.nuvem.estado_da_tarefa().unwrap()["estado"], "rodando");
    c.relogio.store(T0 + 181_000, Ordering::SeqCst);
    let v = c.nuvem.estado_da_tarefa().unwrap();
    assert_eq!(v["estado"], "erro");
    assert_eq!(v["alertas"], serde_json::json!([SEM_RESPOSTA]));
    assert_eq!(v["alertas"][0], "Sem resposta da nuvem em 3 min");
    assert_ne!(v["fim"], Value::Null);
    assert_eq!(c.nuvem.ultimo_erro().as_deref(), Some(SEM_RESPOSTA));
    // o botão volta a disparar
    let d = c.nuvem.disparar();
    assert_eq!(d["estado"], "rodando");
    assert_eq!(d["inicio"], iso(T0 + 181_000));
    esperar_chamadas(&c.chamadas, 2).await;
    assert_eq!(c.chamadas.load(Ordering::SeqCst), 2);
}

#[tokio::test]
async fn disparar_vence_o_prazo_sem_ler_o_estado_antes() {
    let c = cena(Ok(()));
    c.nuvem.disparar();
    esperar_chamadas(&c.chamadas, 1).await;
    c.relogio.store(T0 + 181_000, Ordering::SeqCst);
    assert_eq!(c.nuvem.disparar()["estado"], "rodando");
    esperar_chamadas(&c.chamadas, 2).await;
}

#[tokio::test]
async fn entrega_poe_ok_e_atualiza_ultimo_ok() {
    let c = cena(Ok(()));
    c.nuvem.disparar();
    esperar_chamadas(&c.chamadas, 1).await;
    c.relogio.store(T0 + 40_000, Ordering::SeqCst);
    c.nuvem.recebido();
    let v = c.nuvem.estado_da_tarefa().unwrap();
    assert_eq!(v["estado"], "ok");
    assert_eq!(v["inicio"], iso(T0));
    assert_eq!(v["fim"], iso(T0 + 40_000));
    assert_eq!(v["alertas"], serde_json::json!([]));
    assert_eq!(c.nuvem.ultimo_ok(), Some(iso(T0 + 40_000)));
    assert_eq!(c.nuvem.ultimo_erro(), None);
    // passado o prazo, o ok continua ok
    c.relogio.store(T0 + 999_000, Ordering::SeqCst);
    assert_eq!(c.nuvem.estado_da_tarefa().unwrap()["estado"], "ok");
}

#[tokio::test]
async fn entrega_atrasada_depois_do_erro_poe_ok() {
    let c = cena(Ok(()));
    c.nuvem.disparar();
    esperar_chamadas(&c.chamadas, 1).await;
    c.relogio.store(T0 + 200_000, Ordering::SeqCst);
    assert_eq!(c.nuvem.estado_da_tarefa().unwrap()["estado"], "erro");
    c.relogio.store(T0 + 260_000, Ordering::SeqCst);
    c.nuvem.recebido();
    let v = c.nuvem.estado_da_tarefa().unwrap();
    assert_eq!(v["estado"], "ok");
    assert_eq!(v["fim"], iso(T0 + 260_000));
    assert_eq!(v["alertas"], serde_json::json!([]));
    assert_eq!(c.nuvem.ultimo_ok(), Some(iso(T0 + 260_000)));
    assert_eq!(c.nuvem.ultimo_erro(), None);
}

#[tokio::test]
async fn entrega_sem_disparo_poe_ok() {
    let c = cena(Ok(()));
    assert_eq!(c.nuvem.estado_da_tarefa(), None);
    assert_eq!(c.nuvem.ultimo_ok(), None);
    assert_eq!(c.nuvem.ultima_tentativa(), None);
    c.nuvem.recebido();
    let v = c.nuvem.estado_da_tarefa().unwrap();
    assert_eq!(v["estado"], "ok");
    assert_eq!(v["inicio"], iso(T0));
    assert_eq!(v["fim"], iso(T0));
    assert_eq!(c.nuvem.ultimo_ok(), Some(iso(T0)));
    assert_eq!(c.chamadas.load(Ordering::SeqCst), 0);
}

#[tokio::test]
async fn interromper_marca_interrompido() {
    let c = cena(Ok(()));
    assert!(!c.nuvem.interromper());
    c.nuvem.disparar();
    esperar_chamadas(&c.chamadas, 1).await;
    c.relogio.store(T0 + 10_000, Ordering::SeqCst);
    assert!(c.nuvem.interromper());
    let v = c.nuvem.estado_da_tarefa().unwrap();
    assert_eq!(v["estado"], "interrompido");
    assert_eq!(v["fim"], iso(T0 + 10_000));
    assert!(!c.nuvem.interromper());
    // o botão volta a disparar
    assert_eq!(c.nuvem.disparar()["estado"], "rodando");
    esperar_chamadas(&c.chamadas, 2).await;
}

#[tokio::test]
async fn erro_do_gatilho_vira_erro_com_o_texto() {
    let c = cena(Err("a nuvem respondeu HTTP 500".into()));
    assert_eq!(c.nuvem.disparar()["estado"], "rodando");
    let v = esperar_estado(&c.nuvem, "erro").await;
    assert_eq!(
        v["alertas"],
        serde_json::json!(["a nuvem respondeu HTTP 500"])
    );
    assert_ne!(v["fim"], Value::Null);
    assert_eq!(
        c.nuvem.ultimo_erro().as_deref(),
        Some("a nuvem respondeu HTTP 500")
    );
    // o botão volta a disparar
    assert_eq!(c.nuvem.disparar()["estado"], "rodando");
    esperar_chamadas(&c.chamadas, 2).await;
}

#[tokio::test]
async fn erro_atrasado_de_um_disparo_velho_nao_derruba_o_novo() {
    // o primeiro disparo demora a falhar; antes disso a entrega chega e um segundo disparo começa
    let relogio = Arc::new(AtomicI64::new(T0));
    let chamadas = Arc::new(AtomicUsize::new(0));
    let (tx, rx) = tokio::sync::oneshot::channel::<()>();
    let rx = Arc::new(Mutex::new(Some(rx)));
    let c = chamadas.clone();
    let disparar: Disparar = Arc::new(move || -> Futuro<Result<(), String>> {
        let n = c.fetch_add(1, Ordering::SeqCst);
        let rx = rx.lock().unwrap().take();
        Box::pin(async move {
            if n == 0 {
                if let Some(rx) = rx {
                    let _ = rx.await;
                }
                Err("a nuvem não respondeu ao disparo".into())
            } else {
                Ok(())
            }
        })
    });
    let pasta = tempfile::tempdir().unwrap();
    let r = relogio.clone();
    let nuvem = NuvemOutlook::novo(
        disparar,
        Arc::new(move || r.load(Ordering::SeqCst)),
        Log::novo(pasta.path().to_path_buf()),
    );
    nuvem.disparar();
    esperar_chamadas(&chamadas, 1).await;
    nuvem.recebido();
    relogio.store(T0 + 1_000, Ordering::SeqCst);
    nuvem.disparar();
    esperar_chamadas(&chamadas, 2).await;
    tx.send(()).unwrap();
    tokio::time::sleep(Duration::from_millis(100)).await;
    assert_eq!(nuvem.estado_da_tarefa().unwrap()["estado"], "rodando");
}

// ------------------------------------------------------------------------------------------------ gatilho

#[derive(Default)]
struct Visto {
    vezes: usize,
    metodo: Option<Method>,
    cabecalhos: Option<HeaderMap>,
    corpo: Option<String>,
}

/// Servidor falso em 127.0.0.1:0 que guarda o pedido e responde `status` (com `Location` se dado).
async fn falso(status: StatusCode, location: Option<String>) -> (String, Arc<Mutex<Visto>>) {
    falso_com_corpo(status, location, None).await
}

/// Como [`falso`], mas respondendo também o corpo dado (JSON).
async fn falso_com_corpo(
    status: StatusCode,
    location: Option<String>,
    resposta: Option<&'static str>,
) -> (String, Arc<Mutex<Visto>>) {
    let visto = Arc::new(Mutex::new(Visto::default()));
    let v = visto.clone();
    let app = axum::Router::new().fallback(move |metodo: Method, cab: HeaderMap, corpo: String| {
        let v = v.clone();
        let location = location.clone();
        async move {
            let mut g = v.lock().unwrap();
            g.vezes += 1;
            g.metodo = Some(metodo);
            g.cabecalhos = Some(cab);
            g.corpo = Some(corpo);
            match (location, resposta) {
                (Some(l), _) => (status, [("location", l)]).into_response(),
                (None, Some(r)) => {
                    (status, [("content-type", "application/json")], r).into_response()
                }
                (None, None) => status.into_response(),
            }
        }
    });
    let escuta = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let porta = escuta.local_addr().unwrap().port();
    tokio::spawn(async move {
        let _ = axum::serve(escuta, app).await;
    });
    (format!("http://127.0.0.1:{porta}/disparo"), visto)
}

fn gatilho_para(url: &str) -> Gatilho {
    Gatilho::de(Some(url), Some(TOKEN)).unwrap().unwrap()
}

fn sem_segredo(e: &str, url: &str) {
    assert!(!e.contains(TOKEN), "o erro mostra o token: {e}");
    assert!(!e.contains(url), "o erro mostra a URL: {e}");
    assert!(!e.contains("127.0.0.1"), "o erro mostra o host: {e}");
}

#[tokio::test]
async fn gatilho_manda_bearer_e_corpo_vazio() {
    let (url, visto) = falso(StatusCode::ACCEPTED, None).await;
    let disparar = gatilho::real(gatilho_para(&url), Duration::from_secs(5));
    disparar().await.unwrap();
    let g = visto.lock().unwrap();
    assert_eq!(g.vezes, 1);
    assert_eq!(g.metodo, Some(Method::POST));
    let cab = g.cabecalhos.as_ref().unwrap();
    assert_eq!(cab["authorization"], "Bearer token-de-teste");
    assert_eq!(cab["content-type"], "application/json");
    assert_eq!(cab["anthropic-version"], "2023-06-01");
    assert_eq!(cab["anthropic-beta"], "experimental-cc-routine-2026-04-01");
    assert_eq!(g.corpo.as_deref(), Some("{}"));
}

#[tokio::test]
async fn gatilho_200_e_aceito() {
    let (url, visto) = falso(StatusCode::OK, None).await;
    gatilho::real(gatilho_para(&url), Duration::from_secs(5))()
        .await
        .unwrap();
    assert_eq!(visto.lock().unwrap().vezes, 1);
}

#[tokio::test]
async fn gatilho_400_da_api_vira_erro_limpo_com_o_tipo() {
    // a API pode ecoar o pedido na mensagem: só o `error.type` passa adiante
    let corpo = r#"{"type":"error","error":{"type":"invalid_request_error","message":"Bearer token-de-teste em 127.0.0.1"}}"#;
    let (url, visto) = falso_com_corpo(StatusCode::BAD_REQUEST, None, Some(corpo)).await;
    let e = gatilho::real(gatilho_para(&url), Duration::from_secs(5))()
        .await
        .unwrap_err();
    assert_eq!(e, "a nuvem respondeu HTTP 400 (invalid_request_error)");
    sem_segredo(&e, &url);
    // os quatro cabeçalhos chegaram também no pedido recusado
    let g = visto.lock().unwrap();
    let cab = g.cabecalhos.as_ref().unwrap();
    assert_eq!(cab["authorization"], "Bearer token-de-teste");
    assert_eq!(cab["content-type"], "application/json");
    assert_eq!(cab["anthropic-version"], "2023-06-01");
    assert_eq!(cab["anthropic-beta"], "experimental-cc-routine-2026-04-01");
}

#[tokio::test]
async fn gatilho_tipo_de_erro_estranho_fica_fora_da_mensagem() {
    for corpo in [
        r#"{"error":{"type":"Bearer token-de-teste"}}"#,
        r#"{"error":{"type":"xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"}}"#,
        "não é json",
    ] {
        let (url, _) = falso_com_corpo(StatusCode::BAD_REQUEST, None, Some(corpo)).await;
        let e = gatilho::real(gatilho_para(&url), Duration::from_secs(5))()
            .await
            .unwrap_err();
        assert_eq!(e, "a nuvem respondeu HTTP 400");
        sem_segredo(&e, &url);
    }
}

#[tokio::test]
async fn gatilho_401_e_500_viram_erro_sem_token() {
    for (status, texto) in [
        (StatusCode::UNAUTHORIZED, "a nuvem respondeu HTTP 401"),
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            "a nuvem respondeu HTTP 500",
        ),
    ] {
        let (url, _) = falso(status, None).await;
        let e = gatilho::real(gatilho_para(&url), Duration::from_secs(5))()
            .await
            .unwrap_err();
        assert_eq!(e, texto);
        sem_segredo(&e, &url);
    }
}

#[tokio::test]
async fn gatilho_que_nao_responde_estoura_o_prazo() {
    let escuta = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let porta = escuta.local_addr().unwrap().port();
    // aceita a conexão e segura, sem responder
    tokio::spawn(async move {
        let mut presas = Vec::new();
        while let Ok((s, _)) = escuta.accept().await {
            presas.push(s);
        }
    });
    let url = format!("http://127.0.0.1:{porta}/disparo");
    let comeco = std::time::Instant::now();
    let e = gatilho::real(gatilho_para(&url), Duration::from_millis(200))()
        .await
        .unwrap_err();
    assert!(comeco.elapsed() < Duration::from_secs(3));
    assert_eq!(e, "a nuvem não respondeu ao disparo");
    sem_segredo(&e, &url);
}

#[tokio::test]
async fn gatilho_fora_do_ar_vira_erro() {
    let escuta = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let porta = escuta.local_addr().unwrap().port();
    drop(escuta);
    let url = format!("http://127.0.0.1:{porta}/disparo");
    let e = gatilho::real(gatilho_para(&url), Duration::from_secs(5))()
        .await
        .unwrap_err();
    assert_eq!(e, "a nuvem não respondeu ao disparo");
    sem_segredo(&e, &url);
}

#[tokio::test]
async fn gatilho_nao_segue_redirecionamento() {
    let (destino, visto_destino) = falso(StatusCode::OK, None).await;
    let (url, visto) = falso(StatusCode::FOUND, Some(destino)).await;
    let e = gatilho::real(gatilho_para(&url), Duration::from_secs(5))()
        .await
        .unwrap_err();
    assert_eq!(e, "a nuvem respondeu HTTP 302");
    assert_eq!(visto.lock().unwrap().vezes, 1);
    assert_eq!(visto_destino.lock().unwrap().vezes, 0);
}

#[test]
fn de_recusa_http_fora_do_loopback_e_metade_das_variaveis() {
    const VAR_URL: &str = "CENTRAL_OUTLOOK_GATILHO_URL";
    const VAR_TOKEN: &str = "CENTRAL_OUTLOOK_GATILHO_TOKEN";
    // nenhuma das duas (ou vazias): desligado
    assert!(Gatilho::de(None, None).unwrap().is_none());
    assert!(Gatilho::de(Some(""), Some("")).unwrap().is_none());
    // só uma: erro com o nome da que falta, nunca o valor do token
    let e = Gatilho::de(Some("https://exemplo.com/x"), None).unwrap_err();
    assert!(e.contains(VAR_TOKEN), "{e}");
    let e = Gatilho::de(None, Some(TOKEN)).unwrap_err();
    assert!(e.contains(VAR_URL) && !e.contains(TOKEN), "{e}");
    let e = Gatilho::de(Some(""), Some(TOKEN)).unwrap_err();
    assert!(e.contains(VAR_URL) && !e.contains(TOKEN), "{e}");
    // http fora do loopback, URL inválida, esquema estranho
    for url in [
        "http://exemplo.com/x",
        "http://exemplo.com\\@127.0.0.1/x",
        "lixo",
        "ftp://exemplo.com/x",
        "https://",
    ] {
        let e = Gatilho::de(Some(url), Some(TOKEN)).unwrap_err();
        assert!(e.contains(VAR_URL), "{url}: {e}");
        assert!(!e.contains(TOKEN), "{url}: {e}");
    }
    // token que não cabe num cabeçalho: erro sem o valor
    let e = Gatilho::de(Some("https://exemplo.com/x"), Some("abc\ndef")).unwrap_err();
    assert!(e.contains(VAR_TOKEN) && !e.contains("abc"), "{e}");
    // aceitos
    for url in [
        "https://exemplo.com/disparo",
        "http://127.0.0.1:4321/x",
        "http://localhost:4321/x",
    ] {
        assert!(
            Gatilho::de(Some(url), Some(TOKEN)).unwrap().is_some(),
            "{url}"
        );
    }
}

#[test]
fn debug_do_gatilho_nao_mostra_o_token() {
    let g = Gatilho::de(Some("https://exemplo.com/caminho?chave=1"), Some(TOKEN))
        .unwrap()
        .unwrap();
    let d = format!("{g:?}");
    assert!(!d.contains(TOKEN), "{d}");
    assert!(!d.contains("caminho") && !d.contains("chave"), "{d}");
    assert!(d.contains("exemplo.com"), "{d}");
    let d = format!("{:?}", Some(&g));
    assert!(!d.contains(TOKEN), "{d}");
    let d = format!("{g:#?}");
    assert!(!d.contains(TOKEN), "{d}");
}

#[test]
fn de_recusa_usuario_e_senha_na_url() {
    for url in [
        "https://usuario:senha@exemplo.com/x",
        "https://usuario@exemplo.com/x",
        "https://:senha@exemplo.com/x",
        "http://usuario:senha@127.0.0.1:4321/x",
    ] {
        let e = Gatilho::de(Some(url), Some(TOKEN)).unwrap_err();
        assert!(e.contains("CENTRAL_OUTLOOK_GATILHO_URL"), "{url}: {e}");
        assert!(
            !e.contains("senha@") && !e.contains("usuario") && !e.contains(TOKEN),
            "{url}: {e}"
        );
    }
}

#[tokio::test]
async fn cliente_que_nao_montou_vira_erro_proprio() {
    let disparar = gatilho::com_cliente(None, gatilho_para("https://exemplo.com/disparo"));
    let e = disparar().await.unwrap_err();
    assert_eq!(
        e,
        "o cliente HTTP do disparo não pôde ser criado no servidor"
    );
    assert_ne!(e, "a nuvem não respondeu ao disparo");
}

/// O clique que chega por uma thread fora do runtime (sem `Handle::current`) ainda dispara, no runtime de quem criou.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn disparo_de_fora_do_runtime_roda_no_de_quem_criou() {
    let c = cena(Ok(()));
    let n = c.nuvem.clone();
    let v = std::thread::spawn(move || n.disparar()).join().unwrap();
    assert_eq!(v["estado"], "rodando");
    esperar_chamadas(&c.chamadas, 1).await;
}

/// Sem runtime nenhum (criado e clicado fora dele), o disparo vira erro em vez de derrubar a thread.
#[test]
fn sem_runtime_nenhum_o_disparo_vira_erro() {
    let chamadas = Arc::new(AtomicUsize::new(0));
    let c = chamadas.clone();
    let disparar: Disparar = Arc::new(move || -> Futuro<Result<(), String>> {
        c.fetch_add(1, Ordering::SeqCst);
        Box::pin(async { Ok(()) })
    });
    let pasta = tempfile::tempdir().unwrap();
    let nuvem = NuvemOutlook::novo(
        disparar,
        Arc::new(|| T0),
        Log::novo(pasta.path().to_path_buf()),
    );
    let v = nuvem.disparar();
    assert_eq!(v["estado"], "erro");
    assert_eq!(
        v["alertas"],
        serde_json::json!(["o disparo não achou onde rodar no servidor"])
    );
    assert_eq!(chamadas.load(Ordering::SeqCst), 0);
    // o botão volta a disparar (e volta a falhar do mesmo jeito)
    assert_eq!(nuvem.disparar()["estado"], "erro");
}
