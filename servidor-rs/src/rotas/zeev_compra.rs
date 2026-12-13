//! Nova compra no Zeev (server/rotas/zeev-compra.mjs, server/zeev-compra.mjs e server/zeev-compra-nuvem.mjs):
//!   GET/PUT /api/zeev/compra/padroes     os padrões da compra (`zeev/padroes-compra.json`)
//!   POST    /api/zeev/compra/gerar       monta a RC-CAPEX: itens conferidos, textos pela IA (só o Groq; o texto
//!                                        modelo se ela falhar) e os campos fixos e dos padrões
//!   POST    /api/zeev/compra/validar     confere a RC e lê o formulário ao vivo no Zeev (não abre janela)
//!   POST    /api/zeev/compra/preencher   confere a RC e abre o Chrome do PC com o formulário preenchido; PARA antes
//!                                        do envio (quem envia é o usuário)
//!
//! Só o master ou quem tem "Pode montar compras no Zeev", e isso antes de olhar o método (vale até para o GET).
//! A montagem e a conferência da RC (leitura de valor de src/regras, textos, bloco final) rodam no código de server/
//! pelo ajudante `zeev-compra`. Na nuvem, validar e preencher vão ao PC pela ponte (`zeev:validar`,
//! `zeev:preencher`); no PC, o ajudante chama o preencher.mjs do MCP do Zeev.

use std::time::Duration;

use axum::extract::{Request, State};
use axum::http::{Method, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::any;
use axum::Router;
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};

use crate::acesso::Usuario;
use crate::ajudante;
use crate::app::Estado;
use crate::arquivos::{Arquivos, Formato};
use crate::auditoria::{self, campo, detalhe};
use crate::corpo::{falha, ler_json, mensagem_do_v8};
use crate::erro::{bloqueando, json as responder, Erro};
use crate::js;
use crate::orientacoes::zeev::{self as zeev, PedidoAoPc};
use crate::rotas::colecoes::{espalhar, pedacos_do_caminho};

/// `LIMITE_CORPO`: itens, observação e justificativa cabem folgados nisto.
const LIMITE_CORPO: usize = 64 * 1024;
const PADROES: &str = "zeev/padroes-compra.json";
const SEM_PERMISSAO: &str = "Seu usuário não monta compras no Zeev";
const NAO_ENCONTRADO: &str = "Projeto não encontrado";
/// `FINAIS_SERVICO`: final do PEP folha de serviço (01 Engenharia, 04 Serviços, 05 Gerenciamento).
const FINAIS_SERVICO: [&str; 3] = ["01", "04", "05"];
/// Mensagens de server/zeev-compra-nuvem.mjs (todas `new Error`: 500 no `tratar`).
const PONTE_SEM_CHAVE: &str =
    "A ponte com o PC não está configurada: a compra no Zeev só abre pela Central do PC do trabalho";
const CARGA_GRANDE: &str = "A compra ficou grande demais para a ponte: encurte a justificativa";
const PC_NAO_ABRIU: &str = "O PC do trabalho não respondeu a tempo. Nada foi aberto no Zeev.";
const PC_AINDA_ABRINDO: &str =
    "O PC do trabalho ainda está abrindo o Zeev: confira o Chrome do PC antes de tentar de novo";
/// `ErroRepetido` de server/zeev-compra.mjs (409).
const REPETIDA: &str =
    "Esta compra acabou de ser aberta no Zeev. Confira a janela do Chrome no PC antes de abrir de novo.";
/// `ESPERA_ZEEV_MS`: quanto a nuvem espera o PC validar ou abrir o Zeev.
const ESPERA_ZEEV: Duration = Duration::from_millis(200_000);
/// A IA da compra tem 60 s no Node; o ajudante, 30 s a mais, para a mensagem do Node chegar antes.
const PRAZO_GERAR: Duration = Duration::from_secs(90);
/// Conferir a RC e ler as chaves do formulário do MCP (só código e um arquivo).
const PRAZO_CURTO: Duration = Duration::from_secs(30);
/// Validar e preencher no PC: o Node espera o MCP sem prazo; aqui, a espera da ponte e um pouco mais.
const PRAZO_ZEEV: Duration = Duration::from_secs(210);

