//! Snapshots das integrações em `CENTRAL_DADOS/integracoes/<fonte>/` (a parte de snapshots de server/armazem.mjs:
//! `snapshot`, `historico`, `gravarSnapshot`, `gravarFalha`, `limparFalha`, `podarSnapshots`, `snapshotsParaPodar`,
//! `status` e `gravarRotinaPorFonte`).
//!
//! `<data>.json` (os com mais de 7 dias em `.json.gz`) e `ultimo.json` são o snapshot do dia e o mais novo;
//! `falha.json` é a última coleta que falhou, `conferido.json` a última coleta boa sem mudança, e `rotina.json` (na
//! raiz de integracoes/) os alertas por fonte. Os arquivos são os mesmos do Node, no formato do `gravarAtomico`.
//!
//! O Node guarda cópias em memória e responde da memória quando o disco (OneDrive) demora mais de 50 ms; aqui o
//! disco é lido a cada pedido, então `disco` do status é sempre `{ lentoUltimos5min: 0, ultimo: null }`.

pub mod rotas;

use std::collections::HashMap;
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};

use axum::http::StatusCode;
use chrono::{DateTime, Local, NaiveDate, NaiveDateTime, SecondsFormat, TimeZone, Utc};
use serde_json::{json, Map, Value};

use crate::arquivos::Arquivos;
use crate::corpo::mensagem_do_v8;
use crate::erro::Erro;
use crate::js;

/// As fontes, na ordem do `FONTES` do armazém (é a ordem do status e dos alertas da rotina).
pub const FONTES: [&str; 10] = [
    "sap",
    "zeev",
    "greendocs",
    "alocados",
    "engv10",
    "outlook",
    "rainbow",
    "demandas",
    "cronogramas",
    "arquivos",
];

/// Todo dia dos últimos 90 fica; antes disso, só o último de cada mês.
const DIAS_DIARIOS: i64 = 90;
/// Snapshots com mais de 7 dias ficam em `.json.gz`.
const DIAS_SEM_COMPACTAR: i64 = 7;
/// A lixeira de integrações perde o que tem mais de 1 ano.
const DIAS_LIXEIRA: i64 = 365;
/// Mesmo conteúdo gravado há menos de 1 h não é regravado.
const UMA_HORA_MS: u128 = 3_600_000;
/// Campos que mudam a cada coleta mesmo sem dado novo: ficam fora da comparação.
const VOLATEIS: [&str; 2] = ["coletadoEm", "tentativaEm"];
const ROTINA: &str = "integracoes/rotina.json";

fn recusa(mensagem: String) -> Erro {
    Erro::novo(StatusCode::BAD_REQUEST, mensagem)
}

fn interno(e: io::Error) -> Erro {
    Erro::novo(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()) // texto
}

/// `checarFonte`: só as de [`FONTES`] (o nome nunca chega ao caminho sem passar por aqui).
fn checar_fonte(fonte: &str) -> Result<(), Erro> {
    if FONTES.contains(&fonte) {
        Ok(())
    } else {
        Err(recusa(format!("Fonte desconhecida: {fonte}"))) // texto
    }
}

/// `/^\d{4}-\d{2}-\d{2}$/` (o `\d` do JS sem a flag u é só ASCII).
fn data_valida(d: &str) -> bool {
    let b = d.as_bytes();
    b.len() == 10
        && b.iter().enumerate().all(|(i, c)| {
            if i == 4 || i == 7 {
                *c == b'-'
            } else {
                c.is_ascii_digit()
            }
        })
}

/// O texto de um arquivo de snapshot (o `.json.gz` descompactado), como o `lerJson` do armazém: `None` se não
/// existe; JSON quebrado é o SyntaxError do `JSON.parse` (400 no `tratar`); o resto é 500.
fn ler_arquivo(arq: &Path) -> Result<Option<Value>, Erro> {
    let bruto = match std::fs::read(arq) {
        Ok(b) => b,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(interno(e)),
    };
    let bytes = if arq.extension().is_some_and(|x| x == "gz") {
        let mut saida = Vec::new();
        flate2::read::MultiGzDecoder::new(bruto.as_slice())
            .read_to_end(&mut saida)
            .map_err(interno)?;
        saida
    } else {
        bruto
    };
    let texto = String::from_utf8_lossy(&bytes);
    let texto = texto.strip_prefix('\u{feff}').unwrap_or(&texto);
    serde_json::from_str(texto).map(Some).map_err(|e| {
        recusa(mensagem_do_v8(texto).unwrap_or_else(|| e.to_string())) // texto
    })
}

/// Os nomes de uma pasta em ordem de bytes (o `readdir` do libuv); pasta que não abre é lista vazia.
fn nomes_em(dir: &Path, so_arquivos: bool) -> Vec<String> {
    let Ok(itens) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut nomes: Vec<String> = itens
        .flatten()
        .filter(|e| !so_arquivos || e.file_type().is_ok_and(|t| t.is_file()))
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .collect();
    nomes.sort();
    nomes
}

/// `nome.replace(/\.json(\.gz)?$/, "")` e só o que sobra como data, sem repetir, em ordem.
fn datas_de(nomes: &[String]) -> Vec<String> {
    let mut datas: Vec<String> = nomes
        .iter()
        .map(|n| {
            n.strip_suffix(".json.gz")
                .or_else(|| n.strip_suffix(".json"))
                .unwrap_or(n)
        })
        .filter(|d| data_valida(d))
        .map(String::from)
        .collect();
    datas.sort();
    datas.dedup();
    datas
}

