//! Processo filho com a árvore inteira (porte de `opcoesDoFilho`, `tabelaProc`, `descendentes`, `inicioDoProcesso`
//! e `matarArvore` de server/atualizacao.mjs). Fora do Windows o filho sobe num grupo de processos próprio (o
//! `detached` do Node): o grupo inteiro (node, filhos, navegador headless) pode ser encerrado de uma vez. No Windows,
//! `taskkill /T /F`, como sempre.

use std::collections::HashMap;
use std::ffi::OsString;
use std::io;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use tokio::io::{AsyncRead, AsyncReadExt};
use tokio::process::{Child, Command};
use tokio::sync::mpsc;

/// Folga entre o SIGTERM e o SIGKILL (o `GRACA_MS` do Node).
pub const GRACA: Duration = Duration::from_millis(3000);

/// O que rodar: `env` `None` herda o ambiente do servidor; `Some` é o ambiente inteiro do filho (o `env` do spawn).
#[cfg_attr(not(test), allow(dead_code))]
pub struct Comando {
    pub programa: OsString,
    pub args: Vec<OsString>,
    pub cwd: PathBuf,
    pub env: Option<HashMap<String, String>>,
}

/// O filho que subiu. `inicio_proc` é o início do processo no /proc (só fora do Windows), para a trava reconhecer o
/// mesmo processo depois de uma queda do servidor.
#[cfg_attr(not(test), allow(dead_code))]
pub struct Filho {
    pub pid: u32,
    pub inicio_proc: Option<String>,
    filho: Child,
    saida: Option<mpsc::UnboundedReceiver<String>>,
}

#[cfg_attr(not(test), allow(dead_code))]
impl Filho {
    /// Pedaços do stdout e do stderr na ordem em que chegam, sem esperar fim de linha (o `on("data")` do Node). O
    /// canal fecha quando os dois canos fecham (um neto que herdou o cano o mantém aberto). Só a primeira chamada
    /// recebe; as outras devolvem um canal já fechado.
    pub fn saida(&mut self) -> mpsc::UnboundedReceiver<String> {
        self.saida
            .take()
            .unwrap_or_else(|| mpsc::unbounded_channel().1)
    }

    /// Espera o processo sair (não o fim dos canos): o código, ou `None` se morreu por sinal ou a espera falhou.
    /// Enquanto se mata a árvore, deixe esta espera correndo junto: ela colhe o filho assim que ele morre (zumbi
    /// ainda responde ao `kill(pid, 0)` e faria a folga inteira passar).
    pub async fn esperar(&mut self) -> Option<i32> {
        self.filho.wait().await.ok().and_then(|s| s.code())
    }
}

/// Opções do spawn de todo filho (o `opcoesDoFilho` do Node): grupo próprio fora do Windows, sem janela no Windows.
pub fn preparar(cmd: &mut Command) {
    #[cfg(unix)]
    cmd.process_group(0);
    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW, o windowsHide do Node
}

/// Sobe o filho com stdout e stderr lidos por [`Filho::saida`]; o stdin fica fechado (nenhum passo lê dele).
#[cfg_attr(not(test), allow(dead_code))]
pub fn iniciar(c: &Comando) -> io::Result<Filho> {
    let mut cmd = Command::new(&c.programa);
    cmd.args(&c.args)
        .current_dir(&c.cwd)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if let Some(env) = &c.env {
        cmd.env_clear().envs(env);
    }
    preparar(&mut cmd);
    let mut filho = cmd.spawn()?;
    let pid = filho.id().unwrap_or(0);
    let inicio_proc = if cfg!(windows) {
        None
    } else {
        inicio_do_processo(pid, Path::new("/proc"))
    };
    let (tx, rx) = mpsc::unbounded_channel();
    if let Some(s) = filho.stdout.take() {
        tokio::spawn(repassar(s, tx.clone()));
    }
    if let Some(s) = filho.stderr.take() {
        tokio::spawn(repassar(s, tx));
    }
    Ok(Filho {
        pid,
        inicio_proc,
        filho,
        saida: Some(rx),
    })
}