pub fn rotas() -> Router<Estado> {
    Router::new()
        .route("/api/zeev/compra", any(atender))
        .route("/api/zeev/compra/", any(atender))
        .route("/api/zeev/compra/{*resto}", any(atender))
}

/// `podeComprarZeev`: o master ou quem tem a marca.
fn pode_comprar(eu: &Usuario) -> bool {
    eu.papel() == Some("master") || eu.0.get("podeComprarZeev") == Some(&Value::Bool(true))
}

async fn atender(State(estado): State<Estado>, eu: Usuario, req: Request) -> Response {
    let Some(p) = pedacos_do_caminho(req.uri().path()) else {
        return Erro::novo(StatusCode::BAD_REQUEST, "Endereço inválido").into_response();
    };
    // o usuário interno da coleta ({ email: "sistema" }) não monta compra
    if !pode_comprar(&eu) {
        return Erro::novo(StatusCode::FORBIDDEN, SEM_PERMISSAO).into_response();
    }
    // como o `{ a, b, c }` do Node: só o terceiro pedaço depois de /api decide
    let c = p.get(4).cloned().unwrap_or_default();
    let metodo = req.method().clone();
    let r = match (c.as_str(), &metodo) {
        ("padroes", &Method::GET) => ler_padroes_bloqueando(&estado)
            .await
            .map(|v| (StatusCode::OK, v)),
        ("padroes", &Method::PUT) => gravar_padroes(&estado, &eu, req).await,
        ("gerar", &Method::POST) => gerar(&estado, req).await,
        ("validar" | "preencher", &Method::POST) => {
            validar_ou_preencher(&estado, &eu, c == "preencher", req).await
        }
        _ => Err(Erro::novo(
            StatusCode::METHOD_NOT_ALLOWED,
            "Rota inexistente",
        )),
    };
    match r {
        Ok((st, v)) => responder(st, &v),
        Err(e) => falha(e),
    }
}

/// `lerCorpo(req, { limite: 64 KB }) ?? {}`.
async fn corpo(req: Request) -> Result<Value, Erro> {
    match ler_json(req.into_body(), Some(LIMITE_CORPO)).await? {
        Value::Null => Ok(Value::Object(Map::new())),
        v => Ok(v),
    }
}

// ---------------------------------------------------------------------------------------------------- padrões

/// O erro do `padroes.ler()`: a mensagem e se veio do `JSON.parse` (SyntaxError: 400 no `tratar`; o resto, 500).
struct FalhaPadroes {
    mensagem: String,
    sintaxe: bool,
}

impl FalhaPadroes {
    fn erro(&self) -> Erro {
        let st = if self.sintaxe {
            StatusCode::BAD_REQUEST
        } else {
            StatusCode::INTERNAL_SERVER_ERROR
        };
        Erro::novo(st, self.mensagem.clone())
    }
}

fn vazios() -> Value {
    json!({ "servicos": [], "equipamento": {} })
}

/// `JSON.parse` de um texto: o valor na ordem do JS, ou a mensagem do V8.
fn analisar(texto: &str) -> Result<Value, FalhaPadroes> {
    serde_json::from_str(texto)
        .map(js::em_ordem_js)
        .map_err(|e| FalhaPadroes {
            mensagem: mensagem_do_v8(texto).unwrap_or_else(|| e.to_string()), // texto
            sintaxe: true,
        })
}

