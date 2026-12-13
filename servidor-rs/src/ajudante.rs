//! Ajudantes em Node: o que o servidor em Rust ainda não faz sozinho (ler e gerar .xlsx, o rascunho no Outlook do
//! PC, o preenchimento do Zeev) roda no mesmo código de server/, chamado por um script de `servidor-rs/ajudante/`
//! (ou de `CENTRAL_AJUDANTE_DIR`): `node <pasta>/<nome>.mjs` recebe o pedido em JSON no stdin e responde uma vez,
//! em JSON no stdout (protocolo em ajudante/comum.mjs). O processo tem prazo: passou dele, é encerrado e nada fica
//! rodando, nem os netos (o processo sobe em grupo próprio e o prazo encerra a árvore por `processo::matar_arvore`).

use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::http::StatusCode;
use serde_json::Value;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWriteExt};
use tokio::process::Command;

use crate::config_central::raiz_app;
use crate::erro::Erro;
use crate::processo;

/// O que deu errado: a mensagem que o Node responderia (`e.message`) e a cadeia de classes do erro, quando veio do
/// código de server/; falha do próprio ajudante (sem node, prazo, resposta quebrada) vem sem classes, com mensagem
/// fixa. O stderr do ajudante nunca entra na mensagem (ela chega ao corpo das rotas, ao log da tarefa da coleta e
/// à auditoria, e o ajudante herda o ambiente com as senhas): a cauda dele fica em `detalhe`, que só vai para o log
/// do servidor.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Falha {
    pub mensagem: String,
    pub classes: Vec<String>,
    pub detalhe: Option<String>,
}

impl Falha {
    /// Falha com a mensagem dada, sem classes nem detalhe.
    pub fn nova(mensagem: impl Into<String>) -> Self {
        Self {
            mensagem: mensagem.into(),
            classes: Vec::new(),
            detalhe: None,
        }
    }

    fn infra(mensagem: String) -> Self {
        Self::nova(mensagem)
    }

    fn de(&self, classe: &str) -> bool {
        self.classes.iter().any(|c| c == classe)
    }

    /// O status que o `tratar` de server/server.mjs daria a esse erro: validação e JSON inválido 400, conflito
    /// 409, o resto 500.
    pub fn erro_do_tratar(&self) -> Erro {
        let status = if self.de("ErroValidacao") || self.de("SyntaxError") {
            StatusCode::BAD_REQUEST
        } else if self.de("ErroConflito") {
            StatusCode::CONFLICT
        } else {
            StatusCode::INTERNAL_SERVER_ERROR
        };
        Erro::novo(status, self.mensagem.clone())
    }
}

/// A pasta dos scripts: `CENTRAL_AJUDANTE_DIR` ou `servidor-rs/ajudante` na raiz do app.
pub fn pasta() -> PathBuf {
    std::env::var_os("CENTRAL_AJUDANTE_DIR")
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| raiz_app().join("servidor-rs").join("ajudante"))
}

/// Roda o ajudante `nome` da pasta padrão.
pub async fn rodar(nome: &str, pedido: &Value, prazo: Duration) -> Result<Value, Falha> {
    rodar_em(&pasta(), nome, pedido, prazo).await
}

/// Teto da saída do ajudante (o `maxBuffer` do execFile do Node).
#[derive(Debug, Clone, Copy)]
pub struct Limites {
    pub stdout: usize,
    pub stderr: usize,
}

pub const LIMITES: Limites = Limites {
    stdout: 64 << 20,
    stderr: 1 << 20,
};

/// Roda `node <pasta>/<nome>.mjs` com `pedido` no stdin e devolve o `r` da resposta.
pub async fn rodar_em(
    pasta: &Path,
    nome: &str,
    pedido: &Value,
    prazo: Duration,
) -> Result<Value, Falha> {
    rodar_em_com(pasta, nome, pedido, prazo, LIMITES).await
}

/// [`rodar_em`] com o teto da saída dado.
pub async fn rodar_em_com(
    pasta: &Path,
    nome: &str,
    pedido: &Value,
    prazo: Duration,
    limites: Limites,
) -> Result<Value, Falha> {
    rodar_vigiado(pasta, nome, pedido, prazo, limites, &[], Arc::new(()))
        .await
        .resultado
}

