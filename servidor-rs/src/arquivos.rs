//! Arquivos JSON soltos em `CENTRAL_DADOS` (o que não é registro de coleção e o Node lê e grava direto na pasta:
//! divisoes.json, paradas.json, contratos-acompanhados.json, quadros/, materiais/, os snapshots de integracoes/).
//!
//! A gravação é a do `gravarAtomico` de server/armazem.mjs: escreve num `.tmp` ao lado e renomeia, para nunca deixar
//! um JSON pela metade; o rename que o antivírus ou o OneDrive segura tenta até 5 vezes (0,1 s a 1,6 s). O texto no
//! disco é o do `JSON.stringify` que o Node usa naquele arquivo (ver [`Formato`]), na ordem das chaves.

use std::collections::HashMap;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use serde_json::Value;

/// Como o Node escreve o arquivo.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Formato {
    /// `JSON.stringify(dados, null, 2) + "\n"` (o `gravarAtomico` do armazém: snapshots, quadros, materiais).
    Atomico,
    /// `JSON.stringify(dados, null, 1)` sem quebra no fim (divisoes.json, paradas.json, contratos-acompanhados.json).
    Solto,
    /// `JSON.stringify(dados, null, 2)` sem quebra no fim (materiais/config.json).
    Recuo2,
}

/// O texto que o Node grava para `valor` no formato dado.
pub fn serializar(valor: &Value, formato: Formato) -> String {
    let recuo: &[u8] = match formato {
        Formato::Atomico | Formato::Recuo2 => b"  ",
        Formato::Solto => b" ",
    };
    let mut texto = crate::json_js::recuado(valor, recuo);
    if formato == Formato::Atomico {
        texto.push('\n');
    }
    texto
}

/// JSON de um caminho qualquer; `None` se não existir ou não for JSON (o `try { JSON.parse(...) } catch` do Node).
/// O BOM do começo é ignorado, como no `lerJson` do armazém.
pub fn ler_json_em(arq: &Path) -> Option<Value> {
    ler_json_ou_erro_em(arq).ok().flatten()
}

/// Como [`ler_json_em`], separando "não existe" (`Ok(None)`) de "existe mas não deu para ler" (`Err`): o `lerJson`
/// do armazém devolve null no primeiro e lança no segundo.
pub fn ler_json_ou_erro_em(arq: &Path) -> io::Result<Option<Value>> {
    let bruto = match std::fs::read(arq) {
        Ok(b) => b,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e),
    };
    let texto = String::from_utf8_lossy(&bruto);
    let texto = texto.strip_prefix('\u{feff}').unwrap_or(&texto);
    serde_json::from_str(texto)
        .map(Some)
        .map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))
}

/// Grava `valor` em `arq` (pastas criadas se faltarem) com tmp e rename.
pub fn gravar_json_em(arq: &Path, valor: &Value, formato: Formato) -> io::Result<()> {
    gravar_com(
        arq,
        serializar(valor, formato).as_bytes(),
        |tmp, bytes| std::fs::write(tmp, bytes),
        |de, para| std::fs::rename(de, para),
    )
}

/// Grava bytes em `arq` (pastas criadas se faltarem) com tmp e rename: quem lê ao mesmo tempo vê o arquivo antigo
/// ou o novo inteiro, nunca a metade.
pub fn gravar_bytes_em(arq: &Path, bytes: &[u8]) -> io::Result<()> {
    gravar_com(
        arq,
        bytes,
        |tmp, bytes| std::fs::write(tmp, bytes),
        |de, para| std::fs::rename(de, para),
    )
}

/// EPERM, EACCES e EBUSY do Node: o arquivo está preso (antivírus, OneDrive) e o rename pode dar certo daqui a pouco.
/// No Windows, ERROR_SHARING_VIOLATION (32) e ERROR_LOCK_VIOLATION (33) são o EBUSY.
fn ocupado(e: &io::Error) -> bool {
    matches!(
        e.kind(),
        io::ErrorKind::PermissionDenied | io::ErrorKind::ResourceBusy
    ) || (cfg!(windows) && matches!(e.raw_os_error(), Some(32 | 33)))
}