/// Lê um cano e manda cada pedaço como texto; um caractere UTF-8 partido entre duas leituras espera a seguinte.
async fn repassar(mut cano: impl AsyncRead + Unpin, tx: mpsc::UnboundedSender<String>) {
    let mut pedaco = vec![0u8; 64 * 1024];
    let mut resto: Vec<u8> = Vec::new();
    loop {
        let n = match cano.read(&mut pedaco).await {
            Ok(0) | Err(_) => break,
            Ok(n) => n,
        };
        resto.extend_from_slice(&pedaco[..n]);
        // até 3 bytes do fim podem ser o começo de um caractere que continua na próxima leitura
        let corte = match std::str::from_utf8(&resto) {
            Ok(_) => resto.len(),
            Err(e) if e.error_len().is_none() => e.valid_up_to(),
            Err(_) => resto.len(),
        };
        if corte == 0 {
            continue;
        }
        let texto = String::from_utf8_lossy(&resto[..corte]).into_owned();
        resto.drain(..corte);
        if tx.send(texto).is_err() {
            // ninguém ouve: segue lendo e jogando fora, para o filho não travar escrevendo
            resto.clear();
        }
    }
    if !resto.is_empty() {
        let _ = tx.send(String::from_utf8_lossy(&resto).into_owned());
    }
}

/// Início do processo (campo 22 do /proc/<pid>/stat, em ticks desde o boot): identifica o processo mesmo com pid
/// reaproveitado; `None` sem /proc.
pub fn inicio_do_processo(pid: u32, raiz: &Path) -> Option<String> {
    let stat = std::fs::read_to_string(raiz.join(pid.to_string()).join("stat")).ok()?;
    campos_do_stat(&stat).get(19).map(|c| c.to_string())
}

/// Campos do stat a partir do 3º: "pid (nome) estado ppid pgrp ...". O nome pode ter espaço e parêntese, por isso a
/// partir do último ")". Índice 0 = campo 3 (estado); 19 = campo 22 (início do processo).
fn campos_do_stat(s: &str) -> Vec<&str> {
    let depois = s.rfind(')').map(|i| i + 2).unwrap_or(s.len());
    s.get(depois..).unwrap_or("").trim().split(' ').collect()
}

/// Uma linha da tabela de processos.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Proc {
    pub pid: i32,
    pub ppid: i32,
    pub pgrp: i32,
    pub inicio: String,
}

/// Processos do /proc (Linux); vazio sem /proc.
#[cfg_attr(not(unix), allow(dead_code))]
pub fn tabela_proc(raiz: &Path) -> Vec<Proc> {
    let Ok(nomes) = std::fs::read_dir(raiz) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for n in nomes.flatten() {
        let Some(pid) = n
            .file_name()
            .to_str()
            .filter(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit()))
            .and_then(|s| s.parse::<i32>().ok())
        else {
            continue;
        };
        // saiu no meio da leitura: fica de fora
        let Ok(stat) = std::fs::read_to_string(n.path().join("stat")) else {
            continue;
        };
        let c = campos_do_stat(&stat);
        let num = |i: usize| c.get(i).and_then(|v| v.parse::<i32>().ok());
        if let (Some(ppid), Some(pgrp)) = (num(1), num(2)) {
            out.push(Proc {
                pid,
                ppid,
                pgrp,
                inicio: c.get(19).map(|v| v.to_string()).unwrap_or_default(),
            });
        }
    }
    out
}

/// Todos os descendentes de `pid` na tabela.
#[cfg_attr(not(unix), allow(dead_code))]
pub fn descendentes(pid: i32, tabela: &[Proc]) -> Vec<Proc> {
    let mut filhos: HashMap<i32, Vec<&Proc>> = HashMap::new();
    for p in tabela {
        filhos.entry(p.ppid).or_default().push(p);
    }
    let mut out = Vec::new();
    let mut pilha = vec![pid];
    while let Some(atual) = pilha.pop() {
        for f in filhos.get(&atual).into_iter().flatten() {
            out.push((*f).clone());
            pilha.push(f.pid);
        }
    }
    out
}

/// pid que pode receber sinal: maior que 1 e não o do próprio servidor.
#[cfg_attr(not(unix), allow(dead_code))]
fn pid_valido(pid: i32, eu: i32) -> bool {
    pid > 1 && pid != eu
}

/// O servidor e os ancestrais dele na tabela (ppid acima a partir de `eu`): nunca recebem sinal.
#[cfg_attr(not(unix), allow(dead_code))]
fn protegidos(tab: &[Proc], eu: i32) -> Vec<i32> {
    let por_pid: HashMap<i32, &Proc> = tab.iter().map(|p| (p.pid, p)).collect();
    let mut out = vec![eu];
    let mut p = por_pid.get(&eu);
    while let Some(atual) = p {
        if atual.ppid <= 0 || out.contains(&atual.ppid) {
            break;
        }
        out.push(atual.ppid);
        p = por_pid.get(&atual.ppid);
    }
    out
}

