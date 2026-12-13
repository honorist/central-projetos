//! Esquema das coleções que o servidor confere antes de gravar (server/esquema.mjs e os validadores de
//! server/orientacoes.mjs): campo desconhecido ou tipo errado vira 400 com o nome do campo. Valor null é aceito
//! em qualquer campo do projeto: é como o cliente diz "apague este campo". As mensagens são as do Node.

use serde_json::Value;

use crate::acesso::string_js;

// listas fixas de src/regras/listas.ts
const FASES: [&str; 7] = [
    "Ideia",
    "FEL 1",
    "FEL 2",
    "FEL 3",
    "Execução",
    "Comissionamento",
    "Encerrado",
];
const STATUS_PROJETO: [&str; 6] = [
    "Planejado",
    "Em andamento",
    "Atenção",
    "Parado",
    "Concluído",
    "Cancelado",
];
const PRIORIDADES: [&str; 3] = ["Alta", "Média", "Baixa"];
const AREAS_EQUIPE: [&str; 4] = ["Engenharia", "Operação", "Manutenção", "Segurança"];
const ETAPAS_NORMA: [&str; 7] = [
    "Estudo",
    "Planejamento",
    "Suprimentos",
    "Engenharia",
    "Implantação",
    "Comissionamento",
    "Encerramento",
];
const TIPOS_MARCO: [&str; 5] = ["fase", "implantacao", "report", "cronograma", "outro"];
const TIPOS_TERMO_LIGADO: [&str; 5] = ["TAP", "TRP", "TRD", "TEP", "SM"];

const ID_ORIENTACOES: [&str; 3] = ["ori_cracha", "ori_visita", "ori_zeev"];
const ID_PADROES_ZEEV: &str = "ori_zeev";
const CORES: [&str; 6] = ["verde", "azul", "amarelo", "vermelho", "roxo", "cinza"];
const ESTADOS_VISITA: [&str; 4] = ["novo", "preparado", "liberado", "descartado"];

/// Regra de um campo do projeto (o valor do objeto `PROJETO` do Node).
enum Regra {
    Texto,
    Numero,
    Booleano,
    Data,
    ListaDeTextos,
    Objeto,
    Equipe,
    Marcos,
    Termos,
    Uma(&'static [&'static str]),
}

fn regra_do_projeto(campo: &str) -> Option<Regra> {
    use Regra::*;
    Some(match campo {
        "id" | "criadoEm" | "atualizadoEm" | "nome" | "codigo" | "pep" | "responsavel" | "area"
        | "descricao" | "objetivos" | "clienteId" | "cronograma" | "pasta" | "notionUrl"
        | "chaveImportacao" => Texto,
        "fast" | "budget" => Numero,
        "arquivado" => Booleano,
        "inicio" | "fim" | "passagemImplantacao" => Data,
        "pepsFilhos" | "pastasNaoSeAplica" | "tags" | "greendocsChaves" | "greendocsProjetos"
        | "greendocsRecusados" | "equipeRecusados" | "alocadosIds" | "centrosCusto"
        | "zeevVinculados" | "arquivosFixos" => ListaDeTextos,
        "materiais" | "arquivosPedidos" | "organogramaAjustes" | "checklist" => Objeto,
        "equipe" => Equipe,
        "marcos" => Marcos,
        "termosLigados" => Termos,
        "etapaNorma" => Uma(&ETAPAS_NORMA),
        "fase" => Uma(&FASES),
        "status" => Uma(&STATUS_PROJETO),
        "prioridade" => Uma(&PRIORIDADES),
        _ => return None,
    })
}

/// O validador da coleção (`VALIDADORES[colecao]?.(dados, id)`): a mensagem do primeiro problema, ou `None`.
/// `dados` ausente é o `undefined` do JS. Coleção sem validador grava como vier.
pub fn validar(colecao: &str, dados: Option<&Value>, id: Option<&str>) -> Option<String> {
    match colecao {
        "projetos" => validar_projeto(dados),
        "orientacoes" => validar_orientacao(dados, id),
        "visitas" => validar_visita(dados),
        _ => None,
    }
}

// ------------------------------------------------------------------------------------------------ ajudas JS

