import { describe, expect, it } from "vitest"
import { cacheServe, camposDaColeta, casarProjetos, participantesDoHistorico, mesmoHistorico, empresaDaEtapa, juntarDoProjeto, juntarPorEtapa, lerHistorico, pepParaBusca, pepsRaiz, situacaoTermo, termoDeOutro } from "./greendocs-projetos.mjs"

describe("verificação completa de um projeto no GreenDocs", () => {
  it("troca só os documentos (C) e os termos do projeto; comigo, termos que criei e outros projetos ficam", () => {
    const anterior = {
      itens: [
        { item: "A-1", bloco: "A", projeto: "504-E.99.9.00001 - Queima" },
        { item: "C-velho", bloco: "C", projeto: "504-E.99.9.00001 - Queima" },
        { item: "C-outro", bloco: "C", projeto: "504-E.99.9.00002 - Medição" },
      ],
      termos: [{ pep: "504-E.99.9.00001", tipo: "TAP", item: "T-velho" }, { pep: "504-E.99.9.00002", tipo: "TAP", item: "T-outro" }],
    }
    const r = juntarDoProjeto(anterior, {
      itens: [{ item: "C-novo", bloco: "C", projeto: "504-E.99.9.00001 - Queima" }],
      termos: [{ pep: "504-E.99.9.00001", tipo: "TEP", item: "T-novo" }],
      projetosGd: ["504-E.99.9.00001 - Queima"], peps: ["504-E.99.9.00001"],
    })
    expect(r.itens.map(i => i.item)).toEqual(["A-1", "C-outro", "C-novo"])
    expect(r.termos.map(t => t.item)).toEqual(["T-outro", "T-novo"])
  })
})

describe("pepsRaiz", () => {
  it("termos são buscados pelo pai e pelos filhos fora do pai", () => {
    expect(pepsRaiz({ pep: "504-E.99.9.00002", pepsFilhos: ["504-E.99.9.00002.01", "504-M.99.9.00008"] })).toEqual(["504-E.99.9.00002", "504-M.99.9.00008"])
    expect(pepsRaiz({ pepsFilhos: ["504-E.99.9.00001"] })).toEqual(["504-E.99.9.00001"])
    expect(pepsRaiz({ nome: "sem PEP" })).toEqual([])
  })
})

describe("termos do projeto", () => {
  it("busca pelo PEP sem o prefixo da empresa, mantendo a letra", () => {
    expect(pepParaBusca("504-M.99.9.00008")).toBe("M.99.9.00008")
    expect(pepParaBusca("504 - E.99.9.00002")).toBe("E.99.9.00002")
  })
  it("termo em aprovação mostra a etapa e quem aprova, sem o notificador", () => {
    expect(situacaoTermo([
      { NomeAtividade: "Notificação Gerentes TAP", Responsavel: "Notificador Termos" },
      { NomeAtividade: "Aprovação Adicional Gerentes", Responsavel: "Mauro Mendes" },
    ])).toEqual({ concluido: false, etapa: "Aprovação Adicional Gerentes", comQuem: "Mauro Mendes" })
  })
})

describe("casarProjetos", () => {
  const nomes = [
    "504 - E.99.9.00001.381 - Queima de Hidrogênio - Forno de Cal",
    "504 - E.99.9.00002 - Estação de Reforma da casa de bombas",
    "504 - M.99.9.00007.771-Melhoria do Sistema de Limpeza",
    "504 - E.99.9.00003-Renovação do Sistema de Combate a Incêndio",
  ]
  it("acha o projeto do GreenDocs pelo PEP, com ou sem espaços", () => {
    expect(casarProjetos(nomes, [{ pep: "504-E.99.9.00001" }])).toEqual([nomes[0]])
  })
  it("não confunde E com M no mesmo número", () => {
    expect(casarProjetos(nomes, [{ pep: "504-E.99.9.00002" }])).toEqual([nomes[1]])
    expect(casarProjetos(nomes, [{ pep: "504-M.99.9.00008" }])).toEqual([])
  })
  it("projeto sem PEP não casa nada", () => {
    expect(casarProjetos(nomes, [{ nome: "Sem PEP" }])).toEqual([])
    expect(casarProjetos(["0504 - E.9999.9.9.906.01-Exaustão Lateral G1", "0504 - E.9999.9.9.907.01-Outro"], [{ pep: "0504-E9999.9.9.906" }])).toEqual(["0504 - E.9999.9.9.906.01-Exaustão Lateral G1"])
  })
})

