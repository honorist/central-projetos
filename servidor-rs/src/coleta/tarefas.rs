//! As tarefas de coleta (porte de `TAREFAS`, `AVULSAS`, `definicao`, `fontesDaRodada`, `passosNaPlataforma`,
//! `faltaLogin`, `alertaDeMemoria` e `avisoPlataforma` de server/atualizacao.mjs). Um coletor por sistema; cada um
//! tem a sua trava (o que não pode rodar duas vezes ao mesmo tempo). Os passos são os mesmos do Node: o coletor grava
//! a saída num JSON na pasta de trabalho e o `gravar-snapshot.mjs` da fonte a leva para `CENTRAL_DADOS`.

use std::path::Path;
use std::sync::LazyLock;

use regex::Regex;

/// Um passo: `node <scripts>/<script> ...args`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Passo {
    pub script: String,
    pub args: Vec<String>,
}

/// O que uma tarefa é: rótulo da tela, trava do sistema, tempo máximo próprio (minutos) e os passos.
#[derive(Debug, Clone, PartialEq)]
pub struct Def {
    pub rotulo: String,
    pub trava: String,
    pub tempo_max_min: Option<f64>,
    pub passos: Vec<Passo>,
}

/// O que a definição precisa de fora: a pasta de trabalho, os rótulos da configuração e o nome de um projeto.
pub struct Contexto<'a> {
    pub tmp: &'a Path,
    pub rotulo_alocados: &'a str,
    pub rotulo_demandas: &'a str,
    pub nome_projeto: &'a dyn Fn(&str) -> String,
}

/// As fontes, na ordem do `TAREFAS` do Node (`FONTES = Object.keys(TAREFAS)`).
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

/// Fontes que dependem do Windows: ficam fora das rodadas em outro sistema (servidor Linux).
const FONTES_SO_WINDOWS: [&str; 4] = ["sap", "outlook", "cronogramas", "arquivos"];
/// Vão com o SAP (PC do trabalho), fora da rodada "web" do PC de casa.
const DO_PC_DO_TRABALHO: [&str; 2] = ["sap", "cronogramas"];

/// Rodadas: disparam várias fontes de uma vez.
pub fn eh_rodada(tarefa: &str) -> bool {
    matches!(tarefa, "tudo" | "rapido" | "web" | "sap-rodada")
}

fn caminho(tmp: &Path, nome: &str) -> String {
    tmp.join(nome).to_string_lossy().into_owned()
}

fn passo(script: &str, args: Vec<String>) -> Passo {
    Passo {
        script: script.into(),
        args,
    }
}

/// `coletor(arquivo, fonte, { extra, nome })`: o coletor grava em `<tmp>/<nome>-direto.json` e o gravar-snapshot da
/// fonte leva o arquivo.
fn coletor(tmp: &Path, arquivo: &str, fonte: &str, extra: &[&str], nome: &str) -> Vec<Passo> {
    let saida = caminho(tmp, &format!("{nome}-direto.json")); // texto
    let mut args = vec![saida.clone()];
    args.extend(extra.iter().map(|s| s.to_string())); // texto
    vec![
        passo(arquivo, args),
        passo("gravar-snapshot.mjs", vec![fonte.into(), saida]),
    ]
}

fn def(rotulo: impl Into<String>, trava: &str, passos: Vec<Passo>) -> Def {
    Def {
        rotulo: rotulo.into(),
        trava: trava.into(),
        tempo_max_min: None,
        passos,
    }
}

