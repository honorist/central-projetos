//! Coleta agendada dentro do servidor (`server/agenda.mjs`): no PC quem dispara as rodadas é o Agendador do
//! Windows; na nuvem não há agendador, então o próprio servidor confere a hora. Só liga com CENTRAL_AGENDA
//! (ex.: "08:00,13:00"); o fuso é o local do processo (TZ). Na nuvem o servidor dorme quando ninguém usa e não é
//! acordado só para coletar: quando acorda, roda uma vez se perdeu algum horário desde a última rodada.

use std::sync::Arc;
use std::time::Duration;

use chrono::{DateTime, Local, NaiveTime, TimeZone, Utc};
use serde_json::{json, Value};

use crate::arquivos::Arquivos;
use crate::limite::Relogio;
use crate::log::Log;

/// Onde fica a hora da última rodada, na pasta de dados (vale depois que o servidor dorme e acorda).
pub const ARQ_AGENDA: &str = "integracoes/agenda.json"; // texto

/// "08:00,13:00" vira ["08:00", "13:00"]; ignora o que não for HH:MM de 00:00 a 23:59 (o
/// `/^([01]\d|2[0-3]):[0-5]\d$/` do Node), na ordem dada.
pub fn ler_horarios(texto: &str) -> Vec<String> {
    texto
        .split(',')
        .map(str::trim)
        .filter(|s| hora_minuto(s).is_some())
        .map(String::from)
        .collect()
}

/// (hora, minuto) de um "HH:MM" válido.
fn hora_minuto(s: &str) -> Option<(u32, u32)> {
    let b = s.as_bytes();
    if b.len() != 5 || b[2] != b':' || ![0, 1, 3, 4].iter().all(|&i| b[i].is_ascii_digit()) {
        return None;
    }
    let num = |i: usize| u32::from(b[i] - b'0');
    let (hh, mm) = (num(0) * 10 + num(1), num(3) * 10 + num(4));
    (hh <= 23 && mm <= 59).then_some((hh, mm))
}

/// O horário agendado mais recente que já passou (hoje ou ontem); `None` sem horários. Hora local ambígua (fim do
/// horário de verão) vale a primeira; hora que não existe (começo dele) é pulada.
pub fn ultimo_horario(agora: DateTime<Local>, horarios: &[String]) -> Option<DateTime<Local>> {
    let hoje = agora.date_naive();
    let mut melhor: Option<DateTime<Local>> = None;
    for dia in [Some(hoje), hoje.pred_opt()].into_iter().flatten() {
        for h in horarios {
            let Some((hh, mm)) = hora_minuto(h) else {
                continue;
            };
            let Some(t) = NaiveTime::from_hms_opt(hh, mm, 0) else {
                continue;
            };
            let Some(d) = Local.from_local_datetime(&dia.and_time(t)).earliest() else {
                continue;
            };
            if d <= agora && melhor.is_none_or(|m| d > m) {
                melhor = Some(d);
            }
        }
    }
    melhor
}

/// Precisa rodar? Sim quando o último horário que passou é depois da última rodada (ou nunca rodou).
pub fn precisa_rodar(
    agora: DateTime<Local>,
    horarios: &[String],
    ultima: Option<DateTime<Local>>,
) -> bool {
    match ultimo_horario(agora, horarios) {
        Some(h) => ultima.is_none_or(|u| u < h),
        None => false,
    }
}

/// `ultimaRodada` do arquivo; ilegível, ausente ou data inválida é `None` (o `isNaN(d) ? null` do Node).
fn ler_ultima(arquivos: &Arquivos) -> Option<DateTime<Local>> {
    let d = match arquivos.ler_json(ARQ_AGENDA)?.get("ultimaRodada")? {
        Value::String(s) => DateTime::parse_from_rfc3339(s).ok()?.with_timezone(&Utc),
        Value::Number(n) => Utc.timestamp_millis_opt(n.as_i64()?).single()?,
        _ => return None,
    };
    Some(d.with_timezone(&Local))
}

/// Uma conferência: lê, confere e grava dentro da trava do arquivo; `rodar` só depois de gravar. Falha ao gravar
/// vai ao log e roda mesmo assim (o Node também roda; sem disco, roda de novo na próxima subida).
fn conferir(
    horarios: &[String],
    arquivos: &Arquivos,
    rodar: &(dyn Fn() + Send + Sync),
    agora: &Relogio,
    log: &Log,
) {
    let Some(t) = Local.timestamp_millis_opt(agora()).single() else {
        return;
    };
    let vez = arquivos.com_trava(ARQ_AGENDA, || {
        if !precisa_rodar(t, horarios, ler_ultima(arquivos)) {
            return false;
        }
        let iso = t
            .with_timezone(&Utc)
            .to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        // JSON.stringify({ ultimaRodada: d.toISOString() }), sem recuo nem quebra no fim
        let texto = crate::json_js::texto(&json!({ "ultimaRodada": iso })); // texto
        if let Err(e) = arquivos.gravar_bytes(ARQ_AGENDA, texto.as_bytes()) {
            log.logar(
                "aviso",
                "agenda",
                &format!("não gravou a hora da última rodada agendada: {e}"), // texto
                Value::Null,
            );
        }
        true
    });
    match vez {
        Ok(true) => rodar(),
        Ok(false) => {}
        Err(e) => log.logar(
            "aviso",
            "agenda",
            &format!("agenda sem arquivo da última rodada: {e}"), // texto
            Value::Null,
        ),
    }
}