/// `<data>.json`, `<data>.json.gz`, `ultimo.json`, `falha.json` e `conferido.json`: o resto (fora os `.tmp`) é
/// cópia de conflito do OneDrive (dois PCs coletaram juntos).
fn nome_de_snapshot(n: &str) -> bool {
    let data = n
        .strip_suffix(".json.gz")
        .or_else(|| n.strip_suffix(".json"));
    data.is_some_and(data_valida) || matches!(n, "ultimo.json" | "falha.json" | "conferido.json")
}

/// `/^(.+?)-[A-Za-z0-9_]+(?:-\d+)?\.json$/.exec(n)?.[1]`: o nome original de uma cópia de conflito da raiz de
/// integracoes/ (rotina-<PC>-N.json, greendocs-pastas-<PC>.json), o menor prefixo que fecha o padrão.
fn base_de_copia(n: &str) -> Option<&str> {
    let corpo = n.strip_suffix(".json")?;
    let palavra =
        |s: &str| !s.is_empty() && s.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_');
    for (i, _) in corpo.match_indices('-') {
        let prefixo = &corpo[..i];
        // o `.` do JS não pega quebra de linha: prefixo maior também não fecha
        if prefixo.contains(['\n', '\r', '\u{2028}', '\u{2029}']) {
            return None;
        }
        if prefixo.is_empty() {
            continue;
        }
        let resto = &corpo[i + 1..];
        let fecha = match resto.split_once('-') {
            None => palavra(resto),
            Some((p, n)) => palavra(p) && !n.is_empty() && n.bytes().all(|c| c.is_ascii_digit()),
        };
        if fecha {
            return Some(prefixo);
        }
    }
    None
}

/// `JSON.stringify(s, (k, v) => (VOLATEIS.has(k) ? undefined : v))`: sem a hora da coleta em nenhum nível.
fn assinatura(v: &Value) -> String {
    fn sem_volateis(v: &Value) -> Value {
        match v {
            Value::Object(m) => Value::Object(
                m.iter()
                    .filter(|(k, _)| !VOLATEIS.contains(&k.as_str()))
                    .map(|(k, v)| (k.clone(), sem_volateis(v)))
                    .collect(),
            ),
            Value::Array(a) => Value::Array(a.iter().map(sem_volateis).collect()),
            outro => outro.clone(),
        }
    }
    crate::json_js::texto(&sem_volateis(v))
}

/// Agora em ISO com milissegundos (`new Date().toISOString()`).
fn agora_iso() -> String {
    Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true)
}

/// `hojeLocal()`: a data de hoje no fuso deste servidor (aaaa-mm-dd).
fn hoje_local() -> String {
    Local::now().format("%Y-%m-%d").to_string() // texto
}

/// `new Date(Date.parse(hoje) - dias * 86400000).toISOString().slice(0, 10)`; `None` se `hoje` não é data.
fn menos_dias(hoje: &str, dias: i64) -> Option<String> {
    let d = NaiveDate::parse_from_str(hoje, "%Y-%m-%d").ok()?;
    let antes = d - chrono::Duration::days(dias);
    Some(antes.format("%Y-%m-%d").to_string()) // texto
}

/// `Date.parse` para os formatos que a coleta grava: ISO com fuso (Z ou ±hh:mm), só a data (meia-noite UTC) e
/// data e hora sem fuso (hora local). `None` é o NaN.
fn data_ms(s: &str) -> Option<i64> {
    if let Ok(t) = DateTime::parse_from_rfc3339(s) {
        return Some(t.timestamp_millis());
    }
    if data_valida(s) {
        let d = NaiveDate::parse_from_str(s, "%Y-%m-%d").ok()?;
        return Some(d.and_hms_opt(0, 0, 0)?.and_utc().timestamp_millis());
    }
    ["%Y-%m-%dT%H:%M:%S%.f", "%Y-%m-%dT%H:%M"]
        .iter()
        .find_map(|f| NaiveDateTime::parse_from_str(s, f).ok())
        .and_then(|n| Local.from_local_datetime(&n).earliest())
        .map(|t| t.timestamp_millis())
}

/// `Date.parse(v) || 0` de um valor qualquer (o JS converte para texto antes).
fn ms_ou_zero(v: Option<&Value>) -> i64 {
    match v {
        None => 0,
        Some(v) => data_ms(&js::texto(Some(v))).unwrap_or(0),
    }
}

/// `a > b` do JS: textos comparados como texto; o resto como número (NaN é falso).
fn maior(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::String(a), Value::String(b)) => a.encode_utf16().cmp(b.encode_utf16()).is_gt(),
        _ => js::numero(Some(a)) > js::numero(Some(b)),
    }
}

/// `obj.k = v` com `v` possivelmente undefined: a chave fica no lugar; undefined some no JSON.
fn definir(m: &mut Map<String, Value>, chave: &str, v: Option<&Value>) {
    match v {
        Some(v) => {
            m.insert(chave.into(), v.clone());
        }
        None => {
            m.shift_remove(chave);
        }
    }
}

