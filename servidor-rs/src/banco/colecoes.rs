//! Coleções no SQLite com as regras do armazém do Node (server/armazem.mjs): salvar com conflito por
//! atualizadoEm, versões anteriores (20 por registro; gestaofel pela regra de server/versoes-horario.mjs),
//! lixeira e restauração.

use chrono::{DateTime, Datelike, Duration, LocalResult, NaiveDate, NaiveDateTime, TimeZone, Utc};
use rusqlite::{params, OptionalExtension, Transaction};
use serde_json::{json, Map, Value};

use super::{ids, iso, Banco, ErroBanco, Fuso};

/// Coleções editáveis (`COLECOES` do Node).
pub const COLECOES: [&str; 15] = [
    "projetos",
    "tarefas",
    "notas",
    "pessoas",
    "visoes",
    "descartes",
    "semanas",
    "fixados",
    "clientes",
    "reports",
    "gestaofel",
    "apps",
    "cobrancas",
    "orientacoes",
    "visitas",
];

/// Cópias guardadas por registro (`VERSOES_GUARDADAS`), fora a gestaofel.
pub const VERSOES_GUARDADAS: usize = 20;
/// Horas locais das cópias da gestaofel (`HORAS_DA_COPIA`) e meses que elas ficam (`MESES_GUARDADOS`).
pub const HORAS_DA_COPIA: [u32; 2] = [11, 16];
pub const MESES_GUARDADOS: i32 = 2;

/// Erro da rota quando `restaurar` não acha nada (o armazém do Node devolve null e a rota responde 404).
pub const NADA_NA_LIXEIRA: &str = "Nada na lixeira para restaurar";
/// Erro da rota quando `versao` não acha a cópia (null no Node, 404 na rota).
pub const VERSAO_NAO_ENCONTRADA: &str = "Versão não encontrada";

/// Resposta de `listar`: `{ registros, conflitos }`. Conflitos eram cópias de conflito do OneDrive; no
/// SQLite não existem, a lista fica sempre vazia (o campo continua na resposta).
#[derive(Debug)]
pub struct Lista {
    pub registros: Vec<Value>,
    pub conflitos: Vec<Value>,
}

impl Lista {
    pub fn para_json(&self) -> Value {
        json!({ "registros": self.registros, "conflitos": self.conflitos })
    }
}

/// A versão lida que o cliente mandou no salvar. `Nenhuma` é o `undefined` do Node (grava sem conferir).
/// `NaoTexto` é null, número ou outro valor: no Node o `atual.atualizadoEm !== versao` é sempre verdadeiro, então
/// um registro que já existe sempre dá conflito (o que não existe é criado).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum VersaoLida<'a> {
    Nenhuma,
    Texto(&'a str),
    NaoTexto,
}

/// Um item de `versoes`: nome da cópia e tamanho em bytes.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Versao {
    pub versao: String,
    pub tamanho: u64,
}

impl Versao {
    pub fn para_json(&self) -> Value {
        json!({ "versao": self.versao, "tamanho": self.tamanho })
    }
}

/// `^[a-z]+_[a-z0-9]+$` (`RE_ID`).
pub fn id_valido(id: &str) -> bool {
    match id.split_once('_') {
        Some((antes, depois)) => {
            !antes.is_empty()
                && !depois.is_empty()
                && antes.bytes().all(|b| b.is_ascii_lowercase())
                && depois
                    .bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
        }
        None => false,
    }
}

/// `^[A-Za-z0-9-]{1,64}$` (`RE_VERSAO`).
pub fn versao_valida(v: &str) -> bool {
    (1..=64).contains(&v.len()) && v.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

pub(crate) fn checar_colecao(colecao: &str) -> Result<(), ErroBanco> {
    if COLECOES.contains(&colecao) {
        Ok(())
    } else {
        Err(ErroBanco::Validacao(format!(
            // texto
            "Coleção desconhecida: {colecao}"
        )))
    }
}

pub(crate) fn checar_id(id: &str) -> Result<(), ErroBanco> {
    if id_valido(id) {
        Ok(())
    } else {
        Err(ErroBanco::Validacao(format!("Id inválido: {id}"))) // texto
    }
}

pub(crate) fn checar_versao(versao: &str) -> Result<(), ErroBanco> {
    if versao_valida(versao) {
        Ok(())
    } else {
        Err(ErroBanco::Validacao(format!("Versão inválida: {versao}"))) // texto
    }
}

/// O atualizadoEm do doc, quando é texto (é o que a coluna atualizado_em guarda para o conflito).
pub(crate) fn atualizado_em(doc: &Value) -> Option<String> {
    doc.get("atualizadoEm")
        .and_then(Value::as_str)
        .map(str::to_string)
}

/// Bytes do arquivo que o Node grava para a versão: `JSON.stringify(registro, null, 2) + "\n"` (o pretty do
/// serde_json também indenta com 2 espaços). As versões importadas guardam o tamanho do disco.
pub fn tamanho_de(doc: &Value) -> u64 {
    crate::json_js::recuado(doc, b"  ").len() as u64 + 1
}

/// Texto de um valor como `String(v)` do JS, para as mensagens de erro e o nome da versão.
fn texto_js(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        outro => crate::js::texto(Some(outro)),
    }
}

/// Nome da cópia: o atualizadoEm com `:` e `.` trocados por `-`, ou "sem-data".
pub fn nome_de_versao(doc: &Value) -> String {
    match doc.get("atualizadoEm") {
        None | Some(Value::Null) => "sem-data".into(),
        Some(v) => texto_js(v).replace([':', '.'], "-"),
    }
}

// ---- regra por horário da gestaofel (server/versoes-horario.mjs) ----

/// Hora local para instante; na hora que não existe (mudança de horário) usa o deslocamento de `referencia`.
fn instante<Tz: TimeZone>(
    tz: &Tz,
    local: NaiveDateTime,
    referencia: DateTime<Utc>,
) -> DateTime<Utc> {
    match tz.from_local_datetime(&local) {
        LocalResult::Single(t) | LocalResult::Ambiguous(t, _) => t.with_timezone(&Utc),
        LocalResult::None => {
            let deslocamento = referencia.with_timezone(tz).naive_local() - referencia.naive_utc();
            Utc.from_utc_datetime(&(local - deslocamento))
        }
    }
}

fn ultimo_marco_em<Tz: TimeZone>(agora: DateTime<Utc>, tz: &Tz) -> DateTime<Utc> {
    let hoje = agora.with_timezone(tz).date_naive();
    let ontem = hoje.pred_opt().unwrap_or(hoje);
    let mut ultimo = None;
    for dia in [ontem, hoje] {
        for h in HORAS_DA_COPIA {
            if let Some(local) = dia.and_hms_opt(h, 0, 0) {
                let m = instante(tz, local, agora);
                if m <= agora {
                    ultimo = Some(m);
                }
            }
        }
    }
    // o marco de ontem às 16h sempre já passou
    ultimo.unwrap_or(agora)
}