/// Confere ao subir (antes de voltar, como o Node) e depois a cada `intervalo`, numa tarefa só. `None` sem
/// horários (nada liga). Precisa de um runtime do tokio.
pub fn iniciar(
    horarios: Vec<String>,
    arquivos: Arquivos,
    rodar: Arc<dyn Fn() + Send + Sync>,
    agora: Relogio,
    intervalo: Duration,
    log: Log,
) -> Option<tokio::task::JoinHandle<()>> {
    if horarios.is_empty() {
        return None;
    }
    conferir(&horarios, &arquivos, rodar.as_ref(), &agora, &log);
    Some(tokio::spawn(async move {
        loop {
            tokio::time::sleep(intervalo).await;
            conferir(&horarios, &arquivos, rodar.as_ref(), &agora, &log);
        }
    }))
}

#[cfg(test)]
mod testes {
    use super::*;
    use chrono::{Local, TimeZone};
    use std::sync::atomic::{AtomicI64, AtomicUsize, Ordering};
    use std::sync::Arc;
    use std::time::Duration;

    const H: [&str; 2] = ["08:00", "13:00"];

    fn horarios() -> Vec<String> {
        H.iter().map(|s| s.to_string()).collect()
    }

    fn d(dia: u32, h: u32, m: u32) -> chrono::DateTime<Local> {
        Local
            .with_ymd_and_hms(2026, 11, dia, h, m, 0)
            .earliest()
            .unwrap()
    }

    fn iso(t: chrono::DateTime<Local>) -> String {
        t.with_timezone(&chrono::Utc)
            .to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
    }

    struct Banca {
        _pasta: tempfile::TempDir,
        arquivos: Arquivos,
        relogio: Arc<AtomicI64>,
        consultas: Arc<AtomicUsize>,
        log: Log,
    }

    impl Banca {
        fn nova(agora: chrono::DateTime<Local>) -> Banca {
            let pasta = tempfile::tempdir().unwrap();
            let arquivos = Arquivos::novo(pasta.path());
            let log = Log::novo(pasta.path().join("logs"));
            Banca {
                _pasta: pasta,
                arquivos,
                relogio: Arc::new(AtomicI64::new(agora.timestamp_millis())),
                consultas: Arc::new(AtomicUsize::new(0)),
                log,
            }
        }

        fn mudar(&self, agora: chrono::DateTime<Local>) {
            self.relogio
                .store(agora.timestamp_millis(), Ordering::SeqCst);
        }

        fn relogio(&self) -> Relogio {
            let r = self.relogio.clone();
            let c = self.consultas.clone();
            Arc::new(move || {
                c.fetch_add(1, Ordering::SeqCst);
                r.load(Ordering::SeqCst)
            })
        }

        fn gravar(&self, texto: &str) {
            self.arquivos
                .gravar_bytes(ARQ_AGENDA, texto.as_bytes())
                .unwrap();
        }

        fn texto(&self) -> String {
            std::fs::read_to_string(self.arquivos.caminho(ARQ_AGENDA).unwrap()).unwrap()
        }

        /// Liga a agenda; devolve o contador de rodadas e a tarefa.
        fn iniciar(&self, intervalo: Duration) -> (Arc<AtomicUsize>, tokio::task::JoinHandle<()>) {
            let n = Arc::new(AtomicUsize::new(0));
            let c = n.clone();
            let h = iniciar(
                horarios(),
                self.arquivos.clone(),
                Arc::new(move || {
                    c.fetch_add(1, Ordering::SeqCst);
                }),
                self.relogio(),
                intervalo,
                self.log.clone(),
            )
            .expect("com horários a agenda liga");
            (n, h)
        }
    }