/// `padroes.ler()` de `criarPadroesCompra`: o arquivo; sem ele, a variável ZEEV_PADROES_COMPRA (JSON ruim nela vale
/// vazio); sem as duas, vazio. O arquivo antigo, de um serviço só, vira uma empresa "Serviço" de final 04.
fn ler_padroes(arquivos: &Arquivos) -> Result<Value, FalhaPadroes> {
    let outra = |mensagem: String| FalhaPadroes {
        mensagem,
        sintaxe: false,
    };
    let arquivo = arquivos
        .caminho(PADROES)
        .map_err(|e| outra(e.to_string()))?; // texto
    let j = match std::fs::read(&arquivo) {
        Ok(bytes) => analisar(&String::from_utf8_lossy(&bytes))?,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            let inicial = std::env::var("ZEEV_PADROES_COMPRA").unwrap_or_default();
            if inicial.is_empty() {
                return Ok(vazios());
            }
            match analisar(&inicial) {
                Ok(j) => j,
                Err(_) => return Ok(vazios()),
            }
        }
        Err(e) => return Err(outra(e.to_string())), // texto
    };
    if j.is_null() {
        return Err(outra(
            "Cannot read properties of null (reading 'servicos')".into(),
        ));
    }
    let servicos = match j.get("servicos") {
        Some(l @ Value::Array(_)) => l.clone(),
        _ if js::verdadeiro(j.get("servico")) => {
            let mut s = Map::new();
            s.insert("nome".into(), json!("Serviço"));
            s.insert("final".into(), json!("04"));
            s.extend(espalhar(j.get("servico")));
            json!([Value::Object(js::ordem_de_chaves(s))])
        }
        _ => json!([]),
    };
    let equipamento = match j.get("equipamento") {
        None | Some(Value::Null) => json!({}),
        Some(v) => v.clone(),
    };
    Ok(json!({ "servicos": servicos, "equipamento": equipamento }))
}

async fn ler_padroes_bloqueando(estado: &Estado) -> Result<Value, Erro> {
    let arquivos = Arquivos::novo(estado.dados.clone());
    bloqueando(move || ler_padroes(&arquivos).map_err(|f| f.erro())).await
}

fn invalido(m: String) -> Erro {
    Erro::novo(StatusCode::BAD_REQUEST, m)
}

/// `Object.entries(o ?? {})`, na ordem do JS.
fn entradas(o: Option<&Value>) -> Vec<(String, Value)> {
    match o {
        Some(Value::Object(m)) => js::ordem_de_chaves(m.clone()).into_iter().collect(),
        Some(v @ (Value::Array(_) | Value::String(_))) => espalhar(Some(v)).into_iter().collect(),
        _ => Vec::new(),
    }
}

/// O `campos` do `gravar`: só as chaves do formulário do MCP, aparadas, sem as vazias.
fn campos(o: Option<&Value>, aceitas: &[Value]) -> Result<Map<String, Value>, Erro> {
    let mut r = Map::new();
    for (k, v) in entradas(o) {
        if !aceitas.contains(&Value::String(k.clone())) {
            return Err(invalido(format!("Campo desconhecido: {k}"))); // texto
        }
        let t = js::aparado(Some(&v));
        if !t.is_empty() {
            r.insert(k, Value::String(t));
        }
    }
    Ok(r)
}

/// `padroes.gravar(p)`: as empresas do serviço (nome, sem repetir, final do PEP) e o equipamento, só com as chaves
/// aceitas. Devolve o que vai para o arquivo.
fn limpar_padroes(p: &Value, aceitas: &[Value]) -> Result<Value, Erro> {
    let lista: &[Value] = p
        .get("servicos")
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or(&[]);
    let mut vistos: Vec<String> = Vec::new();
    let mut servicos = Vec::new();
    for (i, c) in lista.iter().enumerate() {
        let n = js::aparado(c.get("nome"));
        if n.is_empty() {
            return Err(invalido(format!("Dê um nome à empresa {}", i + 1))); // texto
        }
        let baixa = n.to_lowercase();
        if vistos.contains(&baixa) {
            return Err(invalido(format!("Empresa repetida: {n}"))); // texto
        }
        vistos.push(baixa);
        let fim = js::texto(c.get("final"));
        if !FINAIS_SERVICO.contains(&fim.as_str()) {
            return Err(invalido(format!("Final do PEP inválido em {n}"))); // texto
        }
        // c é objeto aqui: o que não é objeto não tem nome
        let resto: Map<String, Value> = c
            .as_object()
            .map(|m| {
                m.iter()
                    .filter(|(k, _)| k.as_str() != "nome" && k.as_str() != "final")
                    .map(|(k, v)| (k.clone(), v.clone()))
                    .collect()
            })
            .unwrap_or_default();
        let mut e = Map::new();
        e.insert("nome".into(), Value::String(n));
        e.insert("final".into(), Value::String(fim));
        e.extend(campos(Some(&Value::Object(resto)), aceitas)?);
        servicos.push(Value::Object(js::ordem_de_chaves(e)));
    }
    let equipamento = campos(p.get("equipamento"), aceitas)?;
    Ok(json!({ "servicos": servicos, "equipamento": equipamento }))
}

