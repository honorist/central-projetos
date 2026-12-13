//! "Preparar no Zeev" de um pedido de visita (server/zeev-visita.mjs e `montarVisitaZeev` de
//! server/orientacoes.mjs): o processo Acesso Visitantes preenchido pelo MCP do Zeev, que abre o Chrome visível e
//! PARA antes do envio. Nunca envia. Como no Node, na nuvem (fora do Windows, ou com CENTRAL_PONTE_NUVEM=1) vai
//! pela ponte com o PC; no PC roda o mesmo código do Node pelo ajudante `zeev-visita`.

use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use axum::http::StatusCode;
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};

use crate::ajudante;
use crate::erro::Erro;
use crate::js;
use crate::ponte::{self, Ponte};

/// `REPETIR_MS` de server/zeev-compra.mjs: o mesmo pedido não abre de novo antes disto.
const REPETIR: Duration = Duration::from_millis(120_000);
/// O preenchimento no Chrome pode demorar; o Node espera o MCP sem prazo e a ponte espera `ESPERA_ZEEV_MS`
/// (200 s). Aqui o ajudante tem esse prazo e um pouco mais.
const PRAZO_AJUDANTE: Duration = Duration::from_secs(210);
const PONTE_SEM_CHAVE: &str =
    "A ponte com o PC não está configurada: o pedido no Zeev só abre pela Central do PC do trabalho";
/// `ESPERA_ZEEV_MS` de server/zeev-compra-nuvem.mjs: quanto a nuvem espera o PC abrir o Zeev.
const ESPERA_ZEEV: Duration = Duration::from_millis(200_000);
/// `PC_NAO_ABRIU`: a validação sem resposta do PC no prazo.
const PC_NAO_ABRIU: &str = "O PC do trabalho não respondeu a tempo. Nada foi aberto no Zeev.";
/// `PC_AINDA_ABRINDO`: o PC já pegou o pedido (a ponte só devolve nada aí); ele pode estar preenchendo o Chrome.
const PC_AINDA_ABRINDO: &str =
    "O PC do trabalho ainda está abrindo o Zeev: confira o Chrome do PC antes de tentar de novo";
const CARGA_GRANDE: &str = "O pedido ficou grande demais para a ponte";
const MSG_REPETIDO: &str =
    "Este pedido acabou de ser aberto no Zeev. Confira a janela do Chrome no PC antes de abrir de novo.";

/// `const br = iso => DD/MM/AAAA` (fatias do texto, como o Node).
fn br(v: Option<&Value>) -> String {
    let s: Vec<u16> = js::texto(v).encode_utf16().collect();
    let fatia = |a: usize, b: usize| {
        let (a, b) = (a.min(s.len()), b.min(s.len()));
        String::from_utf16_lossy(&s[a..b.max(a)])
    };
    format!("{}/{}/{}", fatia(8, 10), fatia(5, 7), fatia(0, 4)) // texto
}

/// `listaCentrosCusto`: um ou vários, separados por ponto e vírgula, vírgula ou linha.
fn lista_centros(v: Option<&Value>) -> Vec<String> {
    js::texto_ou_vazio(v)
        .split([';', ',', '\n'])
        .map(|s| s.trim_matches(js::espaco).to_string()) // texto
        .filter(|s| !s.is_empty())
        .collect()
}

/// `centroDoPedido`: só com refeição; o que o pedido já usou, senão o próximo da lista depois do último usado
/// (com dois, os pedidos alternam). `None` é o `undefined`; lista vazia é "".
pub fn centro_do_pedido(pedido: &Value, padroes: Option<&Value>) -> Option<Value> {
    if !js::verdadeiro(pedido.get("refeicao")) {
        return None;
    }
    if js::verdadeiro(pedido.get("centroCusto")) {
        return pedido.get("centroCusto").cloned();
    }
    let lista = lista_centros(padroes.and_then(|p| p.get("centroCusto")));
    if lista.is_empty() {
        return Some(json!(""));
    }
    let ultimo = match padroes.and_then(|p| p.get("ultimoCentroCusto")) {
        None | Some(Value::Null) => Value::String(String::new()),
        Some(v) => v.clone(),
    };
    let pos = lista
        .iter()
        .position(|c| Value::String(c.clone()) == ultimo)
        .map_or(0, |i| i + 1);
    Some(Value::String(lista[pos % lista.len()].clone()))
}