/// `String.prototype.trim` do JS: espaço Unicode e também o U+FEFF.
fn trim_js(s: &str) -> &str {
    s.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
}

/// `s.length` do JS (unidades UTF-16).
fn tamanho_js(s: &str) -> usize {
    s.encode_utf16().count()
}

/// `^\d{4}-\d{2}-\d{2}$`
fn eh_data(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 10
        && b.iter().enumerate().all(|(i, c)| match i {
            4 | 7 => *c == b'-',
            _ => c.is_ascii_digit(),
        })
}

/// `typeof v === "object"` e não null: objeto ou lista.
fn eh_objeto_js(v: Option<&Value>) -> bool {
    matches!(v, Some(Value::Object(_) | Value::Array(_)))
}

/// `Object.keys(o)` de um objeto ou lista (os índices, na lista).
fn chaves(v: &Value) -> Vec<String> {
    match v {
        Value::Object(m) => m.keys().cloned().collect(),
        Value::Array(a) => (0..a.len()).map(|i| i.to_string()).collect(), // texto
        _ => Vec::new(),
    }
}

/// `o.campo` de um objeto (em lista ou outro valor, undefined).
fn campo<'a>(v: &'a Value, k: &str) -> Option<&'a Value> {
    v.as_object().and_then(|m| m.get(k))
}

fn presente(v: Option<&Value>) -> Option<&Value> {
    v.filter(|x| !x.is_null())
}

fn uma_de(v: Option<&Value>, lista: &[&str]) -> bool {
    v.and_then(Value::as_str)
        .is_some_and(|s| lista.contains(&s))
}

// --------------------------------------------------------------------------------------------- projetos

