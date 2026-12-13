//! A pasta do projeto no OneDrive ("01 - Projetos\<pasta ligada no cadastro>") quando ela existe aqui (o modo do PC):
//! `caminhoPasta` de server/ata-implantacao.mjs, `caminhoNoProjeto` e `salvarArquivoProjeto` de
//! server/arquivos-projeto.mjs. Nada vem como caminho do navegador: o nome da pasta vem do cadastro, a subpasta é
//! conferida e o arquivo nunca é gravado fora da pasta do projeto, nem por cima de outro.

use std::io::{self, Write};
use std::path::{Path, PathBuf};

use crate::js;
use crate::orientacoes::anexos::{extensao, nome_arquivo_projeto, LIMITE_ARQUIVO};
use crate::rotas::cadastros::cronogramas::resolver;

pub const ARQUIVO_INVALIDO: &str = "Arquivo inválido.";
pub const FORA_DO_PROJETO: &str = "Arquivo fora da pasta do projeto.";

/// `caminhoPasta`: a pasta do projeto, sempre dentro de `raiz` (nome com ".." ou barra é recusado) e existindo.
pub fn caminho_pasta(raiz: &Path, pasta: &str) -> Result<PathBuf, String> {
    if pasta.is_empty() || pasta.contains(['\\', '/']) || pasta.contains("..") {
        return Err("Pasta do projeto inválida.".into());
    }
    let base = resolver(raiz, "");
    let alvo = resolver(raiz, pasta);
    if alvo.parent() != Some(base.as_path()) {
        return Err("Pasta fora de 01 - Projetos.".into());
    }
    if !alvo.exists() {
        return Err(format!(
            "A pasta \"{pasta}\" não está mais em 01 - Projetos."
        ));
    }
    Ok(alvo)
}

/// `path.isAbsolute` do Node: no Windows também conta o que começa por barra invertida.
fn absoluto(rel: &str) -> bool {
    Path::new(rel).is_absolute() || rel.starts_with('/') || (cfg!(windows) && rel.starts_with('\\'))
}

/// `/^[a-z]:/i`
fn com_unidade(rel: &str) -> bool {
    let b = rel.as_bytes();
    b.len() >= 2 && b[0].is_ascii_alphabetic() && b[1] == b':'
}

/// `caminhoNoProjeto`: um arquivo ou subpasta da pasta do projeto pelo caminho relativo que a tela mandou; recusa
/// o que sair da pasta ("..", caminho absoluto, unidade).
pub fn caminho_no_projeto(raiz: &Path, pasta: &str, rel: &str) -> Result<PathBuf, String> {
    let base = caminho_pasta(raiz, pasta)?;
    if rel.is_empty() || absoluto(rel) || com_unidade(rel) {
        return Err(ARQUIVO_INVALIDO.into());
    }
    let alvo = resolver(&base, rel);
    if alvo != base && !alvo.starts_with(&base) {
        return Err(FORA_DO_PROJETO.into());
    }
    Ok(alvo)
}

/// Além da conta do Node: a pasta onde o arquivo vai ser gravado, com os atalhos (links) resolvidos, ainda está
/// dentro da pasta do projeto. Um atalho para fora não leva o arquivo junto.
fn ainda_dentro(dir: &Path, base: &Path) -> Result<(), String> {
    let real = |p: &Path| p.canonicalize().map_err(|e| e.to_string());
    if real(dir)?.starts_with(real(base)?) {
        Ok(())
    } else {
        Err(FORA_DO_PROJETO.into())
    }
}

/// `salvarArquivoProjeto`: grava na pasta do projeto (ou na subpasta `sub` dela) sem nunca sobrescrever ("nome
/// (2).ext") e devolve o caminho final. O erro é a mensagem que o Node responde, na mesma ordem das conferências.
pub fn salvar_arquivo(
    raiz: &Path,
    pasta: &str,
    nome: &str,
    base64: &str,
    sub: Option<&str>,
) -> Result<PathBuf, String> {
    let base = caminho_pasta(raiz, pasta)?;
    let dir = match sub {
        Some(s) => {
            let dir = caminho_no_projeto(raiz, pasta, s)?;
            if !dir.is_dir() {
                return Err("Subpasta não encontrada.".into());
            }
            dir
        }
        None => base.clone(),
    };
    let dados = js::base64_do_node(base64);
    if dados.is_empty() {
        return Err("Arquivo vazio.".into());
    }
    if dados.len() > LIMITE_ARQUIVO {
        return Err("Arquivo maior que 25 MB: copie direto pelo OneDrive.".into());
    }
    let limpo = nome_arquivo_projeto(nome)?;
    ainda_dentro(&dir, &base)?;
    let ext = extensao(&limpo);
    let sem_ext = &limpo[..limpo.len() - ext.len()];
    for i in 1..100 {
        let candidato = if i == 1 {
            limpo.clone()
        } else {
            format!("{sem_ext} ({i}){ext}")
        };
        let alvo = dir.join(&candidato);
        // flag "wx" do Node: falha se já existe (nunca sobrescreve; um link no lugar também conta como existente)
        match std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&alvo)
        {
            Ok(mut f) => {
                f.write_all(&dados).map_err(|e| e.to_string())?;
                return Ok(alvo);
            }
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(e.to_string()),
        }
    }
    Err("Muitos arquivos com esse nome na pasta.".into())
}