/// `montarVisitaZeev`: o formulário do Zeev a partir do pedido e dos padrões; o erro é a mensagem do
/// ErroValidacao do Node (400).
pub fn montar_visita_zeev(pedido: &Value, padroes: Option<&Value>) -> Result<Value, String> {
    let vazio = Value::Object(Map::new());
    let p = match padroes {
        None | Some(Value::Null) => &vazio,
        Some(v) => v,
    };
    // pedido.tipoEpi || p.tipoEpi (o undefined vira o texto "undefined", como no String() do Node)
    let tipo_epi = if js::verdadeiro(pedido.get("tipoEpi")) {
        pedido.get("tipoEpi")
    } else {
        p.get("tipoEpi")
    };
    for (k, rotulo) in [
        ("nomeSolicitante", "seu nome"),
        ("matricula", "sua matrícula"),
        ("aprovador1", "o aprovador"),
        ("tipoEpi", "o tipo da EPI"),
    ] {
        let valor = if k == "tipoEpi" {
            js::texto(tipo_epi)
        } else {
            js::texto_ou_vazio(p.get(k))
        };
        if valor.trim_matches(js::espaco).is_empty() {
            return Err(format!(
                // texto
                "Preencha {rotulo} nos padrões do Zeev (aba Orientações, Pedidos de visita)"
            ));
        }
    }
    let centro = centro_do_pedido(pedido, Some(p));
    let refeicao = js::verdadeiro(pedido.get("refeicao"));
    if refeicao && !js::verdadeiro(centro.as_ref()) {
        return Err("Com refeição o Zeev pede o centro de custo: preencha nos padrões do Zeev (aba Orientações, Pedidos de visita)".into());
    }
    // pedido novo: emails dos visitantes; pedido antigo (com solicitante) mantém o contato dele
    let visitantes: &[Value] = pedido
        .get("visitantes")
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or(&[]);
    let contato = match pedido.get("solicitante") {
        Some(s) if js::verdadeiro(Some(s)) => ["nome", "email", "telefone"]
            .iter()
            .filter_map(|k| s.get(*k).filter(|v| js::verdadeiro(Some(v))))
            .map(|v| js::texto(Some(v)))
            .collect::<Vec<_>>()
            .join(", "),
        _ => {
            let mut vistos: Vec<String> = Vec::new();
            for v in visitantes {
                let e = v.get("email");
                if js::verdadeiro(e) {
                    let t = js::texto(e);
                    if !vistos.contains(&t) {
                        vistos.push(t);
                    }
                }
            }
            vistos.join(", ")
        }
    };
    let motivo = format!(
        // texto
        "{}\n\nEmpresa: {}\nContato: {contato}",
        js::texto(pedido.get("motivo")),
        js::texto(pedido.get("empresa"))
    );
    let aparar = |k: &str| {
        js::texto_ou_vazio(p.get(k))
            .trim_matches(js::espaco)
            .to_string() // texto
    };
    let mut valores = Map::new();
    valores.insert("nome_solicitante".into(), json!(aparar("nomeSolicitante")));
    valores.insert("matricula".into(), json!(aparar("matricula")));
    valores.insert("aprovador1".into(), json!(aparar("aprovador1")));
    if !aparar("aprovador2").is_empty() {
        valores.insert("aprovador2".into(), json!(aparar("aprovador2")));
    }
    valores.insert("tipo_acesso".into(), json!("Visitantes"));
    valores.insert("data_inicio".into(), json!(br(pedido.get("dataInicio"))));
    valores.insert("data_fim".into(), json!(br(pedido.get("dataFim"))));
    // undefined some do JSON, como no JSON.stringify
    for (zeev, campo) in [
        ("horario_entrada", "horarioEntrada"),
        ("horario_saida", "horarioSaida"),
    ] {
        if let Some(v) = pedido.get(campo) {
            valores.insert(zeev.into(), v.clone());
        }
    }
    valores.insert(
        "refeicao".into(),
        json!(if refeicao { "Sim" } else { "Não" }),
    );
    if refeicao {
        if let Some(c) = &centro {
            valores.insert("centro_custo".into(), c.clone());
        }
    }
    let internet = if js::verdadeiro(pedido.get("internet")) {
        "Internet Visitante"
    } else {
        "Não"
    };
    valores.insert("internet".into(), json!(internet));
    valores.insert(
        "tipo_epi".into(),
        json!(js::texto(tipo_epi).trim_matches(js::espaco)),
    );
    valores.insert("motivo".into(), json!(motivo));

    let linhas: Vec<Value> = visitantes
        .iter()
        .map(|v| {
            let mut l = Map::new();
            if let Some(n) = v.get("nome") {
                l.insert("nome".into(), n.clone());
            }
            l.insert("nascimento".into(), json!(br(v.get("nascimento"))));
            let estrangeiro = js::verdadeiro(v.get("estrangeiro"));
            l.insert(
                "estrangeiro".into(),
                json!(if estrangeiro { "Sim" } else { "Não" }),
            );
            let documento = v.get("documento");
            if estrangeiro {
                let d = match documento {
                    None | Some(Value::Null) => json!(""),
                    Some(d) => d.clone(),
                };
                l.insert("passaporte".into(), d);
            } else {
                let d = if js::verdadeiro(documento) {
                    cpf_formatado(&js::texto(documento))
                } else {
                    String::new()
                };
                l.insert("cpf".into(), json!(d));
            }
            if let Some(e) = v.get("email") {
                l.insert("email".into(), e.clone());
            }
            Value::Object(l)
        })
        .collect();
    Ok(json!({ "processo": "visitantes", "valores": valores, "linhas": linhas }))
}

