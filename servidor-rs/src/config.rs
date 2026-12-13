//! Ambiente do processo: as mesmas variáveis do servidor Node (PORT, CENTRAL_DADOS, CENTRAL_LOCAL,
//! CENTRAL_LOGS, CENTRAL_DIST, CENTRAL_FEL_DIST) mais CENTRAL_BANCO e CENTRAL_HOST.

use std::fmt;
use std::path::{Component, Path, PathBuf};

#[derive(Debug, Clone)]
pub struct Ambiente {
    pub host: String,
    pub porta: u16,
    pub dados: PathBuf,
    pub local: PathBuf,
    pub logs: PathBuf,
    pub dist: PathBuf,
    pub dist_fel: PathBuf,
    pub banco: PathBuf,
}

#[derive(Debug)]
pub struct ErroConfig(pub String);

impl fmt::Display for ErroConfig {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for ErroConfig {}

fn var(nome: &str) -> Option<String> {
    std::env::var(nome).ok().filter(|v| !v.trim().is_empty())
}

/// Pasta local da Central, fora do OneDrive: `%LOCALAPPDATA%\CentralProjetos` (como `pastaLocal` do Node).
fn local_padrao() -> PathBuf {
    let base = var("LOCALAPPDATA").map(PathBuf::from).unwrap_or_else(|| {
        let casa = var("HOME")
            .or_else(|| var("USERPROFILE"))
            .unwrap_or_else(|| ".".into());
        PathBuf::from(casa).join("AppData").join("Local")
    });
    base.join("CentralProjetos")
}

/// Algum trecho do caminho cita o OneDrive (sem diferenciar maiúsculas; "OneDrive - Empresa" conta).
pub fn no_onedrive(caminho: &Path) -> bool {
    caminho.components().any(|c| match c {
        Component::Normal(s) => s.to_string_lossy().to_lowercase().contains("onedrive"),
        _ => false,
    })
}

/// Caminho absoluto, sem `..`, com links resolvidos no trecho que já existe (o resto ainda não foi criado).
pub fn resolver(caminho: &Path) -> PathBuf {
    let abs = std::path::absolute(caminho).unwrap_or_else(|_| caminho.to_path_buf());
    let mut limpo = PathBuf::new();
    for c in abs.components() {
        match c {
            Component::ParentDir => {
                limpo.pop();
            }
            Component::CurDir => {}
            outro => limpo.push(outro),
        }
    }
    let mut resto = Vec::new();
    let mut base = limpo.clone();
    loop {
        if let Ok(real) = base.canonicalize() {
            return resto.iter().rev().fold(real, |a, p| a.join(p));
        }
        match (
            base.file_name().map(|n| n.to_owned()),
            base.parent().map(|p| p.to_path_buf()),
        ) {
            (Some(nome), Some(pai)) => {
                resto.push(nome);
                base = pai;
            }
            _ => return limpo,
        }
    }
}

impl Ambiente {
    pub fn do_processo() -> Result<Ambiente, ErroConfig> {
        let porta = match var("PORT") {
            None => 4310,
            Some(p) => p
                .trim()
                .parse::<u16>()
                .map_err(|_| ErroConfig(format!("PORT inválida: {p}")))?,
        };
        let local = var("CENTRAL_LOCAL")
            .map(PathBuf::from)
            .unwrap_or_else(local_padrao);
        let banco_do_ambiente = var("CENTRAL_BANCO").map(PathBuf::from);
        let local = resolver(&local);
        let banco = banco_do_ambiente
            .as_deref()
            .map(resolver)
            .unwrap_or_else(|| local.join("central.db"));
        // o SQLite nunca fica no OneDrive: recusa antes de criar qualquer coisa
        if no_onedrive(&banco) {
            let de_onde = if banco_do_ambiente.is_some() {
                "CENTRAL_BANCO"
            } else {
                "CENTRAL_LOCAL"
            };
            return Err(ErroConfig(format!(
                "o banco SQLite não pode ficar no OneDrive ({de_onde}: {}). Aponte para uma pasta local.",
                banco.display()
            )));
        }
        Ok(Ambiente {
            host: crate::origem::endereco_de_escuta(),
            porta,
            dados: var("CENTRAL_DADOS")
                .map(PathBuf::from)
                .unwrap_or_else(|| PathBuf::from("dados")),
            logs: var("CENTRAL_LOGS")
                .map(PathBuf::from)
                .unwrap_or_else(|| local.join("logs")),
            dist: var("CENTRAL_DIST")
                .map(PathBuf::from)
                .unwrap_or_else(|| PathBuf::from("dist")),
            dist_fel: var("CENTRAL_FEL_DIST")
                .map(PathBuf::from)
                .unwrap_or_else(|| PathBuf::from("dist-fel")),
            local,
            banco,
        })
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn detecta_onedrive_em_qualquer_trecho() {
        assert!(no_onedrive(Path::new(
            "usuario/OneDrive - Empresa/central.db"
        )));
        assert!(no_onedrive(Path::new("/home/x/onedrive/a.db")));
        assert!(!no_onedrive(Path::new(
            "usuario/AppData/Local/CentralProjetos/central.db"
        )));
    }
}
