//! Testes do `central importar <pasta>`: rodam o binário de verdade sobre uma pasta inventada no formato do Node.

use std::fs;
use std::path::Path;
use std::process::{Command, Output};

use rusqlite::Connection;
use serde_json::{json, Value};

fn gravar(raiz: &Path, rel: &str, texto: &str) {
    let arq = raiz.join(rel);
    fs::create_dir_all(arq.parent().unwrap()).unwrap();
    fs::write(arq, texto).unwrap();
}

#[allow(clippy::disallowed_methods)] // semeia fixture no disco, não é saída do servidor
fn gravar_json(raiz: &Path, rel: &str, v: &Value) {
    gravar(
        raiz,
        rel,
        &(serde_json::to_string_pretty(v).unwrap() + "\n"),
    );
}

/// Duas coleções (projetos 2, notas 1), 1 versão, 1 item na lixeira, 1 usuário e 1 arquivo inválido.
fn pasta_de_dados(raiz: &Path) -> std::path::PathBuf {
    let dados = raiz.join("dados");
    let reg = |id: &str, nome: &str| json!({ "id": id, "nome": nome, "criadoEm": "2026-01-10T12:00:00.000Z", "atualizadoEm": "2026-01-11T12:00:00.000Z" });
    gravar_json(&dados, "projetos/p_um.json", &reg("p_um", "Projeto Um"));
    gravar_json(
        &dados,
        "projetos/p_dois.json",
        &reg("p_dois", "Projeto Dois"),
    );
    gravar_json(&dados, "notas/n_um.json", &reg("n_um", "Nota Um"));
    gravar_json(
        &dados,
        "_versoes/projetos/p_um/2026-01-10T12-00-00-000Z.json",
        &reg("p_um", "Projeto Um (antes)"),
    );
    gravar_json(
        &dados,
        "_lixeira/projetos/p_velho.2026-02-03T04-05-06-789Z.json",
        &reg("p_velho", "Projeto Velho"),
    );
    gravar_json(
        &dados,
        "acesso/usuarios.json",
        &json!({ "usuarios": [{ "id": "u_um", "email": "um@exemplo.com", "papel": "master", "sal": "c2FsLWludmVudGFkbw==", "hash": "aGFzaC1pbnZlbnRhZG8=" }] }),
    );
    gravar(&dados, "projetos/p_quebrado.json", "{ isto nao e json");
    // fora do layout: não entram
    gravar_json(&dados, "inventada/x_um.json", &json!({ "id": "x_um" }));
    gravar_json(&dados, "divisoes.json", &json!(["Engenharia"]));
    dados
}

fn rodar(raiz: &Path, dados: &Path, extra: &[&str]) -> Output {
    Command::new(env!("CARGO_BIN_EXE_central"))
        .arg("importar")
        .arg(dados)
        .args(extra)
        .env("CENTRAL_LOCAL", raiz.join("local"))
        .env(
            "CENTRAL_CONFIG",
            concat!(
                env!("CARGO_MANIFEST_DIR"),
                "/tests/fixtures/central-minima.json"
            ),
        )
        .env(
            "CENTRAL_BANCO",
            raiz.join("local").join("sub").join("central.db"),
        )
        .output()
        .expect("rodar o binário")
}

fn relatorio(o: &Output) -> Value {
    serde_json::from_slice(&o.stdout).unwrap_or_else(|e| {
        panic!(
            "stdout não é JSON ({e}): {}",
            String::from_utf8_lossy(&o.stdout)
        )
    })
}

fn banco(raiz: &Path) -> Connection {
    Connection::open(raiz.join("local").join("sub").join("central.db")).unwrap()
}

#[test]
fn importa_contagens_batem() {
    let t = tempfile::tempdir().unwrap();
    let dados = pasta_de_dados(t.path());
    let o = rodar(t.path(), &dados, &[]);
    assert_eq!(
        o.status.code(),
        Some(0),
        "{}",
        String::from_utf8_lossy(&o.stderr)
    );
    let r = relatorio(&o);
    assert_eq!(r["colecoes"], json!({ "projetos": 2, "notas": 1 }));
    assert_eq!(r["versoes"], 1);
    assert_eq!(r["lixeira"], 1);
    assert_eq!(r["usuarios"], 1);
    let con = banco(t.path());
    let n = |tabela: &str| -> i64 {
        con.query_row(&format!("SELECT COUNT(*) FROM {tabela}"), [], |l| l.get(0))
            .unwrap()
    };
    assert_eq!(n("registros"), 3);
    assert_eq!(n("versoes"), 1);
    assert_eq!(n("lixeira"), 1);
    assert_eq!(n("usuarios"), 1);
    // nomes do disco preservados
    let (versao, tamanho): (String, i64) = con
        .query_row("SELECT versao, tamanho FROM versoes", [], |l| {
            Ok((l.get(0)?, l.get(1)?))
        })
        .unwrap();
    assert_eq!(versao, "2026-01-10T12-00-00-000Z");
    let em_disco = fs::metadata(
        t.path()
            .join("dados/_versoes/projetos/p_um/2026-01-10T12-00-00-000Z.json"),
    )
    .unwrap()
    .len();
    assert_eq!(tamanho as u64, em_disco);
    let (arquivo, removido): (String, String) = con
        .query_row("SELECT arquivo, removido_em FROM lixeira", [], |l| {
            Ok((l.get(0)?, l.get(1)?))
        })
        .unwrap();
    assert_eq!(arquivo, "p_velho.2026-02-03T04-05-06-789Z.json");
    assert_eq!(removido, "2026-02-03T04:05:06.789Z");
}