/// `cpfFormatado`: 000.000.000-00 pelas fatias do texto.
fn cpf_formatado(d: &str) -> String {
    let u: Vec<u16> = d.encode_utf16().collect();
    let f = |a: usize, b: usize| {
        let (a, b) = (a.min(u.len()), b.min(u.len()));
        String::from_utf16_lossy(&u[a..b.max(a)])
    };
    format!("{}.{}.{}-{}", f(0, 3), f(3, 6), f(6, 9), f(9, u.len())) // texto
}

/// Na nuvem? (`CENTRAL_PONTE_NUVEM=1` ou fora do Windows, como o `NUVEM` de server/server.mjs.)
pub fn na_nuvem() -> bool {
    std::env::var("CENTRAL_PONTE_NUVEM").as_deref() == Ok("1") || !cfg!(windows)
}

/// Os pedidos abertos há pouco (o `abertas` do `criarZeevVisita`): `None` enquanto abre, depois a hora em que
/// abriu.
fn abertas() -> &'static Mutex<HashMap<String, Option<Instant>>> {
    static A: OnceLock<Mutex<HashMap<String, Option<Instant>>>> = OnceLock::new();
    A.get_or_init(Default::default)
}

fn chave_do(form: &Value) -> String {
    let h = Sha256::digest(crate::json_js::texto(form).as_bytes());
    h.iter().map(|b| format!("{b:02x}")).collect() // texto
}

/// Um pedido ao PC pela ponte, com as mensagens do `pedir` de cada server/*-nuvem.mjs.
pub struct PedidoAoPc<'a> {
    pub tarefa: &'a str,
    pub carga: Value,
    /// Sem a chave da ponte (ou sem ponte: no PC).
    pub sem_chave: &'a str,
    /// A carga passou do `LIMITE_CARGA`; `None` deixa a fila recusar ("Dados da ação inválidos"), como as demandas.
    pub grande: Option<&'a str>,
    /// O PC não respondeu no prazo.
    pub se_demorar: &'a str,
    pub espera: Duration,
}

/// O `pedir` das ações pela ponte do Node (Zeev, compra e demandas): sem chave, carga grande demais, o erro da
/// fila ou do PC, e `se_demorar` sem resposta no prazo. O erro é a mensagem do `new Error`; o status é de quem
/// chama (o `tratar` dá 500; as demandas, 400).
pub async fn pedir_ao_pc(ponte: Option<&Ponte>, p: PedidoAoPc<'_>) -> Result<Value, String> {
    let Some(ponte) = ponte.filter(|x| x.tem_chave()) else {
        return Err(p.sem_chave.into());
    };
    if let Some(grande) = p.grande {
        if ponte::tamanho_json(&p.carga) > ponte::LIMITE_CARGA {
            return Err(grande.into());
        }
    }
    match ponte.acao(p.tarefa, p.carga, p.espera).await {
        Ok(Some(r)) => Ok(r),
        Ok(None) => Err(p.se_demorar.into()),
        Err(m) => Err(m),
    }
}