/// O tmp e o rename de [`gravar_json_em`], com a escrita e o rename trocáveis nos testes.
fn gravar_com(
    arq: &Path,
    bytes: &[u8],
    escrever: impl Fn(&Path, &[u8]) -> io::Result<()>,
    mut renomear: impl FnMut(&Path, &Path) -> io::Result<()>,
) -> io::Result<()> {
    if let Some(pai) = arq.parent() {
        std::fs::create_dir_all(pai)?;
    }
    let tmp = PathBuf::from(format!(
        // texto
        "{}.{}.{}.tmp",
        arq.display(),
        std::process::id(),
        &uuid::Uuid::new_v4().simple().to_string()[..6] // texto
    ));
    // escrita pela metade (disco cheio, cota) não deixa o tmp para trás
    if let Err(e) = escrever(&tmp, bytes) {
        let _ = std::fs::remove_file(&tmp);
        return Err(e);
    }
    for tentativa in 0.. {
        match renomear(&tmp, arq) {
            Ok(()) => return Ok(()),
            Err(e) if ocupado(&e) && tentativa < 4 => {
                std::thread::sleep(Duration::from_millis(100 << tentativa));
            }
            Err(e) => {
                let _ = std::fs::remove_file(&tmp);
                return Err(e);
            }
        }
    }
    unreachable!("o laço só sai por return")
}

/// A pasta de dados (`CENTRAL_DADOS`) e os arquivos soltos dentro dela, por caminho relativo com `/`.
#[derive(Debug, Clone)]
pub struct Arquivos {
    raiz: PathBuf,
}

impl Arquivos {
    pub fn novo(raiz: impl Into<PathBuf>) -> Self {
        Self { raiz: raiz.into() }
    }

    /// Caminho absoluto de `rel` ("integracoes/sap/ultimo.json"), sempre dentro da pasta de dados: `rel` pode
    /// trazer id ou nome vindos do pedido, então segmento vazio, `.`, `..`, barra invertida, `:` (unidade ou fluxo
    /// do Windows), NUL e caminho absoluto são recusados.
    pub fn caminho(&self, rel: &str) -> io::Result<PathBuf> {
        let recusa = || {
            io::Error::new(
                io::ErrorKind::InvalidInput,
                format!("Caminho inválido na pasta de dados: {rel:?}"), // texto
            )
        };
        let mut c = self.raiz.clone();
        for p in rel.split('/') {
            let ruim = p.is_empty()
                || p == "."
                || p == ".."
                || p.contains(['\\', ':', '\0'])
                || !matches!(
                    Path::new(p).components().collect::<Vec<_>>().as_slice(),
                    [std::path::Component::Normal(_)]
                );
            if ruim {
                return Err(recusa());
            }
            c.push(p);
        }
        Ok(c)
    }

    /// Exclusão mútua por arquivo dentro do processo: quem lê, confere e grava o mesmo arquivo (a versão das
    /// paradas) segura a trava do começo ao fim, como o turno síncrono do Node entre a leitura e a gravação.
    /// Todas as cópias de `Arquivos` dividem as mesmas travas.
    pub fn com_trava<T>(&self, rel: &str, f: impl FnOnce() -> T) -> io::Result<T> {
        static TRAVAS: OnceLock<Mutex<HashMap<PathBuf, Arc<Mutex<()>>>>> = OnceLock::new();
        let arq = self.caminho(rel)?;
        let trava = {
            let mut mapa = TRAVAS
                .get_or_init(Default::default)
                .lock()
                .unwrap_or_else(|e| e.into_inner());
            mapa.entry(arq).or_default().clone()
        };
        let _vez = trava.lock().unwrap_or_else(|e| e.into_inner());
        Ok(f())
    }

    /// JSON em `rel`; `None` se não existir, não for JSON ou o caminho for recusado.
    pub fn ler_json(&self, rel: &str) -> Option<Value> {
        ler_json_em(&self.caminho(rel).ok()?)
    }