describe("empresaDaEtapa", () => {
  it("etapa do fornecedor fica com o fornecedor; comentário e aprovação com a EMPX", () => {
    expect(empresaDaEtapa("[DE]Versão para Fornecedor - Primário", "TAU MONTAGENS")).toBe("TAU MONTAGENS")
    expect(empresaDaEtapa("[DE] Emissão", "DELTA-ENGENHARIA")).toBe("DELTA-ENGENHARIA")
    expect(empresaDaEtapa("[DE] Para Comentários - Desenhos (Múltipla)", "TAU MONTAGENS")).toBe("EMPX")
  })
})

describe("juntarPorEtapa", () => {
  it("mesmo documento vira uma linha só, com todas as etapas abertas e pessoas", () => {
    const r = juntarPorEtapa([
      { item: "X", rev: 0, etapa: "Coment", comQuem: "Ana", desde: "2026-10-07" },
      { item: "X", rev: 0, etapa: "Coment", comQuem: "Bruno", desde: "2026-10-05" },
      { item: "X", rev: 0, etapa: "Coment", comQuem: "Ana", desde: "2026-10-07" },
      { item: "X", rev: 0, etapa: "Emissão", comQuem: "Carla" },
      { item: "Y", rev: 1, etapa: "Coment", comQuem: "?" },
    ])
    expect(r).toHaveLength(2)
    expect(r[0]).toMatchObject({ etapa: "Coment + Emissão", comQuem: "Ana, Bruno, Carla", desde: "2026-10-05" })
    expect(r[1]).toMatchObject({ item: "Y", comQuem: "?" })
  })
})

describe("lerHistorico", () => {
  it("quem já concluiu a etapa múltipla sai; notificação não é pendência; criador vem da criação", () => {
    const h = lerHistorico({ CompleteHistory: { Instances: [
      { Activity: "Para Comentários (Múltipla)", Start: "2026-10-07", End: "2026-10-21", Responsibles: [{ Name: "Wagner" }] },
      { Activity: "Para Comentários (Múltipla)", Start: "2026-10-07", End: null, Responsibles: [{ Name: "Tiago Ramos" }] },
      { Activity: "Notificação Gerentes TAP", Start: "2026-10-22", End: null, Responsibles: [{ Name: "Notificador Termos" }] },
      { Activity: "Criação do TAP", Start: "2026-06-01", End: "2026-06-01", Responsibles: [{ Name: "Ana Souza" }] },
      { Activity: "Start", Start: "2026-06-01", End: null, Responsibles: [] },
    ] } })
    expect(h.abertas).toEqual([{ etapa: "Para Comentários (Múltipla)", desde: "2026-10-07", resp: "Tiago Ramos" }])
    expect(h.criador).toBe("Ana Souza")
    expect(h.criadorCerto).toBe(true)
    expect(lerHistorico({ CompleteHistory: { Instances: [{ Activity: "Revisão", Start: "2026-06-01", End: null, Responsibles: [{ Name: "X" }] }] } }).criadorCerto).toBe(false)
  })
})

describe("histórico guardado: a listagem diz se mudou", () => {
  const agora = Date.parse("2026-11-06T12:00:00Z")
  const h = { CompleteHistory: { Instances: [{ Activity: "Revisão", Start: "2026-10-01", End: null }] } }
  const c = { inst: 55, resp: "Ana", t: agora - 3 * 86400000, h }
  it("mesma instância e mesmo responsável: vale, mesmo dias depois", () => {
    expect(cacheServe(c, 55, "Ana", agora)).toBe(true)
    expect(cacheServe(c, 55, undefined, agora)).toBe(true)
    expect(cacheServe({ ...c, resp: undefined }, 55, "Ana", agora)).toBe(true) // cache antigo, sem resp
  })
  it("etapa avançou, responsável trocou, sem instância, Múltipla ou mais de 30 dias: relê", () => {
    expect(cacheServe(c, 56, "Ana", agora)).toBe(false)
    expect(cacheServe(c, 55, "Bruno", agora)).toBe(false)
    expect(cacheServe(c, undefined, "Ana", agora)).toBe(false)
    expect(cacheServe(null, 55, "Ana", agora)).toBe(false)
    expect(cacheServe({ ...c, h: { CompleteHistory: { Instances: [{ Activity: "Para Comentários (Múltipla)", End: null }] } } }, 55, "Ana", agora)).toBe(false)
    expect(cacheServe({ ...c, t: agora - 31 * 86400000 }, 55, "Ana", agora)).toBe(false)
  })
})