/// O `pedir` de `criarZeevVisitaPelaPonte`: pede ao PC com `{ form }` e espera até `espera`. Todo erro é o
/// `new Error` do Node, que o `tratar` responde com 500.
async fn pela_ponte(
    ponte: Option<&Ponte>,
    tarefa: &str,
    form: &Value,
    se_demorar: &str,
    espera: Duration,
) -> Result<Value, Erro> {
    let pedido = PedidoAoPc {
        tarefa,
        carga: json!({ "form": form }),
        sem_chave: PONTE_SEM_CHAVE,
        grande: Some(CARGA_GRANDE),
        se_demorar,
        espera,
    };
    pedir_ao_pc(ponte, pedido)
        .await
        .map_err(|m| Erro::novo(StatusCode::INTERNAL_SERVER_ERROR, m))
}

async fn local(acao: &str, form: &Value) -> Result<(Value, Option<String>), Erro> {
    let r = ajudante::rodar(
        "zeev-visita",
        &json!({ "acao": acao, "form": form }),
        PRAZO_AJUDANTE,
    )
    .await
    .map_err(|f| f.erro_do_tratar())?;
    let etapa = r.get("etapa").and_then(Value::as_str).map(str::to_string);
    Ok((r.get("resultado").cloned().unwrap_or(Value::Null), etapa))
}

/// `zeevVisita.validar(form)`; na nuvem, pela ponte (`ponte` é a da nuvem; sem ela, a mensagem de sem chave).
pub async fn validar(ponte: Option<&Ponte>, form: &Value) -> Result<Value, Erro> {
    if na_nuvem() {
        return pela_ponte(
            ponte,
            "zeev:visita-validar",
            form,
            PC_NAO_ABRIU,
            ESPERA_ZEEV,
        )
        .await;
    }
    local("validar", form).await.map(|(r, _)| r)
}

/// `zeevVisita.preencher(form)`, com o "acabou de abrir" (409) entre um pedido e outro; na nuvem, pela ponte
/// (o "acabou de abrir" fica com o PC, como no Node).
pub async fn preencher(ponte: Option<&Ponte>, form: &Value) -> Result<Value, Erro> {
    if na_nuvem() {
        return pela_ponte(
            ponte,
            "zeev:visita-preencher",
            form,
            PC_AINDA_ABRINDO,
            ESPERA_ZEEV,
        )
        .await;
    }
    let form = form.clone();
    preencher_com(
        chave_do(&form),
        async move { local("preencher", &form).await },
        MSG_REPETIDO,
    )
    .await
}

/// O resultado do ajudante: o que volta para a tela e a etapa em que o MCP parou.
pub type Preenchido = Result<(Value, Option<String>), Erro>;

/// Tira a marca de "abrindo" ao sair, a menos que o preenchimento tenha aberto (aí fica a hora): vale também se a
/// tarefa cair no meio, como o `catch` do Node que sempre apaga a chave.
struct Marca(Option<String>);

impl Drop for Marca {
    fn drop(&mut self) {
        if let Some(chave) = self.0.take() {
            abertas()
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .remove(&chave);
        }
    }
}

/// O "acabou de abrir" em volta de `fazer`: marca a chave enquanto abre e, no fim, guarda a hora (abriu) ou tira a
/// marca (não abriu, falhou). O preenchimento roda numa tarefa própria: se a tela desistir do pedido, ele vai até
/// o fim (o Node nunca cancela) e a marca se resolve do mesmo jeito. `repetido` é a mensagem do 409 (visita ou
/// compra); a chave de cada um é o hash do que vai ao Zeev, com um prefixo próprio.
pub async fn preencher_com<F>(
    chave: String,
    fazer: F,
    repetido: &'static str,
) -> Result<Value, Erro>
where
    F: std::future::Future<Output = Preenchido> + Send + 'static,
{
    {
        let mut a = abertas().lock().unwrap_or_else(|e| e.into_inner());
        if let Some(antes) = a.get(&chave) {
            if antes.is_none_or(|t| t.elapsed() < REPETIR) {
                return Err(Erro::novo(StatusCode::CONFLICT, repetido));
            }
        }
        a.insert(chave.clone(), None);
    }
    let mut marca = Marca(Some(chave));
    let tarefa = tokio::spawn(async move {
        let r = fazer.await;
        if let Ok((_, Some(etapa))) = &r {
            if etapa == "preenchido" {
                if let Some(chave) = marca.0.take() {
                    abertas()
                        .lock()
                        .unwrap_or_else(|e| e.into_inner())
                        .insert(chave, Some(Instant::now()));
                }
            }
        }
        drop(marca);
        r.map(|(v, _)| v)
    });
    tarefa.await.unwrap_or_else(|e| {
        Err(Erro::novo(
            StatusCode::INTERNAL_SERVER_ERROR,
            format!("tarefa interrompida: {e}"), // texto
        ))
    })
}