/// A situação de uma fonte no status: a última coleta boa (gravação ou conferência, a mais nova) e a falha, se
/// veio depois dela.
fn situacao(s: Option<&Value>, falha: Option<&Value>, conferido: Option<&Value>) -> Value {
    let s = s.filter(|s| js::verdadeiro(Some(s)));
    let conf = conferido.and_then(|c| c.get("em"));
    let s_col = s.and_then(|s| s.get("coletadoEm"));
    let coletado = match (s, conf) {
        (Some(_), Some(c))
            if js::verdadeiro(Some(c))
                && (!js::verdadeiro(s_col) || s_col.is_some_and(|sc| maior(c, sc))) =>
        {
            Some(c)
        }
        _ => s_col,
    };
    let mut item = s.map(|s| {
        let mut m = Map::new();
        definir(&mut m, "data", s.get("data"));
        definir(&mut m, "coletadoEm", coletado);
        m.insert(
            "ok".into(),
            Value::Bool(s.get("ok") != Some(&Value::Bool(false))),
        );
        let erro = s.get("erro").filter(|e| !e.is_null()).cloned();
        m.insert("erro".into(), erro.unwrap_or(Value::Null));
        m.insert(
            "semDadoBom".into(),
            Value::Bool(js::verdadeiro(s.get("semDadoBom"))),
        );
        m
    });
    // a falha só vale se veio depois da última coleta boa (o outro PC pode ter coletado bem depois dela)
    let base = coletado
        .filter(|v| !v.is_null())
        .or_else(|| s.and_then(|s| s.get("data")).filter(|v| !v.is_null()));
    let boa = ms_ou_zero(base);
    if let Some(fa) = falha.filter(|f| js::verdadeiro(Some(f))) {
        if ms_ou_zero(fa.get("tentativaEm")) > boa {
            let mut m = item.unwrap_or_else(|| {
                let mut m = Map::new();
                m.insert("data".into(), Value::Null);
                m.insert("coletadoEm".into(), Value::Null);
                m.insert("semDadoBom".into(), Value::Bool(true));
                m
            });
            m.insert("ok".into(), Value::Bool(false));
            definir(&mut m, "erro", fa.get("erro"));
            definir(&mut m, "falhaEm", fa.get("tentativaEm"));
            definir(&mut m, "falhaPc", fa.get("pc"));
            item = Some(m);
        }
    }
    item.map(Value::Object).unwrap_or(Value::Null)
}

/// Datas (aaaa-mm-dd) que saem: mais de 90 dias e não são o último snapshot do mês delas
/// (`snapshotsParaPodar`). `hoje` que não é data não poda nada.
pub fn para_podar(datas: &[String], hoje: &str) -> Vec<String> {
    let Some(limite) = menos_dias(hoje, DIAS_DIARIOS) else {
        return Vec::new();
    };
    let mut ultimo_do_mes: HashMap<&str, &str> = HashMap::new();
    for d in datas.iter().filter(|d| **d < limite) {
        let mes = d.get(..7).unwrap_or(d);
        let atual = ultimo_do_mes.entry(mes).or_insert("");
        if *atual < d.as_str() {
            *atual = d.as_str();
        }
    }
    let fica: Vec<&str> = ultimo_do_mes.into_values().collect();
    datas
        .iter()
        .filter(|d| **d < limite && !fica.contains(&d.as_str()))
        .cloned()
        .collect()
}

/// Os snapshots, a falha e a rotina das integrações, dentro da pasta de dados.
#[derive(Debug, Clone)]
pub struct Snapshots {
    arquivos: Arquivos,
}

impl Snapshots {
    pub fn novo(dados: PathBuf) -> Self {
        Self::de(Arquivos::novo(dados))
    }

    pub fn de(arquivos: Arquivos) -> Self {
        Self { arquivos }
    }

    fn caminho(&self, rel: &str) -> Result<PathBuf, Erro> {
        self.arquivos.caminho(rel).map_err(interno)
    }

    /// O snapshot de uma data (`AAAA-MM-DD`, o `.json` e depois o `.json.gz`) ou o "ultimo"; `None` se não há.
    pub fn snapshot(&self, fonte: &str, data: &str) -> Result<Option<Value>, Erro> {
        checar_fonte(fonte)?;
        if data != "ultimo" && !data_valida(data) {
            return Err(recusa(format!("Data inválida: {data}"))); // texto
        }
        let base = self.caminho(&format!("integracoes/{fonte}/{data}.json"))?; // texto
        if data == "ultimo" {
            return ler_arquivo(&base);
        }
        // `(await lerJson(base)) ?? (await lerJson(base + ".gz"))`
        match ler_arquivo(&base)? {
            Some(v) if !v.is_null() => Ok(Some(v)),
            _ => ler_arquivo(&self.caminho(&format!("integracoes/{fonte}/{data}.json.gz"))?), // texto
        }
    }

    /// As datas com snapshot da fonte, sem repetir (o mesmo dia em `.json` e `.json.gz`), em ordem.
    pub fn historico(&self, fonte: &str) -> Result<Vec<String>, Erro> {
        checar_fonte(fonte)?;
        let dir = self.caminho(&format!("integracoes/{fonte}"))?; // texto
        Ok(datas_de(&nomes_em(&dir, false)))
    }