/// Variável de ambiente do processo do ajudante: `Some` põe, `None` tira (os testes da IA trocam o Claude e tiram
/// a chave do Groq só no ajudante, sem mexer no ambiente do servidor).
pub type Ambiente = Vec<(String, Option<OsString>)>;

/// O que o ajudante respondeu: o resultado e, à parte, o uso da IA que ele contou (`uso` do protocolo, ver
/// ajudante/uso-ia.mjs), que vem tanto no acerto quanto no erro.
#[derive(Debug)]
pub struct Resposta {
    pub resultado: Result<Value, Falha>,
    pub uso: Option<Value>,
}

/// Como [`rodar_em`], com o ambiente do processo ajustado e o `uso` da resposta.
pub async fn rodar_com_uso(
    pasta: &Path,
    nome: &str,
    pedido: &Value,
    prazo: Duration,
    ambiente: &[(String, Option<OsString>)],
) -> Resposta {
    rodar_vigiado(pasta, nome, pedido, prazo, LIMITES, ambiente, Arc::new(())).await
}

impl From<Falha> for Resposta {
    fn from(f: Falha) -> Self {
        Self {
            resultado: Err(f),
            uso: None,
        }
    }
}

/// O corpo de [`rodar_em_com`]; cada tarefa de leitura segura um clone de `vigia` enquanto vive (os testes
/// conferem que nenhuma sobra).
async fn rodar_vigiado(
    pasta: &Path,
    nome: &str,
    pedido: &Value,
    prazo: Duration,
    limites: Limites,
    ambiente: &[(String, Option<OsString>)],
    vigia: Arc<()>,
) -> Resposta {
    let script = pasta.join(format!("{nome}.mjs")); // texto
    let mut cmd = Command::new("node");
    for (k, v) in ambiente {
        match v {
            Some(v) => cmd.env(k, v),
            None => cmd.env_remove(k),
        };
    }
    cmd.arg(&script)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    // grupo próprio fora do Windows, sem janela no Windows: o prazo encerra a árvore inteira
    processo::preparar(&mut cmd);
    let mut filho = match cmd.spawn() {
        Ok(f) => f,
        Err(e) => {
            return Falha::infra(format!("Não deu para rodar o node ({nome}): {e}")).into();
            // texto
        }
    };

    let entrada = crate::json_js::texto(pedido);
    // stdin, stdout e stderr andam juntos (pedido grande e aviso grande no stderr não se esperam); a leitura vai
    // para um buffer próprio, que fica com o que chegou mesmo se um neto (Chrome, cscript) segurar o cano
    let escrita = filho.stdin.take().map(|mut s| {
        tokio::spawn(async move {
            // ajudante que sai sem ler tudo fecha o cano: a resposta dele é que decide
            let _ = s.write_all(entrada.as_bytes()).await;
        })
    });
    let out = Arc::new(Mutex::new(Lido::default()));
    let err = Arc::new(Mutex::new(Lido::default()));
    let leitores = [
        filho
            .stdout
            .take()
            .map(|s| tokio::spawn(ler(s, out.clone(), limites.stdout, vigia.clone()))),
        filho
            .stderr
            .take()
            .map(|s| tokio::spawn(ler(s, err.clone(), limites.stderr, vigia.clone()))),
    ];
    // escritor e leitores são abortados ao sair daqui, por qualquer caminho (prazo, folga ou pedido largado): um
    // neto que segura o cano não os mantém vivos
    let _tarefas = Abortar(
        escrita
            .iter()
            .chain(leitores.iter().flatten())
            .map(|t| t.abort_handle())
            .collect(),
    );
    // o fim do ajudante é a saída do processo, não o fim do cano
    let resultado = tokio::time::timeout(prazo, filho.wait()).await;
    let status = match resultado {
        Ok(s) => s,
        Err(_) => {
            // a árvore inteira (netos como o Chrome do MCP ou o cscript), com a espera correndo junto para colher o
            // filho assim que ele morre; o kill no fim é a garantia se a árvore não levou o próprio filho
            if let Some(pid) = filho.id() {
                let espera = tokio::time::timeout(processo::GRACA + FOLGA_LEITURA, filho.wait());
                let _ = tokio::join!(processo::matar_arvore(pid, processo::GRACA), espera);
            }
            let _ = filho.kill().await;
            return Falha::infra(format!(
                // texto
                "O ajudante {nome} passou de {} s sem responder e foi encerrado",
                prazo.as_secs()
            ))
            .into();
        }
    };
    // o que já está no cano entra; quem ainda o segura depois disso fica para trás
    let ate = tokio::time::Instant::now() + FOLGA_LEITURA;
    for l in leitores.into_iter().flatten() {
        // passou da folga: a tarefa é abortada pelo `_tarefas`; o que importa já está no buffer
        let _ = tokio::time::timeout_at(ate, l).await;
    }
    drop(_tarefas);
    let tirar =
        |l: &Arc<Mutex<Lido>>| std::mem::take(&mut *l.lock().unwrap_or_else(|e| e.into_inner()));
    let (out, err) = (tirar(&out), tirar(&err));
    let como = || {
        status
            .as_ref()
            .map(|s| s.to_string()) // texto
            .unwrap_or_else(|e| e.to_string()) // texto
    };
    if let Some(teto) = [(&out, limites.stdout), (&err, limites.stderr)]
        .iter()
        .find(|(l, _)| l.passou)
        .map(|(_, t)| *t)
    {
        return quebrado(
            nome,
            &como(),
            Some(&format!("a saída passou de {teto} bytes")), // texto
            None,
        )
        .into();
    }
    let (out, err) = (out.bytes, err.bytes);

    let texto = String::from_utf8_lossy(&out);
    let resposta: Option<Value> = serde_json::from_str(texto.trim()).ok();
    let uso = resposta
        .as_ref()
        .and_then(|r| r.get("uso"))
        .filter(|u| !u.is_null())
        .cloned();
    let resultado = match resposta {
        Some(r) if r.get("ok") == Some(&Value::Bool(true)) => {
            Ok(r.get("r").cloned().unwrap_or(Value::Null))
        }
        Some(r) if r.get("ok") == Some(&Value::Bool(false)) => Err(Falha {
            mensagem: r
                .get("erro")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string(), // texto
            classes: r
                .get("classes")
                .and_then(Value::as_array)
                .map(|l| {
                    l.iter()
                        .filter_map(|c| c.as_str().map(str::to_string))
                        .collect()
                })
                .unwrap_or_default(),
            detalhe: None,
        }),
        _ => {
            let erro = String::from_utf8_lossy(&err);
            Err(quebrado(nome, &como(), None, cauda(&erro)))
        }
    };
    if let Err(Falha {
        mensagem,
        detalhe: Some(d),
        ..
    }) = &resultado
    {
        // só o log do servidor (a saída do processo) vê o stderr do ajudante
        eprintln!("ajudante {nome}: {mensagem}; stderr: {d}"); // texto
    }
    Resposta { resultado, uso }
}

