//! A IA dos textos (Groq ou o Claude do PC) pelos ajudantes Node: `ajudante/ia.mjs` (melhorar texto, diretoria,
//! sugestão de resposta, resumo de FAST, riscos da APP) e `ajudante/notas-ia.mjs` (notas). O prompt, a regra por
//! tarefa, a escolha do motor e a leitura da resposta ficam no código de server/.
//!
//! O uso do limite grátis do Groq (`dados/integracoes/ia-uso/<PC>.json`, de server/ia-uso.mjs) tem fila só dentro de
//! um processo, e aqui cada pedido é um processo node. Em vez de uma fila que faria um pedido esperar o outro (até
//! uns 4 min atrás de uma APP no Claude), o ajudante conta o uso numa pasta própria e devolve o registro
//! (ajudante/uso-ia.mjs); [`Ia::perguntar`] soma esse registro no arquivo de verdade dentro de `com_trava`, no
//! formato do Node. Os pedidos correm juntos e nenhuma conta se perde.

use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::Value;

use crate::ajudante::{self, Ambiente, Falha};
use crate::arquivos::{Arquivos, Formato};
use crate::js;
use crate::rotas::resposta::Sugestoes;

/// Prazos dos ajudantes: o limite da IA no Node mais 30 s, para a mensagem do Node chegar antes da do ajudante.
/// Melhorar texto e diretoria (120 s no Node).
pub const PRAZO_TEXTO: Duration = Duration::from_secs(150);
/// Riscos da APP (240 s no Node).
pub const PRAZO_RISCOS: Duration = Duration::from_secs(270);
/// Resumo de FAST e sugestão de resposta (180 s no Node).
pub const PRAZO_RESUMO: Duration = Duration::from_secs(210);
/// Leitura do e-mail no Outlook (o motor espera até 180 s), como o rascunho das notas.
pub const PRAZO_LER_EMAIL: Duration = Duration::from_secs(200);
/// Qual IA responde e o uso do dia (só leitura de arquivos).
pub const PRAZO_LEITURA: Duration = Duration::from_secs(30);

#[derive(Clone)]
pub struct Ia {
    pasta: PathBuf,
    arquivos: Arquivos,
    /// O ambiente dos processos dos ajudantes (vazio: o do servidor; os testes trocam o Claude e tiram o Groq).
    ambiente: Arc<Ambiente>,
    /// As sugestões de resposta por id de e-mail (o `sugestoes` de server/resposta.mjs), só em memória.
    pub sugestoes: Arc<Mutex<Sugestoes>>,
}

impl Ia {
    /// `pasta`: a dos ajudantes (o servidor usa [`ajudante::pasta`]); `dados`: CENTRAL_DADOS.
    pub fn novo(pasta: PathBuf, dados: PathBuf) -> Self {
        Self {
            pasta,
            arquivos: Arquivos::novo(dados),
            ambiente: Arc::new(Vec::new()),
            sugestoes: Arc::default(),
        }
    }

    #[cfg(test)]
    pub fn com_ambiente(mut self, ambiente: Ambiente) -> Self {
        self.ambiente = Arc::new(ambiente);
        self
    }

    /// Roda o ajudante de uma ação que pergunta à IA e soma o uso que ele contou no `ia-uso`, dê certo ou não (o
    /// 429 do Groq também conta, como no Node). Contar uso nunca derruba a resposta.
    ///
    /// Cada pedido tem uma pasta temporária própria, que é a do sistema para o ajudante (TMPDIR, TEMP e TMP) e
    /// guarda, em `uso/`, o que ele contou (CENTRAL_IA_USO_DIR, ver ajudante/uso-ia.mjs). Ajudante morto no prazo
    /// ou que quebrou não manda `uso` na resposta: o Rust lê o que ficou contado ali. A pasta é apagada ao sair
    /// daqui por qualquer caminho, inclusive quando o pedido é largado.
    pub async fn perguntar(
        &self,
        ajudante: &str,
        pedido: &Value,
        prazo: Duration,
    ) -> Result<Value, Falha> {
        let vez = PastaDoPedido::nova();
        let mut ambiente = self.ambiente.as_ref().clone();
        if let Some(vez) = &vez {
            for k in ["TMPDIR", "TEMP", "TMP"] {
                ambiente.push((k.into(), Some(vez.0.clone().into_os_string())));
            }
            let uso = vez.0.join("uso").into_os_string();
            ambiente.push(("CENTRAL_IA_USO_DIR".into(), Some(uso)));
        }
        let r = ajudante::rodar_com_uso(&self.pasta, ajudante, pedido, prazo, &ambiente).await;
        let uso = r
            .uso
            .or_else(|| vez.as_ref().and_then(|v| uso_da_pasta(&v.0.join("uso"))));
        if let Some(uso) = uso {
            let arquivos = self.arquivos.clone();
            // como o .catch(() => {}) do registrar: contar uso nunca derruba a resposta
            let _ = tokio::task::spawn_blocking(move || somar_uso(&arquivos, &uso)).await;
        }
        drop(vez);
        r.resultado
    }

