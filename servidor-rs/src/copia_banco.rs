//! Cópia diária do banco SQLite no próprio volume: `<CENTRAL_LOCAL>/copias-banco/central-AAAA-MM-DD.db`, feita com
//! `VACUUM INTO` às 03:00 da hora local do processo (a imagem roda com TZ=America/Sao_Paulo) e, se a cópia do dia
//! ainda não existe, também uns 2 minutos depois da subida (a cópia do dia não se perde por causa de um deploy).
//! Ficam as 7 cópias mais novas; nenhum outro arquivo da pasta é tocado. Falha vai ao log e o servidor segue: a
//! próxima conferência tenta de novo.

use std::path::Path;
use std::time::{Duration, Instant};

use chrono::{DateTime, Local, NaiveDate, TimeZone, Timelike};
use serde_json::{json, Value};

use crate::arquivos::Arquivos;
use crate::banco::Banco;
use crate::limite::Relogio;
use crate::log::Log;

/// A pasta das cópias, dentro de CENTRAL_LOCAL.
pub const PASTA: &str = "copias-banco";
/// Quantas cópias ficam (as mais novas).
pub const MANTER: usize = 7;
/// A hora local a partir da qual a cópia do dia é feita.
pub const HORA: u32 = 3;
/// Espera depois da subida antes da primeira conferência.
pub const ATRASO_SUBIDA: Duration = Duration::from_secs(120);
/// De quanto em quanto tempo o servidor confere se já é hora da cópia do dia.
pub const INTERVALO: Duration = Duration::from_secs(600);

/// O nome da cópia de um dia: `central-AAAA-MM-DD.db`.
pub fn nome_do_dia(dia: NaiveDate) -> String {
    format!("central-{}.db", dia.format("%Y-%m-%d")) // texto
}

/// O nome é de uma cópia (`central-AAAA-MM-DD.db` com data válida)?
fn eh_copia(nome: &str) -> bool {
    nome.strip_prefix("central-")
        .and_then(|r| r.strip_suffix(".db"))
        .and_then(|d| NaiveDate::parse_from_str(d, "%Y-%m-%d").ok())
        .is_some_and(|d| nome_do_dia(d) == nome)
}

/// O que a conferência fez.
#[derive(Debug)]
pub enum Copia {
    Feita {
        nome: String,
        tamanho: u64,
        duracao: Duration,
    },
    JaExistia,
}

/// Caminho relativo (para o `Arquivos::caminho`) de um arquivo da pasta das cópias.
fn rel(nome: &str) -> String {
    format!("{PASTA}/{nome}") // texto
}

/// A cópia do dia existe?
pub fn existe(local: &Arquivos, dia: NaiveDate) -> bool {
    local
        .caminho(&rel(&nome_do_dia(dia)))
        .is_ok_and(|c| c.exists())
}

/// Faz a cópia do dia em `<local>/copias-banco` (nome temporário e depois rename, então uma queda no meio nunca
/// deixa arquivo pela metade com o nome final); já existindo, não faz nada.
pub fn copiar(banco: &Banco, local: &Arquivos, dia: NaiveDate) -> Result<Copia, String> {
    let nome = nome_do_dia(dia);
    let erro = |e: std::io::Error| e.to_string(); // texto
    let pasta = local.caminho(PASTA).map_err(erro)?;
    let destino = local.caminho(&rel(&nome)).map_err(erro)?;
    let tmp = local.caminho(&rel(&format!("{nome}.tmp"))).map_err(erro)?; // texto
    let vez = local.com_trava(&rel(&nome), || {
        if destino.exists() {
            return Ok(Copia::JaExistia);
        }
        let sem_pasta = |e: std::io::Error| format!("não criou a pasta {PASTA}: {e}"); // texto
        std::fs::create_dir_all(&pasta).map_err(sem_pasta)?;
        // sobra de uma cópia que caiu no meio: o VACUUM INTO não grava por cima
        if tmp.exists() {
            let preso = |e: std::io::Error| format!("não apagou o temporário: {e}"); // texto
            std::fs::remove_file(&tmp).map_err(preso)?;
        }
        let inicio = Instant::now();
        let sem_nome = |e: std::io::Error| format!("não renomeou o temporário: {e}"); // texto
        let feito = banco
            .copiar_para(&tmp)
            .map_err(|e| e.to_string()) // texto
            .and_then(|()| std::fs::rename(&tmp, &destino).map_err(sem_nome));
        if let Err(e) = feito {
            if tmp.is_file() {
                let _ = std::fs::remove_file(&tmp);
            }
            return Err(e);
        }
        let duracao = inicio.elapsed();
        let tamanho = std::fs::metadata(&destino).map(|m| m.len()).unwrap_or(0);
        Ok(Copia::Feita {
            nome: nome.clone(),
            tamanho,
            duracao,
        })
    });
    vez.map_err(erro)?
}