fn checar(campo_: &str, valor: &Value, regra: &Regra) -> Option<String> {
    let erro = |m: &str| Some(format!("{campo_}: {m}")); // texto
    match regra {
        Regra::Uma(lista) => (!uma_de(Some(valor), lista)).then(|| {
            format!(
                // texto
                "{campo_}: \"{}\" não é um dos valores aceitos ({})",
                string_js(valor),
                lista.join(", ")
            )
        }),
        Regra::Texto => (!valor.is_string()).then(|| format!("{campo_}: esperado texto")), // texto
        Regra::Numero => (!valor.is_number()).then(|| format!("{campo_}: esperado número")), // texto
        Regra::Booleano => {
            (!valor.is_boolean()).then(|| format!("{campo_}: esperado verdadeiro ou falso"))
            // texto
        }
        Regra::Data => (!valor.as_str().is_some_and(eh_data))
            .then(|| format!("{campo_}: esperado data AAAA-MM-DD")), // texto
        Regra::ListaDeTextos => (!valor
            .as_array()
            .is_some_and(|a| a.iter().all(Value::is_string)))
        .then(|| format!("{campo_}: esperado lista de textos")), // texto
        Regra::Objeto => (!valor.is_object()).then(|| format!("{campo_}: esperado um objeto")), // texto
        Regra::Equipe => {
            let Some(lista) = valor.as_array() else {
                return erro("esperado lista de pessoas");
            };
            for m in lista {
                let pessoa = campo(m, "pessoaId").and_then(Value::as_str);
                if !eh_objeto_js(Some(m)) || pessoa.is_none_or(str::is_empty) {
                    return erro("cada pessoa precisa de pessoaId");
                }
                // área é antiga (a divisão agora é do cadastro): pode faltar, mas se vier tem de ser válida
                if let Some(a) = presente(campo(m, "area")) {
                    if !uma_de(Some(a), &AREAS_EQUIPE) {
                        return Some(format!(
                            // texto
                            "{campo_}: área \"{}\" não é uma de {}",
                            string_js(a),
                            AREAS_EQUIPE.join(", ")
                        ));
                    }
                }
                for k in chaves(m) {
                    if !["pessoaId", "funcao", "area", "reportaA", "origem"].contains(&k.as_str()) {
                        return erro(&format!("campo desconhecido {k}")); // texto
                    }
                }
                if presente(campo(m, "origem")).is_some_and(|o| o.as_str() != Some("greendocs")) {
                    return erro("origem só pode ser greendocs");
                }
                let funcao_errada = campo(m, "funcao").is_some_and(|f| !f.is_string());
                let reporta_errado = presente(campo(m, "reportaA")).is_some_and(|r| !r.is_string());
                if funcao_errada || reporta_errado {
                    return erro("funcao e reportaA são texto");
                }
            }
            None
        }
        Regra::Marcos => {
            let Some(lista) = valor.as_array() else {
                return erro("esperado lista de marcos");
            };
            for m in lista {
                // DATA.test(m.data ?? ""): o regex converte o valor em texto
                let data = presente(campo(m, "data"))
                    .map(string_js)
                    .unwrap_or_default();
                let texto = campo(m, "texto").and_then(Value::as_str);
                if !eh_objeto_js(Some(m))
                    || !eh_data(&data)
                    || !uma_de(campo(m, "tipo"), &TIPOS_MARCO)
                    || texto.is_none_or(str::is_empty)
                {
                    return erro(&format!(
                        // texto
                        "cada marco precisa de data AAAA-MM-DD, tipo ({}) e texto",
                        TIPOS_MARCO.join(", ")
                    ));
                }
                for k in chaves(m) {
                    if !["data", "tipo", "texto"].contains(&k.as_str()) {
                        return erro(&format!("campo desconhecido {k}")); // texto
                    }
                }
            }
            None
        }
        Regra::Termos => {
            let Some(lista) = valor.as_array() else {
                return erro("esperado lista de termos");
            };
            for t in lista {
                let inteiro = campo(t, "docId")
                    .and_then(Value::as_f64)
                    .is_some_and(|n| n.fract() == 0.0);
                let item = campo(t, "item").and_then(Value::as_str);
                if !eh_objeto_js(Some(t))
                    || !uma_de(campo(t, "tipo"), &TIPOS_TERMO_LIGADO)
                    || !inteiro
                    || item.is_none_or(str::is_empty)
                {
                    return erro(&format!(
                        // texto
                        "cada termo precisa de tipo ({}), docId e item",
                        TIPOS_TERMO_LIGADO.join(", ")
                    ));
                }
                const ACEITOS: [&str; 12] = [
                    "tipo",
                    "docId",
                    "item",
                    "rev",
                    "etapa",
                    "concluido",
                    "comQuem",
                    "desde",
                    "proximo",
                    "proximaEtapa",
                    "proximoFim",
                    "ligadoEm",
                ];
                for k in chaves(t) {
                    if !ACEITOS.contains(&k.as_str()) {
                        return erro(&format!("campo desconhecido {k}")); // texto
                    }
                }
            }
            None
        }
    }
}

/// `validar(PROJETO, dados)` com `nomeObrigatorio = "nome"`.
fn validar_projeto(dados: Option<&Value>) -> Option<String> {
    let Some(m) = dados.and_then(Value::as_object) else {
        return Some("esperado um objeto".into());
    };
    for (k, v) in m {
        if v.is_null() {
            continue;
        }
        let Some(regra) = regra_do_projeto(k) else {
            return Some(format!("campo desconhecido: {k}")); // texto
        };
        if let Some(e) = checar(k, v, &regra) {
            return Some(e);
        }
    }
    // "nome" in dados && !String(dados.nome ?? "").trim()
    if let Some(nome) = m.get("nome") {
        let texto = match nome {
            Value::Null => String::new(),
            outro => string_js(outro),
        };
        if trim_js(&texto).is_empty() {
            return Some("nome não pode ficar vazio".into());
        }
    }
    None
}

// ---------------------------------------------------------------------------------- orientações e visitas

/// `typeof v === "string" && v.length <= max`
fn texto(v: Option<&Value>, max: usize) -> bool {
    v.and_then(Value::as_str)
        .is_some_and(|s| tamanho_js(s) <= max)
}

/// `v === undefined || v === null || texto(v, max)`
fn opcional(v: Option<&Value>, max: usize) -> bool {
    presente(v).is_none() || texto(v, max)
}

/// `soChaves(o, chaves, onde)`
fn so_chaves(o: &Value, aceitas: &[&str], onde: &str) -> Option<String> {
    chaves(o)
        .into_iter()
        .find(|k| !aceitas.contains(&k.as_str()))
        .map(|k| format!("{onde}: campo desconhecido {k}")) // texto
}

