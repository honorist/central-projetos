//! Log persistente: um arquivo JSONL por dia (`central-AAAA-MM-DD.jsonl`) em CENTRAL_LOGS.
//! Uma linha por evento: `{ t, pc, pid, nivel, origem, msg, ...extra }`, como `server/log.mjs`.
//! Nunca derruba quem chama: se não der para gravar, o evento se perde em silêncio.

use std::fs::{create_dir_all, OpenOptions};
use std::io::Write;
use std::path::PathBuf;

use chrono::{SecondsFormat, Utc};
use serde_json::{json, Map, Value};

#[derive(Debug, Clone)]
pub struct Log {
    pasta: PathBuf,
    pc: String,
}

fn nome_do_pc() -> String {
    std::env::var("COMPUTERNAME")
        .or_else(|_| std::env::var("HOSTNAME"))
        .ok()
        .filter(|v| !v.is_empty())
        .or_else(|| {
            std::fs::read_to_string("/etc/hostname")
                .ok()
                .map(|s| s.trim().to_string()) // texto
        })
        .filter(|v| !v.is_empty())
        .unwrap_or_else(|| "desconhecido".into())
}

impl Log {
    pub fn novo(pasta: PathBuf) -> Self {
        Self {
            pasta,
            pc: nome_do_pc(),
        }
    }

    /// nivel: info | aviso | erro | fatal. extra: campos a mais (objeto JSON), ou `Value::Null`.
    pub fn logar(&self, nivel: &str, origem: &str, msg: &str, extra: Value) {
        let agora = Utc::now();
        let mut linha = Map::new();
        linha.insert(
            "t".into(),
            json!(agora.to_rfc3339_opts(SecondsFormat::Millis, true)),
        );
        linha.insert("pc".into(), json!(self.pc));
        linha.insert("pid".into(), json!(std::process::id()));
        linha.insert("nivel".into(), json!(nivel));
        linha.insert("origem".into(), json!(origem));
        linha.insert("msg".into(), json!(msg));
        if let Value::Object(mais) = extra {
            for (k, v) in mais {
                linha.insert(k, v);
            }
        }
        let _ = self.gravar(&agora.format("%Y-%m-%d").to_string(), &Value::Object(linha));
        // texto
    }

    fn gravar(&self, dia: &str, linha: &Value) -> std::io::Result<()> {
        create_dir_all(&self.pasta)?;
        let mut f = OpenOptions::new()
            .create(true)
            .append(true)
            .open(self.pasta.join(format!("central-{dia}.jsonl")))?; // texto
        f.write_all((crate::json_js::texto(linha) + "\n").as_bytes())
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn linha_do_log_grava_numeros_como_o_js() {
        let t = tempfile::tempdir().unwrap();
        let log = Log::novo(t.path().to_path_buf());
        log.logar(
            "info",
            "teste",
            "m",
            json!({ "n": [1e21, 5.0, 1e-7, 0.0000015] }),
        );
        let arq = std::fs::read_dir(t.path())
            .unwrap()
            .next()
            .unwrap()
            .unwrap();
        let linha = std::fs::read_to_string(arq.path()).unwrap();
        assert!(
            linha.contains(r#""n":[1e+21,5,1e-7,0.0000015]}"#),
            "{linha}"
        );
    }
}