it("termo de outra pessoa (criador conhecido) não precisa do histórico", () => {
  expect(termoDeOutro("Tiago Ramos", /ana/i)).toBe(true)
  expect(termoDeOutro("Ana Souza", /ana/i)).toBe(false)
  expect(termoDeOutro(undefined, /ana/i)).toBe(false)
  expect(termoDeOutro("", /ana/i)).toBe(false)
})

it("conferência: guardado e lido agora batem pelas etapas abertas, desde, com quem e criador", () => {
  const h = (resp, fim = null) => ({ CompleteHistory: { Instances: [
    { Activity: "Revisão", Start: "2026-10-01", End: fim, Responsibles: [{ Name: resp }] },
    { Activity: "Notificação", Start: "2026-11-05", End: null, Responsibles: [{ Name: "Notificador Termos" }] },
  ] } })
  expect(mesmoHistorico(h("Ana"), h("Ana"))).toBe(true)
  expect(mesmoHistorico(h("Ana"), { CompleteHistory: { Instances: [...h("Ana").CompleteHistory.Instances, { Activity: "Notificação", Start: "2026-11-06", End: null, Responsibles: [{ Name: "Notificador Termos" }] }] } })).toBe(true) // notificação nova não conta
  expect(mesmoHistorico(h("Ana"), h("Bruno"))).toBe(false)
  expect(mesmoHistorico(h("Ana"), h("Ana", "2026-11-06"))).toBe(false)
})

describe("próximo do fluxo do termo", async () => {
  const { proximoDoFluxo } = await import("./greendocs-projetos.mjs")
  it("especialistas: os gerentes escolhidos no documento; gerentes: finaliza; outra etapa: nada", () => {
    const campos = [{ Metadado: { Nome: "Notificação Especialistas" }, Valor: { Texto: "Eric" } }, { Metadado: { Nome: "Notificação Gerentes" }, Valor: { Usuarios: [{ Nome: "Otavio Leal_MANU" }] } }]
    expect(proximoDoFluxo("Aprovação Adicional Especialistas", campos)).toEqual({ proximo: "Otavio Leal_MANU", proximaEtapa: "aprovação dos gerentes" })
    expect(proximoDoFluxo("Aprovação Adicional Gerentes", campos)).toEqual({ proximoFim: true })
    expect(proximoDoFluxo("Preenchimento/Verificação TAP", campos)).toEqual({})
    expect(proximoDoFluxo("Aprovação Adicional Especialistas", [])).toEqual({})
  })
})

import { doAnteriorDosFechados } from "./greendocs-projetos.mjs"

describe("projeto concluído/cancelado fica fora da coleta do GreenDocs (29/11/2026)", () => {
  const ativos = [{ id: "a", pep: "504-E.99.9.00002" }]
  const fechados = [{ id: "c", status: "Concluído", pep: "504-M.99.9.00008" }]
  const anterior = {
    itens: [
      { bloco: "C", projeto: "0504 - M.99.9.00008 Fechado", item: "D1" },
      { bloco: "C", projeto: "0504 - E.99.9.00002 Ativo", item: "D2" },
      { bloco: "C", projeto: "Outro sem projeto", item: "D3" },
      { bloco: "A", projeto: "0504 - M.99.9.00008 Fechado", item: "D4" },
    ],
    termos: [{ pep: "504-M.99.9.00008", item: "T1" }, { pep: "504-E.99.9.00002", item: "T2" }],
  }
  it("leva adiante só os documentos (bloco C) e termos dos projetos fechados", () => {
    const r = doAnteriorDosFechados(anterior, ativos, fechados)
    expect(r.itens.map(i => i.item)).toEqual(["D1"])
    expect(r.termos.map(t => t.item)).toEqual(["T1"])
  })
  it("sem coleta anterior: nada", () => {
    expect(doAnteriorDosFechados(null, ativos, fechados)).toEqual({ itens: [], termos: [] })
  })
})

