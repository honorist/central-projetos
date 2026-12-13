//! Usuários do login (o acesso/usuarios.json do Node): um documento JSON por linha, na ordem em que entraram.

use std::collections::HashMap;

use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde_json::Value;

use super::{Banco, ErroBanco};

fn todos(con: &Connection) -> Result<Vec<Value>, ErroBanco> {
    let mut st = con.prepare("SELECT doc FROM usuarios ORDER BY rowid")?;
    let linhas = st.query_map([], |l| l.get::<_, String>(0))?;
    let mut out = Vec::new();
    for l in linhas {
        out.push(serde_json::from_str(&l?)?);
    }
    Ok(out)
}

impl Banco {
    /// Todos os usuários, na ordem do arquivo do Node (a de criação).
    pub fn usuarios(&self) -> Result<Vec<Value>, ErroBanco> {
        todos(&self.conexao())
    }

    /// Um usuário pelo id.
    pub fn usuario(&self, id: &str) -> Result<Option<Value>, ErroBanco> {
        let doc: Option<String> = self
            .conexao()
            .query_row("SELECT doc FROM usuarios WHERE id = ?1", [id], |l| l.get(0))
            .optional()?;
        Ok(match doc {
            Some(d) => Some(serde_json::from_str(&d)?),
            None => None,
        })
    }

    /// Lê todos, deixa `f` mudar a lista (alterar ou acrescentar no fim) e grava o que mudou, numa transação só
    /// (o carregar, mexer e gravar do Node). Se `f` falhar nada é gravado. Usuário não sai da lista por aqui.
    pub fn alterar_usuarios<T, E: From<ErroBanco>>(
        &self,
        f: impl FnOnce(&mut Vec<Value>) -> Result<T, E>,
    ) -> Result<T, E> {
        let mut con = self.conexao();
        let tx = con
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(ErroBanco::from)?;
        let antes = todos(&tx)?;
        let mut lista = antes.clone();
        let r = f(&mut lista)?;
        let anteriores: HashMap<&str, &Value> = antes
            .iter()
            .filter_map(|u| Some((u.get("id")?.as_str()?, u)))
            .collect();
        for u in &lista {
            let id = u
                .get("id")
                .and_then(Value::as_str)
                .ok_or_else(|| ErroBanco::Interno("usuário sem id".into()))?;
            match anteriores.get(id) {
                Some(velho) if *velho == u => {}
                // UPDATE (e não REPLACE) mantém o rowid e com ele a ordem da lista
                Some(_) => {
                    tx.execute(
                        "UPDATE usuarios SET doc = ?2 WHERE id = ?1",
                        params![id, crate::json_js::texto(u)],
                    )
                    .map_err(ErroBanco::from)?;
                }
                None => {
                    tx.execute(
                        "INSERT INTO usuarios (id, doc) VALUES (?1, ?2)",
                        params![id, crate::json_js::texto(u)],
                    )
                    .map_err(ErroBanco::from)?;
                }
            }
        }
        tx.commit().map_err(ErroBanco::from)?;
        Ok(r)
    }
}

#[cfg(test)]
mod testes {
    use super::*;
    use serde_json::json;

    #[test]
    fn alterar_mantem_a_ordem_e_acrescenta_no_fim() {
        let t = tempfile::tempdir().unwrap();
        let b = Banco::abrir(&t.path().join("c.db")).unwrap();
        b.alterar_usuarios(|l| {
            l.push(json!({ "id": "b", "nome": "Segundo nome" }));
            l.push(json!({ "id": "a", "nome": "Primeiro nome" }));
            Ok::<_, ErroBanco>(())
        })
        .unwrap();
        b.alterar_usuarios(|l| {
            l[0]["nome"] = json!("Mudado");
            l.push(json!({ "id": "c" }));
            Ok::<_, ErroBanco>(())
        })
        .unwrap();
        let ids: Vec<_> = b
            .usuarios()
            .unwrap()
            .iter()
            .map(|u| u["id"].as_str().unwrap().to_string())
            .collect();
        assert_eq!(ids, ["b", "a", "c"]);
        assert_eq!(b.usuario("b").unwrap().unwrap()["nome"], "Mudado");
        // falha no meio não grava nada
        let r: Result<(), ErroBanco> = b.alterar_usuarios(|l| {
            l[0]["nome"] = json!("Perdido");
            Err(ErroBanco::Validacao("não".into()))
        });
        assert!(r.is_err());
        assert_eq!(b.usuario("b").unwrap().unwrap()["nome"], "Mudado");
        assert!(b.usuario("nao-existe").unwrap().is_none());
    }

    #[test]
    fn documento_do_usuario_grava_numeros_como_o_js() {
        let t = tempfile::tempdir().unwrap();
        let b = Banco::abrir(&t.path().join("c.db")).unwrap();
        let doc = json!({ "id": "a", "n": [1e21, 5.0, 1e-7, 0.0000015] });
        b.alterar_usuarios(|l| {
            l.clear();
            l.push(doc.clone());
            Ok::<_, ErroBanco>(())
        })
        .unwrap();
        let bruto: String = b
            .conexao()
            .query_row("SELECT doc FROM usuarios", [], |l| l.get(0))
            .unwrap();
        assert_eq!(bruto, r#"{"id":"a","n":[1e+21,5,1e-7,0.0000015]}"#);
        // segunda volta: o UPDATE (mudou o doc)
        b.alterar_usuarios(|l| {
            l[0]["x"] = json!(1);
            Ok::<_, ErroBanco>(())
        })
        .unwrap();
        let bruto: String = b
            .conexao()
            .query_row("SELECT doc FROM usuarios", [], |l| l.get(0))
            .unwrap();
        assert_eq!(bruto, r#"{"id":"a","n":[1e+21,5,1e-7,0.0000015],"x":1}"#);
    }
}