/// Quem recebe o quê: `primeiro` leva o SIGTERM (o grupo do filho, ou só o pid se o grupo não é seguro); `alvos`
/// (grupos negativos, depois pids) levam o SIGKILL se sobreviverem à folga.
#[derive(Debug, PartialEq, Eq)]
struct Plano {
    primeiro: i32,
    alvos: Vec<i32>,
}

/// O plano do `matarArvore`, linha a linha; `None` quando não há a quem mandar sinal.
#[cfg_attr(not(unix), allow(dead_code))]
fn plano(pid: i32, tab: &[Proc], eu: i32) -> Option<Plano> {
    if !pid_valido(pid, eu) {
        return None;
    }
    let guardados = protegidos(tab, eu);
    if guardados.contains(&pid) {
        return None;
    }
    let desc: Vec<Proc> = descendentes(pid, tab)
        .into_iter()
        .filter(|d| pid_valido(d.pid, eu) && !guardados.contains(&d.pid))
        .collect();
    let grupo_seguro = |g: i32| {
        g > 1
            && !tab
                .iter()
                .any(|p| p.pgrp == g && guardados.contains(&p.pid))
    };
    // sem /proc (outro Unix): o filho subiu em grupo próprio, o grupo dele é o pid
    let grupos: Vec<i32> = if tab.is_empty() {
        vec![pid]
    } else {
        let mut g: Vec<i32> = Vec::new();
        for x in std::iter::once(pid).chain(desc.iter().map(|d| d.pgrp)) {
            if !g.contains(&x) {
                g.push(x);
            }
        }
        g.into_iter()
            .filter(|&g| grupo_seguro(g) && tab.iter().any(|p| p.pgrp == g))
            .collect()
    };
    let alvos = grupos
        .iter()
        .map(|g| -g)
        .chain(std::iter::once(pid))
        .chain(desc.iter().map(|d| d.pid).filter(|p| !grupos.contains(p)))
        .collect();
    Some(Plano {
        primeiro: if grupos.contains(&pid) { -pid } else { pid },
        alvos,
    })
}