/// `limite.setMonth(limite.getMonth() - meses)` do JS, na hora local: o dia que não existe no mês
/// transborda para o seguinte (30/04 menos 2 meses = 02/03).
fn menos_meses_em<Tz: TimeZone>(agora: DateTime<Utc>, meses: i32, tz: &Tz) -> DateTime<Utc> {
    let local = agora.with_timezone(tz).naive_local();
    let total = local.year() * 12 + local.month0() as i32 - meses;
    let (ano, mes0) = (total.div_euclid(12), total.rem_euclid(12) as u32);
    let primeiro = NaiveDate::from_ymd_opt(ano, mes0 + 1, 1).unwrap_or(local.date());
    let dia = primeiro + Duration::days(i64::from(local.day()) - 1);
    instante(tz, dia.and_time(local.time()), agora)
}

/// O marco (11h ou 16h locais) mais recente que já passou (`ultimoMarco`).
pub fn ultimo_marco(agora: DateTime<Utc>, fuso: Fuso) -> DateTime<Utc> {
    match fuso {
        Fuso::Local => ultimo_marco_em(agora, &chrono::Local),
        Fuso::Fixo(o) => ultimo_marco_em(agora, &o),
    }
}

/// Guarda cópia se não há nenhuma ou se a mais nova é de antes do último marco (`deveGuardarCopia`).
pub fn deve_guardar_copia(ultima: Option<DateTime<Utc>>, agora: DateTime<Utc>, fuso: Fuso) -> bool {
    ultima.is_none_or(|u| u < ultimo_marco(agora, fuso))
}

/// Cópia feita há mais de 2 meses do calendário (`copiaVencida`).
pub fn copia_vencida(feita_em: DateTime<Utc>, agora: DateTime<Utc>, fuso: Fuso) -> bool {
    let limite = match fuso {
        Fuso::Local => menos_meses_em(agora, MESES_GUARDADOS, &chrono::Local),
        Fuso::Fixo(o) => menos_meses_em(agora, MESES_GUARDADOS, &o),
    };
    feita_em < limite
}

// ---- acesso às tabelas ----

fn ler_doc(texto: &str) -> Result<Value, ErroBanco> {
    Ok(serde_json::from_str(texto)?)
}

fn ler_registro(tx: &Transaction<'_>, colecao: &str, id: &str) -> Result<Option<Value>, ErroBanco> {
    let texto: Option<String> = tx
        .query_row(
            "SELECT doc FROM registros WHERE colecao = ?1 AND id = ?2",
            params![colecao, id],
            |l| l.get(0),
        )
        .optional()?;
    texto.as_deref().map(ler_doc).transpose()
}

/// Sobe o contador da coleção (o `/api/versoes`), dentro da transação de quem gravou: o maior entre o atual + 1
/// e `agora_ms` (a hora em ms, na escala do `Date.now()` do Node). Banco restaurado de uma cópia, ou movido de lado
/// e reimportado, segue acima do número que a tela já viu (ela só compara com `!==`).
pub(crate) fn subir_versao(
    tx: &Transaction<'_>,
    colecao: &str,
    agora_ms: i64,
) -> Result<(), ErroBanco> {
    tx.execute(
        "INSERT INTO versoes_colecao (colecao, versao) VALUES (?1, max(?2, 1)) \
         ON CONFLICT (colecao) DO UPDATE SET versao = max(versao + 1, excluded.versao)",
        params![colecao, agora_ms],
    )?;
    Ok(())
}

/// Conflito com o registro como está agora no banco (Null se ele sumiu).
fn conflito_com_atual(tx: &Transaction<'_>, colecao: &str, id: &str) -> ErroBanco {
    match ler_registro(tx, colecao, id) {
        Ok(atual) => ErroBanco::Conflito(atual.unwrap_or(Value::Null)),
        Err(e) => e,
    }
}

/// Cópia do registro como estava antes da gravação (`guardarVersao`).
fn guardar_versao(
    tx: &Transaction<'_>,
    colecao: &str,
    id: &str,
    atual: &Value,
    agora: DateTime<Utc>,
    fuso: Fuso,
) -> Result<(), ErroBanco> {
    let nome = nome_de_versao(atual);
    let gravar = |tx: &Transaction<'_>| -> Result<(), ErroBanco> {
        tx.execute(
            "INSERT OR REPLACE INTO versoes (colecao, id, versao, doc, tamanho, feita_em) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![colecao, id, nome, crate::json_js::texto(atual), tamanho_de(atual) as i64, iso(agora)],
        )?;
        Ok(())
    };
    if colecao == "gestaofel" {
        let mut consulta =
            tx.prepare("SELECT versao, feita_em FROM versoes WHERE colecao = ?1 AND id = ?2")?;
        let copias: Vec<(String, DateTime<Utc>)> = consulta
            .query_map(params![colecao, id], |l| {
                Ok((l.get::<_, String>(0)?, l.get::<_, String>(1)?))
            })?
            .filter_map(|l| l.ok())
            .filter_map(|(v, f)| {
                DateTime::parse_from_rfc3339(&f)
                    .ok()
                    .map(|f| (v, f.with_timezone(&Utc)))
            })
            .collect();
        let ultima = copias.iter().map(|(_, f)| *f).max();
        if !deve_guardar_copia(ultima, agora, fuso) {
            return Ok(());
        }
        gravar(tx)?;
        for (versao, feita_em) in &copias {
            if copia_vencida(*feita_em, agora, fuso) {
                tx.execute(
                    "DELETE FROM versoes WHERE colecao = ?1 AND id = ?2 AND versao = ?3",
                    params![colecao, id, versao],
                )?;
            }
        }
        return Ok(());
    }
    gravar(tx)?;
    tx.execute(
        "DELETE FROM versoes WHERE colecao = ?1 AND id = ?2 AND versao NOT IN \
         (SELECT versao FROM versoes WHERE colecao = ?1 AND id = ?2 ORDER BY versao DESC LIMIT ?3)",
        params![colecao, id, VERSOES_GUARDADAS as i64],
    )?;
    Ok(())
}

impl Banco {
    /// Registros da coleção em ordem de id (a ordem dos arquivos no Node).
    pub fn listar(&self, colecao: &str) -> Result<Lista, ErroBanco> {
        checar_colecao(colecao)?;
        let con = self.conexao();
        let mut consulta =
            con.prepare("SELECT doc FROM registros WHERE colecao = ?1 ORDER BY id")?;
        let textos = consulta
            .query_map(params![colecao], |l| l.get::<_, String>(0))?
            .collect::<Result<Vec<_>, _>>()?;
        let registros = textos
            .iter()
            .map(|t| ler_doc(t))
            .collect::<Result<Vec<_>, _>>()?;
        Ok(Lista {
            registros,
            conflitos: Vec::new(),
        })
    }