/// Apaga as cópias mais velhas, deixando `manter`; devolve os nomes apagados. Só mexe em arquivos
/// `central-AAAA-MM-DD.db`: o resto da pasta fica como está.
pub fn rodizio(pasta: &Path, manter: usize) -> std::io::Result<Vec<String>> {
    let mut nomes: Vec<String> = std::fs::read_dir(pasta)?
        .filter_map(Result::ok)
        .filter(|e| e.file_type().is_ok_and(|t| t.is_file()))
        .filter_map(|e| e.file_name().into_string().ok())
        .filter(|n| eh_copia(n))
        .collect();
    // AAAA-MM-DD na ordem do nome é a ordem das datas
    nomes.sort();
    let sobra = nomes.len().saturating_sub(manter);
    let apagar: Vec<String> = nomes.drain(..sobra).collect();
    for n in &apagar {
        std::fs::remove_file(pasta.join(n))?;
    }
    Ok(apagar)
}

/// Copiar agora? Só se falta a cópia de hoje, e então na primeira conferência depois da subida ou a partir das 03:00.
pub fn deve_copiar(agora: DateTime<Local>, falta_hoje: bool, na_subida: bool) -> bool {
    falta_hoje && (na_subida || agora.hour() >= HORA)
}

/// Uma rodada: a cópia do dia e o rodízio, tudo no log; nunca entra em pânico nem devolve erro.
pub fn rodada(banco: &Banco, local: &Arquivos, dia: NaiveDate, log: &Log) {
    match copiar(banco, local, dia) {
        Ok(Copia::Feita {
            nome,
            tamanho,
            duracao,
        }) => log.logar(
            "info",
            "copia-banco",
            &format!("cópia do banco feita: {nome}"), // texto
            json!({ "arquivo": nome, "bytes": tamanho, "ms": duracao.as_millis() as u64 }),
        ),
        Ok(Copia::JaExistia) => {}
        Err(e) => {
            log.logar(
                "erro",
                "copia-banco",
                &format!("cópia do banco falhou: {e}"), // texto
                Value::Null,
            );
            return;
        }
    }
    let Ok(pasta) = local.caminho(PASTA) else {
        return;
    };
    match rodizio(&pasta, MANTER) {
        Ok(apagados) if apagados.is_empty() => {}
        Ok(apagados) => log.logar(
            "info",
            "copia-banco",
            &format!("cópias antigas do banco apagadas: {}", apagados.join(", ")), // texto
            Value::Null,
        ),
        Err(e) => log.logar(
            "aviso",
            "copia-banco",
            &format!("rodízio das cópias do banco falhou: {e}"), // texto
            Value::Null,
        ),
    }
}