/// Teto, em bytes, da cauda do stderr que vai para o log do servidor.
pub const TETO_DETALHE: usize = 2048;

/// O fim do stderr (onde o Node põe a linha do erro e a pilha), até [`TETO_DETALHE`] bytes; vazio vira `None`.
fn cauda(erro: &str) -> Option<String> {
    let t = erro.trim();
    if t.is_empty() {
        return None;
    }
    let mut i = t.len().saturating_sub(TETO_DETALHE);
    while !t.is_char_boundary(i) {
        i += 1;
    }
    Some(t[i..].to_string()) // texto
}

/// O que um cano trouxe, até o teto; `passou` se veio mais (o resto é lido e jogado fora, para o ajudante não
/// travar escrevendo).
#[derive(Default)]
struct Lido {
    bytes: Vec<u8>,
    passou: bool,
}

/// Aborta as tarefas ao ser largado (o JoinHandle largado só solta a tarefa, não a para).
struct Abortar(Vec<tokio::task::AbortHandle>);

impl Drop for Abortar {
    fn drop(&mut self) {
        for t in &self.0 {
            t.abort();
        }
    }
}

/// Quanto se espera o resto da saída depois que o processo saiu.
const FOLGA_LEITURA: Duration = Duration::from_millis(500);

async fn ler(
    mut cano: impl AsyncRead + Unpin,
    destino: Arc<Mutex<Lido>>,
    teto: usize,
    _vigia: Arc<()>,
) {
    let mut pedaco = vec![0u8; 64 * 1024];
    loop {
        match cano.read(&mut pedaco).await {
            Ok(0) | Err(_) => return,
            Ok(n) => {
                let mut l = destino.lock().unwrap_or_else(|e| e.into_inner());
                if l.bytes.len() + n > teto {
                    l.passou = true;
                } else {
                    l.bytes.extend_from_slice(&pedaco[..n]);
                }
            }
        }
    }
}

