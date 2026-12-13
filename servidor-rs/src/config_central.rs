//! Configuração da Central (server/config.mjs): o mesmo arquivo JSON, em `CENTRAL_CONFIG` ou
//! `<raiz do app>/config/central.json`, lido uma vez na primeira vez que alguém precisa dele. A raiz do app é a pasta
//! em que o servidor roda (o Node usa a pasta acima de server/; o lançador do contrato e o serviço sobem nela).
//! Caminhos relativos em `mcps` são resolvidos a partir dessa raiz, como no Node.
//!
//! Só a leitura e as mensagens de arquivo ausente ou quebrado são do Node; a conferência dos campos obrigatórios
//! fica com o Node (o arquivo é o mesmo) e cada campo que falta aqui vira erro de quem o pediu.

use std::path::PathBuf;
use std::sync::OnceLock;

use serde_json::Value;

static CONFIG: OnceLock<Result<Value, String>> = OnceLock::new();

/// A raiz do app: a pasta de trabalho do processo.
pub fn raiz_app() -> PathBuf {
    std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."))
}

fn caminho() -> PathBuf {
    std::env::var("CENTRAL_CONFIG")
        .ok()
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| raiz_app().join("config").join("central.json"))
}

fn ler() -> Result<Value, String> {
    let arq = caminho();
    let texto = std::fs::read_to_string(&arq).map_err(|e| {
        if e.kind() == std::io::ErrorKind::NotFound {
            format!( // texto
                "Falta config/central.json: copie de config/central.exemplo.json e preencha (procurado em {})",
                arq.display()
            )
        } else {
            format!( // texto
                "Não deu para ler a configuração em {}: {e}",
                arq.display()
            )
        }
    })?;
    let texto = texto.strip_prefix('\u{feff}').unwrap_or(&texto);
    let cfg: Value = serde_json::from_str(texto).map_err(|e| {
        format!(
            // texto
            "A configuração em {} não é um JSON válido: {e}",
            arq.display()
        )
    })?;
    if !cfg.is_object() {
        return Err(format!(
            // texto
            "A configuração em {} precisa ser um objeto JSON",
            arq.display()
        ));
    }
    Ok(cfg)
}

/// A configuração inteira (lida na primeira chamada; o erro também fica guardado, como o servidor Node que não sobe).
pub fn obter() -> Result<&'static Value, String> {
    CONFIG.get_or_init(ler).as_ref().map_err(Clone::clone)
}

/// Um campo pelo caminho com pontos (`empresa.sigla`); `None` se faltar.
pub fn campo(caminho: &str) -> Result<Option<&'static Value>, String> {
    let cfg = obter()?;
    Ok(caminho.split('.').try_fold(cfg, |v, k| v.get(k)))
}

fn falta(nome: &str) -> String {
    format!(
        // texto
        "{}: falta o campo {nome} (veja config/central.exemplo.json)",
        caminho().display()
    )
}

/// Um campo de texto obrigatório; faltando, a mensagem do `lerConfig` do Node.
pub fn texto(nome: &str) -> Result<&'static str, String> {
    campo(nome)?
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| falta(nome))
}

/// Um campo de lista obrigatório.
pub fn lista(nome: &str) -> Result<&'static Vec<Value>, String> {
    campo(nome)?
        .and_then(Value::as_array)
        .ok_or_else(|| falta(nome))
}

/// Pasta de um MCP (`mcps.<nome>`), resolvida a partir da raiz do app.
pub fn pasta_mcp(nome: &str) -> Result<PathBuf, String> {
    Ok(raiz_app().join(texto(&format!("mcps.{nome}"))?)) // texto
}