/// Encerra o processo e tudo o que ele abriu (cscript do SAP, Chrome do Zeev, Chromium do Rainbow). Fora do
/// Windows: lista de descendentes antes, SIGTERM no grupo do filho, folga e SIGKILL no que sobrou (o grupo do filho e
/// o de cada descendente: o Playwright abre o navegador num grupo próprio). Nunca recebem sinal: pid inválido, 1, o
/// próprio servidor, os ancestrais dele e qualquer grupo em que um deles esteja.
#[cfg_attr(windows, allow(unused_variables))]
pub async fn matar_arvore(pid: u32, graca: Duration) {
    let Ok(pid) = i32::try_from(pid) else {
        return;
    };
    let eu = i32::try_from(std::process::id()).unwrap_or(i32::MAX);
    #[cfg(windows)]
    {
        if !pid_valido(pid, eu) {
            return;
        }
        // código que só compila no PC: o taskkill de sempre, sem janela, erro ignorado (processo que já saiu)
        let mut cmd = Command::new("taskkill");
        cmd.args(["/PID", &pid.to_string(), "/T", "/F"])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        preparar(&mut cmd);
        let _ = cmd.status().await;
    }
    #[cfg(unix)]
    {
        let tab = tabela_proc(Path::new("/proc"));
        let Some(p) = plano(pid, &tab, eu) else {
            return;
        };
        sinal(p.primeiro, libc::SIGTERM);
        let fim = tokio::time::Instant::now() + graca;
        while tokio::time::Instant::now() < fim && p.alvos.iter().any(|&a| sinal(a, 0)) {
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        for &a in &p.alvos {
            if sinal(a, 0) {
                sinal(a, libc::SIGKILL);
            }
        }
    }
}

/// `kill(alvo, sinal)`: alvo negativo é o grupo. Verdadeiro se o sinal foi entregue (0 só confere se existe).
#[cfg(unix)]
fn sinal(alvo: i32, sinal: i32) -> bool {
    // SAFETY: kill(2) só recebe inteiros; o plano nunca traz 0, -1, 1 nem o próprio servidor
    unsafe { libc::kill(alvo, sinal) == 0 }
}

#[cfg(test)]
pub(crate) mod testes {
    use super::*;

    fn p(pid: i32, ppid: i32, pgrp: i32) -> Proc {
        Proc {
            pid,
            ppid,
            pgrp,
            inicio: String::new(),
        }
    }

    #[test]
    fn descendentes_da_tabela() {
        let tab = [
            p(10, 1, 10),
            p(20, 10, 10),
            p(30, 20, 30),
            p(40, 30, 30),
            p(50, 1, 50),
            p(60, 50, 50),
        ];
        let mut d: Vec<i32> = descendentes(10, &tab).iter().map(|d| d.pid).collect();
        d.sort();
        assert_eq!(d, vec![20, 30, 40]);
        assert!(descendentes(40, &tab).is_empty());
    }

    #[test]
    fn plano_segue_o_node() {
        // coletor 100 (grupo próprio), filho 110 no mesmo grupo, navegador 120 num grupo próprio
        let tab = [
            p(5, 1, 5),
            p(100, 5, 100),
            p(110, 100, 100),
            p(120, 110, 120),
        ];
        assert_eq!(
            plano(100, &tab, 5),
            Some(Plano {
                primeiro: -100,
                alvos: vec![-100, -120, 100, 110],
            })
        );
        // sem /proc: o grupo é o pid
        assert_eq!(
            plano(100, &[], 5),
            Some(Plano {
                primeiro: -100,
                alvos: vec![-100, 100],
            })
        );
    }

    #[test]
    fn nunca_mata_o_proprio_servidor() {
        // servidor 50, filho de 40, filho de 30; 30 está no grupo 30
        let tab = [
            p(30, 1, 30),
            p(40, 30, 30),
            p(50, 40, 30),
            p(60, 50, 30),
            p(70, 60, 70),
        ];
        // pid inválido, 1, o próprio servidor e os ancestrais dele
        for alvo in [0, -3, 1, 50, 40, 30] {
            assert_eq!(plano(alvo, &tab, 50), None, "{alvo}");
        }
        // o filho 60 está no grupo do servidor: o grupo 30 nunca recebe sinal, só o pid; o neto tem grupo próprio
        assert_eq!(
            plano(60, &tab, 50),
            Some(Plano {
                primeiro: 60,
                alvos: vec![-70, 60],
            })
        );
    }

    #[cfg(unix)]
    fn script(t: &tempfile::TempDir, nome: &str, corpo: &str) -> Comando {
        std::fs::write(t.path().join(nome), corpo).unwrap();
        Comando {
            programa: "node".into(),
            args: vec![t.path().join(nome).into()],
            cwd: t.path().to_path_buf(),
            env: None,
        }
    }

    /// Vivo de verdade: existe e não é zumbi (no contêiner dos testes o PID 1 não colhe órfãos).
    #[cfg(unix)]
    pub(crate) fn vivo(pid: i32) -> bool {
        let stat = std::fs::read_to_string(format!("/proc/{pid}/stat"));
        match stat {
            Ok(s) => !s[s.rfind(')').unwrap() + 2..].starts_with('Z'),
            Err(_) => false,
        }
    }

    /// O SIGKILL é entregue sem esperar o processo sair (como no Node): sob carga o neto leva um instante.
    #[cfg(unix)]
    pub(crate) async fn morre_logo(pid: i32) -> bool {
        for _ in 0..40 {
            if !vivo(pid) {
                return true;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        false
    }

    /// Junta a saída até achar `marca`.
    #[cfg(unix)]
    async fn ler_ate(rx: &mut mpsc::UnboundedReceiver<String>, marca: &str) -> String {
        let mut tudo = String::new();
        while !tudo.contains(marca) {
            match tokio::time::timeout(Duration::from_secs(10), rx.recv()).await {
                Ok(Some(p)) => tudo.push_str(&p),
                _ => panic!("sem {marca:?} na saída: {tudo:?}"),
            }
        }
        tudo
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn matar_arvore_leva_o_neto() {
        // um neto no grupo do filho e outro num grupo próprio (o navegador do Playwright)
        let t = tempfile::tempdir().unwrap();
        let c = script(
            &t,
            "pai.mjs",
            r#"import { spawn } from "node:child_process"
const dorme = ["-e", "setTimeout(() => {}, 60000)"]
const a = spawn(process.execPath, dorme, { stdio: "ignore" })
const b = spawn(process.execPath, dorme, { stdio: "ignore", detached: true })
console.log(`netos ${a.pid} ${b.pid} fim`)
setTimeout(() => {}, 60000)
"#,
        );
        let mut f = iniciar(&c).unwrap();
        assert!(f.inicio_proc.is_some());
        let mut rx = f.saida();
        let linha = ler_ate(&mut rx, " fim").await;
        let netos: Vec<i32> = linha
            .split_whitespace()
            .filter_map(|x| x.parse().ok())
            .collect();
        assert_eq!(netos.len(), 2, "{linha}");
        assert!(netos.iter().all(|&n| vivo(n)));
        let pid = f.pid;
        let inicio = std::time::Instant::now();
        let (_, codigo) = tokio::join!(matar_arvore(pid, GRACA), f.esperar());
        assert_eq!(codigo, None);
        assert!(inicio.elapsed() < Duration::from_secs(8));
        for n in netos {
            assert!(morre_logo(n).await, "neto {n} vivo");
        }
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn filho_que_ignora_sigterm_morre_no_sigkill() {
        let t = tempfile::tempdir().unwrap();
        let c = script(
            &t,
            "teimoso.mjs",
            r#"process.on("SIGTERM", () => console.log("ignorei"))
console.log("pronto")
setInterval(() => {}, 1000)
"#,
        );
        let mut f = iniciar(&c).unwrap();
        let mut rx = f.saida();
        ler_ate(&mut rx, "pronto").await;
        let pid = f.pid;
        let inicio = std::time::Instant::now();
        let (_, codigo) = tokio::join!(matar_arvore(pid, Duration::from_millis(800)), f.esperar());
        assert_eq!(codigo, None);
        assert!(inicio.elapsed() >= Duration::from_millis(700));
        assert!(inicio.elapsed() < Duration::from_secs(5));
        assert!(morre_logo(pid as i32).await);
        ler_ate(&mut rx, "ignorei").await;
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn saida_chega_antes_do_fim() {
        // stdout e stderr, sem fim de linha, com o filho ainda dormindo
        let t = tempfile::tempdir().unwrap();
        let mut c = script(
            &t,
            "lento.mjs",
            r#"process.stdout.write("um " + process.env.CENTRAL_TESTE)
setTimeout(() => process.stderr.write(" dois"), 200)
setTimeout(() => process.exit(7), 8000)
"#,
        );
        let mut env: HashMap<String, String> = std::env::vars().collect();
        env.insert("CENTRAL_TESTE".into(), "ação".into());
        c.env = Some(env);
        let mut f = iniciar(&c).unwrap();
        let mut rx = f.saida();
        let inicio = std::time::Instant::now();
        let lido = ler_ate(&mut rx, "dois").await;
        assert_eq!(lido, "um ação dois");
        assert!(inicio.elapsed() < Duration::from_secs(5));
        assert!(vivo(f.pid as i32));
        matar_arvore(f.pid, GRACA).await;
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn esperar_da_o_codigo_e_a_saida_fecha() {
        let t = tempfile::tempdir().unwrap();
        let c = script(
            &t,
            "sai.mjs",
            "console.log(process.cwd()); process.exit(3)\n",
        );
        let mut f = iniciar(&c).unwrap();
        let mut rx = f.saida();
        assert_eq!(f.esperar().await, Some(3));
        let mut tudo = String::new();
        while let Some(p) = rx.recv().await {
            tudo.push_str(&p);
        }
        assert_eq!(
            tudo.trim(),
            t.path().canonicalize().unwrap().to_str().unwrap()
        );
        assert_eq!(
            inicio_do_processo(f.pid, Path::new("/proc")),
            None,
            "processo colhido não tem início"
        );
    }

    #[test]
    fn inicio_do_processo_le_o_campo_22() {
        let t = tempfile::tempdir().unwrap();
        std::fs::create_dir(t.path().join("123")).unwrap();
        let campos: Vec<String> = (3..=30).map(|i| format!("c{i}")).collect();
        std::fs::write(
            t.path().join("123/stat"),
            format!("123 (nome (com) espaço) {}\n", campos.join(" ")),
        )
        .unwrap();
        assert_eq!(inicio_do_processo(123, t.path()), Some("c22".into()));
        assert_eq!(inicio_do_processo(124, t.path()), None);
    }
}