/// A resposta que não deu para usar (saída que não é o JSON do protocolo, ou grande demais). `motivo` é um texto
/// fixo do servidor; `detalhe`, a cauda do stderr, fica fora da mensagem.
fn quebrado(nome: &str, como: &str, motivo: Option<&str>, detalhe: Option<String>) -> Falha {
    let mut f = Falha::infra(format!(
        // texto
        "O ajudante {nome} não respondeu ({como}){}",
        motivo.map(|m| format!(": {m}")).unwrap_or_default() // texto
    ));
    f.detalhe = detalhe;
    f
}

#[cfg(test)]
mod testes {
    use super::*;
    use serde_json::json;

    const COMUM: &str = include_str!("../ajudante/comum.mjs");

    /// Pasta com o comum.mjs de verdade e um ajudante de teste.
    fn pasta_de_teste(nome: &str, corpo: &str) -> tempfile::TempDir {
        let t = tempfile::tempdir().unwrap();
        std::fs::write(t.path().join("comum.mjs"), COMUM).unwrap();
        std::fs::write(t.path().join(format!("{nome}.mjs")), corpo).unwrap();
        t
    }

    #[tokio::test]
    async fn devolve_o_r_e_a_classe_do_erro() {
        let t = pasta_de_teste(
            "eco",
            r#"import { atender } from "./comum.mjs"
class ErroValidacao extends Error {}
class ErroRepetido extends (class ErroConflito extends Error {}) {}
await atender(async p => {
  if (p.lancar === "validacao") throw new ErroValidacao("Preencha o nome")
  if (p.lancar === "conflito") throw new ErroRepetido("Acabou de abrir")
  if (p.lancar) throw new Error(p.lancar)
  return { eco: p.texto }
})
"#,
        );
        let prazo = Duration::from_secs(30);
        let r = rodar_em(t.path(), "eco", &json!({ "texto": "ação" }), prazo).await;
        assert_eq!(r, Ok(json!({ "eco": "ação" })));

        let f = rodar_em(t.path(), "eco", &json!({ "lancar": "validacao" }), prazo)
            .await
            .unwrap_err();
        assert_eq!(f.mensagem, "Preencha o nome");
        assert_eq!(f.erro_do_tratar().status, StatusCode::BAD_REQUEST);

        let f = rodar_em(t.path(), "eco", &json!({ "lancar": "conflito" }), prazo)
            .await
            .unwrap_err();
        assert_eq!(f.erro_do_tratar().status, StatusCode::CONFLICT);

        let f = rodar_em(t.path(), "eco", &json!({ "lancar": "quebrou" }), prazo)
            .await
            .unwrap_err();
        assert_eq!(f.mensagem, "quebrou");
        assert_eq!(f.erro_do_tratar().status, StatusCode::INTERNAL_SERVER_ERROR);
    }

    #[tokio::test]
    async fn prazo_encerra_o_processo() {
        let t = pasta_de_teste(
            "lento",
            r#"import fs from "node:fs"
fs.writeFileSync(new URL("./pid.txt", import.meta.url), String(process.pid))
setTimeout(() => {}, 60000)
"#,
        );
        let inicio = std::time::Instant::now();
        let f = rodar_em(t.path(), "lento", &json!({}), Duration::from_secs(2))
            .await
            .unwrap_err();
        assert!(inicio.elapsed() < Duration::from_secs(10));
        assert!(f.mensagem.contains("passou de 2 s"), "{}", f.mensagem);
        // o processo não ficou para trás
        let pid = std::fs::read_to_string(t.path().join("pid.txt")).unwrap();
        #[cfg(unix)]
        assert!(
            !Path::new(&format!("/proc/{pid}")).exists(),
            "pid {pid} vivo"
        );
        let _ = pid;
    }