/// `lista(v, max)`: ausente, null ou lista com até `max` itens.
fn lista(v: Option<&Value>, max: usize) -> bool {
    match presente(v) {
        None => true,
        Some(x) => x.as_array().is_some_and(|a| a.len() <= max),
    }
}

/// Os itens de `(v ?? [])`, já conferido por [`lista`].
fn itens(v: Option<&Value>) -> &[Value] {
    presente(v)
        .and_then(Value::as_array)
        .map_or(&[], Vec::as_slice)
}

/// Objeto que não é lista (`!c || typeof c !== "object" || Array.isArray(c)` dá falso).
fn objeto_puro(v: &Value) -> bool {
    v.is_object()
}

/// O título é texto de até `max` com algo além de espaço.
fn titulo_ok(v: Option<&Value>, max: usize) -> bool {
    texto(v, max)
        && v.and_then(Value::as_str)
            .is_some_and(|s| !trim_js(s).is_empty())
}

fn validar_contato(c: &Value, onde: &str) -> Option<String> {
    if !objeto_puro(c) {
        return Some(format!("{onde}: esperado um objeto")); // texto
    }
    if let Some(e) = so_chaves(c, &["nome", "email", "telefone", "obs"], onde) {
        return Some(e);
    }
    if !opcional(campo(c, "nome"), 200)
        || !opcional(campo(c, "email"), 200)
        || !opcional(campo(c, "telefone"), 60)
        || !opcional(campo(c, "obs"), 300)
    {
        return Some(format!(
            // texto
            "{onde}: nome, email, telefone e obs são texto curto"
        ));
    }
    None
}

fn lista_de_textos(v: Option<&Value>, max_itens: usize, max: usize) -> bool {
    lista(v, max_itens) && itens(v).iter().all(|x| texto(Some(x), max))
}

fn validar_etapa(e: &Value, onde: &str) -> Option<String> {
    if !objeto_puro(e) {
        return Some(format!("{onde}: esperado um objeto")); // texto
    }
    let aceitas = [
        "titulo", "texto", "prazo", "alerta", "icone", "imagens", "anexos",
    ];
    if let Some(m) = so_chaves(e, &aceitas, onde) {
        return Some(m);
    }
    if !titulo_ok(campo(e, "titulo"), 200) {
        return Some(format!("{onde}: falta o título")); // texto
    }
    if !opcional(campo(e, "texto"), 5000)
        || !opcional(campo(e, "prazo"), 200)
        || !opcional(campo(e, "alerta"), 1000)
        || !opcional(campo(e, "icone"), 40)
    {
        return Some(format!("{onde}: texto, prazo, alerta e ícone são texto")); // texto
    }
    if !lista_de_textos(campo(e, "imagens"), 20, 200) {
        return Some(format!("{onde}: imagens é lista de nomes de anexo")); // texto
    }
    if !lista_de_textos(campo(e, "anexos"), 20, 200) {
        return Some(format!("{onde}: anexos é lista de nomes de anexo")); // texto
    }
    None
}

fn validar_secao(s: &Value, onde: &str) -> Option<String> {
    if !objeto_puro(s) {
        return Some(format!("{onde}: esperado um objeto")); // texto
    }
    let aceitas = ["titulo", "texto", "cor", "lista", "contatos", "imagens"];
    if let Some(m) = so_chaves(s, &aceitas, onde) {
        return Some(m);
    }
    if !titulo_ok(campo(s, "titulo"), 200) {
        return Some(format!("{onde}: falta o título")); // texto
    }
    if !opcional(campo(s, "texto"), 10000) {
        return Some(format!("{onde}: texto longo demais")); // texto
    }
    if presente(campo(s, "cor")).is_some_and(|c| !uma_de(Some(c), &CORES)) {
        return Some(format!("{onde}: cor deve ser uma de {}", CORES.join(", ")));
        // texto
    }
    if !lista_de_textos(campo(s, "lista"), 50, 500) {
        return Some(format!("{onde}: lista é lista de textos")); // texto
    }
    if !lista_de_textos(campo(s, "imagens"), 20, 200) {
        return Some(format!("{onde}: imagens é lista de nomes de anexo")); // texto
    }
    if !lista(campo(s, "contatos"), 30) {
        return Some(format!("{onde}: contatos demais")); // texto
    }
    for (i, c) in itens(campo(s, "contatos")).iter().enumerate() {
        if let Some(e) = validar_contato(c, &format!("{onde}, contato {}", i + 1)) {
            // texto
            return Some(e);
        }
    }
    None
}