    pub fn obter(&self, colecao: &str, id: &str) -> Result<Option<Value>, ErroBanco> {
        checar_colecao(colecao)?;
        checar_id(id)?;
        self.transacao(|tx| ler_registro(tx, colecao, id))
    }

    /// Cria ou atualiza (`salvar`). `versao` é o atualizadoEm que o cliente leu: se o registro tiver outro,
    /// devolve `Conflito` com o atual. O conflito é decidido dentro da transação: o UPDATE só vale se o
    /// atualizado_em ainda for o lido.
    #[cfg_attr(not(test), allow(dead_code))]
    pub fn salvar(
        &self,
        colecao: &str,
        dados: Value,
        versao: Option<&str>,
    ) -> Result<Value, ErroBanco> {
        let lida = match versao {
            Some(v) => VersaoLida::Texto(v),
            None => VersaoLida::Nenhuma,
        };
        self.salvar_lida(colecao, dados, lida)
    }

    /// `salvar` com a versão como o cliente mandou, inclusive a que não é texto (ver [`VersaoLida`]).
    pub fn salvar_lida(
        &self,
        colecao: &str,
        dados: Value,
        versao: VersaoLida<'_>,
    ) -> Result<Value, ErroBanco> {
        checar_colecao(colecao)?;
        let agora_t = self.relogio.agora();
        let agora = iso(agora_t);
        // a rota sempre manda um objeto; outra coisa conta como objeto vazio (o spread do JS não traz nada)
        let dados = match dados {
            Value::Object(m) => m,
            _ => Map::new(),
        };
        let id = match dados.get("id") {
            None | Some(Value::Null) => ids::novo_em(colecao, agora_t.timestamp_millis()),
            Some(v) => texto_js(v),
        };
        checar_id(&id)?;
        let fuso = self.relogio.fuso;
        self.transacao(|tx| {
            let atual = ler_registro(tx, colecao, &id)?;
            let atual_em = atual.as_ref().and_then(atualizado_em);
            // atual && versao !== undefined && atual.atualizadoEm !== versao
            if let Some(doc) = &atual {
                let difere = match versao {
                    VersaoLida::Nenhuma => false,
                    VersaoLida::Texto(v) => atual_em.as_deref() != Some(v),
                    VersaoLida::NaoTexto => true,
                };
                if difere {
                    return Err(ErroBanco::Conflito(doc.clone()));
                }
            }
            // Gravações no mesmo milissegundo repetiriam um atualizadoEm já usado, e quem leu a versão antiga
            // passaria pela conferência de uma gravação posterior sem conflito. O novo é sempre depois do
            // atual: max(agora, atual + 1 ms), comparando instantes.
            let anterior = atual_em
                .as_deref()
                .and_then(|t| DateTime::parse_from_rfc3339(t).ok())
                .map(|t| t.with_timezone(&Utc) + Duration::milliseconds(1));
            let agora = match anterior {
                Some(minimo) if minimo > agora_t => iso(minimo),
                _ => agora.clone(),
            };
            let presente = |m: Option<&Map<String, Value>>| {
                m.and_then(|m| m.get("criadoEm"))
                    .filter(|v| !v.is_null())
                    .cloned()
            };
            let criado_em = presente(atual.as_ref().and_then(Value::as_object))
                .or_else(|| presente(Some(&dados)))
                .unwrap_or_else(|| Value::String(agora.clone()));
            // { ...atual, ...dados, id, criadoEm, atualizadoEm }: chave que já existe fica no lugar
            let mut registro = atual
                .as_ref()
                .and_then(Value::as_object)
                .cloned()
                .unwrap_or_default();
            for (k, v) in dados {
                registro.insert(k, v);
            }
            registro.insert("id".into(), Value::String(id.clone()));
            registro.insert("criadoEm".into(), criado_em);
            registro.insert("atualizadoEm".into(), Value::String(agora.clone()));
            // null apaga o campo: é como o cliente tira um campo do registro
            registro.retain(|_, v| !v.is_null());
            let registro = Value::Object(registro);
            let texto = crate::json_js::texto(&registro);
            match &atual {
                Some(doc) => {
                    guardar_versao(tx, colecao, &id, doc, agora_t, fuso)?;
                    let mudou = tx.execute(
                        "UPDATE registros SET doc = ?1, atualizado_em = ?2 \
                         WHERE colecao = ?3 AND id = ?4 AND atualizado_em IS ?5",
                        params![texto, agora, colecao, id, atual_em],
                    )?;
                    if mudou == 0 {
                        return Err(conflito_com_atual(tx, colecao, &id));
                    }
                }
                None => {
                    let inseriu = tx.execute(
                        "INSERT INTO registros (colecao, id, doc, atualizado_em) VALUES (?1, ?2, ?3, ?4) \
                         ON CONFLICT (colecao, id) DO NOTHING",
                        params![colecao, id, texto, agora],
                    )?;
                    if inseriu == 0 {
                        return Err(conflito_com_atual(tx, colecao, &id));
                    }
                }
            }
            subir_versao(tx, colecao, agora_t.timestamp_millis())?;
            Ok(registro)
        })
    }

    /// Move o registro para a lixeira como `<id>.<ISO com hífens>.json`; id que não existe não faz nada.
    pub fn remover(&self, colecao: &str, id: &str) -> Result<(), ErroBanco> {
        checar_colecao(colecao)?;
        checar_id(id)?;
        let agora_t = self.relogio.agora();
        let agora = iso(agora_t);
        // com a data no nome, excluir o mesmo id duas vezes não apaga a cópia anterior da lixeira
        let arquivo = format!("{id}.{}.json", agora.replace([':', '.'], "-")); // texto
        self.transacao(|tx| {
            let texto: Option<String> = tx
                .query_row(
                    "SELECT doc FROM registros WHERE colecao = ?1 AND id = ?2",
                    params![colecao, id],
                    |l| l.get(0),
                )
                .optional()?;
            if let Some(texto) = texto {
                tx.execute(
                    "INSERT OR REPLACE INTO lixeira (colecao, arquivo, id, doc, removido_em) VALUES (?1, ?2, ?3, ?4, ?5)",
                    params![colecao, arquivo, id, texto, agora],
                )?;
                tx.execute(
                    "DELETE FROM registros WHERE colecao = ?1 AND id = ?2",
                    params![colecao, id],
                )?;
                subir_versao(tx, colecao, agora_t.timestamp_millis())?;
            }
            Ok(())
        })
    }