/// Liga a cópia diária: primeira conferência depois de `atraso` (copia se falta a de hoje), as seguintes a cada
/// `intervalo` (copia a partir das 03:00 se falta a de hoje). A cópia roda fora das threads do tokio
/// (spawn_blocking).
pub fn agendar(
    banco: Banco,
    local: Arquivos,
    agora: Relogio,
    atraso: Duration,
    intervalo: Duration,
    log: Log,
) -> tokio::task::JoinHandle<()> {
    tokio::spawn(async move {
        tokio::time::sleep(atraso).await;
        let mut na_subida = true;
        loop {
            if let Some(t) = Local.timestamp_millis_opt(agora()).single() {
                let dia = t.date_naive();
                if deve_copiar(t, !existe(&local, dia), na_subida) {
                    let (b, a, l) = (banco.clone(), local.clone(), log.clone());
                    if let Err(e) =
                        tokio::task::spawn_blocking(move || rodada(&b, &a, dia, &l)).await
                    {
                        log.logar(
                            "erro",
                            "copia-banco",
                            &format!("cópia do banco interrompida: {e}"), // texto
                            Value::Null,
                        );
                    }
                }
            }
            na_subida = false;
            tokio::time::sleep(intervalo).await;
        }
    })
}

#[cfg(test)]
mod testes {
    use super::*;
    use std::sync::atomic::{AtomicI64, Ordering};
    use std::sync::Arc;

    fn d(dia: u32) -> NaiveDate {
        NaiveDate::from_ymd_opt(2026, 12, dia).unwrap()
    }

    fn hora(dia: u32, h: u32, m: u32) -> DateTime<Local> {
        Local
            .with_ymd_and_hms(2026, 12, dia, h, m, 0)
            .earliest()
            .unwrap()
    }

    struct Banca {
        pasta: tempfile::TempDir,
        banco: Banco,
        local: Arquivos,
        log: Log,
    }

    impl Banca {
        fn nova() -> Banca {
            let pasta = tempfile::tempdir().unwrap();
            let banco = Banco::abrir(&pasta.path().join("central.db")).unwrap();
            banco
                .importar(|imp| {
                    for i in 0..5 {
                        imp.registro(
                            "projetos",
                            &format!("p_c{i}"), // texto
                            &json!({ "id": format!("p_c{i}"), "nome": format!("Projeto {i}") }), // texto
                        )?;
                    }
                    imp.usuario("u_c1", &json!({ "id": "u_c1" }))
                })
                .unwrap();
            let local = Arquivos::novo(pasta.path());
            let log = Log::novo(pasta.path().join("logs"));
            Banca {
                pasta,
                banco,
                local,
                log,
            }
        }

        fn copias(&self) -> std::path::PathBuf {
            self.pasta.path().join(PASTA)
        }

        fn nomes(&self) -> Vec<String> {
            let mut v: Vec<String> = std::fs::read_dir(self.copias())
                .map(|r| {
                    r.filter_map(|e| e.ok())
                        .filter_map(|e| e.file_name().into_string().ok())
                        .collect()
                })
                .unwrap_or_default();
            v.sort();
            v
        }

        fn log_texto(&self) -> String {
            let mut t = String::new();
            if let Ok(r) = std::fs::read_dir(self.pasta.path().join("logs")) {
                for e in r.flatten() {
                    t.push_str(&std::fs::read_to_string(e.path()).unwrap_or_default());
                }
            }
            t
        }
    }

    fn contar(con: &rusqlite::Connection, tabela: &str) -> i64 {
        con.query_row(
            &format!("SELECT COUNT(*) FROM {tabela}"), // texto
            [],
            |l| l.get(0),
        )
        .unwrap()
    }

    #[test]
    fn nome_do_dia_e_reconhecimento() {
        assert_eq!(nome_do_dia(d(5)), "central-2026-12-05.db");
        assert!(eh_copia("central-2026-12-05.db"));
        for nome in [
            "central.db",
            "central-2026-12-05.db.tmp",
            "central-2026-13-05.db",
            "central-2026-12-5.db",
            "central-2026-12-05.db-wal",
            "outro-2026-12-05.db",
            "central-hoje.db",
        ] {
            assert!(!eh_copia(nome), "{nome}");
        }
    }