/// Uma das `TAREFAS` (um serviço por sistema).
fn tarefa_fixa(tarefa: &str, c: &Contexto) -> Option<Def> {
    let t = c.tmp;
    let simples = |rotulo: &str, fonte: &str| {
        def(
            rotulo,
            fonte,
            coletor(t, &format!("{fonte}-coletar.mjs"), fonte, &[], fonte), // texto
        )
    };
    Some(match tarefa {
        "sap" => simples("SAP", "sap"),
        // depois de gravar o snapshot, as medições autorizadas vão para "10 - Medições" das pastas dos projetos
        "zeev" => {
            let mut p = coletor(t, "zeev-coletar.mjs", "zeev", &[], "zeev");
            p.push(passo("pasta-zeev-medicoes.mjs", vec![]));
            p.push(passo("pasta-zeev-os.mjs", vec![]));
            def("Zeev", "zeev", p)
        }
        // depois de gravar o snapshot, os termos aprovados vão para as pastas dos projetos
        "greendocs" => {
            let mut p = coletor(t, "greendocs-coletar.mjs", "greendocs", &[], "greendocs");
            p.push(passo("pasta-greendocs-termos.mjs", vec![]));
            p.push(passo("pasta-greendocs-conferir.mjs", vec![]));
            def("GreenDocs", "greendocs", p)
        }
        "alocados" => def(
            format!("Alocados {}", c.rotulo_alocados), // texto
            "alocados",
            coletor(t, "alocados-coletar.mjs", "alocados", &[], "alocados"),
        ),
        "engv10" => simples("EngV10", "engv10"),
        "outlook" => simples("Outlook", "outlook"),
        "rainbow" => simples("Rainbow", "rainbow"),
        "demandas" => def(
            c.rotulo_demandas,
            "demandas",
            coletor(t, "demandas-coletar.mjs", "demandas", &[], "demandas"),
        ),
        "cronogramas" => simples("Cronogramas", "cronogramas"),
        "arquivos" => simples("Arquivos dos projetos", "arquivos"),
        _ => return None,
    })
}

/// Uma das `AVULSAS`: só pelo botão da própria página, fora da rodada "tudo".
fn tarefa_avulsa(tarefa: &str, c: &Contexto) -> Option<Def> {
    let t = c.tmp;
    let parte_do_sap = |rotulo: &str, parte: &str, nome: &str| {
        def(
            rotulo,
            "sap",
            coletor(t, "sap-coletar.mjs", "sap", &["--so", parte], nome),
        )
    };
    Some(match tarefa {
        // varre a equipe inteira no GreenDocs; usa a trava do GreenDocs e tem 90 min
        "status" => Def {
            tempo_max_min: Some(90.0),
            ..def(
                "Status Engenharia",
                "greendocs",
                coletor(
                    t,
                    "greendocs-coletar.mjs",
                    "greendocs",
                    &["--so-status"],
                    "status",
                ),
            )
        },
        "sap-rcs" => parte_do_sap("SAP · RCs em liberação", "rcs", "sap-rcs"),
        "sap-contratos" => parte_do_sap("SAP · Contratos", "contratos", "sap-contratos"),
        "sap-budget" => parte_do_sap("SAP · Budget dos projetos", "budget", "sap-budget"),
        "sap-pedidos" => parte_do_sap(
            "SAP · Situação de todos os pedidos",
            "pedidos",
            "sap-pedidos",
        ),
        _ => return None,
    })
}

static RE_RAINBOW_CONTRATO: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^rainbow-contrato:([0-9]{6,12})$").expect("regex"));
static RE_RAINBOW_CONSULTA: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^rainbow-consulta:([a-f0-9]{12})$").expect("regex"));
static RE_RC: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^rc:([0-9]{8,10})$").expect("regex"));
static RE_PEDIDO: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^pedido:([0-9]{10})$").expect("regex"));
// o \w do JS é só ASCII
static RE_PROJETO: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^(sap|gd)-projeto:([A-Za-z0-9_-]{1,64})$").expect("regex"));

