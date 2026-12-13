//! O Outlook pela tarefa na nuvem contra o binário de verdade (`CENTRAL_PONTE_NUVEM=1`): o botão chama um gatilho
//! falso em 127.0.0.1, a entrega chega por `POST /api/ponte/snapshot/outlook?de=nuvem` com a chave da ponte e
//! `GET /api/outlook-auto` mostra a situação. Nenhum pedido sai da máquina: o gatilho é falso e nenhum pedido vai
//! para o PC (a campainha só toca com pedido novo). O prazo de 3 min, que precisa do relógio falso, fica em
//! `coleta::testes::botao_mostra_sem_resposta_em_3_min` (o crate não tem biblioteca para montar o servidor aqui).

use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;

use serde_json::{json, Value};

// valores inventados; hash e token gerados pelo Node (server/acesso.mjs), os mesmos de tests/ponte.rs
const SEGREDO: &str = "segredo-de-teste-com-mais-de-vinte";
const SAL_NODE: &str = "ABEiM0RVZneImaq7zN3u/w==";
const HASH_NODE: &str =
    "IWmS8LkAmzr3oa6ELwsWfEXkyHbom56+oKrmHWLGkKQt6hbfiLpNgBz2QcgOM+3qy31l3x5zkWLLMHxlNukF/w==";
// { u: "usuario-teste-1", v: 0, exp: 4102444800000 }
const TOKEN_MASTER: &str = "eyJ1IjoidXN1YXJpby10ZXN0ZS0xIiwidiI6MCwiZXhwIjo0MTAyNDQ0ODAwMDAwfQ.3WvLjkZ-_-31FHMB3LbB0W6A4sgcJSJxE02cc4YN-lY";
const TOKEN_GATILHO: &str = "token-do-gatilho-de-teste";
const SEM_GATILHO: &str = "o Outlook é lido pela tarefa na nuvem; falta configurar o gatilho";
const SEM_CHAVE: &str = "falta gerar a chave da ponte: a tarefa na nuvem não consegue entregar";

struct Servidor {
    filho: Child,
    porta: u16,
    raiz: PathBuf,
    _pasta: tempfile::TempDir,
}

impl Drop for Servidor {
    fn drop(&mut self) {
        let _ = self.filho.kill();
        let _ = self.filho.wait();
    }
}

fn comando(raiz: &Path) -> Command {
    let mut c = Command::new(env!("CARGO_BIN_EXE_central"));
    let nao = raiz.join("inexistente");
    c.env("PORT", "0")
        .env("CENTRAL_DADOS", raiz.join("dados"))
        .env("CENTRAL_LOCAL", raiz.join("local"))
        .env("CENTRAL_LOGS", raiz.join("logs"))
        .env("CENTRAL_DIST", raiz.join("dist"))
        // o central.json próprio (só o teste do bruto grava um, com a campainha local) ou a fixture mínima
        .env(
            "CENTRAL_CONFIG",
            if raiz.join("central.json").exists() {
                raiz.join("central.json")
            } else {
                PathBuf::from(concat!(
                    env!("CARGO_MANIFEST_DIR"),
                    "/tests/fixtures/central-minima.json"
                ))
            },
        )
        .env("CENTRAL_PONTE_NUVEM", "1")
        .env("CENTRAL_PROJETOS_DIR", raiz.join("projetos"))
        .env("CENTRAL_CRONOGRAMAS", nao.join("cronogramas"))
        .env("GD_MCP_DIR", nao.join("greendocs"))
        .env("HOME", nao.join("perfil"))
        .env("NO_PROXY", "127.0.0.1,localhost")
        .env_remove("CENTRAL_BANCO")
        .env_remove("CENTRAL_AGENDA")
        .env_remove("CENTRAL_OUTLOOK_AUTO_MIN")
        .env_remove("CENTRAL_OUTLOOK_FECHADO_MIN")
        .env_remove("CENTRAL_OUTLOOK_GATILHO_URL")
        .env_remove("CENTRAL_OUTLOOK_GATILHO_TOKEN")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    c
}

fn gravar(alvo: PathBuf, texto: &str) {
    std::fs::create_dir_all(alvo.parent().unwrap()).unwrap();
    std::fs::write(alvo, texto).unwrap();
}