/// Uma página de orientação (crachá ou visita), sem id e carimbos.
fn validar_pagina(d: &Value) -> Option<String> {
    let aceitas = [
        "titulo",
        "subtitulo",
        "aviso",
        "capa",
        "logo",
        "etapas",
        "secoes",
        "anexos",
        "endereco",
        "contato",
        "formularioVisita",
    ];
    if let Some(m) = so_chaves(d, &aceitas, "página") {
        return Some(m);
    }
    if campo(d, "titulo").is_some() && !titulo_ok(campo(d, "titulo"), 200) {
        return Some("título não pode ficar vazio".into());
    }
    if !opcional(campo(d, "subtitulo"), 1000)
        || !opcional(campo(d, "aviso"), 2000)
        || !opcional(campo(d, "capa"), 200)
        || !opcional(campo(d, "logo"), 200)
    {
        return Some("subtítulo, aviso, capa e logo são texto".into());
    }
    if !lista(campo(d, "etapas"), 30) {
        return Some("etapas: no máximo 30".into());
    }
    for (i, e) in itens(campo(d, "etapas")).iter().enumerate() {
        if let Some(m) = validar_etapa(e, &format!("etapa {}", i + 1)) {
            // texto
            return Some(m);
        }
    }
    if !lista(campo(d, "secoes"), 40) {
        return Some("seções: no máximo 40".into());
    }
    for (i, s) in itens(campo(d, "secoes")).iter().enumerate() {
        if let Some(m) = validar_secao(s, &format!("seção {}", i + 1)) {
            // texto
            return Some(m);
        }
    }
    if !lista(campo(d, "anexos"), 50) {
        return Some("anexos: no máximo 50".into());
    }
    for (i, a) in itens(campo(d, "anexos")).iter().enumerate() {
        let nome = campo(a, "nome");
        if !eh_objeto_js(Some(a))
            || so_chaves(a, &["nome", "titulo"], "anexo").is_some()
            || !texto(nome, 200)
            || nome.and_then(Value::as_str).is_some_and(str::is_empty)
            || !opcional(campo(a, "titulo"), 200)
        {
            return Some(format!(
                // texto
                "anexo {}: precisa de nome (arquivo) e título",
                i + 1
            ));
        }
    }
    if let Some(e) = presente(campo(d, "endereco")) {
        if !eh_objeto_js(Some(e))
            || so_chaves(e, &["texto", "mapa"], "endereço").is_some()
            || !opcional(campo(e, "texto"), 500)
            || !opcional(campo(e, "mapa"), 500)
        {
            return Some("endereço: texto e mapa (link)".into());
        }
        let mapa = campo(e, "mapa").and_then(Value::as_str).unwrap_or("");
        if !mapa.is_empty() && !mapa.starts_with("https://") {
            return Some("endereço: o mapa precisa ser um link https".into());
        }
    }
    if let Some(c) = presente(campo(d, "contato")) {
        if let Some(m) = validar_contato(c, "contato") {
            return Some(m);
        }
    }
    if presente(campo(d, "formularioVisita")).is_some_and(|f| !f.is_boolean()) {
        return Some("formularioVisita: verdadeiro ou falso".into());
    }
    None
}