/// `definicao(tarefa)`: a tarefa pelo nome, inclusive as de uma linha (RC, pedido, projeto, contrato, consulta);
/// `None` quando não existe.
pub fn definicao(tarefa: &str, c: &Contexto) -> Option<Def> {
    let t = c.tmp;
    if let Some(m) = RE_RAINBOW_CONTRATO.captures(tarefa) {
        let n = &m[1];
        let saida = caminho(t, &format!("rainbow-contrato-{n}.json")); // texto
        return Some(def(
            format!("Rainbow · contrato {n}"), // texto
            "rainbow",
            vec![
                passo(
                    "rainbow-coletar.mjs",
                    vec![saida.clone(), "--contrato".into(), n.into()],
                ),
                passo("gravar-snapshot.mjs", vec!["rainbow".into(), saida]),
            ],
        ));
    }
    if let Some(m) = RE_RAINBOW_CONSULTA.captures(tarefa) {
        let id = &m[1];
        let saida = caminho(t, &format!("rainbow-consulta-{id}.json")); // texto
        let pedido = caminho(t, &format!("rainbow-consulta-{id}.pedido.json")); // texto
        return Some(def(
            "Rainbow · consulta",
            "rainbow",
            vec![
                passo(
                    "rainbow-coletar.mjs",
                    vec![saida.clone(), "--consulta".into(), pedido.clone()],
                ),
                passo("rainbow-consulta-gravar.mjs", vec![saida, pedido]),
            ],
        ));
    }
    if let Some(m) = RE_RC.captures(tarefa) {
        let n = &m[1];
        let saida = caminho(t, &format!("rc-{n}.json")); // texto
        return Some(def(
            format!("Liberação da RC {n}"), // texto
            "sap",
            vec![
                passo(
                    "sap-coletar.mjs",
                    vec![saida.clone(), "--rc".into(), n.into()],
                ),
                passo("atualizar-rc.mjs", vec![saida]),
            ],
        ));
    }
    if let Some(m) = RE_PEDIDO.captures(tarefa) {
        let n = &m[1];
        let saida = caminho(t, &format!("pedido-{n}.json")); // texto
        return Some(def(
            format!("Situação do pedido {n}"), // texto
            "sap",
            vec![
                passo(
                    "sap-coletar.mjs",
                    vec![saida.clone(), "--pedido".into(), n.into()],
                ),
                passo("atualizar-pedido.mjs", vec![saida]),
            ],
        ));
    }
    if let Some(m) = RE_PROJETO.captures(tarefa) {
        let (sistema, id) = (&m[1], &m[2]);
        let sap = sistema == "sap";
        let saida = caminho(t, &format!("{sistema}-projeto-{id}.json")); // texto
        let (rotulo, trava, script) = if sap {
            ("SAP", "sap", "sap-coletar.mjs")
        } else {
            ("GreenDocs", "greendocs", "greendocs-coletar.mjs")
        };
        return Some(def(
            format!("{rotulo} · verificação de {}", (c.nome_projeto)(id)), // texto
            trava,
            vec![
                passo(script, vec![saida.clone(), "--projeto".into(), id.into()]),
                passo("gravar-snapshot.mjs", vec![trava.into(), saida]),
            ],
        ));
    }
    tarefa_fixa(tarefa, c).or_else(|| tarefa_avulsa(tarefa, c))
}

/// Fontes de uma rodada ("tudo", "rapido", "web", "sap-rodada"); fora do Windows, sem as que dependem dele.
pub fn fontes_da_rodada(tarefa: &str, windows: bool) -> Vec<&'static str> {
    // "web" = tudo menos o SAP (a rodada do PC sem SAP GUI); "sap-rodada" = só o que vai com o SAP
    let fontes: Vec<&'static str> = match tarefa {
        "web" => FONTES
            .iter()
            .copied()
            .filter(|f| !DO_PC_DO_TRABALHO.contains(f))
            .collect(),
        "sap-rodada" => DO_PC_DO_TRABALHO.to_vec(),
        _ => FONTES.to_vec(),
    };
    if windows {
        fontes
    } else {
        fontes
            .into_iter()
            .filter(|f| !FONTES_SO_WINDOWS.contains(f))
            .collect()
    }
}

/// `/(?:^|[\\/])pasta-[\w-]+\.mjs$/`: passo que grava nas pastas de projeto do OneDrive.
fn passo_de_pasta(script: &str) -> bool {
    let nome = script.rsplit(['/', '\\']).next().unwrap_or(script);
    nome.strip_prefix("pasta-")
        .and_then(|r| r.strip_suffix(".mjs"))
        .is_some_and(|meio| {
            !meio.is_empty()
                && meio
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
        })
}

/// Fora do Windows os passos de pasta do OneDrive não rodam; no Windows os passos ficam como estão.
pub fn passos_na_plataforma(passos: Vec<Passo>, windows: bool) -> Vec<Passo> {
    if windows {
        passos
    } else {
        passos
            .into_iter()
            .filter(|p| !passo_de_pasta(&p.script))
            .collect()
    }
}

static RE_FALTA_LOGIN: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(concat!(
        r"(?i)sem login|sess[aã]o[^\n]{0,60}vencida|sem a senha|",
        r"senha[^\n]{0,60}(recusad|incorret|errad|inv[aá]lid|vencid|expirad)|",
        r"login[^\n]{0,30}(falhou|recusad|inv[aá]lid|n[aã]o conclu)|logon duplicado|faltam SAP_|",
        r"fa[cç]a (o )?login|entre na \S+ primeiro"
    ))
    .expect("regex")
});

/// A falha é de login (sessão vencida, senha recusada)? Aí tentar de novo sozinho não adianta.
pub fn falta_login(log: &str) -> bool {
    RE_FALTA_LOGIN.is_match(log)
}

pub const AVISO_SEM_MEMORIA: &str = "O coletor passou do limite de memória (CENTRAL_HEAP_COLETOR)";

