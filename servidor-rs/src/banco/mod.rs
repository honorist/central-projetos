//! Banco SQLite da Central (substitui o armazém em arquivos JSON de server/armazem.mjs).
//! Uma conexão atrás de um Mutex, dentro de um `Banco` que se clona barato (Arc); cada operação pública
//! roda na sua própria transação.

pub mod colecoes;
pub mod ids;
pub mod usuarios;

use std::fmt;
use std::path::Path;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

use chrono::{DateTime, FixedOffset, SecondsFormat, Utc};
use rusqlite::{params, Connection, Transaction, TransactionBehavior};
use serde_json::Value;

const ESQUEMA: &str = include_str!("esquema.sql");

/// Mensagem do conflito, a mesma do `ErroConflito` do Node.
pub const MSG_CONFLITO: &str = "O registro foi alterado em outro lugar (outro PC ou outra aba).";

#[derive(Debug)]
pub enum ErroBanco {
    /// Outro salvou depois da versão que o cliente leu; leva o registro atual (o `atual` do Node).
    Conflito(Value),
    /// Entrada recusada (`ErroValidacao` do Node), com a mensagem dele.
    Validacao(String),
    /// Falha do SQLite ou de JSON guardado.
    Interno(String),
}

impl fmt::Display for ErroBanco {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            ErroBanco::Conflito(_) => f.write_str(MSG_CONFLITO),
            ErroBanco::Validacao(m) | ErroBanco::Interno(m) => f.write_str(m),
        }
    }
}

impl std::error::Error for ErroBanco {}

impl From<rusqlite::Error> for ErroBanco {
    fn from(e: rusqlite::Error) -> Self {
        ErroBanco::Interno(format!("banco: {e}")) // texto
    }
}

impl From<serde_json::Error> for ErroBanco {
    fn from(e: serde_json::Error) -> Self {
        ErroBanco::Interno(format!("JSON guardado inválido: {e}")) // texto
    }
}

/// Fuso das contas por horário (cópias da gestaofel às 11h e 16h "hora do PC").
#[derive(Debug, Clone, Copy)]
pub enum Fuso {
    Local,
    #[cfg_attr(not(test), allow(dead_code))]
    Fixo(FixedOffset),
}

/// Relógio injetável: o servidor usa o do sistema; os testes avançam o tempo à mão.
#[derive(Clone)]
pub struct Relogio {
    agora: Arc<dyn Fn() -> DateTime<Utc> + Send + Sync>,
    pub fuso: Fuso,
}

impl Relogio {
    pub fn sistema() -> Self {
        Self {
            agora: Arc::new(Utc::now),
            fuso: Fuso::Local,
        }
    }

    #[cfg_attr(not(test), allow(dead_code))]
    pub fn novo(agora: impl Fn() -> DateTime<Utc> + Send + Sync + 'static, fuso: Fuso) -> Self {
        Self {
            agora: Arc::new(agora),
            fuso,
        }
    }

    pub fn agora(&self) -> DateTime<Utc> {
        (self.agora)()
    }
}

/// Instante no formato de `new Date().toISOString()`: UTC, milissegundos e Z.
pub fn iso(t: DateTime<Utc>) -> String {
    t.to_rfc3339_opts(SecondsFormat::Millis, true)
}

#[derive(Clone)]
pub struct Banco {
    con: Arc<Mutex<Connection>>,
    relogio: Relogio,
}

impl Banco {
    /// Abre (ou cria) o banco no caminho, com WAL e chaves estrangeiras ligadas, e aplica o esquema.
    pub fn abrir(caminho: &Path) -> Result<Banco, ErroBanco> {
        Self::abrir_com(caminho, Relogio::sistema())
    }

    pub fn abrir_com(caminho: &Path, relogio: Relogio) -> Result<Banco, ErroBanco> {
        if let Some(pai) = caminho.parent().filter(|p| !p.as_os_str().is_empty()) {
            std::fs::create_dir_all(pai).map_err(|e| {
                ErroBanco::Interno(format!("não criou a pasta do banco {}: {e}", pai.display()))
                // texto
            })?;
        }
        let con = Connection::open(caminho)?;
        con.busy_timeout(Duration::from_secs(5))?;
        let _modo: String =
            con.pragma_update_and_check(None, "journal_mode", "WAL", |l| l.get(0))?;
        con.pragma_update(None, "foreign_keys", "ON")?;
        con.execute_batch(ESQUEMA)?;
        Ok(Banco {
            con: Arc::new(Mutex::new(con)),
            relogio,
        })
    }

    pub fn relogio(&self) -> &Relogio {
        &self.relogio
    }

