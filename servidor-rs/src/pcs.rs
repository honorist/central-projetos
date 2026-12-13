//! Saúde dos PCs que rodam a Central (porte de server/pcs.mjs). Cada servidor grava a cada 5 min
//! `dados/_pcs/<PC>.json` com o que fez por último; a tela de Integrações mostra os registros lado a lado, o deste
//! servidor primeiro. A pasta começa com "_" e fica fora das coleções.
//!
//! A lista fica em memória por 60 s, como no Node; aqui a releitura vencida é feita no próprio pedido (o disco da
//! nuvem é local, sem o OneDrive que fazia o Node responder a cópia velha e reler em segundo plano). `gravar`
//! renova a lista.

use std::cmp::Ordering;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde_json::{json, Map, Value};

use crate::arquivos::{Arquivos, Formato};
use crate::js;

/// De quanto em quanto tempo o servidor grava o estado deste PC.
pub const INTERVALO: Duration = Duration::from_secs(5 * 60);
/// Quanto a lista lida do disco vale em memória.
const VALIDADE_LISTA: Duration = Duration::from_secs(60);
const PASTA: &str = "_pcs";

/// `resumoColetas(execucoes)`: a última vez que cada fonte terminou bem, mal ou pulada, pelo histórico deste PC.
pub fn resumo_coletas(execucoes: &[Value]) -> Value {
    let mut out = Map::new();
    for e in execucoes {
        let tarefa = js::texto(e.get("tarefa"));
        let f = out
            .entry(tarefa)
            .or_insert_with(|| Value::Object(Map::new()));
        let Value::Object(f) = f else { continue };
        let campo = match e.get("estado").and_then(Value::as_str) {
            Some("ok") => "ok",
            Some("erro") => "falha",
            Some("pulado") => "pulado",
            _ => continue,
        };
        // `f.ok = e.fim`: fim ausente é undefined, que o JSON.stringify deixa de fora
        match e.get("fim") {
            Some(fim) => {
                f.insert(campo.into(), fim.clone());
            }
            None => {
                f.remove(campo);
            }
        }
    }
    Value::Object(out)
}

/// `os.hostname()`.
pub fn nome_do_pc() -> String {
    gethostname::gethostname().to_string_lossy().into_owned()
}

/// `{ livre, total }` em bytes, como o `os.freemem()` e o `os.totalmem()` do Node no Linux (MemAvailable e
/// MemTotal de /proc/meminfo); 0 onde não dá para ler.
fn memoria() -> (f64, f64) {
    let texto = std::fs::read_to_string("/proc/meminfo").unwrap_or_default();
    let campo = |nome: &str| {
        texto
            .lines()
            .find_map(|l| l.strip_prefix(nome)?.strip_prefix(':'))
            .and_then(|v| v.split_whitespace().next()?.parse::<f64>().ok())
            .map(|kb| kb * 1024.0)
            .unwrap_or(0.0)
    };
    (campo("MemAvailable"), campo("MemTotal"))
}

/// `Math.round(bytes / 1e8) / 10`: GB com uma casa.
fn gb(bytes: f64) -> Value {
    js::numero_json(js::arredondar(bytes / 1e8) / 10.0)
}

/// `j && typeof j.visto === "string" && typeof j.servidorDesde === "string" && j.coletas && typeof j.coletas ===
/// "object"`: só o registro de um PC (a pasta também guarda a trava da coleta e os diagnósticos).
fn eh_registro_de_pc(j: &Value) -> bool {
    j.is_object()
        && j.get("visto").is_some_and(Value::is_string)
        && j.get("servidorDesde").is_some_and(Value::is_string)
        && j.get("coletas")
            .is_some_and(|c| c.is_object() || c.is_array())
}

pub struct Pcs {
    dados: Arquivos,
    desde: String,
    /// A pasta dos backups do cofre (`DIR_BACKUPS` de server/cofre.mjs).
    backups: PathBuf,
    cache: Mutex<Option<(Instant, Vec<Value>)>>,
}

impl Pcs {
    /// `desde` é a hora em que o servidor subiu (ISO); `backups` a pasta dos backups do cofre.
    pub fn novo(dados: PathBuf, desde: String, backups: PathBuf) -> Arc<Pcs> {
        Arc::new(Pcs {
            dados: Arquivos::novo(dados),
            desde,
            backups,
            cache: Mutex::new(None),
        })
    }

    /// O backup do cofre mais novo (`cofre-AAAA-MM-DD.json`), pela data do nome.
    fn ultimo_backup(&self) -> Value {
        let mut nomes: Vec<String> = std::fs::read_dir(&self.backups)
            .map(|d| {
                d.flatten()
                    .map(|e| e.file_name().to_string_lossy().into_owned())
                    .filter(|n| n.starts_with("cofre-"))
                    .collect()
            })
            .unwrap_or_default();
        nomes.sort();
        nomes
            .last()
            .map(|n| json!(n.chars().skip(6).take(10).collect::<String>()))
            .unwrap_or(Value::Null)
    }