    /// Roda o ajudante de uma ação que não pergunta à IA (qual, uso, ler o e-mail, rascunho no Outlook): nada a
    /// contar. Não há fila: os pedidos correm juntos.
    pub async fn sem_uso(
        &self,
        ajudante: &str,
        pedido: &Value,
        prazo: Duration,
    ) -> Result<Value, Falha> {
        ajudante::rodar_com_uso(&self.pasta, ajudante, pedido, prazo, &self.ambiente)
            .await
            .resultado
    }
}

/// A pasta temporária de um pedido, apagada quando é largada.
struct PastaDoPedido(PathBuf);

impl PastaDoPedido {
    /// `None` se não deu para criar (o ajudante fica com a pasta temporária do sistema, como antes).
    fn nova() -> Option<Self> {
        let nome = format!("central-ia-{}", uuid::Uuid::new_v4().simple()); // texto
        let p = std::env::temp_dir().join(nome);
        std::fs::create_dir_all(&p).ok().map(|()| Self(p))
    }
}

impl Drop for PastaDoPedido {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// O uso que o `criarUsoIa` desviado gravou em `dir` (`<pc>.json`), no formato do `uso` da resposta.
fn uso_da_pasta(dir: &std::path::Path) -> Option<Value> {
    std::fs::read_dir(dir).ok()?.flatten().find_map(|e| {
        let nome = e.file_name().into_string().ok()?;
        let pc = nome.strip_suffix(".json")?;
        let registro = crate::arquivos::ler_json_em(&e.path())?;
        Some(serde_json::json!({ "pc": pc, "registro": registro }))
    })
}

/// O `registrar` de server/ia-uso.mjs aplicado ao registro do ajudante: do mesmo dia, soma pedidos e tokens e
/// fica com o aviso do Groq mais novo (pelo `em`, não pela ordem em que os ajudantes terminam); registro de um dia
/// anterior ao gravado (o ajudante que terminou depois da meia-noite) não mexe no arquivo; de dia mais novo (ou
/// arquivo que não abre), o registro recomeça a conta. Grava
/// como o Node (`JSON.stringify(atual, null, 1)`, tmp e rename). `pc` que não é nome de arquivo não grava nada.
fn somar_uso(arquivos: &Arquivos, uso: &Value) -> std::io::Result<()> {
    let (Some(pc), Some(registro)) = (uso.get("pc").and_then(Value::as_str), uso.get("registro"))
    else {
        return Ok(());
    };
    if !registro.is_object() || pc.is_empty() || pc.contains('/') {
        return Ok(());
    }
    let rel = format!("integracoes/ia-uso/{pc}.json"); // texto
    arquivos.com_trava(&rel, || {
        let dia = |v: &Value| v.get("dia").and_then(Value::as_str).map(str::to_string); // texto
        let em = |g: Option<&Value>| {
            g.and_then(|g| g.get("em"))
                .and_then(Value::as_str)
                .map(str::to_string)
        }; // texto
        let novo = match arquivos.ler_json(&rel) {
            Some(atual @ Value::Object(_)) if dia(&atual) > dia(registro) => return Ok(()),
            Some(Value::Object(mut atual)) if atual.get("dia") == registro.get("dia") => {
                for k in ["pedidos", "tokens"] {
                    let soma = js::numero(atual.get(k)) + js::numero(registro.get(k));
                    atual.insert(k.into(), js::numero_json(soma));
                }
                if let Some(g) = registro.get("groq").filter(|g| js::verdadeiro(Some(g))) {
                    let gravado = atual.get("groq").filter(|g| js::verdadeiro(Some(g)));
                    if gravado.is_none() || em(Some(g)) >= em(gravado) {
                        atual.insert("groq".into(), g.clone());
                    }
                }
                Value::Object(atual)
            }
            _ => registro.clone(),
        };
        arquivos.gravar_json_com(&rel, &novo, Formato::Solto)
    })?
}

#[cfg(test)]
mod testes {
    use super::*;
    use serde_json::json;
    use std::path::Path;