    #[test]
    fn copia_e_sqlite_valido_com_as_mesmas_linhas() {
        let b = Banca::nova();
        let r = copiar(&b.banco, &b.local, d(12)).unwrap();
        match r {
            Copia::Feita { nome, tamanho, .. } => {
                assert_eq!(nome, "central-2026-12-12.db");
                assert!(tamanho > 0);
            }
            Copia::JaExistia => panic!("devia copiar"),
        }
        let con = rusqlite::Connection::open(b.copias().join("central-2026-12-12.db")).unwrap();
        let ok: String = con
            .query_row("PRAGMA integrity_check", [], |l| l.get(0))
            .unwrap();
        assert_eq!(ok, "ok");
        assert_eq!(contar(&con, "registros"), 5);
        assert_eq!(contar(&con, "usuarios"), 1);
        let nome: String = con
            .query_row(
                "SELECT json_extract(doc, '$.nome') FROM registros WHERE id = 'p_c3'",
                [],
                |l| l.get(0),
            )
            .unwrap();
        assert_eq!(nome, "Projeto 3");
        // o banco original segue funcionando
        b.banco
            .importar(|imp| imp.usuario("u_c2", &json!({ "id": "u_c2" })))
            .unwrap();
    }

    #[test]
    fn grava_no_temporario_e_renomeia() {
        let b = Banca::nova();
        // sobra de uma cópia que caiu no meio: não conta como cópia, é substituída e some
        std::fs::create_dir_all(b.copias()).unwrap();
        std::fs::write(b.copias().join("central-2026-12-12.db.tmp"), b"pela metade").unwrap();
        assert!(!existe(&b.local, d(12)));
        assert!(matches!(
            copiar(&b.banco, &b.local, d(12)).unwrap(),
            Copia::Feita { .. }
        ));
        assert_eq!(b.nomes(), vec!["central-2026-12-12.db"]);
        // o temporário que não pode ser gravado (uma pasta com coisa dentro no lugar dele): erro, e nada fica com
        // o nome final
        let tmp = b.copias().join("central-2026-12-13.db.tmp");
        std::fs::create_dir_all(tmp.join("dentro")).unwrap();
        assert!(copiar(&b.banco, &b.local, d(13)).is_err());
        assert!(!b.copias().join("central-2026-12-13.db").exists());
        assert!(!existe(&b.local, d(13)));
    }

    #[test]
    fn nao_refaz_a_copia_do_dia() {
        let b = Banca::nova();
        std::fs::create_dir_all(b.copias()).unwrap();
        std::fs::write(b.copias().join("central-2026-12-12.db"), b"a de antes").unwrap();
        assert!(existe(&b.local, d(12)));
        assert!(matches!(
            copiar(&b.banco, &b.local, d(12)).unwrap(),
            Copia::JaExistia
        ));
        assert_eq!(
            std::fs::read(b.copias().join("central-2026-12-12.db")).unwrap(),
            b"a de antes"
        );
        assert_eq!(b.nomes(), vec!["central-2026-12-12.db"]);
    }

    #[test]
    fn rodizio_deixa_7_e_ignora_o_resto() {
        let t = tempfile::tempdir().unwrap();
        for dia in 1..=10 {
            std::fs::write(t.path().join(nome_do_dia(d(dia))), b"x").unwrap();
        }
        let outros = [
            "central.db",
            "central-2026-11-01.db.tmp",
            "leia.txt",
            "central-2026-11-01.db-wal",
        ];
        for o in outros {
            std::fs::write(t.path().join(o), b"x").unwrap();
        }
        std::fs::create_dir(t.path().join("central-2026-11-02.db")).unwrap();
        let apagados = rodizio(t.path(), MANTER).unwrap();
        assert_eq!(
            apagados,
            vec![
                "central-2026-12-01.db",
                "central-2026-12-02.db",
                "central-2026-12-03.db"
            ]
        );
        for dia in 4..=10 {
            assert!(t.path().join(nome_do_dia(d(dia))).exists());
        }
        for o in outros {
            assert!(t.path().join(o).exists(), "{o}");
        }
        assert!(t.path().join("central-2026-11-02.db").is_dir());
        // com 7 ou menos, nada sai
        assert!(rodizio(t.path(), MANTER).unwrap().is_empty());
    }