#[cfg(test)]
mod testes {
    use super::*;

    fn pedido() -> Value {
        json!({
            "id": "vis_1", "empresa": "Empresa Exemplo", "dataInicio": "2099-01-10", "dataFim": "2099-01-11",
            "horarioEntrada": "08:00", "horarioSaida": "17:00", "motivo": "Reunião inventada.",
            "visitantes": [
                { "nome": "Pessoa Um", "nascimento": "1990-01-02", "documento": "12345678900", "email": "a@exemplo.com" },
                { "nome": "Pessoa Dois", "nascimento": "1991-03-04", "estrangeiro": true, "documento": "X123", "email": "a@exemplo.com" }
            ]
        })
    }

    fn padroes() -> Value {
        json!({ "nomeSolicitante": " Pessoa Teste 1 ", "matricula": "12345", "aprovador1": "Pessoa Teste 2", "tipoEpi": "Visitante" })
    }

    #[test]
    fn faltam_os_padroes() {
        assert_eq!(
            montar_visita_zeev(&pedido(), None),
            Err(
                "Preencha seu nome nos padrões do Zeev (aba Orientações, Pedidos de visita)".into()
            )
        );
        let mut p = padroes();
        p["aprovador1"] = json!("  ");
        assert_eq!(
            montar_visita_zeev(&pedido(), Some(&p)),
            Err(
                "Preencha o aprovador nos padrões do Zeev (aba Orientações, Pedidos de visita)"
                    .into()
            )
        );
        let mut com_refeicao = pedido();
        com_refeicao["refeicao"] = json!(true);
        assert!(montar_visita_zeev(&com_refeicao, Some(&padroes()))
            .unwrap_err()
            .starts_with("Com refeição o Zeev pede o centro de custo"));
    }

    #[test]
    fn monta_o_formulario_como_o_node() {
        // a saída de montarVisitaZeev do Node para o mesmo pedido e padrões
        let f = montar_visita_zeev(&pedido(), Some(&padroes())).unwrap();
        assert_eq!(
            crate::json_js::texto(&f),
            crate::json_js::texto(&json!({
                "processo": "visitantes",
                "valores": {
                    "nome_solicitante": "Pessoa Teste 1", "matricula": "12345", "aprovador1": "Pessoa Teste 2",
                    "tipo_acesso": "Visitantes", "data_inicio": "10/01/2099", "data_fim": "11/01/2099",
                    "horario_entrada": "08:00", "horario_saida": "17:00", "refeicao": "Não", "internet": "Não",
                    "tipo_epi": "Visitante",
                    "motivo": "Reunião inventada.\n\nEmpresa: Empresa Exemplo\nContato: a@exemplo.com"
                },
                "linhas": [
                    { "nome": "Pessoa Um", "nascimento": "02/01/1990", "estrangeiro": "Não", "cpf": "123.456.789-00", "email": "a@exemplo.com" },
                    { "nome": "Pessoa Dois", "nascimento": "04/03/1991", "estrangeiro": "Sim", "passaporte": "X123", "email": "a@exemplo.com" }
                ]
            }))
        );
    }

