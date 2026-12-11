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
  it("etapa esquecida aberta numa revisão velha não é pendência: o termo já finalizou na revisão atual (08/12/2026)", () => {
    const h = lerHistorico({ CompleteHistory: { Instances: [
      { Revision: "1", Activity: "TEP Finalizado", Start: "2026-10-30T17:36", End: null, Responsibles: [] },
      { Revision: "1", Activity: "Aprovação Adicional Gerentes", Start: "2026-06-30T14:34", End: "2026-10-30T17:36", Responsibles: [{ Name: "Gerente Um" }] },
      { Revision: "1", Activity: "Aprovação Adicional Especialistas", Start: "2026-06-16T14:05", End: "2026-06-24T09:43", Responsibles: [{ Name: "Especialista Dois" }] },
      { Revision: "0", Activity: "Aprovação Adicional Especialistas", Start: "2026-06-12T11:07", End: "2026-06-12T17:31", Responsibles: [{ Name: "Especialista Um" }] },
      { Revision: "0", Activity: "Aprovação Adicional Especialistas", Start: "2026-06-12T11:07", End: null, Responsibles: [{ Name: "Especialista Dois" }] },
      { Revision: "0", Activity: "Criação do TEP", Start: "2026-06-12T11:03", End: "2026-06-12T11:03", Responsibles: [{ Name: "Ana Souza" }] },
    ] } })
    expect(h.abertas).toEqual([])
    expect(h.criador).toBe("Ana Souza")
  })
  it("na revisão atual a etapa aberta continua sendo pendência", () => {
    const h = lerHistorico({ CompleteHistory: { Instances: [
      { Revision: "1", Activity: "Aprovação Adicional Especialistas", Start: "2026-06-16T14:05", End: null, Responsibles: [{ Name: "Especialista Dois" }] },
      { Revision: "0", Activity: "Aprovação Adicional Especialistas", Start: "2026-06-12T11:07", End: null, Responsibles: [{ Name: "Especialista Três" }] },
    ] } })
    expect(h.abertas).toEqual([{ etapa: "Aprovação Adicional Especialistas", desde: "2026-06-16T14:05", resp: "Especialista Dois" }])
  })
})

describe("histórico guardado: a listagem diz se mudou", () => {
  const agora = Date.parse("2026-11-06T12:00:00Z")
  const h = { CompleteHistory: { Instances: [{ Revision: "0", Activity: "Revisão", Start: "2026-10-01", End: null }] } }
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
  it("guardado sem a revisão de cada etapa (cache de antes de 08/12/2026): relê", () => {
    expect(cacheServe({ ...c, h: { CompleteHistory: { Instances: [{ Activity: "Revisão", Start: "2026-10-01", End: null }] } } }, 55, "Ana", agora)).toBe(false)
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
    expect(await conferir(velho)).toEqual({ estado: "fechado" })
  })
  it("só etapa final aberta (liberado, migrado): fechado (10/12/2026)", async () => {
    for (const etapa of ["[DE] Liberado", "[DE] Migrado para Meridian"]) {
      const conferir = conferidorDeDocSumido(async () => hist({ Activity: etapa, Start: "2026-12-01T10:00:00", Responsibles: [{ Name: "Fulano" }] }))
      expect(await conferir(velho)).toEqual({ estado: "fechado" })
    }
  })
  it("GreenDocs diz que não existe (404): sai; outro erro sobe", async () => {
    expect(await conferidorDeDocSumido(async () => { throw new Error("GreenDocs 404 em ItemHistory/History") })(velho)).toEqual({ estado: "inexistente" })
    await expect(conferidorDeDocSumido(async () => { throw new Error("GreenDocs 500") })(velho)).rejects.toThrow(/500/)
  })
})

import { motivoDoErro } from "./greendocs-projetos.mjs"