/// Sobe o binário com as variáveis extras (`antes` grava o que precisa estar na pasta antes de subir).
fn subir(extras: &[(&str, &str)], antes: impl FnOnce(&Path)) -> Servidor {
    let t = tempfile::tempdir().unwrap();
    let raiz = t.path().to_path_buf();
    gravar(raiz.join("dist/index.html"), "<html>front</html>");
    gravar(
        raiz.join("dados/acesso/usuarios.json"),
        &format!(
            r#"{{"usuarios":[{{"id":"usuario-teste-1","email":"master@teste.com","nome":"Pessoa master","papel":"master","ativo":true,"trocarSenha":false,"criadoEm":"2026-01-01T00:00:00.000Z","sal":"{SAL_NODE}","hash":"{HASH_NODE}","senhaDesde":"2026-01-01T00:00:00.000Z","sessaoVersao":0}}]}}"#
        ),
    );
    gravar(raiz.join("local/segredo-sessao"), &format!("{SEGREDO}\n"));
    antes(&raiz);
    let st = comando(&raiz)
        .arg("importar")
        .arg(raiz.join("dados"))
        .status()
        .expect("rodar o importar");
    assert!(st.success(), "importar saiu com {st}");

    let mut cmd = comando(&raiz);
    for (k, v) in extras {
        cmd.env(k, v);
    }
    let mut filho = cmd.spawn().expect("subir o binário");
    let saida = filho.stdout.take().expect("stdout");
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let mut l = String::new();
        let _ = BufReader::new(saida).read_line(&mut l);
        let _ = tx.send(l);
    });
    let linha = rx
        .recv_timeout(Duration::from_secs(20))
        .expect("linha de subida em 20 s");
    let porta = linha
        .split("127.0.0.1:")
        .nth(1)
        .and_then(|r| {
            r.chars()
                .take_while(|c| c.is_ascii_digit())
                .collect::<String>()
                .parse()
                .ok()
        })
        .unwrap_or_else(|| panic!("linha de subida sem porta: {linha:?}"));
    Servidor {
        filho,
        porta,
        raiz,
        _pasta: t,
    }
}

fn pedir(s: &Servidor, metodo: &str, caminho: &str, extras: &str, corpo: &[u8]) -> (u16, Value) {
    let mut c = TcpStream::connect(("127.0.0.1", s.porta)).expect("conectar");
    c.set_read_timeout(Some(Duration::from_secs(60))).unwrap();
    let cab = format!(
        "{metodo} {caminho} HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nConnection: close\r\n\
         Content-Type: application/json\r\nX-Central: 1\r\n{extras}Content-Length: {}\r\n\r\n",
        s.porta,
        corpo.len()
    );
    c.write_all(cab.as_bytes()).unwrap();
    c.write_all(corpo).unwrap();
    let mut bruto = Vec::new();
    let _ = c.read_to_end(&mut bruto);
    let texto = String::from_utf8_lossy(&bruto).into_owned();
    let (cab, corpo) = texto.split_once("\r\n\r\n").unwrap_or((&texto, ""));
    let status = cab
        .split_whitespace()
        .nth(1)
        .and_then(|n| n.parse().ok())
        .unwrap_or(0);
    (
        status,
        serde_json::from_str(corpo).unwrap_or(Value::String(corpo.to_string())),
    )
}

fn master(s: &Servidor, metodo: &str, caminho: &str) -> (u16, Value) {
    pedir(
        s,
        metodo,
        caminho,
        &format!("Cookie: central_sessao={TOKEN_MASTER}\r\n"),
        b"",
    )
}

fn com_chave(s: &Servidor, chave: &str, caminho: &str, corpo: &Value) -> (u16, Value) {
    pedir(
        s,
        "POST",
        caminho,
        &format!("Authorization: Bearer {chave}\r\n"),
        corpo.to_string().as_bytes(),
    )
}

fn gerar_chave(s: &Servidor) -> String {
    let (st, v) = master(s, "POST", "/api/ponte/chave");
    assert_eq!(st, 200, "{v}");
    v["chave"].as_str().unwrap().to_string()
}