    /// `{ fontes, rotina, conflitos, disco }`: a situação de cada fonte, o rotina.json e as cópias de conflito do
    /// OneDrive. O que não dá para ler conta como ausente.
    pub fn status(&self) -> Value {
        let ler = |rel: &str| {
            self.caminho(rel)
                .ok()
                .and_then(|c| ler_arquivo(&c).ok().flatten())
        };
        let mut fontes = Map::new();
        for f in FONTES {
            let s = ler(&format!("integracoes/{f}/ultimo.json")); // texto
            let falha = ler(&format!("integracoes/{f}/falha.json")); // texto
            let conf = ler(&format!("integracoes/{f}/conferido.json")); // texto
            fontes.insert(
                f.into(),
                situacao(s.as_ref(), falha.as_ref(), conf.as_ref()),
            );
        }
        let rotina = ler(ROTINA).unwrap_or(Value::Null);
        let mut conflitos = Vec::new();
        for f in FONTES {
            let rel = format!("integracoes/{f}"); // texto
            let Ok(dir) = self.caminho(&rel) else {
                continue;
            };
            for n in nomes_em(&dir, false) {
                if !nome_de_snapshot(&n) && !n.ends_with(".tmp") {
                    conflitos.push(json!({ "fonte": f, "arquivo": n }));
                }
            }
        }
        if let Ok(raiz) = self.caminho("integracoes") {
            let nomes = nomes_em(&raiz, true);
            for n in &nomes {
                let original = base_de_copia(n).map(|b| String::from(b) + ".json");
                if original.is_some_and(|o| nomes.contains(&o)) {
                    conflitos.push(json!({ "fonte": "integracoes", "arquivo": n }));
                }
            }
        }
        json!({
            "fontes": fontes,
            "rotina": rotina,
            "conflitos": conflitos,
            "disco": { "lentoUltimos5min": 0, "ultimo": null },
        })
    }

    /// Grava o snapshot do dia e o "ultimo"; `false` quando o mesmo conteúdo (fora a hora da coleta) foi gravado há
    /// menos de 1 h (aí só o conferido.json muda). Coleta boa encerra a falha anterior; depois poda a fonte pela data
    /// deste servidor. Tudo sob a trava do ultimo.json da fonte.
    pub fn gravar_snapshot(&self, fonte: &str, data: &str, conteudo: &Value) -> Result<bool, Erro> {
        self.gravar_snapshot_se(fonte, data, conteudo, |_| Ok(()))
    }

    /// [`Snapshots::gravar_snapshot`] depois de `conferir` o ultimo.json atual (ou `None`), tudo sob a mesma trava:
    /// o erro de `conferir` volta sem gravar nada (a ponte recusa o snapshot mais velho que o atual).
    pub fn gravar_snapshot_se(
        &self,
        fonte: &str,
        data: &str,
        conteudo: &Value,
        conferir: impl FnOnce(Option<&Value>) -> Result<(), Erro>,
    ) -> Result<bool, Erro> {
        checar_fonte(fonte)?;
        if !data_valida(data) {
            return Err(recusa(format!("Data inválida: {data}"))); // texto
        }
        let ultimo = format!("integracoes/{fonte}/ultimo.json"); // texto
        self.arquivos
            .com_trava(&ultimo, || {
                let arq = self.caminho(&ultimo)?;
                // ilegível conta como ausente (o `.catch(() => null)` do Node)
                conferir(ler_arquivo(&arq).ok().flatten().as_ref())?;
                let _ = self.limpar_falha(fonte);
                let recente = std::fs::metadata(&arq)
                    .and_then(|m| m.modified())
                    .is_ok_and(|m| m.elapsed().map_or(true, |d| d.as_millis() < UMA_HORA_MS));
                if recente {
                    let atual = ler_arquivo(&arq).ok().flatten();
                    let mesmo = atual.is_some_and(|a| {
                        a.get("data").and_then(Value::as_str) == Some(data)
                            && assinatura(&a) == assinatura(conteudo)
                    });
                    if mesmo {
                        // sem mudança: registra que a coleta conferiu agora (o "Dado velho" não acusa a fonte)
                        let em = match conteudo.get("coletadoEm") {
                            None | Some(Value::Null) => Value::String(agora_iso()),
                            Some(v) => v.clone(),
                        };
                        let _ = self.arquivos.gravar_json(
                            &format!("integracoes/{fonte}/conferido.json"), // texto
                            &json!({ "em": em }),
                        );
                        return Ok(false);
                    }
                }
                self.arquivos
                    .gravar_json(&format!("integracoes/{fonte}/{data}.json"), conteudo) // texto
                    .map_err(interno)?;
                self.arquivos
                    .gravar_json(&ultimo, conteudo)
                    .map_err(interno)?;
                // a limpeza é extra: falhar não perde a gravação
                let _ = self.podar(fonte, &hoje_local());
                Ok(true)
            })
            .map_err(interno)?
    }

    /// A falha da última coleta, à parte do snapshot (`{ erro, pc, tentativaEm }`).
    pub fn gravar_falha(&self, fonte: &str, erro: &str, pc: &str) -> Result<(), Erro> {
        checar_fonte(fonte)?;
        let rel = format!("integracoes/{fonte}/falha.json"); // texto
        let falha = json!({ "erro": erro, "pc": pc, "tentativaEm": agora_iso() });
        self.arquivos
            .com_trava(&rel, || self.arquivos.gravar_json(&rel, &falha))
            .and_then(|r| r)
            .map_err(interno)
    }