    /// Grava `rel` como o `gravarAtomico` do armazém (2 espaços e quebra de linha no fim). Quadros, materiais,
    /// anexos e os snapshots das integrações gravam por aqui.
    pub fn gravar_json(&self, rel: &str, valor: &Value) -> io::Result<()> {
        self.gravar_json_com(rel, valor, Formato::Atomico)
    }

    /// Grava `rel` no formato que o Node usa para aquele arquivo.
    pub fn gravar_json_com(&self, rel: &str, valor: &Value, formato: Formato) -> io::Result<()> {
        gravar_json_em(&self.caminho(rel)?, valor, formato)
    }

    /// Grava `rel` com os bytes dados (modelos de planilha), com tmp e rename.
    pub fn gravar_bytes(&self, rel: &str, bytes: &[u8]) -> io::Result<()> {
        gravar_bytes_em(&self.caminho(rel)?, bytes)
    }

    /// O snapshot "ultimo" de uma fonte (o [`crate::integracoes::Snapshots::snapshot`]), com o `.catch(() => null)`
    /// de quem chama: fonte desconhecida, ausente ou ilegível é `None`.
    pub fn snapshot(&self, fonte: &str) -> Option<Value> {
        crate::integracoes::Snapshots::de(self.clone())
            .snapshot(fonte, "ultimo")
            .ok()
            .flatten()
    }
}

#[cfg(test)]
mod testes {
    use super::*;
    use serde_json::json;

    #[test]
    fn arquivo_solto_grava_numeros_como_o_js() {
        let t = tempfile::tempdir().unwrap();
        let a = Arquivos::novo(t.path().to_path_buf());
        a.gravar_json("x.json", &json!({ "n": [1e21, 5.0, 1e-7, 0.0000015] }))
            .unwrap();
        let texto = std::fs::read_to_string(t.path().join("x.json")).unwrap();
        assert!(
            texto.contains("1e+21,\n    5,\n    1e-7,\n    0.0000015"),
            "{texto}"
        );
    }

    #[test]
    fn formatos_do_json_stringify() {
        let v = json!({ "b": [1, "x"], "a": {}, "c": [], "d": 2.5 });
        assert_eq!(
            serializar(&v, Formato::Atomico),
            "{\n  \"b\": [\n    1,\n    \"x\"\n  ],\n  \"a\": {},\n  \"c\": [],\n  \"d\": 2.5\n}\n"
        );
        assert_eq!(serializar(&json!(["a"]), Formato::Solto), "[\n \"a\"\n]");
        assert_eq!(serializar(&json!([]), Formato::Solto), "[]");
        assert_eq!(
            serializar(&json!({ "a": "x" }), Formato::Recuo2),
            "{\n  \"a\": \"x\"\n}"
        );
    }

    #[test]
    fn grava_bytes_dentro_da_pasta() {
        let t = tempfile::tempdir().unwrap();
        let a = Arquivos::novo(t.path());
        a.gravar_bytes("m/modelos/tag.xlsx", b"PK").unwrap();
        assert_eq!(
            std::fs::read(t.path().join("m/modelos/tag.xlsx")).unwrap(),
            b"PK"
        );
        assert!(a.gravar_bytes("../fora.xlsx", b"x").is_err());
    }

    #[test]
    fn grava_com_tmp_e_le_de_volta() {
        let t = tempfile::tempdir().unwrap();
        let a = Arquivos::novo(t.path());
        assert_eq!(a.ler_json("x/y.json"), None);
        a.gravar_json("x/y.json", &json!({ "ok": true })).unwrap();
        assert_eq!(a.ler_json("x/y.json"), Some(json!({ "ok": true })));
        // só o arquivo final fica na pasta
        let nomes: Vec<_> = std::fs::read_dir(t.path().join("x"))
            .unwrap()
            .map(|e| e.unwrap().file_name())
            .collect();
        assert_eq!(nomes, ["y.json"]);
        std::fs::write(a.caminho("x/y.json").unwrap(), "\u{feff}[1]").unwrap();
        assert_eq!(a.ler_json("x/y.json"), Some(json!([1])));
        std::fs::write(a.caminho("x/y.json").unwrap(), "{ruim").unwrap();
        assert_eq!(a.ler_json("x/y.json"), None);
        assert!(ler_json_ou_erro_em(&a.caminho("x/y.json").unwrap()).is_err());
        assert!(ler_json_ou_erro_em(&a.caminho("x/z.json").unwrap())
            .unwrap()
            .is_none());
    }