    /// O que está na lixeira, do excluído mais recente para o mais antigo: `[{ id, excluidoEm, registro, arquivo }]`.
    pub fn lixeira(&self, colecao: &str) -> Result<Vec<Value>, ErroBanco> {
        checar_colecao(colecao)?;
        let con = self.conexao();
        let mut consulta = con.prepare(
            "SELECT id, removido_em, doc, arquivo FROM lixeira WHERE colecao = ?1 \
             ORDER BY removido_em DESC, arquivo",
        )?;
        let linhas = consulta
            .query_map(params![colecao], |l| {
                Ok((
                    l.get::<_, String>(0)?,
                    l.get::<_, String>(1)?,
                    l.get::<_, String>(2)?,
                    l.get::<_, String>(3)?,
                ))
            })?
            .collect::<Result<Vec<_>, _>>()?;
        linhas
            .into_iter()
            .map(|(id, excluido_em, doc, arquivo)| {
                Ok(json!({
                    "id": id,
                    "excluidoEm": excluido_em,
                    "registro": ler_doc(&doc)?,
                    "arquivo": arquivo,
                }))
            })
            .collect()
    }

    /// Volta da lixeira a cópia mais nova do registro (o "Desfazer" da exclusão). `None` se não houver
    /// cópia ou se o id já existir de novo (a rota responde 404 com `NADA_NA_LIXEIRA`).
    pub fn restaurar(&self, colecao: &str, id: &str) -> Result<Option<Value>, ErroBanco> {
        checar_colecao(colecao)?;
        checar_id(id)?;
        let agora_ms = self.relogio.agora().timestamp_millis();
        self.transacao(|tx| {
            if ler_registro(tx, colecao, id)?.is_some() {
                return Ok(None);
            }
            // a cópia de nome maior, como o sort().at(-1) dos nomes de arquivo no Node
            let ultima: Option<(String, String)> = tx
                .query_row(
                    "SELECT arquivo, doc FROM lixeira WHERE colecao = ?1 AND id = ?2 \
                     ORDER BY arquivo DESC LIMIT 1",
                    params![colecao, id],
                    |l| Ok((l.get(0)?, l.get(1)?)),
                )
                .optional()?;
            let Some((arquivo, texto)) = ultima else {
                return Ok(None);
            };
            let doc = ler_doc(&texto)?;
            tx.execute(
                "DELETE FROM lixeira WHERE colecao = ?1 AND arquivo = ?2",
                params![colecao, arquivo],
            )?;
            tx.execute(
                "INSERT INTO registros (colecao, id, doc, atualizado_em) VALUES (?1, ?2, ?3, ?4)",
                params![colecao, id, texto, atualizado_em(&doc)],
            )?;
            subir_versao(tx, colecao, agora_ms)?;
            Ok(Some(doc))
        })
    }

    /// O contador de cada coleção de [`COLECOES`], na ordem dela; 0 na que nunca foi gravada.
    pub fn versoes_colecoes(&self) -> Result<Map<String, Value>, ErroBanco> {
        let con = self.conexao();
        let mut consulta = con.prepare("SELECT colecao, versao FROM versoes_colecao")?;
        let lidas = consulta
            .query_map([], |l| Ok((l.get::<_, String>(0)?, l.get::<_, i64>(1)?)))?
            .collect::<Result<std::collections::HashMap<_, _>, _>>()?;
        Ok(COLECOES
            .iter()
            .map(|c| (String::from(*c), json!(lidas.get(*c).copied().unwrap_or(0))))
            .collect())
    }