    #[test]
    fn quando_copiar() {
        // na subida: a qualquer hora, só se falta a de hoje
        assert!(deve_copiar(hora(12, 1, 0), true, true));
        assert!(!deve_copiar(hora(12, 1, 0), false, true));
        // depois: a partir das 03:00, só se falta a de hoje
        assert!(!deve_copiar(hora(12, 2, 59), true, false));
        assert!(deve_copiar(hora(12, 3, 0), true, false));
        assert!(deve_copiar(hora(12, 23, 50), true, false));
        assert!(!deve_copiar(hora(12, 3, 10), false, false));
    }

    #[test]
    fn falha_vai_ao_log_sem_panico() {
        let b = Banca::nova();
        // um arquivo no lugar da pasta das cópias
        std::fs::write(b.copias(), b"no caminho").unwrap();
        rodada(&b.banco, &b.local, d(12), &b.log);
        let log = b.log_texto();
        assert!(log.contains("\"nivel\":\"erro\""), "{log}");
        assert!(log.contains("\"origem\":\"copia-banco\""), "{log}");
        assert!(log.contains("cópia do banco falhou"), "{log}");
        // tirado o estorvo, a rodada seguinte copia e registra nome, tamanho e duração
        std::fs::remove_file(b.copias()).unwrap();
        rodada(&b.banco, &b.local, d(12), &b.log);
        let log = b.log_texto();
        assert!(
            log.contains("\"arquivo\":\"central-2026-12-12.db\""),
            "{log}"
        );
        assert!(log.contains("\"bytes\":"), "{log}");
        assert!(log.contains("\"ms\":"), "{log}");
    }

    #[test]
    fn rodada_faz_o_rodizio() {
        let b = Banca::nova();
        std::fs::create_dir_all(b.copias()).unwrap();
        for dia in 1..=7 {
            std::fs::write(b.copias().join(nome_do_dia(d(dia))), b"x").unwrap();
        }
        rodada(&b.banco, &b.local, d(12), &b.log);
        let nomes = b.nomes();
        assert_eq!(nomes.len(), 7);
        assert_eq!(nomes.first().unwrap(), "central-2026-12-02.db");
        assert_eq!(nomes.last().unwrap(), "central-2026-12-12.db");
    }

    fn relogio(t: DateTime<Local>) -> (Arc<AtomicI64>, Relogio) {
        let a = Arc::new(AtomicI64::new(t.timestamp_millis()));
        let c = a.clone();
        (a, Arc::new(move || c.load(Ordering::SeqCst)))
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

    #[tokio::test]
    async fn na_subida_copia_so_se_falta_a_de_hoje() {
        // 01:00 sem a cópia de hoje: copia logo depois da subida, mesmo antes das 03:00
        let b = Banca::nova();
        let (_a, r) = relogio(hora(12, 1, 0));
        let h = agendar(
            b.banco.clone(),
            b.local.clone(),
            r,
            Duration::ZERO,
            Duration::from_secs(3600),
            b.log.clone(),
        );
        esperar(|| existe(&b.local, d(12))).await;
        h.abort();

        // com a cópia de hoje já feita: a subida não copia de novo
        let b = Banca::nova();
        std::fs::create_dir_all(b.copias()).unwrap();
        std::fs::write(b.copias().join("central-2026-12-12.db"), b"a de antes").unwrap();
        let (a, r) = relogio(hora(12, 1, 0));
        let h = agendar(
            b.banco.clone(),
            b.local.clone(),
            r,
            Duration::ZERO,
            Duration::from_millis(20),
            b.log.clone(),
        );
        tokio::time::sleep(Duration::from_millis(100)).await;
        assert_eq!(b.nomes(), vec!["central-2026-12-12.db"]);
        // depois da subida, antes das 03:00 do dia seguinte nada; às 03:00 sai a do dia
        a.store(hora(13, 2, 0).timestamp_millis(), Ordering::SeqCst);
        tokio::time::sleep(Duration::from_millis(100)).await;
        assert!(!existe(&b.local, d(13)));
        a.store(hora(13, 3, 0).timestamp_millis(), Ordering::SeqCst);
        esperar(|| existe(&b.local, d(13))).await;
        h.abort();
        assert_eq!(
            std::fs::read(b.copias().join("central-2026-12-12.db")).unwrap(),
            b"a de antes"
        );
    }
}