/// Padrões do pedido no Zeev: quem abre (nome, matrícula), aprovadores e tipo da EPI.
fn validar_padroes_zeev(d: &Value) -> Option<String> {
    let curtos = [
        "nomeSolicitante",
        "matricula",
        "aprovador1",
        "aprovador2",
        "tipoEpi",
        "centroCusto",
        "ultimoCentroCusto",
    ];
    let mut aceitas = curtos.to_vec();
    aceitas.push("opcoesEpi");
    if let Some(m) = so_chaves(d, &aceitas, "padrões do Zeev") {
        return Some(m);
    }
    for k in curtos {
        if !opcional(campo(d, k), 400) {
            return Some(format!("{k}: texto curto")); // texto
        }
    }
    if let Some(o) = campo(d, "opcoesEpi") {
        let ok = o.as_array().is_some_and(|a| {
            a.len() <= 20
                && a.iter()
                    .all(|x| x.as_str().is_some_and(|s| tamanho_js(s) <= 200))
        });
        if !ok {
            return Some("opcoesEpi: lista de até 20 textos curtos".into());
        }
    }
    None
}

/// Validador da coleção "orientacoes": o id decide o formato (página ou padrões do Zeev).
fn validar_orientacao(dados: Option<&Value>, id: Option<&str>) -> Option<String> {
    let Some(m) = dados.and_then(Value::as_object) else {
        return Some("esperado um objeto".into());
    };
    let mut resto = m.clone();
    let id_dos_dados = resto.remove("id");
    resto.remove("criadoEm");
    resto.remove("atualizadoEm");
    // id da rota ?? id dos dados (undefined só quando os dois faltam)
    let alvo = match id {
        Some(i) => Some(Value::String(i.into())),
        None => id_dos_dados.filter(|v| !v.is_null()),
    };
    if let Some(a) = &alvo {
        if !uma_de(Some(a), &ID_ORIENTACOES) {
            return Some("Só existem as páginas de crachá e de visita".into());
        }
    }
    let resto = Value::Object(resto);
    if alvo.as_ref().and_then(Value::as_str) == Some(ID_PADROES_ZEEV) {
        validar_padroes_zeev(&resto)
    } else {
        validar_pagina(&resto)
    }
}

/// Validador da coleção "visitas" (edição pela tela interna: estado, observação e correções).
fn validar_visita(dados: Option<&Value>) -> Option<String> {
    let Some(d) = dados.filter(|d| d.is_object()) else {
        return Some("esperado um objeto".into());
    };
    let aceitas = [
        "id",
        "criadoEm",
        "atualizadoEm",
        "empresa",
        "solicitante",
        "suspeito",
        "tipoEpi",
        "dataInicio",
        "dataFim",
        "horarioEntrada",
        "horarioSaida",
        "refeicao",
        "internet",
        "motivo",
        "visitantes",
        "estado",
        "obs",
        "zeev",
        "centroCusto",
    ];
    if let Some(m) = so_chaves(d, &aceitas, "pedido de visita") {
        return Some(m);
    }
    if campo(d, "estado").is_some_and(|e| !uma_de(Some(e), &ESTADOS_VISITA)) {
        return Some(format!(
            // texto
            "estado deve ser um de {}",
            ESTADOS_VISITA.join(", ")
        ));
    }
    if !opcional(campo(d, "obs"), 2000) {
        return Some("obs: texto".into());
    }
    // preparado = aberto no Zeev, aguardando envio e liberação; liberado = o gestor liberou
    if let Some(z) = presente(campo(d, "zeev")) {
        if !objeto_puro(z)
            || so_chaves(z, &["preparadoEm", "liberadoEm"], "zeev").is_some()
            || !opcional(campo(z, "preparadoEm"), 40)
            || !opcional(campo(z, "liberadoEm"), 40)
        {
            return Some("zeev: preparadoEm e liberadoEm são datas em texto".into());
        }
    }
    if campo(d, "suspeito").is_some_and(|s| !s.is_boolean()) {
        return Some("suspeito: verdadeiro ou falso".into());
    }
    if !opcional(campo(d, "tipoEpi"), 200) {
        return Some("tipoEpi: texto curto".into());
    }
    None
}

#[cfg(test)]
mod testes {
    use super::*;
    use serde_json::json;

    fn projeto(v: Value) -> Option<String> {
        validar("projetos", Some(&v), None)
    }

