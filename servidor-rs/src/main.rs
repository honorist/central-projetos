//! Central de Projetos, servidor em Rust. Sem argumento sobe o servidor; `importar <pasta> [--substituir]` carrega os JSON do Node no banco.

mod acesso;
mod agenda;
mod ajudante;
mod app;
mod arquivos;
mod auditoria;
mod banco;
mod coleta;
mod config;
mod config_central;
mod copia_banco;
mod corpo;
mod erro;
mod esquema;
mod estatico;
mod guarda;
mod ia;
mod importar;
mod integracoes;
mod js;
mod json_js;
mod limite;
mod log;
mod orientacoes;
mod origem;
mod outlook_nuvem;
mod pcs;
mod ponte;
mod processo;
mod relatorios;
mod rotas;

use std::process::ExitCode;

use std::net::SocketAddr;

use acesso::Acesso;
use app::{montar, Estado};
use banco::Banco;
use config::Ambiente;
use log::Log;
use origem::Hosts;

#[tokio::main]
async fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match args.first().map(String::as_str) {
        None => servir().await,
        Some("importar") => importar::executar(&args[1..]),
        Some(outro) => {
            eprintln!("argumento desconhecido: {outro}. Uso: central [importar <pasta>]"); // texto
            ExitCode::from(2)
        }
    }
}

/// Tratador do SIGTERM registrado já (antes da linha "Central de Projetos em ..."): quem lê a linha e manda o
/// sinal logo em seguida não pode pegar o processo ainda sem tratador.
#[cfg(unix)]
type Term = std::io::Result<tokio::signal::unix::Signal>;
#[cfg(not(unix))]
type Term = ();

fn registrar_term() -> Term {
    #[cfg(unix)]
    {
        tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
    }
}

/// Espera Ctrl+C ou, no Linux, SIGTERM: no Railway o servidor é o PID 1 do contêiner, e o PID 1 sem tratador
/// ignora o SIGTERM até o SIGKILL do fim do prazo. Os dois terminam com calma (pedidos em curso acabam).
#[cfg_attr(not(unix), allow(unused_variables))]
async fn sinal_de_parada(term: Term) {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };
    #[cfg(unix)]
    {
        match term {
            Ok(mut term) => {
                tokio::select! {
                    _ = ctrl_c => {}
                    _ = term.recv() => {}
                }
            }
            Err(e) => {
                eprintln!("sem tratador de SIGTERM ({e}); só Ctrl+C desliga com calma"); // texto
                ctrl_c.await;
            }
        }
    }
    #[cfg(not(unix))]
    ctrl_c.await;
}