/// PUT /padroes: lê o corpo, pega as chaves aceitas do formulário do MCP (sem ele, 500), valida, grava como o
/// `gravarAtomico` e audita `zeev-compra-padroes {}`.
async fn gravar_padroes(
    estado: &Estado,
    eu: &Usuario,
    req: Request,
) -> Result<(StatusCode, Value), Erro> {
    let p = corpo(req).await?;
    let chaves = ajudante::rodar(
        "zeev-compra",
        &json!({ "acao": "padroes-chaves" }),
        PRAZO_CURTO,
    )
    .await
    .map_err(|f| f.erro_do_tratar())?;
    let aceitas: Vec<Value> = chaves.as_array().cloned().unwrap_or_default();
    let limpo = limpar_padroes(&p, &aceitas)?;
    let arquivos = Arquivos::novo(estado.dados.clone());
    let gravar = limpo.clone();
    bloqueando(move || {
        arquivos
            .com_trava(PADROES, || {
                arquivos.gravar_json_com(PADROES, &gravar, Formato::Atomico)
            })
            .and_then(|r| r)
            .map_err(|e| Erro::novo(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))
        // texto
    })
    .await?;
    estado
        .auditoria
        .registrar("zeev-compra-padroes", json!({}), auditoria::por(eu))
        .await;
    Ok((StatusCode::OK, limpo))
}

// ---------------------------------------------------------------------------------------------------- RC

/// `projetoDe(projetoId)`: o cadastro do projeto (nome, PEP raiz, filhos), sempre do banco, nunca do corpo.
async fn projeto_de(estado: &Estado, projeto_id: Option<&Value>) -> Result<Option<Value>, Erro> {
    if !js::verdadeiro(projeto_id) {
        return Ok(None);
    }
    let banco = estado.banco.clone();
    let id = js::texto(projeto_id);
    let p = bloqueando(move || banco.obter("projetos", &id)).await?;
    Ok(p.map(|p| {
        detalhe([
            ("id", campo(&p, "id")),
            ("nome", campo(&p, "nome")),
            ("pep", campo(&p, "pep")),
            ("pepsFilhos", campo(&p, "pepsFilhos")),
        ])
    }))
}

/// POST /gerar: o projeto do banco (404), e o resto no `gerar` do Node pelo ajudante, com os padrões lidos aqui (o
/// erro da leitura só aparece se a montagem pedir os padrões, como no Node). A IA é a da tarefa `zeev-compra`.
async fn gerar(estado: &Estado, req: Request) -> Result<(StatusCode, Value), Erro> {
    let c = corpo(req).await?;
    let Some(projeto) = projeto_de(estado, c.get("projetoId")).await? else {
        return Err(Erro::novo(StatusCode::NOT_FOUND, NAO_ENCONTRADO));
    };
    let arquivos = Arquivos::novo(estado.dados.clone());
    let padroes = bloqueando(move || Ok::<_, Erro>(ler_padroes(&arquivos))).await?;
    let padroes = match padroes {
        Ok(v) => json!({ "ok": v }),
        Err(f) => json!({ "erro": f.mensagem, "sintaxe": f.sintaxe }),
    };
    let pedido = json!({
        "acao": "gerar", "dados": estado.dados, "projeto": projeto, "corpo": c, "padroes": padroes,
    });
    let r = estado
        .ia
        .perguntar("zeev-compra", &pedido, PRAZO_GERAR)
        .await
        .map_err(|f| f.erro_do_tratar())?;
    Ok((StatusCode::OK, r))
}