    #[test]
    fn projeto_como_o_esquema_do_node() {
        assert_eq!(projeto(json!({ "nome": "X", "fase": "FEL 1" })), None);
        assert_eq!(
            validar("projetos", None, None).as_deref(),
            Some("esperado um objeto")
        );
        assert_eq!(
            projeto(json!({ "nome": "  " })).as_deref(),
            Some("nome não pode ficar vazio")
        );
        // null apaga o campo, mas o nome continua obrigatório quando vem
        assert_eq!(
            projeto(json!({ "nome": null })).as_deref(),
            Some("nome não pode ficar vazio")
        );
        assert_eq!(
            projeto(json!({ "nome": "X", "campoQueNaoExiste": 1 })).as_deref(),
            Some("campo desconhecido: campoQueNaoExiste")
        );
        assert_eq!(
            projeto(json!({ "fase": "FEL 99" })).as_deref(),
            Some("fase: \"FEL 99\" não é um dos valores aceitos (Ideia, FEL 1, FEL 2, FEL 3, Execução, Comissionamento, Encerrado)")
        );
        assert_eq!(
            projeto(json!({ "fast": "1" })).as_deref(),
            Some("fast: esperado número")
        );
        assert_eq!(
            projeto(json!({ "inicio": "2026-1-01" })).as_deref(),
            Some("inicio: esperado data AAAA-MM-DD")
        );
        assert_eq!(
            projeto(json!({ "tags": ["a", 1] })).as_deref(),
            Some("tags: esperado lista de textos")
        );
        assert_eq!(
            projeto(json!({ "equipe": [{ "pessoaId": "u_1", "area": "Outra" }] })).as_deref(),
            Some("equipe: área \"Outra\" não é uma de Engenharia, Operação, Manutenção, Segurança")
        );
        assert_eq!(
            projeto(json!({ "equipe": [{ "pessoaId": "u_1", "funcao": null }] })).as_deref(),
            Some("equipe: funcao e reportaA são texto")
        );
        assert_eq!(
            projeto(json!({ "marcos": [{ "data": "2026-01-01", "tipo": "fase", "texto": "t", "x": 1 }] }))
                .as_deref(),
            Some("marcos: campo desconhecido x")
        );
        assert_eq!(
            projeto(json!({ "termosLigados": [{ "tipo": "TAP", "docId": 1.5, "item": "i" }] }))
                .as_deref(),
            Some(
                "termosLigados: cada termo precisa de tipo (TAP, TRP, TRD, TEP, SM), docId e item"
            )
        );
        assert_eq!(
            projeto(json!({ "termosLigados": [{ "tipo": "TAP", "docId": 3, "item": "i" }] })),
            None
        );
    }

    #[test]
    fn orientacoes_e_visitas() {
        let o = |v: Value, id: &str| validar("orientacoes", Some(&v), Some(id));
        assert_eq!(o(json!({ "titulo": "Crachá" }), "ori_cracha"), None);
        assert_eq!(
            o(json!({}), "ori_outra").as_deref(),
            Some("Só existem as páginas de crachá e de visita")
        );
        assert_eq!(
            o(json!({ "titulo": " " }), "ori_visita").as_deref(),
            Some("título não pode ficar vazio")
        );
        assert_eq!(
            o(
                json!({ "secoes": [{ "titulo": "S", "cor": "rosa" }] }),
                "ori_visita"
            )
            .as_deref(),
            Some("seção 1: cor deve ser uma de verde, azul, amarelo, vermelho, roxo, cinza")
        );
        assert_eq!(
            o(json!({ "titulo": "x" }), "ori_zeev").as_deref(),
            Some("padrões do Zeev: campo desconhecido titulo")
        );
        assert_eq!(
            o(json!({ "endereco": { "mapa": "http://x" } }), "ori_visita").as_deref(),
            Some("endereço: o mapa precisa ser um link https")
        );
        let v = |d: Value| validar("visitas", Some(&d), Some("vis_1"));
        assert_eq!(v(json!({ "estado": "novo", "obs": "ok" })), None);
        assert_eq!(
            v(json!({ "estado": "outro" })).as_deref(),
            Some("estado deve ser um de novo, preparado, liberado, descartado")
        );
        assert_eq!(
            v(json!({ "zeev": { "x": 1 } })).as_deref(),
            Some("zeev: preparadoEm e liberadoEm são datas em texto")
        );
        assert_eq!(validar("notas", None, None), None);
    }
}