    /// Pendência da etapa 4: o prazo matava só o node do ajudante e os netos ficavam vivos.
    #[cfg(unix)]
    #[tokio::test]
    async fn prazo_mata_o_neto_do_ajudante() {
        let t = pasta_de_teste(
            "avo",
            r#"import fs from "node:fs"
import { spawn } from "node:child_process"
const dorme = ["-e", "setTimeout(() => {}, 60000)"]
const a = spawn(process.execPath, dorme, { stdio: "inherit" })
const b = spawn(process.execPath, dorme, { stdio: "ignore", detached: true })
fs.writeFileSync(new URL("./netos.txt", import.meta.url), `${a.pid} ${b.pid}`)
setTimeout(() => {}, 60000)
"#,
        );
        let inicio = std::time::Instant::now();
        let f = rodar_em(t.path(), "avo", &json!({}), Duration::from_secs(2))
            .await
            .unwrap_err();
        assert!(f.mensagem.contains("passou de 2 s"), "{}", f.mensagem);
        assert!(inicio.elapsed() < Duration::from_secs(10));
        let netos = std::fs::read_to_string(t.path().join("netos.txt")).unwrap();
        for n in netos.split_whitespace() {
            let n: i32 = n.parse().unwrap();
            assert!(
                crate::processo::testes::morre_logo(n).await,
                "neto {n} vivo"
            );
        }
    }

    #[tokio::test]
    async fn ajudante_que_quebra_ou_falta() {
        let t = pasta_de_teste(
            "quebra",
            "process.stderr.write('deu ruim\\n'); process.exit(3)\n",
        );
        let f = rodar_em(t.path(), "quebra", &json!({}), Duration::from_secs(30))
            .await
            .unwrap_err();
        // a mensagem é fixa; o stderr fica só no detalhe (que vai para o log do servidor)
        assert_eq!(
            f.mensagem,
            "O ajudante quebra não respondeu (exit status: 3)"
        );
        assert_eq!(f.detalhe.as_deref(), Some("deu ruim"));
        assert!(f.classes.is_empty());
        let f = rodar_em(t.path(), "nao-existe", &json!({}), Duration::from_secs(30))
            .await
            .unwrap_err();
        assert!(f
            .mensagem
            .starts_with("O ajudante nao-existe não respondeu"));
    }

    /// Pendência da onda final (I1): o stderr do ajudante (que herda o ambiente com as senhas) nunca vai na
    /// mensagem, que chega ao corpo das rotas e ao log da tarefa; fica no detalhe, cortado em [`TETO_DETALHE`].
    #[tokio::test]
    async fn stderr_do_ajudante_nunca_vai_na_mensagem() {
        let segredo = "chave-inventada-que-vazaria-0001";
        for (nome, corpo) in [
            (
                "erro-de-import",
                format!("process.stderr.write('x\\nError: {segredo}\\n    at algum lugar\\n'); process.exit(1)\n"),
            ),
            (
                "ultima-linha",
                format!("process.stderr.write('{segredo}\\n'); process.exit(2)\n"),
            ),
            (
                "falador-de-stderr",
                format!("process.stderr.write('{segredo}' + 'y'.repeat(10000) + '\\n'); process.exit(4)\n"),
            ),
        ] {
            let t = pasta_de_teste(nome, &corpo);
            let f = rodar_em(t.path(), nome, &json!({}), Duration::from_secs(30))
                .await
                .unwrap_err();
            assert!(!f.mensagem.contains(segredo), "{nome}: {}", f.mensagem);
            assert!(
                f.mensagem.starts_with(&format!("O ajudante {nome} não respondeu (")),
                "{}",
                f.mensagem
            );
            let d = f.detalhe.unwrap_or_default();
            assert!(d.len() <= TETO_DETALHE, "{nome}: {} bytes", d.len());
            assert!(!d.is_empty(), "{nome}");
        }
    }