    async fn esperar(ate: impl Fn() -> bool) {
        for _ in 0..500 {
            if ate() {
                return;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        panic!("a condição não chegou em 5 s"); // texto
    }

    #[test]
    fn ler_horarios_ignora_o_que_nao_e_hhmm() {
        assert_eq!(
            ler_horarios(" 08:00,8:00,24:00,13:5,13:00 "),
            vec!["08:00".to_string(), "13:00".to_string()]
        );
        assert!(ler_horarios("").is_empty());
        assert_eq!(ler_horarios(" 23:59 ,abc,00:00,"), vec!["23:59", "00:00"]);
    }

    #[test]
    fn antes_do_primeiro_horario_vale_o_de_ontem() {
        assert_eq!(ultimo_horario(d(30, 7, 0), &horarios()), Some(d(29, 13, 0)));
        assert_eq!(ultimo_horario(d(30, 9, 0), &horarios()), Some(d(30, 8, 0)));
        assert_eq!(
            ultimo_horario(d(30, 20, 0), &horarios()),
            Some(d(30, 13, 0))
        );
        // virada do mês: ontem de 1º de dezembro é 30 de novembro
        let dez = Local
            .with_ymd_and_hms(2026, 12, 1, 7, 0, 0)
            .earliest()
            .unwrap();
        assert_eq!(ultimo_horario(dez, &horarios()), Some(d(30, 13, 0)));
        assert_eq!(ultimo_horario(d(30, 9, 0), &[]), None);
    }

    #[test]
    fn precisa_rodar_como_o_node() {
        let h = horarios();
        assert!(precisa_rodar(d(30, 15, 0), &h, Some(d(30, 9, 0))));
        assert!(!precisa_rodar(d(30, 15, 0), &h, Some(d(30, 14, 0))));
        assert!(!precisa_rodar(d(30, 7, 0), &h, Some(d(29, 13, 5))));
        assert!(precisa_rodar(d(30, 10, 0), &h, None));
        assert!(!precisa_rodar(d(30, 10, 0), &[], None));
        // a rodada no minuto exato do horário conta como feita
        assert!(!precisa_rodar(d(30, 13, 0), &h, Some(d(30, 13, 0))));
    }

    #[tokio::test]
    async fn acordar_depois_de_dois_horarios_roda_uma_vez() {
        let b = Banca::nova(d(30, 18, 0));
        b.gravar(&format!(r#"{{"ultimaRodada":"{}"}}"#, iso(d(29, 13, 0))));
        let (n, h) = b.iniciar(Duration::from_secs(3600));
        assert_eq!(n.load(Ordering::SeqCst), 1);
        assert_eq!(
            b.texto(),
            format!(r#"{{"ultimaRodada":"{}"}}"#, iso(d(30, 18, 0)))
        );
        h.abort();
    }

    #[tokio::test]
    async fn subir_de_novo_logo_depois_nao_repete() {
        let b = Banca::nova(d(30, 18, 0));
        b.gravar(&format!(r#"{{"ultimaRodada":"{}"}}"#, iso(d(29, 13, 0))));
        let (n1, h1) = b.iniciar(Duration::from_secs(3600));
        h1.abort();
        assert_eq!(n1.load(Ordering::SeqCst), 1);
        b.mudar(d(30, 18, 5));
        let (n2, h2) = b.iniciar(Duration::from_secs(3600));
        assert_eq!(n2.load(Ordering::SeqCst), 0);
        assert_eq!(
            b.texto(),
            format!(r#"{{"ultimaRodada":"{}"}}"#, iso(d(30, 18, 0)))
        );
        h2.abort();
    }

    #[tokio::test]
    async fn conferencia_de_minuto_pega_o_horario_que_chega() {
        let b = Banca::nova(d(30, 12, 59));
        b.gravar(&format!(r#"{{"ultimaRodada":"{}"}}"#, iso(d(30, 8, 1))));
        let (n, h) = b.iniciar(Duration::from_millis(20));
        assert_eq!(n.load(Ordering::SeqCst), 0);
        b.mudar(d(30, 13, 1));
        esperar(|| n.load(Ordering::SeqCst) >= 1).await;
        let feitas = b.consultas.load(Ordering::SeqCst);
        esperar(|| b.consultas.load(Ordering::SeqCst) >= feitas + 5).await;
        assert_eq!(n.load(Ordering::SeqCst), 1);
        h.abort();
    }

    #[tokio::test]
    async fn arquivo_corrompido_roda_uma_vez_e_regrava() {
        let b = Banca::nova(d(30, 9, 0));
        b.gravar("{ultimaRodada: nada");
        let (n, h) = b.iniciar(Duration::from_secs(3600));
        assert_eq!(n.load(Ordering::SeqCst), 1);
        assert_eq!(
            b.texto(),
            format!(r#"{{"ultimaRodada":"{}"}}"#, iso(d(30, 9, 0)))
        );
        h.abort();
        // data inválida dentro de um JSON bom também vale "nunca rodou"
        b.gravar(r#"{"ultimaRodada":"ontem"}"#);
        let (n, h) = b.iniciar(Duration::from_secs(3600));
        assert_eq!(n.load(Ordering::SeqCst), 1);
        h.abort();
    }

    #[tokio::test]
    async fn sem_horarios_nao_liga() {
        let b = Banca::nova(d(30, 9, 0));
        let n = Arc::new(AtomicUsize::new(0));
        let c = n.clone();
        let h = iniciar(
            Vec::new(),
            b.arquivos.clone(),
            Arc::new(move || {
                c.fetch_add(1, Ordering::SeqCst);
            }),
            b.relogio(),
            Duration::from_millis(20),
            b.log.clone(),
        );
        assert!(h.is_none());
        assert_eq!(n.load(Ordering::SeqCst), 0);
        assert!(!b.arquivos.caminho(ARQ_AGENDA).unwrap().exists());
    }
}
