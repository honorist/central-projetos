//! Guarda: nenhum teste deixa a campainha da ponte no endereço padrão da internet. No Linux todo binário de teste
//! sobe como nuvem, com a ponte ligada; sem `ponte.ntfy` na configuração, a campainha usaria o ntfy público, e o
//! pedido novo para o PC faria um POST para fora da máquina. A regra, conferida no texto dos arquivos:
//! - toda configuração em tests/fixtures (`central*.json`) tem `ponte.ntfy` em 127.0.0.1;
//! - toda suíte que grava um `central.json` próprio cita o ntfy local ao menos uma vez por gravação;
//! - toda suíte que passa `CENTRAL_CONFIG` aponta para a fixture, para o `central.json` próprio ou para um arquivo
//!   que não existe (o servidor nem sobe).

use std::path::{Path, PathBuf};

use serde_json::Value;

const NTFY_LOCAL: &str = "127.0.0.1:9";

fn pasta_dos_testes() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests")
}

fn configs_das_fixtures(dir: &Path, achadas: &mut Vec<PathBuf>) {
    for e in std::fs::read_dir(dir).unwrap().flatten() {
        let p = e.path();
        if p.is_dir() {
            configs_das_fixtures(&p, achadas);
        } else if p
            .file_name()
            .and_then(|n| n.to_str())
            .is_some_and(|n| n.starts_with("central") && n.ends_with(".json"))
        {
            achadas.push(p);
        }
    }
}

#[test]
fn fixtures_de_configuracao_tocam_a_campainha_no_proprio_pc() {
    let mut configs = Vec::new();
    configs_das_fixtures(&pasta_dos_testes().join("fixtures"), &mut configs);
    assert!(
        !configs.is_empty(),
        "nenhuma configuração em tests/fixtures"
    );
    for p in configs {
        let v: Value = serde_json::from_str(&std::fs::read_to_string(&p).unwrap()).unwrap();
        let ntfy = v["ponte"]["ntfy"].as_str().unwrap_or("");
        assert!(
            ntfy.starts_with("http://127.0.0.1:"),
            "{}: ponte.ntfy precisa apontar para 127.0.0.1 (está {ntfy:?})",
            p.display()
        );
    }
}

#[test]
fn suites_com_configuracao_propria_tocam_a_campainha_no_proprio_pc() {
    let mut problemas = Vec::new();
    for e in std::fs::read_dir(pasta_dos_testes()).unwrap().flatten() {
        let p = e.path();
        if p.extension().is_none_or(|x| x != "rs") || p.ends_with("campainha_local.rs") {
            continue;
        }
        let t = std::fs::read_to_string(&p).unwrap();
        let nome = p.file_name().unwrap().to_string_lossy().into_owned();
        // gravações do central.json próprio: `gravar(raiz.join("central.json"), ...)`, numa linha ou na de baixo
        let compacto: String = t.split_whitespace().collect();
        let gravacoes = compacto
            .matches("gravar(raiz.join(\"central.json\")")
            .count();
        let citacoes = t.matches(NTFY_LOCAL).count();
        if citacoes < gravacoes {
            problemas.push(format!(
                "{nome}: {gravacoes} central.json gravado(s), {citacoes} citação(ões) de {NTFY_LOCAL}"
            ));
        }
        // CENTRAL_CONFIG só para a fixture, o central.json próprio ou um arquivo que não existe
        let mut resto = compacto.as_str();
        while let Some(i) = resto.find("\"CENTRAL_CONFIG\",") {
            let depois = &resto[i + "\"CENTRAL_CONFIG\",".len()..];
            let alvo: String = depois.chars().take(160).collect();
            let aceito = alvo.contains("central-minima.json")
                || alvo.starts_with("raiz.join(\"central.json\")")
                || alvo.contains("nao-existe");
            if !aceito {
                problemas.push(format!("{nome}: CENTRAL_CONFIG aponta para {alvo:?}"));
            }
            resto = depois;
        }
    }
    assert!(problemas.is_empty(), "{problemas:#?}");
}