/// Gatilho falso em 127.0.0.1: responde 202 e guarda os cabeçalhos de cada pedido.
fn gatilho_falso() -> (String, Arc<Mutex<Vec<String>>>) {
    let escuta = TcpListener::bind("127.0.0.1:0").unwrap();
    let porta = escuta.local_addr().unwrap().port();
    let vistos = Arc::new(Mutex::new(Vec::new()));
    let v = vistos.clone();
    std::thread::spawn(move || {
        for s in escuta.incoming().flatten() {
            let mut s = s;
            let _ = s.set_read_timeout(Some(Duration::from_secs(5)));
            let mut bruto = Vec::new();
            let mut buf = [0u8; 4096];
            while !String::from_utf8_lossy(&bruto).contains("\r\n\r\n") {
                match s.read(&mut buf) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => bruto.extend_from_slice(&buf[..n]),
                }
            }
            v.lock()
                .unwrap()
                .push(String::from_utf8_lossy(&bruto).into_owned());
            let _ = s.write_all(
                b"HTTP/1.1 202 Accepted\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
            );
        }
    });
    (format!("http://127.0.0.1:{porta}/disparo"), vistos)
}

fn hoje() -> String {
    chrono::Local::now().format("%Y-%m-%d").to_string()
}

fn ontem() -> String {
    (chrono::Local::now() - chrono::Duration::days(1))
        .format("%Y-%m-%d")
        .to_string()
}

fn estado_outlook(s: &Servidor) -> Value {
    let (st, e) = master(s, "GET", "/api/atualizar");
    assert_eq!(st, 200, "{e}");
    e["outlook"].clone()
}