    /// Apaga a falha da fonte (`fs.rm(..., { force: true })`: não existir não é erro).
    fn limpar_falha(&self, fonte: &str) -> Result<(), Erro> {
        checar_fonte(fonte)?;
        let rel = format!("integracoes/{fonte}/falha.json"); // texto
        let arq = self.caminho(&rel)?;
        self.arquivos
            .com_trava(&rel, || match std::fs::remove_file(&arq) {
                Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
                _ => Ok(()),
            })
            .and_then(|r| r)
            .map_err(interno)
    }

    /// Alertas por fonte no rotina.json: troca só as fontes dadas e refaz a lista de alertas (as de [`FONTES`]
    /// primeiro, depois as outras). Devolve `{ porFonte, alertas }`.
    pub fn gravar_rotina_por_fonte(&self, novos: &Map<String, Value>) -> Result<Value, Erro> {
        self.arquivos
            .com_trava(ROTINA, || {
                let antigo = self.arquivos.ler_json(ROTINA);
                let mut por_fonte = match antigo.as_ref().and_then(|a| a.get("porFonte")) {
                    Some(Value::Object(m)) => m.clone(),
                    _ => Map::new(),
                };
                for (k, v) in novos {
                    por_fonte.insert(k.clone(), v.clone());
                }
                let ordem = FONTES
                    .iter()
                    .copied()
                    .filter(|f| por_fonte.contains_key(*f))
                    .chain(
                        por_fonte
                            .keys()
                            .map(String::as_str)
                            .filter(|k| !FONTES.contains(k)),
                    );
                // `flatMap(f => porFonte[f] ?? [])`: lista entra item a item, o resto entra inteiro
                let mut alertas = Vec::new();
                for f in ordem {
                    match por_fonte.get(f) {
                        None | Some(Value::Null) => {}
                        Some(Value::Array(a)) => alertas.extend(a.iter().cloned()),
                        Some(v) => alertas.push(v.clone()),
                    }
                }
                let gravado = json!({ "executadaEm": agora_iso(), "porFonte": por_fonte, "alertas": alertas });
                self.arquivos.gravar_json(ROTINA, &gravado).map_err(interno)?;
                Ok(json!({ "porFonte": por_fonte, "alertas": alertas }))
            })
            .map_err(interno)?
    }