import { conferidorDeDocSumido } from "./greendocs-projetos.mjs"

describe("documento que sumiu do bloco C é conferido pelo histórico (29/11/2026)", () => {
  const velho = { docId: 77, bloco: "C", item: "DE-01", etapa: "Comentário EMPX", comQuem: "Fulano", projeto: "0504 - E.99.9.00002" }
  const hist = (...instancias) => ({ CompleteHistory: { Instances: instancias } })
  it("ainda com etapa aberta: volta atualizado", async () => {
    const conferir = conferidorDeDocSumido(async () => hist({ Activity: "Revisão fornecedor", Start: "2026-11-27T10:00:00", Responsibles: [{ Name: "Beltrano" }] }))
    const r = await conferir(velho)
    expect(r.estado).toBe("atual")
    expect(r.item).toMatchObject({ docId: 77, etapa: "Revisão fornecedor", comQuem: "Beltrano", desde: "2026-11-27" })
  })
  it("sem etapa aberta (fechou): sai", async () => {
    const conferir = conferidorDeDocSumido(async () => hist({ Activity: "Comentário EMPX", Start: "2026-11-20", End: "2026-11-28", Responsibles: [{ Name: "Fulano" }] }))
    expect(await conferir(velho)).toEqual({ estado: "inexistente" })
  })
  it("GreenDocs diz que não existe (404): sai; outro erro sobe", async () => {
    expect(await conferidorDeDocSumido(async () => { throw new Error("GreenDocs 404 em ItemHistory/History") })(velho)).toEqual({ estado: "inexistente" })
    await expect(conferidorDeDocSumido(async () => { throw new Error("GreenDocs 500") })(velho)).rejects.toThrow(/500/)
  })
})

describe("histórico vazio ou inválido não remove o documento (revisão 29/11)", () => {
  const velho = { docId: 77, bloco: "C", item: "DE-01" }
  it("null (corpo vazio) ou sem instâncias: erro, o documento fica", async () => {
    await expect(conferidorDeDocSumido(async () => null)(velho)).rejects.toThrow(/histórico/)
    await expect(conferidorDeDocSumido(async () => ({ CompleteHistory: { Instances: [] } }))(velho)).rejects.toThrow(/histórico/)
  })
})

import { camposDoFormulario, precisaRelerSm } from "./greendocs-projetos.mjs"

describe("campos da SM (controle de mudanças, 29/11/2026)", () => {
  it("só os preenchidos, no formato do formulário; sem notificação", () => {
    const c = camposDoFormulario([
      { Metadado: { Nome: "Título" }, Valor: { String: "Troca da bomba" } },
      { Metadado: { Nome: "Classificação" }, Valor: { ValoresListas: [{ Value: "Custo" }, { Value: "Prazo" }] } },
      { Metadado: { Nome: "Nova Data" }, Valor: { Data: "2026-11-20T00:00:00" } },
      { Metadado: { Nome: "Valor da Mudanca $." }, Valor: { Float: 12500.5 } },
      { Metadado: { Nome: "Justificativa / Motivação" }, Valor: { String: "<p>a&nbsp;b</p>" } },
      { Metadado: { Nome: "Vazio" }, Valor: { String: "" } },
      { Metadado: { Nome: "Usuarios Notificados" }, Valor: { String: "Fulano" } },
    ])
    expect(c).toEqual({ "Título": "Troca da bomba", "Classificação": "Custo, Prazo", "Nova Data": "2026-11-20T00:00:00", "Valor da Mudanca $.": "12500.5", "Justificativa / Motivação": "a b" })
  })
  it("relê só quando não tem campos ou a rev/etapa mudou", () => {
    const t = { tipo: "SM", docId: 1, rev: "0", etapa: "Aprovação" }
    expect(precisaRelerSm(undefined, t)).toBe(true)
    expect(precisaRelerSm({ ...t, campos: { "Título": "x" } }, t)).toBe(false)
    expect(precisaRelerSm({ ...t, campos: { "Título": "x" } }, { ...t, etapa: "Aprovação Gerente" })).toBe(true)
    expect(precisaRelerSm({ ...t, campos: { "Título": "x" } }, { ...t, rev: "1" })).toBe(true)
  })
})