    /// Grava o estado deste PC em `_pcs/<PC>.json` (tmp e rename) e renova a lista; devolve o que gravou.
    pub fn gravar(&self, coletas: Value, agora: &str) -> std::io::Result<Value> {
        let (livre, total) = memoria();
        let pc = nome_do_pc();
        let info = json!({
            "pc": pc,
            "visto": agora,
            "servidorDesde": self.desde,
            "memoriaLivreGB": gb(livre),
            "memoriaTotalGB": gb(total),
            "coletas": coletas,
            "backupCofre": self.ultimo_backup(),
        });
        let rel = format!("{PASTA}/{pc}.json"); // texto
        self.dados.com_trava(&rel, || {
            self.dados.gravar_json_com(&rel, &info, Formato::Solto)
        })??;
        self.reler();
        Ok(info)
    }

    /// Os registros dos PCs, o deste primeiro e os outros pelo nome.
    pub fn listar(&self) -> Vec<Value> {
        {
            let c = self.cache.lock().unwrap_or_else(|e| e.into_inner());
            if let Some((t, v)) = c.as_ref() {
                if t.elapsed() < VALIDADE_LISTA {
                    return v.clone();
                }
            }
        }
        self.reler()
    }

    fn reler(&self) -> Vec<Value> {
        let v = self
            .dados
            .caminho(PASTA)
            .map(|dir| listar_do_disco(&dir, &nome_do_pc()))
            .unwrap_or_default();
        *self.cache.lock().unwrap_or_else(|e| e.into_inner()) = Some((Instant::now(), v.clone()));
        v
    }
}

/// `listarDoDisco`: os `.json` da pasta que são registro de PC, com `este` marcado.
fn listar_do_disco(dir: &Path, este: &str) -> Vec<Value> {
    let mut nomes: Vec<String> = std::fs::read_dir(dir)
        .map(|d| {
            d.flatten()
                .map(|e| e.file_name().to_string_lossy().into_owned())
                .filter(|n| n.ends_with(".json"))
                .collect()
        })
        .unwrap_or_default();
    nomes.sort();
    let meu = format!("{este}.json"); // texto
    let mut pcs: Vec<Value> = nomes
        .iter()
        .filter_map(|n| {
            // arquivo ainda sincronizando: fica de fora
            let j = crate::arquivos::ler_json_em(&dir.join(n))?;
            if !eh_registro_de_pc(&j) {
                return None;
            }
            let mut m = j.as_object()?.clone();
            m.insert("este".into(), json!(*n == meu));
            Some(Value::Object(m))
        })
        .collect();
    let este_de = |v: &Value| v.get("este") == Some(&json!(true));
    pcs.sort_by(|a, b| match (este_de(a), este_de(b)) {
        (true, false) => Ordering::Less,
        (false, true) => Ordering::Greater,
        _ => js::comparar_pt(&js::texto(a.get("pc")), &js::texto(b.get("pc"))),
    });
    pcs
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn resumo_das_coletas_pela_ultima_de_cada_estado() {
        let r = resumo_coletas(&[
            json!({ "tarefa": "sap", "estado": "ok", "fim": "t1" }),
            json!({ "tarefa": "sap", "estado": "erro", "fim": "t2" }),
            json!({ "tarefa": "sap", "estado": "ok", "fim": "t3" }),
            json!({ "tarefa": "zeev", "estado": "pulado", "fim": "t4" }),
            json!({ "tarefa": "zeev", "estado": "rodando", "fim": "t5" }),
        ]);
        assert_eq!(
            r,
            json!({ "sap": { "ok": "t3", "falha": "t2" }, "zeev": { "pulado": "t4" } })
        );
    }

    #[test]
    fn gravar_e_listar_com_este_primeiro() {
        let t = tempfile::tempdir().unwrap();
        let dados = t.path().join("dados");
        let backups = t.path().join("backups");
        std::fs::create_dir_all(&backups).unwrap();
        for n in [
            "cofre-2026-01-02.json",
            "cofre-2026-01-09.json",
            "outro.json",
        ] {
            std::fs::write(backups.join(n), "{}").unwrap();
        }
        let p = Pcs::novo(dados.clone(), "2026-01-01T00:00:00.000Z".into(), backups);
        let info = p.gravar(json!({}), "2026-01-10T00:00:00.000Z").unwrap();
        assert_eq!(info["backupCofre"], json!("2026-01-09"));
        let arq = dados.join("_pcs").join(format!("{}.json", nome_do_pc()));
        // JSON.stringify(info, null, 1), sem quebra no fim
        let texto = std::fs::read_to_string(arq).unwrap();
        assert!(
            texto.starts_with("{\n \"pc\": ") && texto.ends_with('}'),
            "{texto}"
        );
        std::fs::write(
            dados.join("_pcs/AAA.json"),
            r#"{"pc":"AAA","visto":"x","servidorDesde":"y","coletas":{}}"#,
        )
        .unwrap();
        // a lista em memória vale 60 s: o arquivo novo só entra na releitura
        assert_eq!(p.listar().len(), 1);
        let l = p.reler();
        assert_eq!(l.len(), 2);
        assert_eq!(l[0]["este"], json!(true));
        assert_eq!((&l[1]["pc"], &l[1]["este"]), (&json!("AAA"), &json!(false)));
    }
}