#[test]
fn json_invalido_vai_para_invalidos() {
    let t = tempfile::tempdir().unwrap();
    let dados = pasta_de_dados(t.path());
    let o = rodar(t.path(), &dados, &[]);
    assert_eq!(o.status.code(), Some(0));
    assert_eq!(
        relatorio(&o)["invalidos"],
        json!(["projetos/p_quebrado.json"])
    );
    assert!(String::from_utf8_lossy(&o.stderr).contains("projetos/p_quebrado.json"));
}

#[test]
fn banco_com_dados_recusa_sem_substituir() {
    let t = tempfile::tempdir().unwrap();
    let dados = pasta_de_dados(t.path());
    assert_eq!(rodar(t.path(), &dados, &[]).status.code(), Some(0));
    let o = rodar(t.path(), &dados, &[]);
    assert_eq!(o.status.code(), Some(2));
    assert!(String::from_utf8_lossy(&o.stderr)
        .contains("O banco já tem dados; use --substituir para importar por cima"));
    // nada mudou
    let n: i64 = banco(t.path())
        .query_row("SELECT COUNT(*) FROM registros", [], |l| l.get(0))
        .unwrap();
    assert_eq!(n, 3);
}

#[test]
fn substituir_apaga_e_importa_de_novo() {
    let t = tempfile::tempdir().unwrap();
    let dados = pasta_de_dados(t.path());
    assert_eq!(rodar(t.path(), &dados, &[]).status.code(), Some(0));
    fs::remove_file(dados.join("notas/n_um.json")).unwrap();
    let o = rodar(t.path(), &dados, &["--substituir"]);
    assert_eq!(
        o.status.code(),
        Some(0),
        "{}",
        String::from_utf8_lossy(&o.stderr)
    );
    assert_eq!(relatorio(&o)["colecoes"], json!({ "projetos": 2 }));
    let n: i64 = banco(t.path())
        .query_row("SELECT COUNT(*) FROM registros", [], |l| l.get(0))
        .unwrap();
    assert_eq!(n, 2);
}

#[test]
fn usuario_importado_mantem_hash() {
    let t = tempfile::tempdir().unwrap();
    let dados = pasta_de_dados(t.path());
    assert_eq!(rodar(t.path(), &dados, &[]).status.code(), Some(0));
    let doc: String = banco(t.path())
        .query_row("SELECT doc FROM usuarios WHERE id = 'u_um'", [], |l| {
            l.get(0)
        })
        .unwrap();
    let doc: Value = serde_json::from_str(&doc).unwrap();
    assert_eq!(doc["sal"], "c2FsLWludmVudGFkbw==");
    assert_eq!(doc["hash"], "aGFzaC1pbnZlbnRhZG8=");
}

#[test]
fn pasta_inexistente_sai_com_2() {
    let t = tempfile::tempdir().unwrap();
    let o = rodar(t.path(), &t.path().join("nao-existe"), &[]);
    assert_eq!(o.status.code(), Some(2));
    assert!(!String::from_utf8_lossy(&o.stderr).is_empty());
}