    /// A conexão; um Mutex envenenado (pânico de outra thread no meio) não trava o servidor: o SQLite já
    /// desfez a transação dela.
    fn conexao(&self) -> MutexGuard<'_, Connection> {
        self.con.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Roda `f` numa transação de escrita (BEGIN IMMEDIATE); confirma se `f` der certo, desfaz se não.
    fn transacao<T>(
        &self,
        f: impl FnOnce(&Transaction<'_>) -> Result<T, ErroBanco>,
    ) -> Result<T, ErroBanco> {
        let mut con = self.conexao();
        let tx = con.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let r = f(&tx)?;
        tx.commit()?;
        Ok(r)
    }

    /// Copia o banco inteiro para `destino` com `VACUUM INTO`, na conexão de sempre e atrás do mesmo Mutex das
    /// gravações: a cópia é um retrato consistente, e as outras operações esperam só o tempo da cópia. `destino`
    /// não pode existir (o SQLite não grava por cima).
    pub fn copiar_para(&self, destino: &Path) -> Result<(), ErroBanco> {
        let con = self.conexao();
        con.execute("VACUUM INTO ?1", params![destino.to_string_lossy()])?;
        Ok(())
    }

    /// Gravação em lote numa transação só (para o `importar`): tudo entra ou nada entra.
    pub fn importar<T>(
        &self,
        f: impl FnOnce(&Importador<'_>) -> Result<T, ErroBanco>,
    ) -> Result<T, ErroBanco> {
        let agora_ms = self.relogio.agora().timestamp_millis();
        self.transacao(|tx| f(&Importador { tx, agora_ms }))
    }
}

/// Inserção direta, sem as regras do `salvar` (não mexe em atualizadoEm, não guarda versão): o `importar`
/// copia o que já existe no formato do Node. Coleção e id passam pelas mesmas checagens.
pub struct Importador<'a> {
    tx: &'a Transaction<'a>,
    /// A semente do contador de versões (ver `colecoes::subir_versao`).
    agora_ms: i64,
}

impl Importador<'_> {
    /// Um registro de coleção (substitui se já houver).
    pub fn registro(&self, colecao: &str, id: &str, doc: &Value) -> Result<(), ErroBanco> {
        colecoes::checar_colecao(colecao)?;
        colecoes::checar_id(id)?;
        self.tx.execute(
            "INSERT OR REPLACE INTO registros (colecao, id, doc, atualizado_em) VALUES (?1, ?2, ?3, ?4)",
            params![colecao, id, crate::json_js::texto(doc), colecoes::atualizado_em(doc)],
        )?;
        colecoes::subir_versao(self.tx, colecao, self.agora_ms)?;
        Ok(())
    }

    /// Uma cópia em versões; `feita_em` é quando a cópia foi feita (ISO) e `tamanho` os bytes do arquivo
    /// no disco (o `stat.size` do Node).
    pub fn versao(
        &self,
        colecao: &str,
        id: &str,
        versao: &str,
        doc: &Value,
        tamanho: u64,
        feita_em: &str,
    ) -> Result<(), ErroBanco> {
        colecoes::checar_colecao(colecao)?;
        colecoes::checar_id(id)?;
        colecoes::checar_versao(versao)?;
        self.tx.execute(
            "INSERT OR REPLACE INTO versoes (colecao, id, versao, doc, tamanho, feita_em) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![colecao, id, versao, crate::json_js::texto(doc), tamanho as i64, feita_em],
        )?;
        Ok(())
    }

    /// Um item da lixeira; `arquivo` é o nome do Node (`<id>.json` antigo ou `<id>.<ISO com hífens>.json`).
    pub fn lixeira(
        &self,
        colecao: &str,
        arquivo: &str,
        id: &str,
        doc: &Value,
        removido_em: &str,
    ) -> Result<(), ErroBanco> {
        colecoes::checar_colecao(colecao)?;
        colecoes::checar_id(id)?;
        self.tx.execute(
            "INSERT OR REPLACE INTO lixeira (colecao, arquivo, id, doc, removido_em) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![colecao, arquivo, id, crate::json_js::texto(doc), removido_em],
        )?;
        Ok(())
    }

    /// Um usuário (tabela usuarios, usada pelo login).
    pub fn usuario(&self, id: &str, doc: &Value) -> Result<(), ErroBanco> {
        self.tx.execute(
            "INSERT OR REPLACE INTO usuarios (id, doc) VALUES (?1, ?2)",
            params![id, crate::json_js::texto(doc)],
        )?;
        Ok(())
    }

    /// O banco já tem algum registro, versão, item da lixeira ou usuário?
    pub fn tem_dados(&self) -> Result<bool, ErroBanco> {
        for tabela in ["registros", "versoes", "lixeira", "usuarios"] {
            let existe: bool = self.tx.query_row(
                &format!("SELECT EXISTS (SELECT 1 FROM {tabela})"), // texto
                [],
                |l| l.get(0),
            )?;
            if existe {
                return Ok(true);
            }
        }
        Ok(false)
    }

    /// Apaga coleções, versões, lixeira e usuários (o `--substituir`).
    pub fn limpar(&self) -> Result<(), ErroBanco> {
        for tabela in ["registros", "versoes", "lixeira", "usuarios"] {
            self.tx.execute(&format!("DELETE FROM {tabela}"), [])?; // texto
        }
        Ok(())
    }
}