    /// Retenção da fonte (`podarSnapshots`): o que [`para_podar`] tira vai para `_lixeira/integracoes/<fonte>/`,
    /// os com mais de 7 dias viram `.json.gz` e a lixeira perde o que tem mais de 1 ano. Devolve as datas tiradas.
    pub(crate) fn podar(&self, fonte: &str, hoje: &str) -> Result<Vec<String>, Erro> {
        let datas = self.historico(fonte)?;
        let (Some(limite_gz), Some(limite_lixo)) = (
            menos_dias(hoje, DIAS_SEM_COMPACTAR),
            menos_dias(hoje, DIAS_LIXEIRA),
        ) else {
            return Err(recusa(format!("Data inválida: {hoje}"))); // texto
        };
        let sair = para_podar(&datas, hoje);
        let dir = self.caminho(&format!("integracoes/{fonte}"))?; // texto
        let destino = self.caminho(&format!("_lixeira/integracoes/{fonte}"))?; // texto
        if !sair.is_empty() {
            std::fs::create_dir_all(&destino).map_err(interno)?;
        }
        for d in &sair {
            for ext in [".json", ".json.gz"] {
                let nome = String::from(d.as_str()) + ext;
                let p = dir.join(&nome);
                if p.symlink_metadata().is_ok() {
                    let _ = std::fs::rename(&p, destino.join(&nome));
                    break;
                }
            }
        }
        for d in datas
            .iter()
            .filter(|d| **d < limite_gz && !sair.contains(d))
        {
            let p = dir.join(String::from(d.as_str()) + ".json");
            let Ok(bruto) = std::fs::read(&p) else {
                continue;
            };
            let mut gz = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
            gz.write_all(&bruto).map_err(interno)?;
            let gz = gz.finish().map_err(interno)?;
            let tmp = dir.join(String::from(d.as_str()) + ".json.gz.tmp");
            std::fs::write(&tmp, gz).map_err(interno)?;
            std::fs::rename(&tmp, dir.join(String::from(d.as_str()) + ".json.gz"))
                .map_err(interno)?;
            match std::fs::remove_file(&p) {
                Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(interno(e)),
                _ => {}
            }
        }
        for n in nomes_em(&destino, false) {
            let d = n
                .strip_suffix(".json.gz")
                .or_else(|| n.strip_suffix(".json"))
                .filter(|d| data_valida(d));
            if d.is_some_and(|d| d < limite_lixo.as_str()) {
                let _ = std::fs::remove_file(destino.join(&n));
            }
        }
        Ok(sair)
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    fn pasta() -> (tempfile::TempDir, Snapshots) {
        let t = tempfile::tempdir().unwrap();
        let s = Snapshots::novo(t.path().to_path_buf());
        (t, s)
    }

    fn escrever(t: &tempfile::TempDir, rel: &str, texto: &str) {
        let alvo = t.path().join(rel);
        std::fs::create_dir_all(alvo.parent().unwrap()).unwrap();
        std::fs::write(alvo, texto).unwrap();
    }

    fn compactar(texto: &str) -> Vec<u8> {
        let mut e = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
        e.write_all(texto.as_bytes()).unwrap();
        e.finish().unwrap()
    }

    fn ler(t: &tempfile::TempDir, rel: &str) -> Value {
        serde_json::from_str(&std::fs::read_to_string(t.path().join(rel)).unwrap()).unwrap()
    }

    fn existe(t: &tempfile::TempDir, rel: &str) -> bool {
        t.path().join(rel).exists()
    }

    #[test]
    fn ultimo_e_data_lidos_inclusive_gz() {
        let (t, s) = pasta();
        escrever(
            &t,
            "integracoes/sap/ultimo.json",
            "\u{feff}{\"data\":\"2026-01-02\"}",
        );
        escrever(
            &t,
            "integracoes/sap/2026-01-02.json",
            "{\"data\":\"2026-01-02\",\"n\":2}",
        );
        let gz = t.path().join("integracoes/sap/2025-12-01.json.gz");
        std::fs::write(gz, compactar("{\"data\":\"2025-12-01\",\"n\":1}")).unwrap();
        assert_eq!(
            s.snapshot("sap", "ultimo").unwrap(),
            Some(json!({ "data": "2026-01-02" }))
        );
        assert_eq!(
            s.snapshot("sap", "2026-01-02").unwrap(),
            Some(json!({ "data": "2026-01-02", "n": 2 }))
        );
        assert_eq!(
            s.snapshot("sap", "2025-12-01").unwrap(),
            Some(json!({ "data": "2025-12-01", "n": 1 }))
        );
        assert_eq!(s.snapshot("sap", "2020-01-01").unwrap(), None);
        assert_eq!(s.snapshot("zeev", "ultimo").unwrap(), None);
        let e = s.snapshot("sap", "ontem").unwrap_err();
        assert_eq!(
            (e.status.as_u16(), e.mensagem.as_str()),
            (400, "Data inválida: ontem")
        );
        let e = s.snapshot("naoexiste", "ultimo").unwrap_err();
        assert_eq!(
            (e.status.as_u16(), e.mensagem.as_str()),
            (400, "Fonte desconhecida: naoexiste")
        );
        // JSON quebrado é o SyntaxError do JSON.parse: 400 com a mensagem do V8
        escrever(&t, "integracoes/zeev/ultimo.json", "{ruim");
        let e = s.snapshot("zeev", "ultimo").unwrap_err();
        assert_eq!(e.status.as_u16(), 400);
        assert!(e.mensagem.contains("JSON"), "{}", e.mensagem);
        // o Arquivos lê o mesmo "ultimo", com ausente ou ilegível como None
        let a = Arquivos::novo(t.path());
        assert_eq!(a.snapshot("sap"), Some(json!({ "data": "2026-01-02" })));
        assert_eq!(a.snapshot("zeev"), None);
    }

    #[test]
    fn historico_ordenado_sem_repetir_json_e_gz() {
        let (t, s) = pasta();
        for n in [
            "2026-01-03.json",
            "2026-01-01.json.gz",
            "2026-01-02.json",
            "2026-01-01.json",
            "ultimo.json",
            "falha.json",
            "conferido.json",
            "2026-01-04.json.123.abc.tmp",
            "ultimo-NOTEBOOK.json",
        ] {
            escrever(&t, &(String::from("integracoes/sap/") + n), "{}");
        }
        assert_eq!(
            s.historico("sap").unwrap(),
            ["2026-01-01", "2026-01-02", "2026-01-03"]
        );
        assert!(s.historico("zeev").unwrap().is_empty());
        let e = s.historico("x").unwrap_err();
        assert_eq!(
            (e.status.as_u16(), e.mensagem.as_str()),
            (400, "Fonte desconhecida: x")
        );
    }

    #[test]
    fn mesmo_conteudo_em_menos_de_1h_so_confere() {
        let (t, s) = pasta();
        let hoje = hoje_local();
        let primeiro = json!({ "data": hoje, "coletadoEm": "2026-01-01T10:00:00.000Z", "peps": [{ "a": 1, "tentativaEm": "x" }] });
        assert!(s.gravar_snapshot("sap", &hoje, &primeiro).unwrap());
        let dia = String::from("integracoes/sap/") + &hoje + ".json";
        assert_eq!(ler(&t, &dia), primeiro);
        // formato do gravarAtomico: 2 espaços e quebra de linha no fim
        assert_eq!(
            std::fs::read_to_string(t.path().join("integracoes/sap/ultimo.json")).unwrap(),
            crate::arquivos::serializar(&primeiro, crate::arquivos::Formato::Atomico)
        );
        // só a hora da coleta mudou (em qualquer nível): não regrava, registra a conferência
        let segundo = json!({ "data": hoje, "coletadoEm": "2026-01-01T11:00:00.000Z", "peps": [{ "a": 1, "tentativaEm": "y" }] });
        assert!(!s.gravar_snapshot("sap", &hoje, &segundo).unwrap());
        assert_eq!(ler(&t, "integracoes/sap/ultimo.json"), primeiro);
        assert_eq!(
            ler(&t, "integracoes/sap/conferido.json"),
            json!({ "em": "2026-01-01T11:00:00.000Z" })
        );
        // conteúdo novo grava
        let terceiro =
            json!({ "data": hoje, "coletadoEm": "2026-01-01T12:00:00.000Z", "peps": [{ "a": 2 }] });
        assert!(s.gravar_snapshot("sap", &hoje, &terceiro).unwrap());
        assert_eq!(ler(&t, "integracoes/sap/ultimo.json"), terceiro);
        // data fora do formato e fonte desconhecida são recusadas antes de gravar
        let e = s.gravar_snapshot("sap", "2026-1-1", &terceiro).unwrap_err();
        assert_eq!(e.mensagem, "Data inválida: 2026-1-1");
        assert!(s.gravar_snapshot("nada", &hoje, &terceiro).is_err());
        assert!(!existe(&t, "integracoes/nada"));
    }

    #[test]
    fn coleta_boa_apaga_a_falha() {
        let (t, s) = pasta();
        s.gravar_falha("sap", "caiu", "PC-EXEMPLO").unwrap();
        let f = ler(&t, "integracoes/sap/falha.json");
        assert_eq!(f["erro"], "caiu");
        assert_eq!(f["pc"], "PC-EXEMPLO");
        let em = f["tentativaEm"].as_str().unwrap().to_string();
        let st = s.status();
        assert_eq!(
            st["fontes"]["sap"],
            json!({ "data": null, "coletadoEm": null, "semDadoBom": true, "ok": false, "erro": "caiu", "falhaEm": em, "falhaPc": "PC-EXEMPLO" })
        );
        assert_eq!(st["fontes"]["zeev"], Value::Null);
        let hoje = hoje_local();
        let agora = agora_iso();
        assert!(s
            .gravar_snapshot("sap", &hoje, &json!({ "data": hoje, "coletadoEm": agora }))
            .unwrap());
        assert!(!existe(&t, "integracoes/sap/falha.json"));
        assert_eq!(
            s.status()["fontes"]["sap"],
            json!({ "data": hoje, "coletadoEm": agora, "ok": true, "erro": null, "semDadoBom": false })
        );
    }

    #[test]
    fn falha_mais_velha_que_a_coleta_nao_vale() {
        let (t, s) = pasta();
        escrever(
            &t,
            "integracoes/zeev/ultimo.json",
            r#"{"data":"2026-01-10","coletadoEm":"2026-01-10T10:00:00.000Z","ok":true,"erro":"aviso"}"#,
        );
        escrever(
            &t,
            "integracoes/zeev/falha.json",
            r#"{"erro":"caiu","pc":"PC-EXEMPLO","tentativaEm":"2026-01-10T09:00:00.000Z"}"#,
        );
        let boa = json!({ "data": "2026-01-10", "coletadoEm": "2026-01-10T10:00:00.000Z", "ok": true, "erro": "aviso", "semDadoBom": false });
        assert_eq!(s.status()["fontes"]["zeev"], boa);
        // falha depois da coleta vale
        escrever(
            &t,
            "integracoes/zeev/falha.json",
            r#"{"erro":"caiu","pc":"PC-EXEMPLO","tentativaEm":"2026-01-10T11:00:00.000Z"}"#,
        );
        assert_eq!(
            s.status()["fontes"]["zeev"],
            json!({ "data": "2026-01-10", "coletadoEm": "2026-01-10T10:00:00.000Z", "ok": false, "erro": "caiu", "semDadoBom": false, "falhaEm": "2026-01-10T11:00:00.000Z", "falhaPc": "PC-EXEMPLO" })
        );
        // a conferência sem mudança depois da falha é a coleta boa mais nova
        escrever(
            &t,
            "integracoes/zeev/conferido.json",
            r#"{"em":"2026-01-10T12:00:00.000Z"}"#,
        );
        let mut conferida = boa.clone();
        conferida["coletadoEm"] = json!("2026-01-10T12:00:00.000Z");
        assert_eq!(s.status()["fontes"]["zeev"], conferida);
        // sem coletadoEm vale a data (meia-noite UTC)
        escrever(
            &t,
            "integracoes/sap/ultimo.json",
            r#"{"data":"2026-01-10"}"#,
        );
        escrever(
            &t,
            "integracoes/sap/falha.json",
            r#"{"erro":"velha","tentativaEm":"2026-01-09T23:59:59.000Z"}"#,
        );
        assert_eq!(
            s.status()["fontes"]["sap"],
            json!({ "data": "2026-01-10", "ok": true, "erro": null, "semDadoBom": false })
        );
    }

    #[test]
    fn poda_move_para_a_lixeira_e_compacta() {
        let hoje = "2026-06-30";
        let datas: Vec<String> = [
            "2026-03-01",
            "2026-03-15",
            "2026-04-01",
            "2026-06-20",
            "2026-06-29",
        ]
        .map(String::from)
        .to_vec();
        // limite dos 90 dias: 2026-04-01; de março fica só o último
        assert_eq!(para_podar(&datas, hoje), ["2026-03-01"]);
        let antigas: Vec<String> = ["2025-01-31", "2025-01-02", "2025-01-15", "2025-02-10"]
            .map(String::from)
            .to_vec();
        assert_eq!(para_podar(&antigas, hoje), ["2025-01-02", "2025-01-15"]);

        let (t, s) = pasta();
        for d in &datas {
            escrever(
                &t,
                &(String::from("integracoes/sap/") + d + ".json"),
                &(String::from("{\"data\":\"") + d + "\"}"),
            );
        }
        escrever(&t, "_lixeira/integracoes/sap/2025-01-10.json.gz", "x");
        escrever(&t, "_lixeira/integracoes/sap/2025-07-01.json", "{}");
        escrever(&t, "_lixeira/integracoes/sap/outro.txt", "x");
        assert_eq!(s.podar("sap", hoje).unwrap(), ["2026-03-01"]);
        assert!(existe(&t, "_lixeira/integracoes/sap/2026-03-01.json"));
        assert!(!existe(&t, "integracoes/sap/2026-03-01.json"));
        // mais de 7 dias: .json.gz, lido do mesmo jeito
        for d in ["2026-03-15", "2026-04-01", "2026-06-20"] {
            assert!(
                !existe(&t, &(String::from("integracoes/sap/") + d + ".json")),
                "{d}"
            );
            assert_eq!(s.snapshot("sap", d).unwrap(), Some(json!({ "data": d })));
        }
        assert!(existe(&t, "integracoes/sap/2026-06-29.json"));
        assert!(!existe(&t, "integracoes/sap/2026-06-20.json.gz.tmp"));
        // lixeira: mais de 1 ano sai, o resto fica
        assert!(!existe(&t, "_lixeira/integracoes/sap/2025-01-10.json.gz"));
        assert!(existe(&t, "_lixeira/integracoes/sap/2025-07-01.json"));
        assert!(existe(&t, "_lixeira/integracoes/sap/outro.txt"));
        assert_eq!(
            s.historico("sap").unwrap(),
            ["2026-03-15", "2026-04-01", "2026-06-20", "2026-06-29"]
        );
    }

    #[test]
    fn rotina_por_fonte_troca_so_as_fontes_dadas() {
        let (t, s) = pasta();
        escrever(
            &t,
            "integracoes/rotina.json",
            r#"{"executadaEm":"2026-01-01T00:00:00.000Z","porFonte":{"demandas":["velho"],"extra":["x"],"greendocs":["lento"]},"alertas":[]}"#,
        );
        let novos = json!({ "demandas": ["novo"], "sap": ["s1", "s2"] });
        let r = s
            .gravar_rotina_por_fonte(novos.as_object().unwrap())
            .unwrap();
        let por_fonte = json!({ "demandas": ["novo"], "extra": ["x"], "greendocs": ["lento"], "sap": ["s1", "s2"] });
        // ordem: as de FONTES primeiro (sap, greendocs, demandas), depois as outras
        let alertas = json!(["s1", "s2", "lento", "novo", "x"]);
        assert_eq!(r, json!({ "porFonte": por_fonte, "alertas": alertas }));
        let gravado = ler(&t, "integracoes/rotina.json");
        assert_eq!(
            gravado.as_object().unwrap().keys().collect::<Vec<_>>(),
            ["executadaEm", "porFonte", "alertas"]
        );
        assert_eq!(gravado["porFonte"], por_fonte);
        assert_eq!(
            gravado["porFonte"]
                .as_object()
                .unwrap()
                .keys()
                .collect::<Vec<_>>(),
            ["demandas", "extra", "greendocs", "sap"]
        );
        assert_eq!(gravado["alertas"], alertas);
        assert_ne!(gravado["executadaEm"], "2026-01-01T00:00:00.000Z");
        // sem rotina antes: só as dadas
        let (_t2, s2) = pasta();
        let r = s2
            .gravar_rotina_por_fonte(json!({ "zeev": ["z"] }).as_object().unwrap())
            .unwrap();
        assert_eq!(
            r,
            json!({ "porFonte": { "zeev": ["z"] }, "alertas": ["z"] })
        );
        assert_eq!(s2.status()["rotina"]["alertas"], json!(["z"]));
    }

    #[test]
    fn status_lista_as_copias_de_conflito() {
        let (t, s) = pasta();
        assert_eq!(
            s.status(),
            json!({
                "fontes": FONTES.iter().map(|f| (f.to_string(), Value::Null)).collect::<Map<_, _>>(),
                "rotina": null,
                "conflitos": [],
                "disco": { "lentoUltimos5min": 0, "ultimo": null }
            })
        );
        for rel in [
            "integracoes/sap/ultimo-NOTEBOOK.json",
            "integracoes/sap/2026-01-01.json",
            "integracoes/sap/x.json.1.tmp",
            "integracoes/rotina.json",
            "integracoes/rotina-PC1-2.json",
            "integracoes/agenda-PC1.json",
            "integracoes/greendocs-pastas.json",
            "integracoes/greendocs-pastas-PC_2.json",
        ] {
            escrever(&t, rel, "{}");
        }
        assert_eq!(
            s.status()["conflitos"],
            json!([
                { "fonte": "sap", "arquivo": "ultimo-NOTEBOOK.json" },
                { "fonte": "integracoes", "arquivo": "greendocs-pastas-PC_2.json" },
                { "fonte": "integracoes", "arquivo": "rotina-PC1-2.json" }
            ])
        );
    }

    #[test]
    fn data_parse_como_o_js() {
        assert_eq!(data_ms("2026-01-10"), Some(1_768_003_200_000));
        assert_eq!(data_ms("2026-01-10T00:00:00.000Z"), Some(1_768_003_200_000));
        assert_eq!(
            data_ms("2026-01-10T03:00:00.000+03:00"),
            Some(1_768_003_200_000)
        );
        assert_eq!(data_ms(""), None);
        assert_eq!(data_ms("ontem"), None);
    }
}