    #[tokio::test]
    async fn planilha_de_materiais_usa_o_codigo_do_node() {
        // o ajudante de verdade, na pasta do repositório (o contêiner dos testes tem o repositório e o node)
        let pasta = Path::new(env!("CARGO_MANIFEST_DIR")).join("ajudante");
        let dados = tempfile::tempdir().unwrap();
        let r = rodar_em(
            &pasta,
            "planilha-materiais",
            &json!({ "acao": "modelos", "dados": dados.path() }),
            Duration::from_secs(60),
        )
        .await;
        if let Err(f) = &r {
            // sem o node_modules do repositório (exceljs) não há como gerar planilha: o teste não prova nada
            if f.detalhe
                .as_deref()
                .is_some_and(|d| d.contains("Cannot find"))
            {
                return;
            }
        }
        assert_eq!(
            r,
            Ok(json!({ "tag": null, "codigo": null, "reserva": null }))
        );
        let f = rodar_em(
            &pasta,
            "planilha-materiais",
            &json!({ "acao": "validarModelo", "tipo": "tag", "base64": "dGV4dG8=" }),
            Duration::from_secs(60),
        )
        .await
        .unwrap_err();
        assert_eq!(f.mensagem, "Não consegui abrir como planilha (.xlsx)");
    }

    #[tokio::test]
    async fn neto_com_o_cano_aberto_nao_vira_prazo() {
        // o ajudante abre um processo (como o Chrome do MCP ou o cscript) que herda stdout e stderr e fica vivo
        let t = pasta_de_teste(
            "neto",
            r#"import { spawn } from "node:child_process"
import { atender } from "./comum.mjs"
spawn(process.execPath, ["-e", "setTimeout(() => {}, 8000)"], { stdio: "inherit", detached: true }).unref()
await atender(async () => ({ feito: true }))
"#,
        );
        let inicio = std::time::Instant::now();
        let r = rodar_em(t.path(), "neto", &json!({}), Duration::from_secs(6)).await;
        assert_eq!(r, Ok(json!({ "feito": true })));
        assert!(
            inicio.elapsed() < Duration::from_secs(4),
            "{:?}",
            inicio.elapsed()
        );
    }

    #[tokio::test]
    async fn pedido_grande_com_stderr_cheio_nao_trava() {
        // escreve 256 KiB no stderr antes de ler o stdin: com a escrita antes da leitura, os dois lados esperam
        let t = pasta_de_teste(
            "verborragico",
            r#"import { atender } from "./comum.mjs"
await new Promise(ok => process.stderr.write("x".repeat(256 * 1024) + "\n", ok))
await atender(async p => ({ tamanho: p.texto.length }))
"#,
        );
        let texto = "y".repeat(4 << 20);
        let r = rodar_em(
            t.path(),
            "verborragico",
            &json!({ "texto": texto }),
            Duration::from_secs(8),
        )
        .await;
        assert_eq!(r, Ok(json!({ "tamanho": 4 << 20 })));
    }

    #[tokio::test]
    async fn saida_acima_do_teto_e_resposta_quebrada() {
        let t = pasta_de_teste(
            "falador",
            r#"import { atender } from "./comum.mjs"
await atender(async () => ({ muito: "z".repeat(10000) }))
"#,
        );
        let f = rodar_em_com(
            t.path(),
            "falador",
            &json!({}),
            Duration::from_secs(30),
            Limites {
                stdout: 1024,
                stderr: 1024,
            },
        )
        .await
        .unwrap_err();
        assert!(
            f.mensagem.starts_with("O ajudante falador não respondeu"),
            "{}",
            f.mensagem
        );
        assert!(
            f.mensagem.contains("passou de 1024 bytes"),
            "{}",
            f.mensagem
        );
    }

    #[tokio::test]
    async fn neto_que_continua_escrevendo_nao_prende_os_leitores() {
        // o neto herda o stderr e escreve sem parar depois que o ajudante saiu (o Chrome do MCP, por exemplo)
        let t = pasta_de_teste(
            "neto-falante",
            r#"import { spawn } from "node:child_process"
import { atender } from "./comum.mjs"
spawn(process.execPath, ["-e", "setInterval(() => process.stderr.write('x'.repeat(1000)), 10); setTimeout(() => process.exit(), 4000)"], { stdio: "inherit", detached: true }).unref()
await atender(async () => ({ feito: true }))
"#,
        );
        let vigia = Arc::new(());
        let r = rodar_vigiado(
            t.path(),
            "neto-falante",
            &json!({}),
            Duration::from_secs(10),
            LIMITES,
            &[],
            vigia.clone(),
        )
        .await
        .resultado;
        assert_eq!(r, Ok(json!({ "feito": true })));
        // abortada, a tarefa larga o clone do vigia logo
        tokio::time::sleep(Duration::from_millis(300)).await;
        assert_eq!(Arc::strong_count(&vigia), 1, "leitor ainda vivo");
    }
}