#[cfg(test)]
mod testes {
    use super::*;
    use base64::Engine;

    fn raiz() -> (tempfile::TempDir, PathBuf) {
        let t = tempfile::tempdir().unwrap();
        let r = t.path().join("projetos");
        std::fs::create_dir_all(r.join("0001 - A").join("Docs")).unwrap();
        (t, r)
    }

    #[test]
    fn pasta_do_projeto_so_dentro_da_raiz() {
        let (_t, r) = raiz();
        assert_eq!(caminho_pasta(&r, "0001 - A").unwrap(), r.join("0001 - A"));
        for ruim in ["", "a/b", "a\\b", "..", "x..y"] {
            assert_eq!(
                caminho_pasta(&r, ruim).unwrap_err(),
                "Pasta do projeto inválida.",
                "{ruim}"
            );
        }
        assert_eq!(
            caminho_pasta(&r, ".").unwrap_err(),
            "Pasta fora de 01 - Projetos."
        );
        assert_eq!(
            caminho_pasta(&r, "0002 - B").unwrap_err(),
            "A pasta \"0002 - B\" não está mais em 01 - Projetos."
        );
    }

    #[test]
    fn caminho_relativo_nunca_sai_da_pasta() {
        let (_t, r) = raiz();
        let base = r.join("0001 - A");
        assert_eq!(
            caminho_no_projeto(&r, "0001 - A", "Docs/x.pdf").unwrap(),
            base.join("Docs").join("x.pdf")
        );
        assert_eq!(caminho_no_projeto(&r, "0001 - A", "Docs/..").unwrap(), base);
        for (rel, msg) in [
            ("", ARQUIVO_INVALIDO),
            ("/etc", ARQUIVO_INVALIDO),
            ("C:x", ARQUIVO_INVALIDO),
            ("..", FORA_DO_PROJETO),
            ("Docs/../../0001 - A x", FORA_DO_PROJETO),
        ] {
            assert_eq!(
                caminho_no_projeto(&r, "0001 - A", rel).unwrap_err(),
                msg,
                "{rel}"
            );
        }
    }

    #[test]
    fn arquivo_acima_do_limite_e_recusado() {
        let (_t, r) = raiz();
        let grande =
            base64::engine::general_purpose::STANDARD.encode(vec![7u8; LIMITE_ARQUIVO + 1]);
        assert_eq!(
            salvar_arquivo(&r, "0001 - A", "a.bin", &grande, None).unwrap_err(),
            "Arquivo maior que 25 MB: copie direto pelo OneDrive."
        );
        let no_limite = base64::engine::general_purpose::STANDARD.encode(vec![7u8; LIMITE_ARQUIVO]);
        let feito = salvar_arquivo(&r, "0001 - A", "a.bin", &no_limite, None).unwrap();
        assert_eq!(
            std::fs::metadata(feito).unwrap().len() as usize,
            LIMITE_ARQUIVO
        );
    }

    #[test]
    fn nome_repetido_ganha_numero_e_nada_e_sobrescrito() {
        let (_t, r) = raiz();
        let dir = r.join("0001 - A");
        for (i, esperado) in ["n.tar.gz", "n.tar (2).gz", "n.tar (3).gz"]
            .iter()
            .enumerate()
        {
            let feito = salvar_arquivo(&r, "0001 - A", "n.tar.gz", "YQ==", None).unwrap();
            assert_eq!(feito, dir.join(esperado), "{i}");
        }
        let sem_ext = salvar_arquivo(&r, "0001 - A", "LEIAME", "YQ==", Some("Docs")).unwrap();
        assert_eq!(sem_ext, dir.join("Docs").join("LEIAME"));
        assert_eq!(
            salvar_arquivo(&r, "0001 - A", "LEIAME", "YQ==", Some("Docs")).unwrap(),
            dir.join("Docs").join("LEIAME (2)")
        );
    }
}
