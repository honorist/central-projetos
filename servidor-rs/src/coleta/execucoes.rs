//! O que fica em disco das execuções (porte de `registrarExecucao`, `historicoExecucoes`, `guardarDuracao`,
//! `gravarTrava`, `soltarTrava` e da leitura das travas no `limparOrfaos` de server/atualizacao.mjs):
//! - `<tmp>/execucoes.json`: as 300 últimas (painel de saúde);
//! - `<CENTRAL_LOGS>/execucoes-AAAA-MM.jsonl`: o histórico completo, com o PC e a duração;
//! - `<tmp>/duracoes.json`: quanto levou a última execução boa de cada tarefa;
//! - `<tmp>/trava-<sistema>.json`: quem roda cada sistema (pid, tarefa, início), para o servidor que sobe depois de uma
//!   queda achar o coletor órfão. A do Rust leva `servidor: "rust"`; só essas são tocadas pelo `limpar_orfaos`.

use std::io::Write;
use std::path::Path;

use chrono::DateTime;
use serde_json::{json, Map, Value};

use crate::arquivos::Arquivos;
use crate::json_js;

const EXECUCOES: &str = "execucoes.json";
const DURACOES: &str = "duracoes.json";
const GUARDADAS: usize = 300;
/// A marca da trava do Rust (a do Node não tem).
pub const MARCA: &str = "rust";

fn nome_trava(trava: &str) -> String {
    format!("trava-{trava}.json") // texto
}

/// `JSON.parse(fs.readFileSync(ARQ_EXECUCOES))`, `[]` se não der.
pub fn historico(tmp: &Arquivos) -> Vec<Value> {
    match tmp.ler_json(EXECUCOES) {
        Some(Value::Array(a)) => a,
        _ => Vec::new(),
    }
}

/// `Date.parse` de um instante ISO; `None` se não for data.
pub fn ms_de(iso: &str) -> Option<i64> {
    DateTime::parse_from_rfc3339(iso)
        .ok()
        .map(|d| d.timestamp_millis())
}

fn nome_do_pc() -> String {
    gethostname::gethostname().to_string_lossy().into_owned()
}

/// `registrarExecucao(r)`: as 300 últimas no tmp e a linha do mês em `CENTRAL_LOGS` (nada disso derruba a coleta).
pub fn registrar(tmp: &Arquivos, logs: &Arquivos, r: &Map<String, Value>) {
    let _ = tmp.com_trava(EXECUCOES, || {
        let mut lista = historico(tmp);
        lista.push(Value::Object(r.clone()));
        let corte = lista.len().saturating_sub(GUARDADAS);
        let texto = json_js::texto(&Value::Array(lista.split_off(corte)));
        tmp.gravar_bytes(EXECUCOES, texto.as_bytes())
    });
    let texto_de = |k: &str| r.get(k).and_then(Value::as_str).map(str::to_string); // texto
    let quando = texto_de("fim")
        .or_else(|| texto_de("inicio"))
        .unwrap_or_default();
    let mes: String = quando.chars().take(7).collect();
    let mut linha = Map::new();
    linha.insert("pc".into(), json!(nome_do_pc()));
    let duracao = texto_de("fim")
        .and_then(|f| ms_de(&f))
        .zip(texto_de("inicio").and_then(|i| ms_de(&i)))
        .map(|(f, i)| f - i);
    if let Some(d) = duracao.filter(|d| *d >= 0) {
        linha.insert("duracaoMs".into(), json!(d));
    }
    for (k, v) in r {
        linha.insert(k.clone(), v.clone());
    }
    let rel = format!("execucoes-{mes}.jsonl"); // texto
    let _ = logs.com_trava(&rel, || -> std::io::Result<()> {
        let arq = logs.caminho(&rel)?;
        if let Some(pai) = arq.parent() {
            std::fs::create_dir_all(pai)?;
        }
        let mut f = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(arq)?;
        f.write_all((json_js::texto(&Value::Object(linha)) + "\n").as_bytes())
    });
}

/// As durações guardadas (`{}` sem o arquivo).
pub fn ler_duracoes(tmp: &Arquivos) -> Map<String, Value> {
    match tmp.ler_json(DURACOES) {
        Some(Value::Object(m)) => m,
        _ => Map::new(),
    }
}

/// Grava as durações: `atual` é lida dentro da trava do arquivo, para a última gravação ter o mapa mais novo.
pub fn gravar_duracoes(tmp: &Arquivos, atual: impl FnOnce() -> Map<String, Value>) {
    let _ = tmp.com_trava(DURACOES, || {
        let texto = json_js::texto(&Value::Object(atual()));
        tmp.gravar_bytes(DURACOES, texto.as_bytes())
    });
}

/// `gravarTrava`: `{ pid, tarefa, inicio, inicioProc?, servidor: "rust" }`.
pub fn gravar_trava(
    tmp: &Arquivos,
    trava: &str,
    pid: u32,
    tarefa: &str,
    inicio: &str,
    inicio_proc: Option<&str>,
) {
    let mut t = Map::new();
    t.insert("pid".into(), json!(pid));
    t.insert("tarefa".into(), json!(tarefa));
    t.insert("inicio".into(), json!(inicio));
    if let Some(i) = inicio_proc {
        t.insert("inicioProc".into(), json!(i));
    }
    t.insert("servidor".into(), json!(MARCA));
    let rel = nome_trava(trava);
    let _ = tmp.com_trava(&rel, || {
        tmp.gravar_bytes(&rel, json_js::texto(&Value::Object(t)).as_bytes())
    });
}

/// `soltarTrava`, só se a trava ainda é do processo que esta execução abriu (a seguinte da fila pode já ter gravado
/// a dela).
pub fn soltar_trava(tmp: &Arquivos, trava: &str, pid: u32) {
    let rel = nome_trava(trava);
    let _ = tmp.com_trava(&rel, || {
        let minha = tmp
            .ler_json(&rel)
            .is_some_and(|t| t.get("pid").and_then(Value::as_u64) == Some(u64::from(pid)));
        if minha {
            if let Ok(arq) = tmp.caminho(&rel) {
                let _ = std::fs::remove_file(arq);
            }
        }
    });
}

/// As travas do Rust na pasta de trabalho `pasta` (nome do arquivo e conteúdo), por nome; a do Node (sem a marca)
/// e a ilegível ficam de fora e não são tocadas.
pub fn travas_do_rust(tmp: &Arquivos, pasta: &Path) -> Vec<(String, Value)> {
    let Ok(nomes) = std::fs::read_dir(pasta) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for n in nomes.flatten() {
        let nome = n.file_name().to_string_lossy().into_owned();
        if !(nome.starts_with("trava-") && nome.ends_with(".json")) {
            continue;
        }
        let Some(t) = tmp.ler_json(&nome) else {
            continue;
        };
        if t.get("servidor").and_then(Value::as_str) == Some(MARCA) {
            out.push((nome, t));
        }
    }
    out.sort_by(|a, b| a.0.cmp(&b.0));
    out
}

/// Apaga uma trava pelo nome do arquivo.
pub fn apagar(tmp: &Arquivos, nome: &str) {
    let _ = tmp.com_trava(nome, || {
        if let Ok(arq) = tmp.caminho(nome) {
            let _ = std::fs::remove_file(arq);
        }
    });
}