    const COMUM: &str = include_str!("../ajudante/comum.mjs");
    const DIA: &str = "2026-12-12";

    fn manifesto() -> &'static Path {
        Path::new(env!("CARGO_MANIFEST_DIR"))
    }

    /// Ajudante falso que demora o `ms` do pedido, anota início e fim em ms e devolve o uso que o pedido manda contar.
    fn ajudante_que_conta() -> tempfile::TempDir {
        let t = tempfile::tempdir().unwrap();
        std::fs::write(t.path().join("comum.mjs"), COMUM).unwrap();
        std::fs::write(
            t.path().join("conta.mjs"),
            r#"import fs from "node:fs"
import { anexarUso, atender } from "./comum.mjs"
await atender(async p => {
  const inicio = Date.now()
  await new Promise(ok => setTimeout(ok, p.ms ?? 0))
  fs.appendFileSync(new URL("./tempos.txt", import.meta.url), `${inicio} ${Date.now()}\n`)
  if (p.tokens !== undefined) anexarUso(async () => ({ pc: p.pc ?? "pc-teste", registro: { dia: p.dia, pedidos: 1, tokens: p.tokens, groq: p.groq ?? null } }))
  if (p.falhar) throw new Error(p.falhar)
  return { eco: p.tokens ?? null }
})
"#,
        )
        .unwrap();
        t
    }

    fn uso_gravado(dados: &Path, pc: &str) -> Option<String> {
        std::fs::read_to_string(dados.join(format!("integracoes/ia-uso/{pc}.json"))).ok()
        // texto
    }

    #[tokio::test]
    async fn dois_pedidos_juntos_somam_o_uso_sem_esperar_um_ao_outro() {
        let pasta = ajudante_que_conta();
        let dados = tempfile::tempdir().unwrap();
        let ia = Ia::novo(pasta.path().to_path_buf(), dados.path().to_path_buf());
        Arquivos::novo(dados.path())
            .gravar_json_com(
                "integracoes/ia-uso/pc-teste.json",
                &json!({ "dia": DIA, "pedidos": 3, "tokens": 100, "groq": { "restantesDia": 9, "em": "2026-12-12T10:00:00.000Z" } }),
                Formato::Solto,
            )
            .unwrap();
        let prazo = Duration::from_secs(30);
        let a = json!({ "ms": 3000, "dia": DIA, "tokens": 7 });
        let b = json!({ "ms": 3000, "dia": DIA, "tokens": 11 });
        let (ra, rb) = tokio::join!(
            ia.perguntar("conta", &a, prazo),
            ia.perguntar("conta", &b, prazo)
        );
        assert_eq!(ra, Ok(json!({ "eco": 7 })));
        assert_eq!(rb, Ok(json!({ "eco": 11 })));
        // sem fila: o segundo começa antes de o primeiro terminar
        let tempos = std::fs::read_to_string(pasta.path().join("tempos.txt")).unwrap();
        let t: Vec<Vec<u64>> = tempos
            .lines()
            .map(|l| l.split(' ').map(|n| n.parse().unwrap()).collect())
            .collect();
        assert!(t[1][0] < t[0][1], "{tempos}");
        // e nenhuma conta se perde: 3 + 1 + 1 pedidos, 100 + 7 + 11 tokens, o aviso do Groq mantido
        assert_eq!(
            uso_gravado(dados.path(), "pc-teste").unwrap(),
            "{\n \"dia\": \"2026-12-12\",\n \"pedidos\": 5,\n \"tokens\": 118,\n \"groq\": {\n  \"restantesDia\": 9,\n  \"em\": \"2026-12-12T10:00:00.000Z\"\n }\n}"
        );
    }

    fn gravar_uso(dados: &Path, valor: &Value) {
        Arquivos::novo(dados)
            .gravar_json_com("integracoes/ia-uso/pc-teste.json", valor, Formato::Solto)
            .unwrap();
    }

