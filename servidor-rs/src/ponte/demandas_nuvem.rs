//! As demandas na nuvem (etapa 10, porte da leitura de server/demandas-sessao-nuvem.mjs). O cliente do MCP de
//! demandas fica no volume (`DEMANDAS_MCP_DIR`, senão `<CENTRAL_LOCAL>/mcp-demandas`; nunca no git) e a sessão da
//! Cloudflare Access é renovada pela tarefa do Outlook na nuvem. A marca `<CENTRAL_LOCAL>/demandas-nuvem.json`
//! (`{ renovadaEm, sessaoAte, vencidaEm? }`, só o Node escreve) diz se a nuvem atende sozinha; sem ela, sem o
//! cliente ou com a sessão vencida, as demandas seguem para o PC pela ponte, como antes (a reserva).

use std::path::{Path, PathBuf};

use chrono::DateTime;
use serde_json::Value;

/// A marca, em `CENTRAL_LOCAL`.
pub const ARQ_MARCA: &str = "demandas-nuvem.json";
/// `MARGEM_MS`: a sessão precisa durar ao menos isto à frente.
const MARGEM_MS: i64 = 5 * 60_000;
/// O que o volume precisa ter do MCP (o cliente só importa estes, mais os módulos do Node).
pub const ARQUIVOS_CLIENTE: [&str; 3] = ["cliente.mjs", "demandas.mjs", "caminhos.mjs"];

/// `pastaMcpDemandas` fora do Windows: `DEMANDAS_MCP_DIR`, senão `<local>/mcp-demandas`.
pub fn pasta_mcp(local: &Path) -> PathBuf {
    std::env::var_os("DEMANDAS_MCP_DIR")
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| local.join("mcp-demandas"))
}

/// Os arquivos do cliente estão na pasta?
pub fn cliente_presente(pasta: &Path) -> bool {
    ARQUIVOS_CLIENTE.iter().all(|a| pasta.join(a).is_file())
}

/// `Date.parse` de um campo: `None` (o NaN do Node) quando falta ou não é data.
fn data_ms(marca: &Value, campo: &str) -> Option<i64> {
    let t = marca.get(campo)?.as_str()?;
    DateTime::parse_from_rfc3339(t)
        .ok()
        .map(|d| d.timestamp_millis())
}

/// `pronta(marca, clientePresente, agora)`: cliente no volume, sessão com folga e sem "vencida" depois da renovação.
pub fn pronta_com(marca: Option<&Value>, cliente: bool, agora_ms: i64) -> bool {
    let Some(marca) = marca.filter(|m| m.is_object()) else {
        return false;
    };
    if !cliente {
        return false;
    }
    let Some(ate) = data_ms(marca, "sessaoAte") else {
        return false;
    };
    if ate - MARGEM_MS <= agora_ms {
        return false;
    }
    match (data_ms(marca, "vencidaEm"), data_ms(marca, "renovadaEm")) {
        (Some(v), Some(r)) => v < r,
        _ => true,
    }
}

/// A nuvem atende as demandas sozinha agora? (`local` é a pasta de `CENTRAL_LOCAL`.)
pub fn pronta(local: &Path, agora_ms: i64) -> bool {
    let marca = std::fs::read_to_string(local.join(ARQ_MARCA))
        .ok()
        .and_then(|t| serde_json::from_str::<Value>(&t).ok());
    pronta_com(
        marca.as_ref(),
        cliente_presente(&pasta_mcp(local)),
        agora_ms,
    )
}

#[cfg(test)]
mod testes {
    use super::*;
    use serde_json::json;

    const AGORA: i64 = 1_781_000_000_000; // 2026

    fn iso(ms: i64) -> String {
        DateTime::from_timestamp_millis(ms).unwrap().to_rfc3339()
    }

    #[test]
    fn pronta_como_no_node() {
        let h = 3_600_000;
        let boa = json!({ "renovadaEm": iso(AGORA - h), "sessaoAte": iso(AGORA + 20 * h) });
        assert!(pronta_com(Some(&boa), true, AGORA));
        // sem o cliente, sem a marca, marca que não é objeto
        assert!(!pronta_com(Some(&boa), false, AGORA));
        assert!(!pronta_com(None, true, AGORA));
        assert!(!pronta_com(Some(&json!([1])), true, AGORA));
        // a sessão acaba dentro da margem de 5 min, ou sem data
        let curta = json!({ "renovadaEm": iso(AGORA - h), "sessaoAte": iso(AGORA + 4 * 60_000) });
        assert!(!pronta_com(Some(&curta), true, AGORA));
        assert!(!pronta_com(
            Some(&json!({ "renovadaEm": iso(AGORA) })),
            true,
            AGORA
        ));
        // vencida depois da renovação: volta ao PC; vencida antes (renovou depois): atende
        let mut v = boa.clone();
        v["vencidaEm"] = json!(iso(AGORA - 60_000));
        assert!(!pronta_com(Some(&v), true, AGORA));
        v["vencidaEm"] = json!(iso(AGORA - 2 * h));
        assert!(pronta_com(Some(&v), true, AGORA));
        // a data no formato que o Node grava (toISOString)
        let node = json!({ "renovadaEm": "2026-06-09T10:00:00.000Z", "sessaoAte": "2026-06-10T06:00:00.000Z" });
        let ms = DateTime::parse_from_rfc3339("2026-06-09T12:00:00Z")
            .unwrap()
            .timestamp_millis();
        assert!(pronta_com(Some(&node), true, ms));
    }

    #[test]
    fn pronta_le_a_marca_e_o_cliente_da_pasta() {
        let t = tempfile::tempdir().unwrap();
        let local = t.path();
        assert!(!pronta(local, AGORA));
        std::fs::write(
            local.join(ARQ_MARCA),
            json!({ "renovadaEm": iso(AGORA), "sessaoAte": iso(AGORA + 3_600_000) }).to_string(),
        )
        .unwrap();
        // sem o cliente do MCP ainda não (DEMANDAS_MCP_DIR não é usada nos testes)
        if std::env::var_os("DEMANDAS_MCP_DIR").is_some() {
            return;
        }
        assert!(!pronta(local, AGORA));
        let mcp = local.join("mcp-demandas");
        std::fs::create_dir_all(&mcp).unwrap();
        for a in &ARQUIVOS_CLIENTE[..2] {
            std::fs::write(mcp.join(a), "").unwrap();
        }
        assert!(!pronta(local, AGORA));
        std::fs::write(mcp.join("caminhos.mjs"), "").unwrap();
        assert!(pronta(local, AGORA));
    }
}