/// O ajudante no PC (fora da nuvem): `validar` ou `preencher` do Node, com a etapa em que o MCP parou.
async fn no_pc(acao: &str, rc: &Value) -> zeev::Preenchido {
    let r = ajudante::rodar(
        "zeev-compra",
        &json!({ "acao": acao, "rc": rc }),
        PRAZO_ZEEV,
    )
    .await
    .map_err(|f| f.erro_do_tratar())?;
    let etapa = r.get("etapa").and_then(Value::as_str).map(str::to_string); // texto
    Ok((r.get("resultado").cloned().unwrap_or(Value::Null), etapa))
}

fn chave_da_rc(rc: &Value) -> String {
    let h = Sha256::digest(crate::json_js::texto(rc).as_bytes());
    let hex: String = h.iter().map(|b| format!("{b:02x}")).collect(); // texto
    format!("compra:{hex}") // texto
}

/// POST /validar e /preencher: o projeto (404), a conferência da RC pelo ajudante (os 400 do Node) e o Zeev: na
/// nuvem pela ponte (`{ rc }`, espera de 200 s, erros 500), no PC pelo ajudante. O preencher audita
/// `zeev-compra-preenchida { projetoId, tipo, total, ok }`.
async fn validar_ou_preencher(
    estado: &Estado,
    eu: &Usuario,
    preencher: bool,
    req: Request,
) -> Result<(StatusCode, Value), Erro> {
    let c = corpo(req).await?;
    let Some(projeto) = projeto_de(estado, c.get("projetoId")).await? else {
        return Err(Erro::novo(StatusCode::NOT_FOUND, NAO_ENCONTRADO));
    };
    let rc = c.get("rc").cloned();
    // a RC que vai ao Zeev tem de ser a que a Central montou para este projeto (PEP, bloco final, campos fixos)
    let mut conferir = Map::new();
    conferir.insert("acao".into(), json!("conferir"));
    conferir.insert("projeto".into(), projeto);
    if let Some(pep) = c.get("pep") {
        conferir.insert("pep".into(), pep.clone());
    }
    if let Some(rc) = &rc {
        conferir.insert("rc".into(), rc.clone());
    }
    let conferida = ajudante::rodar("zeev-compra", &Value::Object(conferir), PRAZO_CURTO)
        .await
        .map_err(|f| f.erro_do_tratar())?;
    let rc = rc.unwrap_or(Value::Null);
    let (tarefa, se_demorar) = if preencher {
        ("zeev:preencher", PC_AINDA_ABRINDO)
    } else {
        ("zeev:validar", PC_NAO_ABRIU)
    };
    let r = if zeev::na_nuvem() {
        let pedido = PedidoAoPc {
            tarefa,
            carga: json!({ "rc": rc }),
            sem_chave: PONTE_SEM_CHAVE,
            grande: Some(CARGA_GRANDE),
            se_demorar,
            espera: ESPERA_ZEEV,
        };
        zeev::pedir_ao_pc(estado.ponte.as_deref(), pedido)
            .await
            .map_err(|m| Erro::novo(StatusCode::INTERNAL_SERVER_ERROR, m))?
    } else if preencher {
        let chave = chave_da_rc(&rc);
        let rc = rc.clone();
        zeev::preencher_com(
            chave,
            async move { no_pc("preencher", &rc).await },
            REPETIDA,
        )
        .await?
    } else {
        no_pc("validar", &rc).await?.0
    };
    if preencher {
        // `r.ok` de um resultado nulo é o TypeError do Node (500), antes da auditoria
        if r.is_null() {
            return Err(Erro::novo(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Cannot read properties of null (reading 'ok')",
            ));
        }
        let tipo = rc
            .get("valores")
            .and_then(|v| v.get("tipo_requisicao"))
            .cloned();
        estado
            .auditoria
            .registrar(
                "zeev-compra-preenchida",
                detalhe([
                    ("projetoId", campo(&c, "projetoId")),
                    ("tipo", tipo),
                    ("total", campo(&conferida, "total")),
                    ("ok", campo(&r, "ok")),
                ]),
                auditoria::por(eu),
            )
            .await;
    }
    Ok((StatusCode::OK, r))
}