    #[test]
    fn registro_atrasado_de_ontem_nao_volta_o_dia() {
        // o ajudante que terminou por último trouxe o registro do dia anterior: o arquivo de hoje fica
        let dados = tempfile::tempdir().unwrap();
        let a = Arquivos::novo(dados.path());
        gravar_uso(
            dados.path(),
            &json!({ "dia": "2026-12-13", "pedidos": 2, "tokens": 30, "groq": null }),
        );
        let antes = uso_gravado(dados.path(), "pc-teste").unwrap();
        let ontem = json!({ "pc": "pc-teste", "registro": { "dia": "2026-12-12", "pedidos": 1, "tokens": 5,
            "groq": { "restantesDia": 1, "em": "2026-12-12T23:59:59.000Z" } } });
        somar_uso(&a, &ontem).unwrap();
        assert_eq!(uso_gravado(dados.path(), "pc-teste").unwrap(), antes);
        // na outra ordem, o de hoje recomeça a conta por cima do de ontem
        gravar_uso(
            dados.path(),
            &json!({ "dia": "2026-12-12", "pedidos": 9, "tokens": 90, "groq": null }),
        );
        let hoje = json!({ "pc": "pc-teste", "registro": { "dia": "2026-12-13", "pedidos": 1, "tokens": 5, "groq": null } });
        somar_uso(&a, &hoje).unwrap();
        assert_eq!(
            uso_gravado(dados.path(), "pc-teste").unwrap(),
            "{\n \"dia\": \"2026-12-13\",\n \"pedidos\": 1,\n \"tokens\": 5,\n \"groq\": null\n}"
        );
    }

    #[test]
    fn aviso_do_groq_mais_velho_nao_troca_o_mais_novo() {
        let dados = tempfile::tempdir().unwrap();
        let a = Arquivos::novo(dados.path());
        let registro = |restantes: u32, em: &str| {
            json!({ "pc": "pc-teste", "registro": { "dia": DIA, "pedidos": 1, "tokens": 1,
                "groq": { "restantesDia": restantes, "em": em } } })
        };
        // o gravado é o mais novo: a conta soma, o aviso fica
        gravar_uso(
            dados.path(),
            &json!({ "dia": DIA, "pedidos": 1, "tokens": 1,
            "groq": { "restantesDia": 7, "em": "2026-12-12T10:00:05.000Z" } }),
        );
        somar_uso(&a, &registro(9, "2026-12-12T10:00:01.000Z")).unwrap();
        let v: Value =
            serde_json::from_str(&uso_gravado(dados.path(), "pc-teste").unwrap()).unwrap();
        assert_eq!(v["pedidos"], json!(2));
        assert_eq!(
            v["groq"],
            json!({ "restantesDia": 7, "em": "2026-12-12T10:00:05.000Z" })
        );
        // o que chega é o mais novo (ou do mesmo instante): troca
        somar_uso(&a, &registro(6, "2026-12-12T10:00:09.000Z")).unwrap();
        let v: Value =
            serde_json::from_str(&uso_gravado(dados.path(), "pc-teste").unwrap()).unwrap();
        assert_eq!(v["pedidos"], json!(3));
        assert_eq!(
            v["groq"],
            json!({ "restantesDia": 6, "em": "2026-12-12T10:00:09.000Z" })
        );
        somar_uso(&a, &registro(5, "2026-12-12T10:00:09.000Z")).unwrap();
        let v: Value =
            serde_json::from_str(&uso_gravado(dados.path(), "pc-teste").unwrap()).unwrap();
        assert_eq!(v["groq"]["restantesDia"], json!(5));
    }