describe("casarProjetos com projeto do GreenDocs ligado pelo usuário (29/11/2026)", () => {
  const nomes = ["504 - E.99.9.00001.381 - Queima de Hidrogênio - Forno de Cal", "AX-9002-Sistema de Queima de Hidrogênio Forno de Cal G1", "NR-12"]
  it("aceita o nome ligado (greendocsProjetos), sem diferença de espaços e maiúsculas, e continua aceitando o PEP", () => {
    expect(casarProjetos(nomes, [{ pep: "504-E.99.9.00001", greendocsProjetos: ["ax-9002-sistema de queima de hidrogênio  forno de cal g1"] }])).toEqual([nomes[0], nomes[1]])
  })
  it("sem ligação, o nome sem PEP fica de fora; ligado, entra mesmo sem PEP no projeto", () => {
    expect(casarProjetos(nomes, [{ pep: "504-E.99.9.00001" }])).toEqual([nomes[0]])
    expect(casarProjetos(nomes, [{ greendocsProjetos: ["NR-12"] }])).toEqual(["NR-12"])
  })
})

describe("participantesDoHistorico (29/11/2026): quem já mexeu no documento vai para o organograma", () => {
  const h = { CompleteHistory: { Instances: [
    { Activity: "Start", Start: "2026-01-01", End: "2026-01-01", Responsibles: [{ Name: "Sistema" }] },
    { Activity: "Criação", Start: "2026-01-01", End: "2026-01-02", Responsibles: [{ Name: "Ana Projetista" }] },
    { Activity: "[DE] Emissão", Start: "2026-01-02", End: "2026-01-05", Responsibles: [{ Name: "Elton Sales" }, { Name: "Elisa Sampaio" }], Details: [{ User: "Elton Sales" }] },
    { Activity: "[DE] Para Comentários - Desenhos (Múltipla)", Start: "2026-01-05", End: "2026-01-09", Responsibles: [{ Name: "Gustavo Lima Prado" }], Details: [{ User: "Ivo Mendonca" }] },
    { Activity: "Notificação", Start: "2026-01-09", End: "2026-01-09", Responsibles: [{ Name: "Notificador" }] },
    { Activity: "[DE]Versão para Fornecedor - Primário", Start: "2026-01-09", End: null, Responsibles: [{ Name: "Elton Sales" }] },
  ] } }
  it("todas as instâncias (abertas e fechadas) e quem agiu; empresa pela etapa; sem Start, notificação e repetidos", () => {
    expect(participantesDoHistorico(h, "Contratada Exemplo")).toEqual([
      { nome: "Ana Projetista", empresa: "EMPX" },
      { nome: "Elton Sales", empresa: "Contratada Exemplo" },
      { nome: "Elisa Sampaio", empresa: "Contratada Exemplo" },
      { nome: "Gustavo Lima Prado", empresa: "EMPX" },
      { nome: "Ivo Mendonca", empresa: "EMPX" },
    ])
  })
  it("histórico vazio: ninguém", () => {
    expect(participantesDoHistorico(null, "Contratada Exemplo")).toEqual([])
  })
})

describe("camposDaColeta (29/11/2026: o greendocs-coletar.mjs só passava itens e termos e o catálogo se perdia)", () => {
  it("leva itens, termos, catálogo e participantes dos concluídos para a saída", () => {
    const r = { itens: [1], termos: [2], alertas: ["a"], resumo: "x", catalogoGd: [{ nome: "AX-1", itens: 3 }], participantesConcluidos: { "AX-1": [{ nome: "Ana", empresa: "EMPX" }] } }
    expect(camposDaColeta(r)).toEqual({ itens: [1], termos: [2], catalogoGd: [{ nome: "AX-1", itens: 3 }], participantesConcluidos: { "AX-1": [{ nome: "Ana", empresa: "EMPX" }] } })
  })
  it("sem catálogo (verificação de um projeto): não manda o campo, e o snapshot fica com o anterior", () => {
    expect(camposDaColeta({ itens: [], termos: [] })).toEqual({ itens: [], termos: [] })
  })
})