#[cfg(test)]
mod testes {
    use super::*;

    fn aceitas() -> Vec<Value> {
        ["gestor_tecnico", "conta_contabil", "codigo_servico"]
            .iter()
            .map(|k| json!(k))
            .collect()
    }

    #[test]
    fn gravar_valida_como_o_node() {
        let e = |p: Value| limpar_padroes(&p, &aceitas()).unwrap_err().mensagem;
        assert_eq!(
            e(json!({ "equipamento": { "x": 1 } })),
            "Campo desconhecido: x"
        );
        assert_eq!(
            e(json!({ "servicos": [{ "nome": "A", "final": "04" }, 5] })),
            "Dê um nome à empresa 2"
        );
        assert_eq!(
            e(
                json!({ "servicos": [{ "nome": "Emp", "final": "04" }, { "nome": " EMP ", "final": "01" }] })
            ),
            "Empresa repetida: EMP"
        );
        assert_eq!(
            e(json!({ "servicos": [{ "nome": "Emp", "final": 4 }] })),
            "Final do PEP inválido em Emp"
        );
        assert_eq!(
            e(json!({ "servicos": [{ "nome": "Emp", "final": "05", "outro": "" }] })),
            "Campo desconhecido: outro"
        );
        let ok = limpar_padroes(
            &json!({
                "servicos": [{ "codigo_servico": " S1 ", "nome": " Emp ", "final": "01", "gestor_tecnico": "  " }],
                "equipamento": { "conta_contabil": 123, "gestor_tecnico": null }
            }),
            &aceitas(),
        )
        .unwrap();
        assert_eq!(
            crate::json_js::texto(&ok),
            r#"{"servicos":[{"nome":"Emp","final":"01","codigo_servico":"S1"}],"equipamento":{"conta_contabil":"123"}}"#
        );
        // corpo que não é objeto grava vazio
        assert_eq!(limpar_padroes(&json!([]), &aceitas()).unwrap(), vazios());
    }

    #[test]
    fn ler_os_padroes() {
        let t = tempfile::tempdir().unwrap();
        let a = Arquivos::novo(t.path());
        // sem arquivo (e sem a variável, que os testes não põem): vazio
        if std::env::var_os("ZEEV_PADROES_COMPRA").is_none() {
            assert_eq!(ler_padroes(&a).ok(), Some(vazios()));
        }
        std::fs::create_dir_all(t.path().join("zeev")).unwrap();
        let arq = t.path().join("zeev/padroes-compra.json");
        std::fs::write(
            &arq,
            r#"{"servico":{"gestor_tecnico":"G","nome":"Velho"},"equipamento":{"conta_contabil":"1"}}"#,
        )
        .unwrap();
        assert_eq!(
            crate::json_js::texto(&ler_padroes(&a).ok().unwrap()),
            r#"{"servicos":[{"nome":"Velho","final":"04","gestor_tecnico":"G"}],"equipamento":{"conta_contabil":"1"}}"#
        );
        std::fs::write(&arq, "{ruim").unwrap();
        let f = ler_padroes(&a).err().unwrap();
        assert!(f.sintaxe);
        assert_eq!(f.erro().status, StatusCode::BAD_REQUEST);
        std::fs::write(&arq, "null").unwrap();
        let f = ler_padroes(&a).err().unwrap();
        assert_eq!(
            (f.sintaxe, f.mensagem.as_str()),
            (false, "Cannot read properties of null (reading 'servicos')")
        );
    }
}