    #[test]
    fn snapshot_e_o_ultimo_da_fonte() {
        let t = tempfile::tempdir().unwrap();
        let a = Arquivos::novo(t.path());
        a.gravar_json(
            "integracoes/sap/ultimo.json",
            &json!({ "data": "2026-01-01" }),
        )
        .unwrap();
        assert_eq!(a.snapshot("sap"), Some(json!({ "data": "2026-01-01" })));
        assert_eq!(a.snapshot("zeev"), None);
    }

    #[test]
    fn caminho_nunca_sai_da_pasta_de_dados() {
        let t = tempfile::tempdir().unwrap();
        let a = Arquivos::novo(t.path());
        for bom in [
            "x.json",
            "integracoes/sap/ultimo.json",
            "quadros/p_1/imagens/img_1.json",
            "a..b.json",
        ] {
            assert_eq!(
                a.caminho(bom).unwrap(),
                bom.split('/')
                    .fold(t.path().to_path_buf(), |c, p| c.join(p)),
                "{bom}"
            );
        }
        for ruim in [
            "",
            "..",
            "../x.json",
            "a/../../x.json",
            "a/..",
            ".",
            "./x.json",
            "a/./b",
            "a\\..\\b",
            "a\\b",
            "/etc/passwd",
            "a//b",
            "a/",
            "/",
            "a\0b",
            "x:y",
        ] {
            assert!(a.caminho(ruim).is_err(), "{ruim:?}");
            assert_eq!(a.ler_json(ruim), None, "{ruim:?}");
            assert!(a.gravar_json(ruim, &json!(1)).is_err(), "{ruim:?}");
        }
        // unidade do Windows, montada aqui (a varredura do repositório barra caminho de unidade escrito no arquivo)
        for unidade in ['Z', 'z'] {
            for rel in [format!("{unidade}:/x"), format!("{unidade}:x")] {
                assert!(a.caminho(&rel).is_err(), "{rel:?}");
            }
        }
    }

    #[test]
    fn escrita_que_falha_nao_deixa_tmp() {
        let t = tempfile::tempdir().unwrap();
        let arq = t.path().join("y.json");
        let r = gravar_com(
            &arq,
            b"[1]",
            |tmp, _| {
                std::fs::write(tmp, b"[")?;
                Err(io::Error::other("disco cheio"))
            },
            |de, para| std::fs::rename(de, para),
        );
        assert!(r.is_err());
        assert_eq!(std::fs::read_dir(t.path()).unwrap().count(), 0);
    }

    #[test]
    fn rename_ocupado_tenta_de_novo() {
        let t = tempfile::tempdir().unwrap();
        let arq = t.path().join("y.json");
        for tipo in [io::ErrorKind::PermissionDenied, io::ErrorKind::ResourceBusy] {
            let mut falhas = 2;
            gravar_com(
                &arq,
                b"[1]",
                |tmp, b| std::fs::write(tmp, b),
                |de, para| {
                    if falhas > 0 {
                        falhas -= 1;
                        return Err(io::Error::from(tipo));
                    }
                    std::fs::rename(de, para)
                },
            )
            .unwrap_or_else(|e| panic!("{tipo:?}: {e}"));
            assert_eq!(std::fs::read(&arq).unwrap(), b"[1]");
        }
        // erro que não é de arquivo ocupado não espera: falha na hora e apaga o tmp
        let r = gravar_com(
            &arq,
            b"[2]",
            |tmp, b| std::fs::write(tmp, b),
            |_, _| Err(io::Error::from(io::ErrorKind::NotFound)),
        );
        assert!(r.is_err());
        assert_eq!(std::fs::read_dir(t.path()).unwrap().count(), 1);
    }
}