    /// Ajudante falso que conta o uso direto na pasta que o Rust dá (como o criarUsoIa desviado faz), deixa um
    /// arquivo na pasta temporária do sistema e, se pedido, fica pendurado até o prazo.
    fn ajudante_que_pendura() -> tempfile::TempDir {
        let t = tempfile::tempdir().unwrap();
        std::fs::write(t.path().join("comum.mjs"), COMUM).unwrap();
        std::fs::write(
            t.path().join("pendura.mjs"),
            r#"import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { atender } from "./comum.mjs"
await atender(async p => {
  fs.writeFileSync(new URL("./tmp.txt", import.meta.url), os.tmpdir())
  fs.writeFileSync(path.join(os.tmpdir(), "sobra.txt"), "x")
  const dir = process.env.CENTRAL_IA_USO_DIR
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, "pc-teste.json.1.tmp"), "pela metade")
  fs.writeFileSync(path.join(dir, "pc-teste.json"), JSON.stringify({ dia: p.dia, pedidos: 1, tokens: 4, groq: null }))
  if (p.pendurar) await new Promise(() => setInterval(() => {}, 1000))
  return { feito: true }
})
"#,
        )
        .unwrap();
        t
    }

    #[tokio::test]
    async fn prazo_estourado_ainda_conta_o_uso_e_nada_fica_na_pasta_temporaria() {
        let pasta = ajudante_que_pendura();
        let dados = tempfile::tempdir().unwrap();
        let ia = Ia::novo(pasta.path().to_path_buf(), dados.path().to_path_buf());
        let tmp_do_ajudante =
            || PathBuf::from(std::fs::read_to_string(pasta.path().join("tmp.txt")).unwrap());
        // terminou sem `uso` na resposta: o Rust lê o que ficou contado na pasta
        let r = ia
            .perguntar("pendura", &json!({ "dia": DIA }), Duration::from_secs(30))
            .await;
        assert_eq!(r, Ok(json!({ "feito": true })));
        assert!(!tmp_do_ajudante().exists(), "{:?}", tmp_do_ajudante());
        assert_ne!(tmp_do_ajudante(), std::env::temp_dir());
        // morto no prazo: a conta feita antes não se perde e a pasta some
        let f = ia
            .perguntar(
                "pendura",
                &json!({ "dia": DIA, "pendurar": true }),
                Duration::from_secs(2),
            )
            .await
            .unwrap_err();
        assert!(f.mensagem.contains("passou de 2 s"), "{}", f.mensagem);
        assert!(!tmp_do_ajudante().exists(), "{:?}", tmp_do_ajudante());
        assert_eq!(
            uso_gravado(dados.path(), "pc-teste").unwrap(),
            "{\n \"dia\": \"2026-12-12\",\n \"pedidos\": 2,\n \"tokens\": 8,\n \"groq\": null\n}"
        );
    }

    #[test]
    fn prazos_sao_o_limite_do_node_mais_30_s() {
        let s = |d: Duration| d.as_secs();
        assert_eq!(
            [
                PRAZO_TEXTO,
                PRAZO_RISCOS,
                PRAZO_RESUMO,
                PRAZO_LER_EMAIL,
                PRAZO_LEITURA
            ]
            .map(s),
            [150, 270, 210, 200, 30]
        );
        let ia = Ia::novo(PathBuf::from("ajudante"), PathBuf::from("dados"));
        assert_eq!(ia.sugestoes.lock().unwrap().quantas(), 0);
    }

    #[tokio::test]
    async fn uso_conta_tambem_quando_a_ia_falha() {
        let pasta = ajudante_que_conta();
        let dados = tempfile::tempdir().unwrap();
        let ia = Ia::novo(pasta.path().to_path_buf(), dados.path().to_path_buf());
        let msg = "Limite grátis do Groq atingido (tokens por dia). Volta por volta das 14:05.";
        let pedido = json!({ "dia": DIA, "tokens": 0, "falhar": msg,
            "groq": { "restantesDia": 0, "em": "2026-12-12T11:00:00.000Z" } });
        let f = ia
            .perguntar("conta", &pedido, Duration::from_secs(30))
            .await
            .unwrap_err();
        assert_eq!(f.mensagem, msg);
        assert_eq!(
            uso_gravado(dados.path(), "pc-teste").unwrap(),
            "{\n \"dia\": \"2026-12-12\",\n \"pedidos\": 1,\n \"tokens\": 0,\n \"groq\": {\n  \"restantesDia\": 0,\n  \"em\": \"2026-12-12T11:00:00.000Z\"\n }\n}"
        );
    }

    #[tokio::test]
    async fn uso_de_outro_dia_recomeca_a_conta() {
        let pasta = ajudante_que_conta();
        let dados = tempfile::tempdir().unwrap();
        let ia = Ia::novo(pasta.path().to_path_buf(), dados.path().to_path_buf());
        Arquivos::novo(dados.path())
            .gravar_json_com(
                "integracoes/ia-uso/pc-teste.json",
                &json!({ "dia": "2026-12-11", "pedidos": 40, "tokens": 9000, "groq": { "em": "2026-12-11T10:00:00.000Z" } }),
                Formato::Solto,
            )
            .unwrap();
        let pedido = json!({ "dia": DIA, "tokens": 5 });
        ia.perguntar("conta", &pedido, Duration::from_secs(30))
            .await
            .unwrap();
        assert_eq!(
            uso_gravado(dados.path(), "pc-teste").unwrap(),
            "{\n \"dia\": \"2026-12-12\",\n \"pedidos\": 1,\n \"tokens\": 5,\n \"groq\": null\n}"
        );
    }

    #[tokio::test]
    async fn uso_com_pc_que_nao_e_nome_de_arquivo_nao_grava() {
        let pasta = ajudante_que_conta();
        let dados = tempfile::tempdir().unwrap();
        let base = dados.path().join("base");
        let ia = Ia::novo(pasta.path().to_path_buf(), base.clone());
        for pc in ["../fora", "", "a\\b", "c:d"] {
            let pedido = json!({ "dia": DIA, "tokens": 5, "pc": pc });
            let r = ia
                .perguntar("conta", &pedido, Duration::from_secs(30))
                .await;
            assert_eq!(r, Ok(json!({ "eco": 5 })), "{pc}");
        }
        assert!(!dados.path().join("base/integracoes/fora.json").exists());
        assert!(!dados.path().join("fora.json").exists());
        assert!(!base.join("integracoes/ia-uso").exists());
    }

    #[tokio::test]
    async fn sem_uso_nao_conta_uso() {
        let pasta = ajudante_que_conta();
        let dados = tempfile::tempdir().unwrap();
        let ia = Ia::novo(pasta.path().to_path_buf(), dados.path().to_path_buf());
        let pedido = json!({ "dia": DIA, "tokens": 5 });
        let r = ia.sem_uso("conta", &pedido, Duration::from_secs(30)).await;
        assert_eq!(r, Ok(json!({ "eco": 5 })));
        assert_eq!(uso_gravado(dados.path(), "pc-teste"), None);
    }

    /// O ambiente dos ajudantes de verdade: Claude falso, sem chave do Groq, cofre e pastas do Claude em pasta
    /// temporária, a configuração de exemplo do repositório.
    struct Real {
        ia: Ia,
        dados: std::path::PathBuf,
        falso: std::path::PathBuf,
        _t: tempfile::TempDir,
    }

    impl Real {
        fn novo() -> Self {
            let t = tempfile::tempdir().unwrap();
            assert!(
                manifesto().join("../server/ia.mjs").exists(),
                "os testes da IA precisam de server/ ao lado de servidor-rs (cargo.ps1 monta)"
            );
            let falso = t.path().join("falso");
            std::fs::create_dir_all(&falso).unwrap();
            let exe = t.path().join("bin").join("claude");
            std::fs::create_dir_all(exe.parent().unwrap()).unwrap();
            std::fs::copy(manifesto().join("tests/fixtures/claude-falso.mjs"), &exe).unwrap();
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                std::fs::set_permissions(&exe, std::fs::Permissions::from_mode(0o755)).unwrap();
            }
            let dados = t.path().join("dados");
            let p = |rel: &str| Some(t.path().join(rel).into_os_string());
            let ambiente = vec![
                ("CLAUDE_EXE".into(), Some(exe.into_os_string())),
                (
                    "CLAUDE_FALSO_DIR".into(),
                    Some(falso.clone().into_os_string()),
                ),
                ("CENTRAL_DIR_CLAUDE".into(), p("dir-claude")),
                ("CENTRAL_LOCAL".into(), p("local")),
                ("CENTRAL_COFRE".into(), p("local/credenciais.json")),
                (
                    "CENTRAL_COFRE_COMPARTILHADO".into(),
                    p("local/compartilhados.json"),
                ),
                (
                    "CENTRAL_CONFIG".into(),
                    Some(
                        manifesto()
                            .join("../config/central.exemplo.json")
                            .into_os_string(),
                    ),
                ),
                ("GROQ_API_KEY".into(), None),
                ("GROQ_MODEL".into(), None),
            ];
            let ia = Ia::novo(manifesto().join("ajudante"), dados.clone()).com_ambiente(ambiente);
            Self {
                ia,
                dados,
                falso,
                _t: t,
            }
        }

        fn responder(&self, texto: &str) {
            std::fs::write(self.falso.join("resposta.txt"), texto).unwrap();
        }

        /// Os argumentos de cada chamada ao Claude falso, em ordem.
        fn args(&self) -> Vec<Value> {
            std::fs::read_to_string(self.falso.join("pedidos.jsonl"))
                .unwrap_or_default()
                .lines()
                .map(|l| serde_json::from_str::<Value>(l).unwrap()["args"].clone())
                .collect()
        }

        async fn pedir(&self, mut pedido: Value) -> Result<Value, Falha> {
            pedido["dados"] = json!(self.dados);
            self.ia.perguntar("ia", &pedido, PRAZO_RISCOS).await
        }
    }

    fn args(extra: &[&str]) -> Value {
        let mut a = vec!["-p", "--output-format", "text", "--tools", ""];
        a.extend_from_slice(extra);
        json!(a)
    }

    #[tokio::test]
    async fn ia_real_usa_o_modelo_da_regra() {
        let r = Real::novo();
        r.responder("<p>Bom dia, tudo certo?</p>");
        let m = r
            .pedir(json!({ "acao": "melhorar", "html": "<p>oi</p>" }))
            .await;
        assert_eq!(
            m,
            Ok(json!({ "html": "<p>Bom dia, tudo certo?</p>", "motor": "claude" }))
        );
        r.responder("Entrega do estudo de teste concluída.");
        let d = r
            .pedir(json!({ "acao": "diretoria", "corpo": { "campo": "destaque", "texto": "Estudo de teste entregue" } }))
            .await;
        assert_eq!(
            d,
            Ok(json!({ "texto": "Entrega do estudo de teste concluída." }))
        );
        r.responder(r#"{"linhas":[{"etapa":"Montagem","fase":"execucao","problema":"Queda de peça","p":2,"g":3,"motivo":"m","causa":"c","acao":"a"}]}"#);
        let k = r
            .pedir(json!({ "acao": "riscos", "atividade": "Trocar válvula de teste", "ctx": {} }))
            .await
            .unwrap();
        assert_eq!(k["motor"], json!("claude"));
        assert_eq!(k["linhas"][0]["problema"], json!("Queda de peça"));
        r.responder("sem json nenhum");
        let f = r
            .pedir(json!({ "acao": "melhorar-risco", "linha": { "problema": "Queda" }, "ctx": {} }))
            .await
            .unwrap_err();
        assert_eq!(f.mensagem, "A IA não devolveu uma sugestão. Tente de novo.");
        r.responder("Olá, recebido. Atenciosamente.");
        let email = json!({ "de": "Pessoa Teste", "email_de": "pessoa@exemplo.com", "assunto": "Teste", "corpo": "Oi" });
        let s = r
            .pedir(json!({ "acao": "resposta-sugerir", "email": email }))
            .await;
        assert_eq!(s, Ok(json!({ "texto": "Olá, recebido. Atenciosamente." })));
        r.responder("Resumo inventado.");
        let engv10 = json!({ "fasts": [{ "numero": 7, "titulo": "Estudo de teste", "descricao": "Escopo inventado" }] });
        r.pedir(json!({ "acao": "resumo-fast", "numero": 7, "engv10": engv10 }))
            .await
            .unwrap();
        assert_eq!(
            r.args(),
            vec![
                args(&["--model", "claude-sonnet-5-5"]),
                args(&["--model", "claude-opus-5-5"]),
                args(&["--model", "claude-fable-5-2", "--effort", "low"]),
                args(&["--model", "claude-fable-5-2", "--effort", "low"]),
                args(&["--model", "claude-sonnet-5-5"]),
                args(&[]),
            ]
        );
    }

    #[tokio::test]
    async fn ia_real_melhorar_mantem_tabelas_ou_recusa() {
        let r = Real::novo();
        let html = "<p>Segue a lista</p><table><tr><td>RC 1</td></tr></table>";
        r.responder(
            "```html\n<p>Olá \u{2014} segue a lista</p><table><tr><td>RC 1</td></tr></table>\n```",
        );
        let m = r.pedir(json!({ "acao": "melhorar", "html": html })).await;
        assert_eq!(
            m,
            Ok(
                json!({ "html": "<p>Olá, segue a lista</p><table><tr><td>RC 1</td></tr></table>", "motor": "claude" })
            )
        );
        r.responder("<p>Segue a lista, sem a tabela</p>");
        let f = r
            .pedir(json!({ "acao": "melhorar", "html": html }))
            .await
            .unwrap_err();
        assert_eq!(
            f.mensagem,
            "A IA mexeu nas tabelas do e-mail; mantive o texto original."
        );
        // o Claude não conta no limite do Groq
        assert!(!r.dados.join("integracoes/ia-uso").exists());
    }

    #[tokio::test]
    async fn ia_real_resumo_fast_nao_grava_em_dados() {
        let r = Real::novo();
        r.responder("Resumo inventado do estudo.");
        let engv10 = json!({ "fasts": [{ "numero": 7, "titulo": "Estudo de teste", "descricao": "Escopo inventado" }] });
        let v = r
            .pedir(json!({ "acao": "resumo-fast", "numero": 7, "engv10": engv10 }))
            .await
            .unwrap();
        assert_eq!(v["texto"], json!("Resumo inventado do estudo."));
        let em = v["geradoEm"].as_str().unwrap();
        assert!(em.len() == 24 && em.ends_with('Z'), "{em}");
        assert_eq!(v.as_object().unwrap().len(), 2);
        assert!(!r.dados.join("resumos-fast").exists());
        let f = r
            .pedir(json!({ "acao": "resumo-fast", "numero": 8, "engv10": engv10 }))
            .await
            .unwrap_err();
        assert_eq!(f.mensagem, "FAST 8 não está na última coleta do EngV10.");
    }

    #[tokio::test]
    async fn ia_real_qual_sem_chave_e_claude() {
        let r = Real::novo();
        let mut pedido = json!({ "acao": "qual", "dados": r.dados });
        let q = r.ia.sem_uso("ia", &pedido, PRAZO_LEITURA).await;
        assert_eq!(q, Ok(json!({ "motor": "claude" })));
        pedido["acao"] = json!("uso");
        let u = r.ia.sem_uso("ia", &pedido, PRAZO_LEITURA).await.unwrap();
        assert_eq!(u["motor"], json!("claude"));
        assert_eq!(u["hoje"], json!({ "pedidos": 0, "tokens": 0 }));
        assert_eq!(u["groq"], Value::Null);
    }

    #[tokio::test]
    async fn desvio_do_uso_pelo_codigo_do_node() {
        // o registrar do usoIa de server/ia-padrao.mjs, chamado como o chamarGroq chama, não grava em dados: o
        // registro volta na resposta e o Rust soma
        let r = Real::novo();
        let pasta = tempfile::tempdir().unwrap();
        let url = |rel: &str| {
            format!(
                "file://{}",
                manifesto().join(rel).canonicalize().unwrap().display()
            ) // texto
        };
        std::fs::write(
            pasta.path().join("groq.mjs"),
            format!(
                // texto
                r#"import {{ atender }} from "{comum}"
import {{ desviarUso }} from "{uso}"
await atender(async p => {{
  process.env.CENTRAL_DADOS = p.dados
  await desviarUso()
  const {{ usoIa }} = await import("{padrao}")
  await usoIa.registrar({{ tokens: 12, groq: {{ restantesDia: 5 }} }})
  await usoIa.registrar({{ tokens: 3 }})
  if (p.falhar) throw new Error(p.falhar)
  return {{ feito: true }}
}})
"#,
                comum = url("ajudante/comum.mjs"),
                uso = url("ajudante/uso-ia.mjs"),
                padrao = url("../server/ia-padrao.mjs"),
            ),
        )
        .unwrap();
        let pedido = json!({ "dados": r.dados });
        let cru = ajudante::rodar_com_uso(
            pasta.path(),
            "groq",
            &pedido,
            Duration::from_secs(30),
            &r.ia.ambiente,
        )
        .await;
        assert_eq!(cru.resultado, Ok(json!({ "feito": true })));
        assert!(!r.dados.join("integracoes/ia-uso").exists());
        let uso = cru.uso.unwrap();
        let pc = uso["pc"].as_str().unwrap().to_string(); // texto
        assert_eq!(uso["registro"]["pedidos"], json!(2));
        assert_eq!(uso["registro"]["tokens"], json!(15));
        assert_eq!(uso["registro"]["groq"]["restantesDia"], json!(5));

        let ia = Ia::novo(pasta.path().to_path_buf(), r.dados.clone())
            .com_ambiente(r.ia.ambiente.as_ref().clone());
        ia.perguntar("groq", &pedido, Duration::from_secs(30))
            .await
            .unwrap();
        let f = ia
            .perguntar(
                "groq",
                &json!({ "dados": r.dados, "falhar": "Groq recusou: teste" }),
                Duration::from_secs(30),
            )
            .await
            .unwrap_err();
        assert_eq!(f.mensagem, "Groq recusou: teste");
        let gravado: Value = serde_json::from_str(&uso_gravado(&r.dados, &pc).unwrap()).unwrap();
        assert_eq!(gravado["pedidos"], json!(4));
        assert_eq!(gravado["tokens"], json!(30));
        assert_eq!(gravado["dia"].as_str().unwrap().len(), 10);
        assert_eq!(gravado["groq"]["restantesDia"], json!(5));
    }
}