#[test]
fn nomes_fora_do_padrao_vao_para_ignorados() {
    let t = tempfile::tempdir().unwrap();
    let dados = pasta_de_dados(t.path());
    let reg = json!({ "id": "p_abc", "nome": "Copia de conflito" });
    gravar_json(&dados, "projetos/p_abc-NOTEBOOK.json", &reg);
    gravar_json(&dados, "_versoes/projetos/p_um/versao.ruim.json", &reg);
    gravar_json(
        &dados,
        "_versoes/projetos/Ruim/2026-01-10T12-00-00-000Z.json",
        &reg,
    );
    gravar_json(&dados, "_lixeira/projetos/p_velho.data-ruim.json", &reg);
    let o = rodar(t.path(), &dados, &[]);
    assert_eq!(
        o.status.code(),
        Some(0),
        "{}",
        String::from_utf8_lossy(&o.stderr)
    );
    let r = relatorio(&o);
    assert_eq!(
        r["ignorados"],
        json!([
            "_lixeira/projetos/p_velho.data-ruim.json",
            "_versoes/projetos/Ruim",
            "_versoes/projetos/p_um/versao.ruim.json",
            "projetos/p_abc-NOTEBOOK.json"
        ])
    );
    // as contagens continuam só com o que entrou
    assert_eq!(r["colecoes"], json!({ "projetos": 2, "notas": 1 }));
    assert_eq!(r["versoes"], 1);
    assert_eq!(r["lixeira"], 1);
    let erro = String::from_utf8_lossy(&o.stderr);
    assert!(erro.contains("projetos/p_abc-NOTEBOOK.json"));
    assert!(erro.contains("_lixeira/projetos/p_velho.data-ruim.json"));
}

#[test]
fn usuario_repetido_conta_uma_linha() {
    let t = tempfile::tempdir().unwrap();
    let dados = pasta_de_dados(t.path());
    gravar_json(
        &dados,
        "acesso/usuarios.json",
        &json!({ "usuarios": [{ "id": "u_um", "n": 1 }, { "id": "u_um", "n": 2 }] }),
    );
    let o = rodar(t.path(), &dados, &[]);
    assert_eq!(o.status.code(), Some(0));
    assert_eq!(relatorio(&o)["usuarios"], 1);
}

#[test]
fn banco_no_onedrive_recusa() {
    let t = tempfile::tempdir().unwrap();
    let dados = pasta_de_dados(t.path());
    let banco = t.path().join("OneDrive - Empresa").join("central.db");
    let o = Command::new(env!("CARGO_BIN_EXE_central"))
        .arg("importar")
        .arg(&dados)
        .env("CENTRAL_LOCAL", t.path().join("local"))
        .env(
            "CENTRAL_CONFIG",
            concat!(
                env!("CARGO_MANIFEST_DIR"),
                "/tests/fixtures/central-minima.json"
            ),
        )
        .env("CENTRAL_BANCO", &banco)
        .output()
        .expect("rodar o binário");
    assert!(!o.status.success());
    assert!(!banco.exists());
    assert!(!banco.parent().unwrap().exists());
    assert!(String::from_utf8_lossy(&o.stderr)
        .to_lowercase()
        .contains("onedrive"));
}

/// Linhas gravadas nas tabelas de dados (0 também quando o banco nem foi criado).
fn linhas_gravadas(raiz: &Path) -> i64 {
    let caminho = raiz.join("local").join("sub").join("central.db");
    if !caminho.exists() {
        return 0;
    }
    let con = Connection::open(caminho).unwrap();
    ["registros", "versoes", "lixeira", "usuarios"]
        .iter()
        .map(|t| -> i64 {
            con.query_row(&format!("SELECT COUNT(*) FROM {t}"), [], |l| l.get(0))
                .unwrap()
        })
        .sum()
}

#[test]
fn usuarios_json_que_nao_entra_falha_e_desfaz_tudo() {
    let casos = [
        ("JSON inválido", "{ isto nao e json"),
        (
            "usuário sem id",
            r#"{"usuarios":[{"id":"u_um"},{"email":"sem-id@exemplo.com"}]}"#,
        ),
        ("sem a lista", r#"{"outra":1}"#),
    ];
    for (caso, texto) in casos {
        let t = tempfile::tempdir().unwrap();
        let dados = pasta_de_dados(t.path());
        gravar(&dados, "acesso/usuarios.json", texto);
        let o = rodar(t.path(), &dados, &[]);
        let erro = String::from_utf8_lossy(&o.stderr);
        assert!(
            o.status.code().is_some_and(|c| c != 0),
            "{caso}: saiu com {:?}",
            o.status
        );
        assert!(erro.contains("acesso/usuarios.json"), "{caso}: {erro}");
        assert!(o.stdout.is_empty(), "{caso}: relatório impresso");
        assert_eq!(linhas_gravadas(t.path()), 0, "{caso}: algo entrou");
    }
}

#[test]
fn sem_usuarios_json_importa_sem_usuarios() {
    let t = tempfile::tempdir().unwrap();
    let dados = pasta_de_dados(t.path());
    fs::remove_file(dados.join("acesso/usuarios.json")).unwrap();
    let o = rodar(t.path(), &dados, &[]);
    assert_eq!(
        o.status.code(),
        Some(0),
        "{}",
        String::from_utf8_lossy(&o.stderr)
    );
    assert_eq!(relatorio(&o)["usuarios"], 0);
}