/// Espera (até 5 s) o gatilho falso receber `n` pedidos.
fn esperar_disparos(vistos: &Mutex<Vec<String>>, n: usize) {
    for _ in 0..100 {
        if vistos.lock().unwrap().len() >= n {
            return;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    panic!("o gatilho falso não recebeu {n} pedido(s)");
}

fn logs(s: &Servidor) -> String {
    std::fs::read_dir(s.raiz.join("logs"))
        .map(|d| {
            d.flatten()
                .map(|e| std::fs::read_to_string(e.path()).unwrap_or_default())
                .collect::<Vec<_>>()
                .join("\n")
        })
        .unwrap_or_default()
}

#[test]
fn entrega_da_nuvem_poe_ok() {
    let (url, vistos) = gatilho_falso();
    let s = subir(
        &[
            ("CENTRAL_OUTLOOK_GATILHO_URL", url.as_str()),
            ("CENTRAL_OUTLOOK_GATILHO_TOKEN", TOKEN_GATILHO),
        ],
        |_| {},
    );
    let chave = gerar_chave(&s);
    let (st, v) = master(&s, "POST", "/api/atualizar/outlook");
    assert_eq!(st, 202, "{v}");
    assert_eq!(v["estado"], "rodando");
    esperar_disparos(&vistos, 1);
    let pedido = vistos.lock().unwrap()[0].to_ascii_lowercase();
    assert!(pedido.starts_with("post /disparo "), "{pedido}");
    assert!(
        pedido.contains(&format!("authorization: bearer {TOKEN_GATILHO}")),
        "{pedido}"
    );
    // nada foi para o PC
    let (_, ponte) = master(&s, "GET", "/api/ponte/estado");
    assert_eq!(ponte["pedidos"], json!([]));

    let (st, r) = com_chave(
        &s,
        &chave,
        "/api/ponte/snapshot/outlook?de=nuvem",
        &json!({ "snapshot": { "data": hoje(), "emails": [] } }),
    );
    assert_eq!((st, r), (200, json!({ "gravado": true })));
    let e = estado_outlook(&s);
    assert_eq!(e["estado"], "ok", "{e}");
    assert_eq!(e["alertas"], json!([]));
    assert!(e["fim"].is_string(), "{e}");
    // a nuvem não é o PC
    let (_, ponte) = master(&s, "GET", "/api/ponte/estado");
    assert_eq!(ponte["pcVistoEm"], Value::Null);

    let (st, a) = master(&s, "GET", "/api/outlook-auto");
    assert_eq!(st, 200);
    assert_eq!(a["ativo"], true);
    assert_eq!(a["intervaloMin"], 60);
    assert!(a["ultimoOk"].is_string(), "{a}");
    assert!(a["ultimaTentativa"].is_string(), "{a}");
    assert_eq!(a["motivo"], "");
    // nem o token do gatilho nem a chave da ponte vão para o log
    let texto = logs(&s);
    assert!(!texto.contains(TOKEN_GATILHO));
    assert!(!texto.contains(&chave));
    assert!(
        texto.contains("snapshot de outlook recebido da nuvem"),
        "{texto}"
    );
}

#[test]
fn entrega_com_chave_errada_ou_velha_nao_poe_ok() {
    let (url, vistos) = gatilho_falso();
    let atual = json!({ "data": hoje(), "emails": [{ "id": "1" }] });
    let texto_atual = atual.to_string();
    let s = subir(
        &[
            ("CENTRAL_OUTLOOK_GATILHO_URL", url.as_str()),
            ("CENTRAL_OUTLOOK_GATILHO_TOKEN", TOKEN_GATILHO),
        ],
        |raiz| {
            gravar(
                raiz.join("dados/integracoes/outlook/ultimo.json"),
                &texto_atual,
            )
        },
    );
    let chave = gerar_chave(&s);
    let (st, _) = master(&s, "POST", "/api/atualizar/outlook");
    assert_eq!(st, 202);
    esperar_disparos(&vistos, 1);
    let ultimo = s.raiz.join("dados/integracoes/outlook/ultimo.json");
    let antes = std::fs::read_to_string(&ultimo).unwrap();

    let errada = "B".repeat(43);
    let novo = json!({ "snapshot": { "data": hoje(), "emails": [] } });
    assert_eq!(
        com_chave(&s, &errada, "/api/ponte/snapshot/outlook?de=nuvem", &novo),
        (401, json!({ "erro": "Chave da ponte inválida" }))
    );
    let velho = json!({ "snapshot": { "data": ontem(), "emails": [] } });
    assert_eq!(
        com_chave(&s, &chave, "/api/ponte/snapshot/outlook?de=nuvem", &velho),
        (
            409,
            json!({ "erro": "Snapshot mais velho que o atual da fonte" })
        )
    );
    assert_eq!(
        com_chave(&s, &chave, "/api/ponte/snapshot/zeev?de=nuvem", &novo),
        (404, json!({ "erro": "Fonte fora da ponte" }))
    );
    assert_eq!(estado_outlook(&s)["estado"], "rodando");
    assert_eq!(std::fs::read_to_string(&ultimo).unwrap(), antes);
    let (_, a) = master(&s, "GET", "/api/outlook-auto");
    assert_eq!(a["ultimoOk"], Value::Null);
    let (_, ponte) = master(&s, "GET", "/api/ponte/estado");
    assert_eq!(ponte["pcVistoEm"], Value::Null);
}

#[test]
fn outlook_auto_sem_gatilho_igual_ao_contrato() {
    let s = subir(&[("CENTRAL_OUTLOOK_AUTO_MIN", "0")], |_| {});
    let (st, a) = master(&s, "GET", "/api/outlook-auto");
    assert_eq!(st, 200);
    assert_eq!(
        a,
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
    let chaves: Vec<&String> = a.as_object().unwrap().keys().collect();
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
    // sem login, o portão
    let (st, _) = pedir(&s, "GET", "/api/outlook-auto", "", b"");
    assert_eq!(st, 401);
    // sem gatilho o Outlook continua indo para o PC pela ponte
    gerar_chave(&s);
    let (st, v) = master(&s, "POST", "/api/atualizar/outlook");
    assert_eq!(st, 202, "{v}");
    assert_eq!(v["estado"], "ponte");
}

#[test]
fn outlook_auto_sem_chave_da_ponte_avisa() {
    let (url, _) = gatilho_falso();
    let s = subir(
        &[
            ("CENTRAL_OUTLOOK_GATILHO_URL", url.as_str()),
            ("CENTRAL_OUTLOOK_GATILHO_TOKEN", TOKEN_GATILHO),
        ],
        |_| {},
    );
    let (st, a) = master(&s, "GET", "/api/outlook-auto");
    assert_eq!(st, 200);
    assert_eq!(a["ativo"], true);
    assert_eq!(a["intervaloMin"], 60);
    assert_eq!(a["intervaloFechadoMin"], 60);
    assert_eq!(a["motivo"], SEM_CHAVE);
    gerar_chave(&s);
    let (_, a) = master(&s, "GET", "/api/outlook-auto");
    assert_eq!(a["motivo"], "");
}

/// Só a URL do gatilho: uma linha de aviso no log (sem o valor) e o Outlook segue pela ponte.
#[test]
fn gatilho_pela_metade_avisa_e_fica_desligado() {
    let s = subir(
        &[(
            "CENTRAL_OUTLOOK_GATILHO_URL",
            "https://exemplo.com/caminho-secreto",
        )],
        |_| {},
    );
    let (_, a) = master(&s, "GET", "/api/outlook-auto");
    assert_eq!(a["ativo"], false);
    assert_eq!(a["motivo"], SEM_GATILHO);
    let texto = logs(&s);
    assert!(texto.contains("CENTRAL_OUTLOOK_GATILHO_TOKEN"), "{texto}");
    assert!(!texto.contains("caminho-secreto"), "{texto}");
}

/// A configuração de exemplo do repositório (valores inventados) com a campainha em 127.0.0.1:9: o ajudante do bruto
/// precisa das pessoas e da empresa, que a fixture mínima não tem.
fn config_de_exemplo(raiz: &Path) {
    let exemplo = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../config/central.exemplo.json"
    );
    let mut v: Value = serde_json::from_str(&std::fs::read_to_string(exemplo).unwrap()).unwrap();
    v["ponte"] = json!({ "ntfy": "http://127.0.0.1:9" });
    gravar(raiz.join("central.json"), &v.to_string());
}

/// `{ bruto }`: as respostas do conector, nos campos dele; o servidor converte, seleciona com a configuração dele e
/// grava como o `{ snapshot }`. A chave é a mesma de sempre; bruto malformado é 400 e não mexe no que está gravado.
#[test]
fn entrega_bruta_da_nuvem_vira_o_snapshot_selecionado() {
    let s = subir(
        &[(
            "CENTRAL_AJUDANTE_DIR",
            concat!(env!("CARGO_MANIFEST_DIR"), "/ajudante"),
        )],
        config_de_exemplo,
    );
    let chave = gerar_chave(&s);
    let rota = "/api/ponte/snapshot/outlook?de=nuvem";
    let bruto = json!({ "bruto": {
        "conta": "ana@exemplo.com",
        "emails": [
            { "id": "m1", "subject": "Assunto inventado: favor revisar", "senderName": "Fulano Teste",
              "sender": "fulano@exemplo.com", "receivedDateTime": "2026-12-10T10:00:00", "isRead": false },
            { "id": "m2", "subject": "Aviso", "senderName": "no-reply", "sender": "noreply@exemplo.com",
              "receivedDateTime": "2026-12-10T09:00:00", "isRead": false }
        ],
        "enviados": [{ "id": "s1", "subject": "Outro", "sentDateTime": "2026-12-10T11:00:00" }],
        "agenda": [{ "id": "e1", "subject": "Reunião", "start": "2026-12-11T14:00:00" }]
    } });
    assert_eq!(
        com_chave(&s, &"B".repeat(43), rota, &bruto),
        (401, json!({ "erro": "Chave da ponte inválida" }))
    );
    assert_eq!(
        com_chave(&s, &chave, rota, &json!({ "bruto": { "emails": {} } })),
        (
            400,
            json!({ "erro": "Bruto do Outlook inválido: emails precisa ser uma lista de objetos" })
        )
    );
    let ultimo = s.raiz.join("dados/integracoes/outlook/ultimo.json");
    assert!(!ultimo.exists());

    assert_eq!(
        com_chave(&s, &chave, rota, &bruto),
        (200, json!({ "gravado": true }))
    );
    let v: Value = serde_json::from_str(&std::fs::read_to_string(&ultimo).unwrap()).unwrap();
    assert_eq!(v["data"], json!(hoje()));
    assert_eq!(v["conta"], "ana@exemplo.com");
    assert_eq!(v["emails"].as_array().unwrap().len(), 1);
    assert_eq!(v["emails"][0]["id"], "m1");
    assert_eq!(v["enviados"][0]["assunto"], "Outro");
    assert_eq!(v["agenda"][0]["inicio"], "2026-12-11 14:00");
    let (_, ponte) = master(&s, "GET", "/api/ponte/estado");
    assert_eq!(ponte["pcVistoEm"], Value::Null);
    // o `{ snapshot }` continua igual
    assert_eq!(
        com_chave(
            &s,
            &chave,
            rota,
            &json!({ "snapshot": { "data": hoje(), "emails": [] } })
        ),
        (200, json!({ "gravado": true }))
    );
    let texto = logs(&s);
    assert!(!texto.contains(&chave));
    assert!(!texto.contains("Assunto inventado"), "{texto}");
}