async fn servir() -> ExitCode {
    let amb = match Ambiente::do_processo() {
        Ok(a) => a,
        Err(e) => {
            eprintln!("{e}"); // texto
            return ExitCode::from(1);
        }
    };
    let log = Log::novo(amb.logs.clone());
    // login: segredo da sessão e token interno da coleta agendada ficam em CENTRAL_LOCAL, lidos uma vez
    let (segredo, token_interno) = match acesso::segredos_locais(&amb.local) {
        Ok(s) => s,
        Err(e) => {
            eprintln!("{e}"); // texto
            return ExitCode::from(1);
        }
    };
    let banco = match Banco::abrir(&amb.banco) {
        Ok(b) => b,
        Err(e) => {
            eprintln!("não abriu o banco {}: {e}", amb.banco.display()); // texto
            return ExitCode::from(1);
        }
    };
    let acesso = Acesso::novo(banco.clone(), segredo, token_interno);
    let hosts = std::sync::Arc::new(Hosts::do_ambiente());
    let escuta = match tokio::net::TcpListener::bind((amb.host.as_str(), amb.porta)).await {
        Ok(l) => l,
        Err(e) => {
            log.logar(
                "fatal",
                "servidor",
                &format!("erro ao escutar na porta {}: {e}", amb.porta), // texto
                serde_json::Value::Null,
            );
            eprintln!("erro ao escutar em {}:{}: {e}", amb.host, amb.porta); // texto
            return ExitCode::from(1);
        }
    };
    let porta = escuta.local_addr().map(|a| a.port()).unwrap_or(amb.porta);
    let term = registrar_term();
    println!(
        // texto
        "Central de Projetos em http://{}:{porta}  (dados: {})",
        amb.host,
        amb.dados.display()
    );
    app::registrar_subida(&log, porta, &amb.host, &amb.dados.display().to_string()); // texto
                                                                                     // entrada de CENTRAL_HOSTS que não virou nome de host: um aviso só, na subida
    if !hosts.invalidos.is_empty() {
        log.logar(
            "aviso",
            "servidor",
            &format!(
                // texto
                "CENTRAL_HOSTS ignorou entrada(s) malformada(s): {}",
                hosts.invalidos.join(", ")
            ),
            serde_json::Value::Null,
        );
    }
    // coletas: o orquestrador, a equipe pelo GreenDocs depois de cada coleta boa dele, os órfãos de um servidor que
    // caiu (sem esperar) e, fora do Windows, a linha do que fica desligado
    let coleta = coleta::Orquestrador::novo(
        coleta::Opcoes::do_ambiente(amb.dados.clone(), amb.logs.clone()),
        banco.clone(),
    );
    let auditoria = auditoria::Auditoria::novo(amb.dados.clone(), log.clone());
    coleta::equipe::registrar(
        &coleta,
        banco.clone(),
        integracoes::Snapshots::novo(amb.dados.clone()),
        auditoria.clone(),
        log.clone(),
        coleta::equipe::rodar_ajudante(),
    );
    // na nuvem não há Agendador do Windows: CENTRAL_AGENDA="08:00,13:00" faz o servidor disparar a rodada web; a
    // última rodada fica no disco dos dados (vale depois que o servidor dorme e acorda)
    let horarios = agenda::ler_horarios(&std::env::var("CENTRAL_AGENDA").unwrap_or_default());
    if !horarios.is_empty() {
        let (c, l) = (coleta.clone(), log.clone());
        let rodar: std::sync::Arc<dyn Fn() + Send + Sync> =
            std::sync::Arc::new(move || match c.iniciar("web", true) {
                Ok(_) => l.logar(
                    "info",
                    "agenda",
                    "rodada web iniciada (horário agendado perdido ou chegando)", // texto
                    serde_json::Value::Null,
                ),
                Err(e) => l.logar(
                    "aviso",
                    "agenda",
                    &format!("rodada agendada não iniciou: {}", e.mensagem()), // texto
                    serde_json::Value::Null,
                ),
            });
        let resumo = horarios.join(", ");
        let _agenda = agenda::iniciar(
            horarios,
            arquivos::Arquivos::novo(amb.dados.clone()),
            rodar,
            std::sync::Arc::new(|| chrono::Utc::now().timestamp_millis()),
            std::time::Duration::from_secs(60),
            log.clone(),
        );
        log.logar(
            "info",
            "agenda",
            &format!("coleta agendada no servidor: {resumo}"), // texto
            serde_json::Value::Null,
        );
    }
    {
        let c = coleta.clone();
        tokio::spawn(async move { c.limpar_orfaos().await });
    }
    // ponte com o PC, só na nuvem: fila em CENTRAL_LOCAL e a campainha em ponte.ntfy da configuração; as fontes do
    // PC que a coleta teria viram pedido
    let ponte = if orientacoes::zeev::na_nuvem() {
        let ntfy = match ponte::campainha::ntfy_da_config() {
            Ok(n) => n,
            Err(e) => {
                eprintln!("{e}"); // texto
                return ExitCode::from(1);
            }
        };
        let p = ponte::Ponte::novo(
            arquivos::Arquivos::novo(amb.local.clone()),
            integracoes::Snapshots::novo(amb.dados.clone()),
            ntfy,
            std::sync::Arc::new(|| chrono::Utc::now().timestamp_millis()),
            ponte::campainha::real(),
            log.clone(),
        );
        coleta.usar_ponte(p.clone());
        Some(p)
    } else {
        None
    };
    // o Outlook pela tarefa na nuvem: só com as duas variáveis do gatilho; configuração pela metade ou inválida
    // deixa o gatilho desligado (o Outlook segue pela ponte) com uma linha de aviso, sem os valores
    match outlook_nuvem::gatilho::Gatilho::do_ambiente() {
        // sem a ponte a entrega da nuvem não tem onde chegar: o gatilho fica desligado
        Ok(Some(_)) if ponte.is_none() => log.logar(
            "aviso",
            "outlook-nuvem",
            "gatilho da tarefa do Outlook desligado: só a Central com a ponte da nuvem recebe a entrega", // texto
            serde_json::Value::Null,
        ),
        Ok(Some(g)) => coleta.usar_outlook_nuvem(outlook_nuvem::NuvemOutlook::novo(
            outlook_nuvem::gatilho::real(g, outlook_nuvem::PRAZO_DISPARO),
            std::sync::Arc::new(|| chrono::Utc::now().timestamp_millis()),
            log.clone(),
        )),
        Ok(None) => {}
        Err(e) => log.logar(
            "aviso",
            "outlook-nuvem",
            &format!("gatilho da tarefa do Outlook desligado: {e}"), // texto
            serde_json::Value::Null,
        ),
    }
    let aviso = coleta::tarefas::aviso_plataforma(coleta::tarefas::plataforma());
    if !aviso.is_empty() {
        log.logar("info", "servidor", &aviso, serde_json::Value::Null);
    }
    // os PCs: o estado deste grava na subida e a cada 5 min em dados/_pcs (o `pcs.vigiar()` do Node)
    let backups = std::env::var_os("CENTRAL_COFRE")
        .filter(|v| !v.is_empty())
        .and_then(|c| {
            std::path::Path::new(&c)
                .parent()
                .map(std::path::Path::to_path_buf)
        })
        .unwrap_or_else(|| amb.local.clone())
        .join("backups");
    let os_pcs = pcs::Pcs::novo(amb.dados.clone(), banco::iso(chrono::Utc::now()), backups);
    {
        let (p, c, l) = (os_pcs.clone(), coleta.clone(), log.clone());
        tokio::spawn(async move {
            let mut vez = tokio::time::interval(pcs::INTERVALO);
            loop {
                vez.tick().await;
                let (p, c) = (p.clone(), c.clone());
                let gravou = tokio::task::spawn_blocking(move || {
                    p.gravar(
                        pcs::resumo_coletas(&c.historico_execucoes()),
                        &banco::iso(chrono::Utc::now()),
                    )
                })
                .await;
                if let Ok(Err(e)) = gravou {
                    l.logar(
                        "aviso",
                        "pcs",
                        &format!("não gravou o estado deste PC: {e}"), // texto
                        serde_json::Value::Null,
                    );
                }
            }
        });
    }
    let sistema = rotas::sistema::Sistema::novo(os_pcs);
    {
        // a configuração pública é montada uma vez, logo na subida
        let (s, l) = (sistema.clone(), log.clone());
        tokio::spawn(async move {
            if let Err(f) = s.config_publica().await {
                l.logar(
                    "aviso",
                    "servidor",
                    &format!("configuração pública não montou: {}", f.mensagem), // texto
                    serde_json::Value::Null,
                );
            }
        });
    }
    // o backup semanal do cofre: confere na subida e a cada 6 h (só grava se o último tiver mais de 7 dias)
    let cofre: rotas::credenciais::Trava = std::sync::Arc::new(tokio::sync::Mutex::new(()));
    rotas::credenciais::agendar_backup(
        rotas::credenciais::Lugar::do_servidor(&amb.local, &amb.dados),
        cofre.clone(),
        auditoria.clone(),
        log.clone(),
    );
    // a cópia diária do banco em CENTRAL_LOCAL/copias-banco: às 03:00 e, se falta a de hoje, 2 min depois da subida
    let _copia_banco = copia_banco::agendar(
        banco.clone(),
        arquivos::Arquivos::novo(amb.local.clone()),
        std::sync::Arc::new(|| chrono::Utc::now().timestamp_millis()),
        copia_banco::ATRASO_SUBIDA,
        copia_banco::INTERVALO,
        log.clone(),
    );
    let roteador = montar(Estado {
        dist: amb.dist.clone(),
        dist_fel: amb.dist_fel.clone(),
        log: log.clone(),
        acesso,
        banco,
        hosts,
        dados: amb.dados.clone(),
        local: amb.local.clone(),
        limite: std::sync::Arc::new(limite::Limite::padrao()),
        atras_de_proxy: !origem::eh_loopback(&amb.host),
        coleta,
        ponte,
        ia: ia::Ia::novo(ajudante::pasta(), amb.dados.clone()),
        auditoria,
        sistema,
        cofre,
    });
    // "localhost" no navegador tenta ::1 antes de 127.0.0.1; sem ninguém escutando em ::1, cada conexão nova
    // esperava ~200 ms. No loopback o mesmo roteador escuta também em ::1 (fora dele, só no endereço pedido).
    let (parar_tx, parar_rx) = tokio::sync::watch::channel(false);
    tokio::spawn(async move {
        sinal_de_parada(term).await;
        let _ = parar_tx.send(true);
    });
    let escuta6 = if origem::eh_loopback(&amb.host) {
        match tokio::net::TcpListener::bind(("::1", porta)).await {
            Ok(l) => Some(l),
            Err(e) => {
                log.logar(
                    "aviso",
                    "servidor",
                    &format!(
                        // texto
                        "sem escuta em [::1] (localhost pode demorar ~200 ms por conexão): {e}"
                    ),
                    serde_json::Value::Null,
                );
                None
            }
        }
    } else {
        None
    };
    let aguardar = |mut rx: tokio::sync::watch::Receiver<bool>| async move {
        let _ = rx.wait_for(|parou| *parou).await;
    };
    let tarefa6 = escuta6.map(|l| {
        let r = roteador.clone();
        let rx = parar_rx.clone();
        tokio::spawn(async move {
            axum::serve(l, r.into_make_service_with_connect_info::<SocketAddr>())
                .with_graceful_shutdown(aguardar(rx))
                .await
        })
    });
    let resultado = axum::serve(
        escuta,
        roteador.into_make_service_with_connect_info::<SocketAddr>(),
    )
    .with_graceful_shutdown(aguardar(parar_rx))
    .await;
    if let Some(t) = tarefa6 {
        let _ = t.await;
    }
    if let Err(e) = resultado {
        log.logar(
            "fatal",
            "servidor",
            &format!("servidor caiu: {e}"), // texto
            serde_json::Value::Null,
        );
        return ExitCode::from(1);
    }
    ExitCode::SUCCESS
}