    /// Versões anteriores, da mais nova para a mais antiga, sem os registros (`versoesDe`).
    pub fn versoes(&self, colecao: &str, id: &str) -> Result<Vec<Versao>, ErroBanco> {
        checar_colecao(colecao)?;
        checar_id(id)?;
        let con = self.conexao();
        let mut consulta = con.prepare(
            "SELECT versao, tamanho FROM versoes WHERE colecao = ?1 AND id = ?2 ORDER BY versao DESC",
        )?;
        let lista = consulta
            .query_map(params![colecao, id], |l| {
                Ok(Versao {
                    versao: l.get(0)?,
                    tamanho: l.get::<_, i64>(1)?.max(0) as u64,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(lista)
    }

    /// Uma versão anterior (`versaoDe`); `None` se a cópia não existe mais (a rota responde 404 com
    /// `VERSAO_NAO_ENCONTRADA`).
    pub fn versao(
        &self,
        colecao: &str,
        id: &str,
        versao: &str,
    ) -> Result<Option<Value>, ErroBanco> {
        checar_colecao(colecao)?;
        checar_id(id)?;
        checar_versao(versao)?;
        let con = self.conexao();
        let texto: Option<String> = con
            .query_row(
                "SELECT doc FROM versoes WHERE colecao = ?1 AND id = ?2 AND versao = ?3",
                params![colecao, id, versao],
                |l| l.get(0),
            )
            .optional()?;
        texto.as_deref().map(ler_doc).transpose()
    }
}

#[cfg(test)]
mod testes {
    use super::*;
    use crate::banco::{iso, Banco, ErroBanco, Fuso, Relogio};
    use chrono::{DateTime, Duration, FixedOffset, TimeZone, Utc};
    use serde_json::json;
    use std::sync::atomic::{AtomicI64, Ordering};
    use std::sync::{Arc, Barrier};

    /// Relógio parado que o teste move; `passo` ms somados a cada leitura (0 = parado).
    struct Tempo {
        ms: Arc<AtomicI64>,
    }

    impl Tempo {
        fn agora(&self) -> DateTime<Utc> {
            Utc.timestamp_millis_opt(self.ms.load(Ordering::SeqCst))
                .unwrap()
        }
        fn ir(&self, t: DateTime<Utc>) {
            self.ms.store(t.timestamp_millis(), Ordering::SeqCst);
        }
        fn avancar(&self, ms: i64) {
            self.ms.fetch_add(ms, Ordering::SeqCst);
        }
    }

    fn menos3() -> FixedOffset {
        FixedOffset::west_opt(3 * 3600).unwrap()
    }

    fn abrir(inicio: DateTime<Utc>, passo: i64) -> (Banco, Tempo, tempfile::TempDir) {
        let pasta = tempfile::tempdir().unwrap();
        let ms = Arc::new(AtomicI64::new(inicio.timestamp_millis()));
        let leitor = ms.clone();
        let relogio = Relogio::novo(
            move || {
                Utc.timestamp_millis_opt(leitor.fetch_add(passo, Ordering::SeqCst))
                    .unwrap()
            },
            Fuso::Fixo(menos3()),
        );
        let banco =
            Banco::abrir_com(&pasta.path().join("sub").join("central.db"), relogio).unwrap();
        (banco, Tempo { ms }, pasta)
    }

    fn t0() -> DateTime<Utc> {
        Utc.with_ymd_and_hms(2026, 12, 10, 12, 0, 0).unwrap()
    }

    fn validacao(r: Result<impl std::fmt::Debug, ErroBanco>) -> String {
        match r {
            Err(ErroBanco::Validacao(m)) => m,
            outro => panic!("esperava Validacao, veio {outro:?}"),
        }
    }

    #[test]
    fn salvar_cria_com_id_do_prefixo() {
        let (banco, tempo, _p) = abrir(t0(), 0);
        let r = banco
            .salvar("projetos", json!({ "nome": "Projeto Exemplo" }), None)
            .unwrap();
        let id = r["id"].as_str().unwrap();
        assert!(id.starts_with("p_") && id_valido(id), "{id}");
        assert_eq!(r["criadoEm"], json!("2026-12-10T12:00:00.000Z"));
        assert_eq!(r["atualizadoEm"], json!(iso(tempo.agora())));
        // ordem dos campos como o { ...atual, ...dados, id, criadoEm, atualizadoEm } do Node
        let chaves: Vec<&String> = r.as_object().unwrap().keys().collect();
        assert_eq!(chaves, ["nome", "id", "criadoEm", "atualizadoEm"]);
        assert_eq!(banco.obter("projetos", id).unwrap(), Some(r.clone()));
        let fel = banco.salvar("gestaofel", json!({}), None).unwrap();
        assert!(fel["id"].as_str().unwrap().starts_with("fel_"));
        // id escolhido pelo cliente é respeitado; criadoEm do cliente vale na criação
        let n = banco
            .salvar(
                "notas",
                json!({ "id": "n_fixo1", "criadoEm": "2026-01-01T00:00:00.000Z" }),
                None,
            )
            .unwrap();
        assert_eq!(n["id"], json!("n_fixo1"));
        assert_eq!(n["criadoEm"], json!("2026-01-01T00:00:00.000Z"));
        let lista = banco.listar("projetos").unwrap();
        assert_eq!(lista.registros, vec![r]);
        assert!(lista.conflitos.is_empty());
        assert_eq!(
            lista
                .para_json()
                .as_object()
                .unwrap()
                .keys()
                .collect::<Vec<_>>(),
            ["registros", "conflitos"]
        );
    }

    #[test]
    fn gravar_no_mesmo_milissegundo_sempre_avanca_o_atualizado_em() {
        // relógio parado: cada gravação tem de sair depois da anterior, senão quem leu uma versão antiga
        // passa pela conferência de uma gravação posterior sem conflito
        let (banco, _tempo, _p) = abrir(t0(), 0);
        let r = banco
            .salvar("notas", json!({ "titulo": "a" }), None)
            .unwrap();
        let v0 = r["atualizadoEm"].as_str().unwrap().to_string();
        let mut versoes = vec![v0.clone()];
        let mut v = v0.clone();
        for titulo in ["b", "c", "d"] {
            let d = json!({ "id": r["id"], "titulo": titulo });
            let novo = banco.salvar("notas", d, Some(&v)).unwrap();
            v = novo["atualizadoEm"].as_str().unwrap().to_string();
            versoes.push(v.clone());
        }
        let instantes: Vec<DateTime<Utc>> = versoes
            .iter()
            .map(|x| DateTime::parse_from_rfc3339(x).unwrap().with_timezone(&Utc))
            .collect();
        assert!(
            instantes.windows(2).all(|w| w[0] < w[1]),
            "atualizadoEm tem de crescer: {versoes:?}"
        );
        let d = json!({ "id": r["id"], "titulo": "perdida" });
        assert!(matches!(
            banco.salvar("notas", d, Some(&v0)),
            Err(ErroBanco::Conflito(_))
        ));
    }

    #[test]
    fn versao_que_nao_e_texto_sempre_conflita_com_registro_existente() {
        let (banco, _tempo, _p) = abrir(t0(), 0);
        let r = banco
            .salvar("notas", json!({ "titulo": "a" }), None)
            .unwrap();
        let d = json!({ "id": r["id"], "titulo": "b" });
        match banco.salvar_lida("notas", d, VersaoLida::NaoTexto) {
            Err(ErroBanco::Conflito(atual)) => assert_eq!(atual, r),
            outro => panic!("esperava conflito, veio {outro:?}"),
        }
        // registro que não existe é criado
        let novo = banco
            .salvar_lida(
                "notas",
                json!({ "id": "n_novo", "titulo": "c" }),
                VersaoLida::NaoTexto,
            )
            .unwrap();
        assert_eq!(novo["titulo"], json!("c"));
    }

    #[test]
    fn salvar_com_versao_velha_da_conflito_com_atual() {
        let (banco, tempo, _p) = abrir(t0(), 0);
        let r = banco
            .salvar("projetos", json!({ "nome": "A" }), None)
            .unwrap();
        let v1 = r["atualizadoEm"].as_str().unwrap().to_string();
        tempo.avancar(5);
        let mut outro = r.clone();
        outro["nome"] = json!("do outro PC");
        let r2 = banco.salvar("projetos", outro, Some(&v1)).unwrap();
        assert_eq!(r2["criadoEm"], r["criadoEm"]);
        assert_ne!(r2["atualizadoEm"], r["atualizadoEm"]);
        tempo.avancar(5);
        let mut meu = r.clone();
        meu["nome"] = json!("meu");
        match banco.salvar("projetos", meu, Some(&v1)) {
            Err(e @ ErroBanco::Conflito(_)) => {
                assert_eq!(
                    e.to_string(),
                    "O registro foi alterado em outro lugar (outro PC ou outra aba)."
                );
                let ErroBanco::Conflito(atual) = e else {
                    unreachable!()
                };
                assert_eq!(atual, r2);
            }
            outro => panic!("esperava conflito, veio {outro:?}"),
        }
        assert_eq!(
            banco
                .obter("projetos", r["id"].as_str().unwrap())
                .unwrap()
                .unwrap()["nome"],
            json!("do outro PC")
        );
        // sem versão não há conferência: passa por cima (o "forcar")
        let mut forca = r.clone();
        forca["nome"] = json!("forcado");
        assert_eq!(
            banco.salvar("projetos", forca, None).unwrap()["nome"],
            json!("forcado")
        );
    }

    #[test]
    fn dois_salvar_concorrentes_um_vence_um_conflita() {
        // relógio que anda 1 ms por leitura: o vencedor ganha um atualizadoEm novo
        let (banco, _tempo, _p) = abrir(t0(), 1);
        let r = banco
            .salvar("tarefas", json!({ "titulo": "inicial" }), None)
            .unwrap();
        let versao = r["atualizadoEm"].as_str().unwrap().to_string();
        let largada = Arc::new(Barrier::new(2));
        let fios: Vec<_> = ["thread A", "thread B"]
            .into_iter()
            .map(|nome| {
                let banco = banco.clone();
                let largada = largada.clone();
                let mut dados = r.clone();
                dados["titulo"] = json!(nome);
                let versao = versao.clone();
                std::thread::spawn(move || {
                    largada.wait();
                    banco.salvar("tarefas", dados, Some(&versao))
                })
            })
            .collect();
        let resultados: Vec<_> = fios.into_iter().map(|f| f.join().unwrap()).collect();
        let oks: Vec<&Value> = resultados.iter().filter_map(|r| r.as_ref().ok()).collect();
        let conflitos: Vec<&Value> = resultados
            .iter()
            .filter_map(|r| match r {
                Err(ErroBanco::Conflito(a)) => Some(a),
                _ => None,
            })
            .collect();
        assert_eq!(oks.len(), 1, "{resultados:?}");
        assert_eq!(conflitos.len(), 1, "{resultados:?}");
        assert_eq!(
            conflitos[0], oks[0],
            "o conflito leva o registro de quem venceu"
        );
        assert_eq!(
            banco
                .obter("tarefas", r["id"].as_str().unwrap())
                .unwrap()
                .as_ref(),
            Some(oks[0])
        );
    }

    #[test]
    fn salvar_guarda_versao_anterior_e_poda_em_20() {
        let (banco, tempo, _p) = abrir(t0(), 0);
        let mut r = banco
            .salvar("projetos", json!({ "nome": "v0" }), None)
            .unwrap();
        let id = r["id"].as_str().unwrap().to_string();
        assert!(banco.versoes("projetos", &id).unwrap().is_empty());
        let mut estados = vec![r.clone()];
        for i in 1..=25 {
            tempo.avancar(1000);
            let mut d = r.clone();
            d["nome"] = json!(format!("v{i}"));
            let v = r["atualizadoEm"].as_str().unwrap().to_string();
            r = banco.salvar("projetos", d, Some(&v)).unwrap();
            estados.push(r.clone());
        }
        let vs = banco.versoes("projetos", &id).unwrap();
        assert_eq!(vs.len(), VERSOES_GUARDADAS);
        // da mais nova (estado 24) para a mais antiga guardada (estado 5)
        for (k, v) in vs.iter().enumerate() {
            let estado = &estados[24 - k];
            let nome = estado["atualizadoEm"]
                .as_str()
                .unwrap()
                .replace([':', '.'], "-");
            assert_eq!(v.versao, nome);
            assert_eq!(
                v.tamanho,
                // o arquivo do Node: JSON.stringify(registro, null, 2) + "\n"
                crate::json_js::recuado(estado, b"  ").len() as u64 + 1
            );
            assert_eq!(
                banco.versao("projetos", &id, &v.versao).unwrap().as_ref(),
                Some(estado)
            );
        }
        assert_eq!(
            vs[0].para_json(),
            json!({ "versao": vs[0].versao, "tamanho": vs[0].tamanho })
        );
        assert_eq!(
            banco
                .versao("projetos", &id, "2026-01-01T00-00-00-000Z")
                .unwrap(),
            None
        );
        assert_eq!(
            validacao(banco.versao("projetos", &id, "a.b")),
            "Versão inválida: a.b"
        );
        assert_eq!(
            validacao(banco.versao("projetos", &id, "../../projetos/x")),
            "Versão inválida: ../../projetos/x"
        );
    }

    #[test]
    fn null_apaga_o_campo_e_criado_em_fica() {
        let (banco, tempo, _p) = abrir(t0(), 0);
        let r = banco
            .salvar(
                "projetos",
                json!({ "nome": "A", "area": "Geral", "budget": 10 }),
                None,
            )
            .unwrap();
        tempo.avancar(10);
        let mut d = r.clone();
        d["area"] = Value::Null;
        d["criadoEm"] = json!("2000-01-01T00:00:00.000Z");
        let r2 = banco
            .salvar("projetos", d, r["atualizadoEm"].as_str())
            .unwrap();
        assert!(r2.get("area").is_none());
        assert_eq!(r2["budget"], json!(10));
        assert_eq!(r2["criadoEm"], r["criadoEm"]);
        let lido = banco
            .obter("projetos", r["id"].as_str().unwrap())
            .unwrap()
            .unwrap();
        assert!(lido.get("area").is_none());
    }

    #[test]
    fn remover_vai_para_lixeira_e_restaurar_volta() {
        let (banco, tempo, _p) = abrir(t0(), 0);
        let r = banco
            .salvar("notas", json!({ "titulo": "n" }), None)
            .unwrap();
        let id = r["id"].as_str().unwrap().to_string();
        tempo.avancar(1234);
        banco.remover("notas", &id).unwrap();
        assert_eq!(banco.obter("notas", &id).unwrap(), None);
        assert!(banco.listar("notas").unwrap().registros.is_empty());
        let lixo = banco.lixeira("notas").unwrap();
        assert_eq!(
            lixo,
            vec![json!({
                "id": id,
                "excluidoEm": "2026-12-10T12:00:01.234Z",
                "registro": r,
                "arquivo": format!("{id}.2026-12-10T12-00-01-234Z.json"),
            })]
        );
        assert_eq!(
            lixo[0].as_object().unwrap().keys().collect::<Vec<_>>(),
            ["id", "excluidoEm", "registro", "arquivo"]
        );
        // remover o que não existe não dá erro e não cria nada
        banco.remover("notas", "n_naoexiste").unwrap();
        assert_eq!(banco.lixeira("notas").unwrap().len(), 1);
        assert_eq!(banco.restaurar("notas", &id).unwrap(), Some(r.clone()));
        assert_eq!(banco.obter("notas", &id).unwrap(), Some(r.clone()));
        assert!(banco.lixeira("notas").unwrap().is_empty());
        // já está de volta: nada a restaurar
        assert_eq!(banco.restaurar("notas", &id).unwrap(), None);
    }

    #[test]
    fn restaurar_volta_a_copia_mais_nova_e_lixeira_vem_da_mais_recente() {
        let (banco, tempo, _p) = abrir(t0(), 0);
        let a = banco
            .salvar("tarefas", json!({ "titulo": "velha" }), None)
            .unwrap();
        let ida = a["id"].as_str().unwrap().to_string();
        tempo.avancar(1);
        let b = banco
            .salvar("tarefas", json!({ "titulo": "nova" }), None)
            .unwrap();
        banco.remover("tarefas", &ida).unwrap();
        tempo.avancar(5);
        banco.remover("tarefas", b["id"].as_str().unwrap()).unwrap();
        let lista = banco.lixeira("tarefas").unwrap();
        let titulos: Vec<&Value> = lista.iter().map(|x| &x["registro"]["titulo"]).collect();
        assert_eq!(titulos, [&json!("nova"), &json!("velha")]);
        // o mesmo id excluído duas vezes: volta a cópia mais nova
        banco.restaurar("tarefas", &ida).unwrap();
        tempo.avancar(10);
        let mut d = a.clone();
        d["titulo"] = json!("velha editada");
        banco.salvar("tarefas", d, None).unwrap();
        tempo.avancar(10);
        banco.remover("tarefas", &ida).unwrap();
        tempo.avancar(10);
        // uma cópia mais antiga do mesmo id, como o importar traz
        banco
            .importar(|imp| {
                imp.lixeira(
                    "tarefas",
                    &format!("{ida}.2026-01-01T00-00-00-000Z.json"),
                    &ida,
                    &json!({ "id": ida, "titulo": "antiquissima" }),
                    "2026-01-01T00:00:00.000Z",
                )
            })
            .unwrap();
        assert_eq!(
            banco.restaurar("tarefas", &ida).unwrap().unwrap()["titulo"],
            json!("velha editada")
        );
    }

    #[test]
    fn restaurar_de_nome_desconhecido_na_lixeira_nao_acha_nada() {
        let (banco, _tempo, _p) = abrir(t0(), 0);
        // o Node devolve null e a rota responde 404 com esta mensagem
        assert_eq!(banco.restaurar("notas", "n_naoexiste").unwrap(), None);
        assert_eq!(NADA_NA_LIXEIRA, "Nada na lixeira para restaurar");
        assert_eq!(
            validacao(banco.restaurar("inexistente", "n_a")),
            "Coleção desconhecida: inexistente"
        );
        assert_eq!(
            validacao(banco.restaurar("notas", "../n")),
            "Id inválido: ../n"
        );
    }

    #[test]
    fn id_invalido_e_colecao_desconhecida_dao_validacao() {
        let (banco, _tempo, _p) = abrir(t0(), 0);
        assert_eq!(
            validacao(banco.salvar("inexistente", json!({}), None)),
            "Coleção desconhecida: inexistente"
        );
        assert_eq!(
            validacao(banco.listar("../etc")),
            "Coleção desconhecida: ../etc"
        );
        assert_eq!(
            validacao(banco.lixeira("inexistente")),
            "Coleção desconhecida: inexistente"
        );
        assert_eq!(
            validacao(banco.salvar("projetos", json!({ "id": "../x" }), None)),
            "Id inválido: ../x"
        );
        assert_eq!(
            validacao(banco.obter("projetos", "../../x")),
            "Id inválido: ../../x"
        );
        assert_eq!(
            validacao(banco.obter("projetos", "P_maiusculo")),
            "Id inválido: P_maiusculo"
        );
        assert_eq!(
            validacao(banco.remover("projetos", "p_a_b")),
            "Id inválido: p_a_b"
        );
        assert_eq!(
            validacao(banco.versoes("projetos", "p_")),
            "Id inválido: p_"
        );
        assert!(id_valido("fel_f94") && id_valido("p_exemplo1"));
        assert!(!id_valido("_a") && !id_valido("p-a") && !id_valido(""));
    }

    #[test]
    fn gestaofel_guarda_uma_copia_por_marco_das_11_e_16_por_2_meses() {
        // horário local -03:00; 09:00 local = 12:00Z
        let local = |d: (i32, u32, u32), h: u32, m: u32| {
            menos3()
                .with_ymd_and_hms(d.0, d.1, d.2, h, m, 0)
                .unwrap()
                .with_timezone(&Utc)
        };
        let dia = (2026, 12, 10);
        let (banco, tempo, _p) = abrir(local(dia, 8, 0), 0);
        let mut r = banco
            .salvar("gestaofel", json!({ "id": "fel_f1", "etapa": 0 }), None)
            .unwrap();
        let mut salvar = |quando: DateTime<Utc>, etapa: i64| {
            tempo.ir(quando);
            let mut d = r.clone();
            d["etapa"] = json!(etapa);
            r = banco
                .salvar("gestaofel", d, r["atualizadoEm"].as_str())
                .unwrap();
        };
        let contar = |b: &Banco| b.versoes("gestaofel", "fel_f1").unwrap().len();
        salvar(local(dia, 9, 0), 1); // nenhuma cópia ainda: guarda
        assert_eq!(contar(&banco), 1);
        salvar(local(dia, 10, 0), 2); // a cópia das 09h já é depois do marco de ontem 16h
        assert_eq!(contar(&banco), 1);
        salvar(local(dia, 11, 30), 3); // passou das 11h: guarda
        assert_eq!(contar(&banco), 2);
        salvar(local(dia, 12, 0), 4);
        assert_eq!(contar(&banco), 2);
        salvar(local(dia, 16, 5), 5); // passou das 16h: guarda
        assert_eq!(contar(&banco), 3);
        salvar(local((2026, 12, 11), 10, 59), 6); // antes das 11h do dia seguinte: o marco é ontem 16h
        assert_eq!(contar(&banco), 3);
        // 2 meses e 1 dia depois: guarda a nova e apaga as vencidas (todas as 3 de 10/12)
        salvar(local((2027, 2, 11), 12, 0), 7);
        let vs = banco.versoes("gestaofel", "fel_f1").unwrap();
        assert_eq!(vs.len(), 1);
        assert_eq!(
            banco
                .versao("gestaofel", "fel_f1", &vs[0].versao)
                .unwrap()
                .unwrap()["etapa"],
            json!(6)
        );
    }

    #[test]
    fn regra_por_horario_como_versoes_horario_mjs() {
        let fuso = Fuso::Fixo(menos3());
        let l = |y, mo, d, h, mi| {
            menos3()
                .with_ymd_and_hms(y, mo, d, h, mi, 0)
                .unwrap()
                .with_timezone(&Utc)
        };
        assert_eq!(
            ultimo_marco(l(2026, 12, 10, 10, 0), fuso),
            l(2026, 12, 9, 16, 0)
        );
        assert_eq!(
            ultimo_marco(l(2026, 12, 10, 11, 0), fuso),
            l(2026, 12, 10, 11, 0)
        );
        assert_eq!(
            ultimo_marco(l(2026, 12, 10, 23, 0), fuso),
            l(2026, 12, 10, 16, 0)
        );
        assert_eq!(
            ultimo_marco(l(2027, 1, 1, 0, 30), fuso),
            l(2026, 12, 31, 16, 0)
        );
        assert!(deve_guardar_copia(None, l(2026, 12, 10, 10, 0), fuso));
        assert!(!deve_guardar_copia(
            Some(l(2026, 12, 9, 16, 0)),
            l(2026, 12, 10, 10, 0),
            fuso
        ));
        assert!(deve_guardar_copia(
            Some(l(2026, 12, 9, 15, 59)),
            l(2026, 12, 10, 10, 0),
            fuso
        ));
        // setMonth(-2) do JS: 30/04 menos 2 meses = "30/02" = 02/03 (2026 não é bissexto)
        assert!(copia_vencida(
            l(2026, 3, 1, 23, 59),
            l(2026, 4, 30, 12, 0),
            fuso
        ));
        assert!(!copia_vencida(
            l(2026, 3, 2, 12, 0),
            l(2026, 4, 30, 12, 0),
            fuso
        ));
        assert!(copia_vencida(
            l(2026, 10, 10, 11, 59),
            l(2026, 12, 10, 12, 0),
            fuso
        ));
        assert!(!copia_vencida(
            l(2026, 10, 10, 12, 0) + Duration::milliseconds(1),
            l(2026, 12, 10, 12, 0),
            fuso
        ));
    }

    #[test]
    fn importar_grava_registro_versao_lixeira_e_usuario() {
        let (banco, _tempo, _p) = abrir(t0(), 0);
        let doc = json!({ "id": "p_exemplo1", "nome": "Projeto Exemplo A", "atualizadoEm": "2026-11-01T10:00:00.000Z" });
        banco
            .importar(|imp| {
                imp.registro("projetos", "p_exemplo1", &doc)?;
                imp.versao(
                    "projetos",
                    "p_exemplo1",
                    "2026-10-01T10-00-00-000Z",
                    &doc,
                    tamanho_de(&doc),
                    "2026-11-01T10:00:00.000Z",
                )?;
                imp.usuario("usuario1", &json!({ "nome": "Pessoa Teste" }))
            })
            .unwrap();
        assert_eq!(
            banco.obter("projetos", "p_exemplo1").unwrap(),
            Some(doc.clone())
        );
        // a versão importada vale para o conflito
        let r = banco
            .salvar("projetos", doc.clone(), Some("2026-11-01T10:00:00.000Z"))
            .unwrap();
        assert_eq!(r["nome"], json!("Projeto Exemplo A"));
        assert_eq!(banco.versoes("projetos", "p_exemplo1").unwrap().len(), 2);
        assert!(banco
            .importar(|imp| imp.registro("inexistente", "p_a", &doc))
            .is_err());
    }

    #[test]
    fn versoes_sobe_a_cada_gravacao_remocao_e_restauracao() {
        let (banco, _tempo, _p) = abrir(t0(), 1);
        let v = |b: &Banco| b.versoes_colecoes().unwrap();
        let n = |b: &Banco, c: &str| v(b)[c].as_i64().unwrap();
        let inicio = v(&banco);
        // todas as coleções, 0 sem gravação
        assert_eq!(
            inicio.keys().map(String::as_str).collect::<Vec<_>>(),
            COLECOES.to_vec()
        );
        assert!(inicio.values().all(|x| *x == json!(0)), "{inicio:?}");
        let r = banco
            .salvar("notas", json!({ "titulo": "a" }), None)
            .unwrap();
        let id = r["id"].as_str().unwrap().to_string();
        let n1 = n(&banco, "notas");
        assert!(n1 >= t0().timestamp_millis(), "{n1}");
        let r = banco
            .salvar(
                "notas",
                json!({ "id": id, "titulo": "b" }),
                r["atualizadoEm"].as_str(),
            )
            .unwrap();
        let n2 = n(&banco, "notas");
        assert!(n2 > n1, "{n2} <= {n1}");
        // conflito não grava e não sobe
        assert!(banco
            .salvar("notas", json!({ "id": id, "titulo": "c" }), Some("velha"))
            .is_err());
        assert_eq!(n(&banco, "notas"), n2);
        banco.remover("notas", &id).unwrap();
        let n3 = n(&banco, "notas");
        assert!(n3 > n2, "{n3} <= {n2}");
        // remover o que não existe não muda nada
        banco.remover("notas", &id).unwrap();
        assert_eq!(n(&banco, "notas"), n3);
        assert!(banco.restaurar("notas", &id).unwrap().is_some());
        let n4 = n(&banco, "notas");
        assert!(n4 > n3, "{n4} <= {n3}");
        // restaurar sem cópia não sobe
        assert!(banco.restaurar("notas", "n_nada1").unwrap().is_none());
        assert_eq!(n(&banco, "notas"), n4);
        // as outras coleções ficam onde estavam; o importar também conta
        let depois = v(&banco);
        assert!(depois
            .iter()
            .filter(|(k, _)| *k != "notas")
            .all(|(_, x)| *x == json!(0)));
        banco
            .importar(|imp| imp.registro("projetos", "p_imp1", &r))
            .unwrap();
        assert!(n(&banco, "projetos") >= t0().timestamp_millis());
    }

    /// Pendência I2 da onda final: banco restaurado de uma cópia, ou movido de lado e reimportado, não pode fazer
    /// o contador voltar (a tela só compara com `!==`: um número antigo que se repete esconde uma mudança). A
    /// semente é a hora em ms, na escala do `Date.now()` do Node; com o relógio parado, ainda sobe de 1 em 1.
    #[test]
    fn versoes_nao_voltam_com_banco_novo_ou_restaurado() {
        let n = |b: &Banco, c: &str| b.versoes_colecoes().unwrap()[c].as_i64().unwrap();
        let (velho, tempo, _p) = abrir(t0(), 0);
        let mut id = String::new();
        for i in 0..5 {
            let r = velho
                .salvar("notas", json!({ "titulo": format!("n{i}") }), None)
                .unwrap();
            id = r["id"].as_str().unwrap().to_string();
        }
        let antes = n(&velho, "notas");
        assert!(antes >= t0().timestamp_millis(), "{antes}");
        // relógio parado: sobe de 1 em 1 mesmo assim
        velho.remover("notas", &id).unwrap();
        assert_eq!(n(&velho, "notas"), antes + 1);
        tempo.avancar(10);
        // o banco novo (cópia restaurada ou reimportação) um segundo depois: nem o importar nem a primeira
        // gravação ficam abaixo do que a tela já viu
        let (novo, _t, _p2) = abrir(t0() + chrono::Duration::seconds(1), 0);
        novo.importar(|imp| imp.registro("notas", "n_imp1", &json!({ "id": "n_imp1" })))
            .unwrap();
        let importado = n(&novo, "notas");
        assert!(importado > antes + 1, "{importado} <= {antes}");
        novo.salvar("notas", json!({ "titulo": "x" }), None)
            .unwrap();
        assert!(n(&novo, "notas") > importado);
        // a coleção nunca gravada continua 0
        assert_eq!(n(&novo, "projetos"), 0);
    }
}