static RE_MEMORIA: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)heap out of memory|Allocation failed - JavaScript heap|Reached heap limit")
        .expect("regex")
});

/// O aviso de falta de memória quando o fim do log mostra o heap estourado; "" se não.
pub fn alerta_de_memoria(log: &str) -> &'static str {
    if RE_MEMORIA.is_match(log) {
        AVISO_SEM_MEMORIA
    } else {
        ""
    }
}

/// Linha única do log na subida fora do Windows (o que fica desligado); "" no Windows.
pub fn aviso_plataforma(plataforma: &str) -> String {
    if plataforma == "win32" {
        return String::new();
    }
    format!(
        // texto
        "fora do Windows ({plataforma}): SAP, Outlook (coleta e atualização automática) e os passos de pasta do OneDrive ficam desligados; rodam no PC"
    )
}

/// O `process.platform` do Node para este sistema.
pub fn plataforma() -> &'static str {
    match std::env::consts::OS {
        "windows" => "win32",
        "macos" => "darwin",
        outro => outro,
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    fn ctx(tmp: &Path) -> Contexto<'_> {
        Contexto {
            tmp,
            rotulo_alocados: "Contratada Exemplo",
            rotulo_demandas: "Fornecedor A",
            nome_projeto: &|id| format!("Projeto {id}"), // texto
        }
    }

    #[test]
    fn definicoes_como_no_node() {
        let t = Path::new("/tmp/x");
        let c = ctx(t);
        let zeev = definicao("zeev", &c).unwrap();
        assert_eq!(zeev.trava, "zeev");
        assert_eq!(
            zeev.passos[0],
            passo("zeev-coletar.mjs", vec!["/tmp/x/zeev-direto.json".into()])
        );
        assert_eq!(
            zeev.passos[1],
            passo(
                "gravar-snapshot.mjs",
                vec!["zeev".into(), "/tmp/x/zeev-direto.json".into()]
            )
        );
        assert_eq!(zeev.passos.len(), 4);
        assert_eq!(
            definicao("alocados", &c).unwrap().rotulo,
            "Alocados Contratada Exemplo"
        );
        assert_eq!(definicao("demandas", &c).unwrap().rotulo, "Fornecedor A");
        let st = definicao("status", &c).unwrap();
        assert_eq!(
            (st.trava.as_str(), st.tempo_max_min),
            ("greendocs", Some(90.0))
        );
        assert_eq!(
            st.passos[0].args,
            vec!["/tmp/x/status-direto.json", "--so-status"]
        );
        assert_eq!(
            definicao("rc:12345678", &c).unwrap().rotulo,
            "Liberação da RC 12345678"
        );
        assert!(definicao("rc:1234", &c).is_none());
        assert_eq!(
            definicao("gd-projeto:p_1", &c).unwrap().rotulo,
            "GreenDocs · verificação de Projeto p_1"
        );
        assert!(definicao("naoexiste", &c).is_none());
        assert!(definicao("gd-projeto:ação", &c).is_none());
    }

    #[test]
    fn rodadas_e_plataforma() {
        assert_eq!(
            fontes_da_rodada("tudo", false),
            vec![
                "zeev",
                "greendocs",
                "alocados",
                "engv10",
                "rainbow",
                "demandas"
            ]
        );
        assert_eq!(
            fontes_da_rodada("sap-rodada", true),
            vec!["sap", "cronogramas"]
        );
        assert_eq!(fontes_da_rodada("web", true).len(), 8);
        let p = definicao("greendocs", &ctx(Path::new("/t")))
            .unwrap()
            .passos;
        assert_eq!(passos_na_plataforma(p.clone(), true).len(), 4);
        assert_eq!(passos_na_plataforma(p, false).len(), 2);
        assert!(aviso_plataforma("linux").contains("SAP"));
        assert_eq!(aviso_plataforma("win32"), "");
    }

    #[test]
    fn login_e_memoria() {
        assert!(falta_login("Erro: SESSÃO do Zeev vencida, entre de novo"));
        assert!(falta_login("faça o login no GreenDocs"));
        assert!(falta_login("entre na Rainbow primeiro"));
        assert!(!falta_login(
            "login e SAP Logon abertos pela coleta foram fechados"
        ));
        assert_eq!(
            alerta_de_memoria("FATAL ERROR: Reached heap limit"),
            AVISO_SEM_MEMORIA
        );
        assert_eq!(alerta_de_memoria("tudo certo"), "");
    }
}