    #[test]
    fn centro_de_custo_alterna() {
        let mut p = padroes();
        p["centroCusto"] = json!("CC1; CC2");
        let mut ped = pedido();
        assert_eq!(centro_do_pedido(&ped, Some(&p)), None);
        ped["refeicao"] = json!(true);
        assert_eq!(centro_do_pedido(&ped, Some(&p)), Some(json!("CC1")));
        p["ultimoCentroCusto"] = json!("CC1");
        assert_eq!(centro_do_pedido(&ped, Some(&p)), Some(json!("CC2")));
        p["ultimoCentroCusto"] = json!("CC2");
        assert_eq!(centro_do_pedido(&ped, Some(&p)), Some(json!("CC1")));
        ped["centroCusto"] = json!("CC9");
        assert_eq!(centro_do_pedido(&ped, Some(&p)), Some(json!("CC9")));
        p["centroCusto"] = json!("");
        ped["centroCusto"] = Value::Null;
        assert_eq!(centro_do_pedido(&ped, Some(&p)), Some(json!("")));
        let f = montar_visita_zeev(
            &{
                let mut x = pedido();
                x["refeicao"] = json!(true);
                x["centroCusto"] = json!("CC9");
                x
            },
            Some(&padroes()),
        )
        .unwrap();
        assert_eq!(f["valores"]["refeicao"], "Sim");
        assert_eq!(f["valores"]["centro_custo"], "CC9");
    }

    #[tokio::test]
    async fn ponte_sem_chave() {
        let form = json!({ "processo": "visitantes" });
        let e = pela_ponte(
            None,
            "zeev:visita-validar",
            &form,
            PC_NAO_ABRIU,
            Duration::ZERO,
        )
        .await
        .unwrap_err();
        assert_eq!(
            (e.status, e.mensagem.as_str()),
            (StatusCode::INTERNAL_SERVER_ERROR, PONTE_SEM_CHAVE)
        );
        let t = tempfile::tempdir().unwrap();
        let ponte = crate::ponte::Ponte::de_teste(t.path(), false).await;
        let e = pela_ponte(
            Some(&ponte),
            "zeev:visita-validar",
            &form,
            PC_NAO_ABRIU,
            Duration::ZERO,
        )
        .await
        .unwrap_err();
        assert_eq!(e.mensagem, PONTE_SEM_CHAVE);
    }