describe("documento excluído do GreenDocs com o fluxo ainda aberto (11/12/2026)", () => {
  // 62 documentos de um projeto foram apagados no GreenDocs, mas o histórico guardou a "Emissão" aberta:
  // a Central mostrava 258 pendentes e o GreenDocs 196
  const velho = { docId: 77, bloco: "C", item: "DOC-01", etapa: "[DOC] Emissão", comQuem: "Fulano" }
  const aberto = async () => ({ CompleteHistory: { Instances: [{ Activity: "[DOC] Emissão", Start: "2026-05-19T09:42:00", Responsibles: [{ Name: "Fulano" }] }] } })
  it("etapa aberta mas o documento não existe mais: excluído", async () => {
    const conferir = conferidorDeDocSumido(aberto, async () => { throw new Error("GreenDocs document/GetDocumentDetails: HTTP 400: Documento não encontrado.") })
    expect(await conferir(velho)).toEqual({ estado: "excluido" })
  })
  it("etapa aberta e o documento existe: continua atual", async () => {
    const conferir = conferidorDeDocSumido(aberto, async () => ({ ID_Documento: 77 }))
    expect((await conferir(velho)).estado).toBe("atual")
  })
  it("o motivo do erro do GreenDocs vem no texto (texto puro, JSON ou vazio)", () => {
    expect(motivoDoErro("Documento não encontrado.")).toBe(": Documento não encontrado.")
    expect(motivoDoErro('"Documento não encontrado."')).toBe(": Documento não encontrado.")
    expect(motivoDoErro('{"Message":"Documento não encontrado."}')).toBe(": Documento não encontrado.")
    expect(motivoDoErro("")).toBe("")
    expect(motivoDoErro("<html><body>erro</body></html>")).toBe(": erro")
  })
  it("outro erro ao ler o documento sobe (o documento fica)", async () => {
    const conferir = conferidorDeDocSumido(aberto, async () => { throw new Error("GreenDocs document/GetDocumentDetails: HTTP 500") })
    await expect(conferir(velho)).rejects.toThrow(/500/)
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

import { fechadoNaListagem, termoPeloHistorico } from "./greendocs-projetos.mjs"

describe("etapa final aberta não é pendência de ninguém (08/12/2026)", () => {
  const hist = (...instancias) => ({ CompleteHistory: { Instances: instancias } })
  it("lerHistorico: Liberado, Aprovado, Cancelado, Para Informação, Obsoleto e Migrado abertos não contam", () => {
    for (const etapa of ["[DE] Liberado", "[DOC] Aprovado", "[DE] Cancelado", "[DOC] Para Informação", "[DOC] Obsoleto", "[DOC] Migrado para Meridian"]) {
      const h = lerHistorico(hist(
        { Revision: "1", Activity: etapa, Start: "2026-12-01T10:00", End: null, Responsibles: [{ Name: "Pessoa Um" }] },
        { Revision: "1", Activity: "[DE] Emissão", Start: "2026-11-20T10:00", End: "2026-12-01T10:00", Responsibles: [{ Name: "Pessoa Dois" }] },
      ))
      expect(h.abertas, etapa).toEqual([])
    }
  })
  it("lerHistorico: etapa de aprovação em andamento continua pendência", () => {
    const h = lerHistorico(hist({ Revision: "0", Activity: "[DE] Aprovação Preliminar", Start: "2026-12-01T10:00", End: null, Responsibles: [{ Name: "Pessoa Um" }] }))
    expect(h.abertas.map(a => a.etapa)).toEqual(["[DE] Aprovação Preliminar"])
  })
  it("documento sumido cuja etapa aberta é final: sai (não volta 'atual' para sempre)", async () => {
    const velho = { docId: 77, bloco: "C", item: "000-201-00001", etapa: "[DE] Emissão", comQuem: "Pessoa Dois", projeto: "0504 - E.99.9.00002" }
    const conferir = conferidorDeDocSumido(async () => hist(
      { Revision: "0", Activity: "[DE] Liberado", Start: "2026-12-01T10:00", End: null, Responsibles: [{ Name: "Pessoa Um" }] },
    ))
    expect(await conferir(velho)).toEqual({ estado: "fechado" })
  })
  it("listagem: o que a coleta separa como fechado inclui Obsoleto, Finalizado e Concluído; aprovação em andamento não", () => {
    expect(["[DE] Liberado", "[DOC] Migrado para Meridian", "[DOC] Aprovado", "[DE] Cancelado", "[DOC] Para Informação", "[DOC] Obsoleto", "TEP Finalizado", "Concluído"].every(fechadoNaListagem)).toBe(true)
    expect(["[DE] Emissão", "[DE] Aprovação Preliminar", "Aprovação Adicional Gerentes", "[DE] Análise CEDOC", undefined].some(fechadoNaListagem)).toBe(false)
  })
})

describe("situação do termo pela listagem (08/12/2026)", () => {
  it("TAP Finalizado com responsável na linha: concluído, sem ninguém", () => {
    expect(situacaoTermo([{ NomeAtividade: "TAP Finalizado", Responsavel: "Pessoa Velha" }])).toEqual({ concluido: true, etapa: "TAP Finalizado", comQuem: "" })
  })
  it("Migrado para Meridian: concluído", () => {
    expect(situacaoTermo([{ NomeAtividade: "[DOC] Migrado para Meridian", Responsavel: "Pessoa Velha" }])).toMatchObject({ concluido: true, comQuem: "" })
  })
  it("linha final junto de uma etapa real: vale a real", () => {
    expect(situacaoTermo([
      { NomeAtividade: "TAP Finalizado", Responsavel: "Pessoa Velha" },
      { NomeAtividade: "Aprovação Adicional Gerentes", Responsavel: "Gerente Um" },
    ])).toEqual({ concluido: false, etapa: "Aprovação Adicional Gerentes", comQuem: "Gerente Um" })
  })
  it("cancelado não é aprovado, mas também não fica com ninguém", () => {
    expect(situacaoTermo([{ NomeAtividade: "Cancelado", Responsavel: "Pessoa Velha" }])).toEqual({ concluido: false, etapa: "Cancelado", comQuem: "" })
  })
})

describe("termo em andamento: etapa e pessoa vêm do histórico da revisão atual, não da linha (08/12/2026)", () => {
  it("o histórico troca etapa, com quem e desde", () => {
    const t = { tipo: "TEP", item: "000-U-XXX-0001", concluido: false, etapa: "Aprovação Adicional Especialistas", comQuem: "Pessoa Velha" }
    termoPeloHistorico(t, { abertas: [{ etapa: "Aprovação Adicional Gerentes", desde: "2026-11-30T09:00", resp: "Gerente Um" }] })
    expect(t).toMatchObject({ etapa: "Aprovação Adicional Gerentes", comQuem: "Gerente Um", desde: "2026-11-30" })
  })
  it("histórico lido sem etapa aberta na revisão atual: não fica com ninguém", () => {
    const t = { tipo: "TEP", item: "000-U-XXX-0001", concluido: false, etapa: "Aprovação Adicional Especialistas", comQuem: "Pessoa Velha" }
    termoPeloHistorico(t, { abertas: [] })
    expect(t.comQuem).toBe("")
    expect(t.etapa).toBe("Aprovação Adicional Especialistas")
  })
  it("sem histórico: fica como a listagem disse", () => {
    const t = { tipo: "TEP", item: "000-U-XXX-0001", concluido: false, etapa: "Aprovação Adicional Especialistas", comQuem: "Pessoa Um" }
    termoPeloHistorico(t, null)
    expect(t.comQuem).toBe("Pessoa Um")
  })
})

import { doAnteriorMantido, ligadoNaoLido } from "./greendocs-projetos.mjs"

describe("mantido o da coleta anterior tem prazo (08/12/2026)", () => {
  const anteriores = [
    { item: "000-E-XXX-0001", bloco: "A", etapa: "[DE] Emissão", comQuem: "Pessoa Um" },
    { item: "000-E-XXX-0002", bloco: "A", etapa: "[DE] Emissão", comQuem: "Pessoa Um", mantidoDesde: "2026-12-01" },
    { item: "000-E-XXX-0003", bloco: "B", etapa: "Aprovação Adicional Gerentes" },
  ]
  it("fica com a data de mantido; mantido há 7 dias sai e o aviso diz isso", () => {
    const r = doAnteriorMantido(anteriores, i => i.bloco === "A", "2026-12-08")
    expect(r.itens.map(i => [i.item, i.mantidoDesde])).toEqual([["000-E-XXX-0001", "2026-12-08"]])
    expect(r.aviso).toBe("1 item(ns) mantido(s) há 7 dias ou mais saíram da lista")
  })
  it("nada vencido: sem aviso", () => {
    expect(doAnteriorMantido(anteriores, i => i.bloco === "B", "2026-12-08").aviso).toBe("")
  })
})

describe("termo ligado à mão que não foi lido (08/12/2026)", () => {
  const l = { tipo: "TEP", docId: 9, item: "000-U-XXX-0009", etapa: "Aprovação Adicional Gerentes", concluido: false, comQuem: "Gerente Um" }
  it("fica o da coleta anterior, com data de mantido", () => {
    const r = ligadoNaoLido(l, "504-E.99.9.00002", [{ ...l, pep: "504-E.99.9.00002", comQuem: "Gerente Dois" }], "2026-12-08")
    expect(r).toEqual({ termo: { ...l, pep: "504-E.99.9.00002", comQuem: "Gerente Dois", mantidoDesde: "2026-12-08" }, vencido: false })
  })
  it("mantido há 7 dias: sai (a tela não mostra mais com alguém)", () => {
    const r = ligadoNaoLido(l, "504-E.99.9.00002", [{ ...l, pep: "504-E.99.9.00002", mantidoDesde: "2026-12-01" }], "2026-12-08")
    expect(r).toEqual({ termo: null, vencido: true })
  })
  it("sem coleta anterior dele: nada a manter", () => {
    expect(ligadoNaoLido(l, "504-E.99.9.00002", [], "2026-12-08")).toEqual({ termo: null, vencido: false })
  })
})

describe("campos da SM mantidos têm prazo (08/12/2026)", () => {
  const t = { tipo: "SM", docId: 1, rev: "0", etapa: "Aprovação" }
  it("campos mantidos de uma leitura que falhou são relidos na rodada seguinte, mesmo com rev/etapa iguais", () => {
    expect(precisaRelerSm({ ...t, campos: { "Título": "x" }, camposMantidosDesde: "2026-12-05" }, t)).toBe(true)
  })
})

import { lerBlocoC } from "./greendocs-projetos.mjs"

describe("bloco C que falhou vai marcado como não coletado (08/12/2026)", () => {
  it("leu: passa como veio, sem marca", async () => {
    const alertas = []
    const r = await lerBlocoC(async () => ({ itens: [{ item: "000-201-00001", bloco: "C" }], projetosGd: ["P"] }), alertas)
    expect(r.naoColetado).toBeUndefined()
    expect(r.itens).toHaveLength(1)
    expect(alertas).toEqual([])
  })
  it("leu e veio vazio (todos fecharam): sem marca", async () => {
    const r = await lerBlocoC(async () => ({ itens: [], projetosGd: ["P"] }), [])
    expect(r.naoColetado).toBeUndefined()
  })
  it("erro, queda de sessão ou tempo esgotado: sem itens, marcado e com alerta (a coleta de A/B segue)", async () => {
    const alertas = []
    const r = await lerBlocoC(async () => { throw new Error("sessão expirada") }, alertas)
    expect(r).toMatchObject({ itens: [], projetosGd: [], naoColetado: true })
    expect(alertas).toEqual(["GreenDocs documentos dos projetos não verificados (sessão expirada); mantidos os da coleta anterior"])
  })
  it("a marca vai para a saída que o gravar-snapshot lê", () => {
    expect(camposDaColeta({ itens: [], termos: [], blocoCNaoColetado: true })).toEqual({ itens: [], termos: [], blocoCNaoColetado: true })
  })
})

describe("revisão atual escolhida só entre etapas de trabalho (08/12/2026, revisão)", () => {
  const hist = (...instancias) => ({ CompleteHistory: { Instances: instancias } })
  it("notificação de revisão velha que começou depois não esconde a etapa aberta da revisão nova", () => {
    const h = lerHistorico(hist(
      { Revision: "0", Activity: "Notificação Emissão", Start: "2026-12-01T10:05", End: null, Responsibles: [{ Name: "Notificador Docs" }] },
      { Revision: "1", Activity: "[DE] Emissão", Start: "2026-12-01T10:00", End: null, Responsibles: [{ Name: "Pessoa Um" }] },
    ))
    expect(h.abertas.map(a => [a.etapa, a.resp])).toEqual([["[DE] Emissão", "Pessoa Um"]])
  })
  it("etapa final de outra revisão que começou depois não esconde a aprovação aberta", () => {
    const h = lerHistorico(hist(
      { Revision: "A", Activity: "[DE] Liberado", Start: "2026-12-01T10:00:01", End: null, Responsibles: [] },
      { Revision: "B", Activity: "[DE] Aprovação Preliminar", Start: "2026-12-01T10:00", End: null, Responsibles: [{ Name: "Pessoa Dois" }] },
    ))
    expect(h.abertas.map(a => a.etapa)).toEqual(["[DE] Aprovação Preliminar"])
  })
  it("documento sumido com etapa aberta na revisão nova: volta atual, não sai", async () => {
    const r = await conferidorDeDocSumido(async () => hist(
      { Revision: "0", Activity: "Notificação Emissão", Start: "2026-12-01T10:05", End: null, Responsibles: [{ Name: "Notificador Docs" }] },
      { Revision: "1", Activity: "[DE] Emissão", Start: "2026-12-01T10:00", End: null, Responsibles: [{ Name: "Pessoa Um" }] },
    ))({ docId: 5, bloco: "C", item: "000-201-00009" })
    expect(r.estado).toBe("atual")
  })
})

describe("documentos de projeto fechado não levam marca de mantido (08/12/2026, revisão)", () => {
  it("a marca velha sai", () => {
    const ativos = [{ id: "a", nome: "Ativo", pep: "504-E.99.9.00001" }]
    const fechados = [{ id: "f", nome: "Fechado", pep: "504-E.99.9.00002" }]
    const anterior = { itens: [{ item: "000-201-00010", bloco: "C", projeto: "504 - E.99.9.00002 - Fechado", mantidoDesde: "2026-11-20" }], termos: [] }
    const r = doAnteriorDosFechados(anterior, ativos, fechados)
    expect(r.itens).toHaveLength(1)
    expect(r.itens[0].mantidoDesde).toBeUndefined()
  })
})