    /// O PC falso: pega o próximo pedido e conclui com `ok`, `erro` e `resultado`.
    fn pc_falso(
        ponte: std::sync::Arc<crate::ponte::Ponte>,
        ok: bool,
        erro: Option<&'static str>,
        resultado: Option<Value>,
    ) -> tokio::task::JoinHandle<Value> {
        tokio::spawn(async move {
            loop {
                if let Some(p) = ponte.proximo(None) {
                    let id = p["id"].as_str().unwrap().to_string(); // texto
                    ponte.concluir(&id, ok, erro.map(String::from), resultado);
                    return p;
                }
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        })
    }

    #[tokio::test]
    async fn zeev_pela_ponte_erro_do_pc_vira_erro() {
        let t = tempfile::tempdir().unwrap();
        let ponte = crate::ponte::Ponte::de_teste(t.path(), true).await;
        let form = json!({ "processo": "visitantes", "valores": { "matricula": "12345" } });
        let espera = Duration::from_secs(5);
        // ok: o resultado do PC, e o pedido levou o formulário
        let pc = pc_falso(
            ponte.clone(),
            true,
            None,
            Some(json!({ "ok": true, "erros": [] })),
        );
        let r = pela_ponte(
            Some(&ponte),
            "zeev:visita-validar",
            &form,
            PC_NAO_ABRIU,
            espera,
        )
        .await;
        assert_eq!(
            r.map_err(|e| e.mensagem),
            Ok(json!({ "ok": true, "erros": [] }))
        );
        let p = pc.await.unwrap();
        assert_eq!(p["tarefa"], "zeev:visita-validar");
        assert_eq!(p["carga"], json!({ "form": form }));
        // erro do PC: 500 com a mensagem dele
        let pc = pc_falso(ponte.clone(), false, Some("o Chrome fechou"), None);
        let e = pela_ponte(
            Some(&ponte),
            "zeev:visita-preencher",
            &form,
            PC_AINDA_ABRINDO,
            espera,
        )
        .await
        .unwrap_err();
        assert_eq!(
            (e.status, e.mensagem.as_str()),
            (StatusCode::INTERNAL_SERVER_ERROR, "o Chrome fechou")
        );
        assert_eq!(pc.await.unwrap()["tarefa"], "zeev:visita-preencher");
        // cancelado no meio, sem mensagem: "a ação falhou no PC"
        let p2 = ponte.clone();
        let cancela = tokio::spawn(async move {
            while p2.proximo(None).is_none() {
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
            p2.cancelar("zeev:visita-validar");
        });
        let e = pela_ponte(
            Some(&ponte),
            "zeev:visita-validar",
            &form,
            PC_NAO_ABRIU,
            espera,
        )
        .await
        .unwrap_err();
        assert_eq!(e.mensagem, "a ação falhou no PC");
        cancela.await.unwrap();
        // o PC calado: validar não abriu nada; preencher talvez esteja abrindo
        let e = pela_ponte(
            Some(&ponte),
            "zeev:visita-validar",
            &form,
            PC_NAO_ABRIU,
            Duration::from_millis(50),
        )
        .await
        .unwrap_err();
        assert_eq!(e.mensagem, PC_NAO_ABRIU);
        let e = pela_ponte(
            Some(&ponte),
            "zeev:visita-preencher",
            &form,
            PC_AINDA_ABRINDO,
            Duration::from_millis(50),
        )
        .await
        .unwrap_err();
        assert_eq!(e.mensagem, PC_AINDA_ABRINDO);
    }

    #[tokio::test]
    async fn zeev_carga_grande_demais() {
        let t = tempfile::tempdir().unwrap();
        let ponte = crate::ponte::Ponte::de_teste(t.path(), true).await;
        // { "form": ... } com 64 KiB e 1 unidade: passa do LIMITE_CARGA
        let enchimento = 64 * 1024 - r#"{"form":{"m":""}}"#.len() + 1;
        let form = json!({ "m": "x".repeat(enchimento) });
        let e = pela_ponte(
            Some(&ponte),
            "zeev:visita-preencher",
            &form,
            PC_AINDA_ABRINDO,
            Duration::ZERO,
        )
        .await
        .unwrap_err();
        assert_eq!(
            (e.status, e.mensagem.as_str()),
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                "O pedido ficou grande demais para a ponte"
            )
        );
        assert!(ponte.proximo(None).is_none(), "nada vai para a fila");
        // no limite exato ainda vai
        let form = json!({ "m": "x".repeat(enchimento - 1) });
        let e = pela_ponte(
            Some(&ponte),
            "zeev:visita-preencher",
            &form,
            PC_AINDA_ABRINDO,
            Duration::ZERO,
        )
        .await
        .unwrap_err();
        assert_eq!(e.mensagem, PC_AINDA_ABRINDO);
    }

    #[tokio::test]
    async fn pedido_cancelado_nao_trava_o_proximo() {
        let chave = "teste-cancelado".to_string();
        // a tela desiste no meio (o futuro do pedido é largado); o preenchimento termina sem abrir
        let lento = preencher_com(
            chave.clone(),
            async {
                tokio::time::sleep(Duration::from_millis(300)).await;
                Ok((json!({ "ok": false }), Some("validado".into())))
            },
            MSG_REPETIDO,
        );
        assert!(tokio::time::timeout(Duration::from_millis(50), lento)
            .await
            .is_err());
        tokio::time::sleep(Duration::from_millis(600)).await;
        let r = preencher_com(
            chave.clone(),
            async { Ok((json!({ "ok": true }), Some("validado".into()))) },
            MSG_REPETIDO,
        )
        .await;
        assert_eq!(r.map_err(|e| e.mensagem), Ok(json!({ "ok": true })));
    }

    #[tokio::test]
    async fn aberto_ha_pouco_e_409_e_falha_libera() {
        let chave = "teste-aberto".to_string();
        let r = preencher_com(
            chave.clone(),
            async { Ok((json!({ "ok": true }), Some("preenchido".into()))) },
            MSG_REPETIDO,
        )
        .await;
        assert!(r.is_ok());
        let r = preencher_com(chave.clone(), async { Ok((json!({}), None)) }, MSG_REPETIDO).await;
        let e = r.unwrap_err();
        assert_eq!(
            (e.status, e.mensagem.as_str()),
            (StatusCode::CONFLICT, MSG_REPETIDO)
        );
        let outra = "teste-falha".to_string();
        let r = preencher_com(
            outra.clone(),
            async { Err(Erro::novo(StatusCode::INTERNAL_SERVER_ERROR, "sem Chrome")) },
            MSG_REPETIDO,
        )
        .await;
        assert_eq!(r.unwrap_err().mensagem, "sem Chrome");
        assert!(
            preencher_com(outra, async { Ok((json!(1), None)) }, MSG_REPETIDO)
                .await
                .is_ok()
        );
    }
}
