import { describe, expect, it } from "vitest"
import type { Projeto, Snapshots, Tarefa } from "./tipos"
import {
  alocadosDoProjeto, compromissosDoProjeto, diasEntre, docsDoProjeto, documentosDoUsuario, emailsDoProjeto, fastDoProjeto, financeiroDoProjeto, normalizarPep,
  pepPertence, projetoDoAssunto, raizesDoProjeto, rcAberta, realSemPedido, sugerirTarefas, tarefaAtrasada, termosDoProjeto, textoTemPep, valorUsdDaRc, zeevDoProjeto,
} from "./vinculos"

const base = { criadoEm: "2026-10-01T00:00:00Z", atualizadoEm: "2026-10-01T00:00:00Z" }
const projeto = (x: Partial<Projeto>): Projeto => ({ id: "p_1", nome: "P", ...base, ...x })

const snaps: Snapshots = {
  sap: {
    data: "2026-10-21", coletadoEm: "", ok: true,
    peps: [
      { pep: "504-E.99.9.00002", budget: 1000, real: 300, compromisso: 200 },
      { pep: "504-E.99.9.00002.01", real: 50, compromisso: 0 },
      { pep: "504-E.99.9.00001", budget: 9999, real: 1, compromisso: 1 },
    ],
    rcs: [
      { rc: "1", pep: "504-E.99.9.00002.01", valor: 10, pendentes: ["GC"] },
      { rc: "2", pep: "504-E.99.9.00002", valor: 20, pendentes: [], pedido: "45000" },
      { rc: "3", pep: "504-E.99.9.00001", valor: 30, pendentes: ["GE"] },
    ],
  },
  zeev: null,
  greendocs: {
    data: "2026-10-21", coletadoEm: "", ok: true,
    itens: [
      { item: "000-E-XXX-0004", titulo: "Memorial", comQuem: "Fulano", diasParado: 9, etapa: "Aprovação" },
      { item: "000-E-XXX-0005", comQuem: "Beltrano", diasParado: 2 },
      { item: "999-X", comQuem: "Outro", diasParado: 30 },
    ],
  },
  alocados: { data: "", coletadoEm: "", ok: true, projetos: [{ id: "a1", codigo: "EPJ-0500-0001", nome: "X" }], backlog: [] },
  engv10: null,
  outlook: null,
  rainbow: null, demandas: null, cronogramas: null,
}

describe("PEP", () => {
  it("normaliza no formato do filtro da ME5A", () => {
    expect(normalizarPep("504-E.99.9.00002")).toBe("504E99900002")
  })
  it("filho pertence ao pai, vizinho não", () => {
    const p = projeto({ pep: "504-E.99.9.00002" })
    expect(pepPertence("504-E.99.9.00002.01", p)).toBe(true)
    expect(pepPertence("504-E.99.9.00001", p)).toBe(false)
    expect(pepPertence(undefined, p)).toBe(false)
  })
  it("raízes: um filho debaixo do pai não vira raiz (senão contaria em dobro)", () => {
    expect(raizesDoProjeto(projeto({ pep: "504-E.99.9.00002", pepsFilhos: ["504-E.99.9.00002.01", "504-M.99.9.00008"] })))
      .toEqual(["504E99900002", "504M99900008"])
  })
  it("texto com o PEP: uma regra só para GreenDocs, termos e mapa, sem confundir E com M", () => {
    const p = projeto({ pep: "504-E.99.9.00002" })
    expect(textoTemPep("504 - E.99.9.00002.771 - Estação de Medição", p)).toBe(true)
    expect(textoTemPep("504 - M.99.9.00007 - Outro", p)).toBe(false)
    expect(textoTemPep("Projeto sem PEP", p)).toBe(false)
    expect(textoTemPep("504 - E.99.9.00002", projeto({ pep: "504" }))).toBe(false)
  })
})

describe("financeiro", () => {
  it("usa a linha do PEP pai, que já é o total dos filhos (sem contar em dobro)", () => {
    const f = financeiroDoProjeto(projeto({ pep: "504-E.99.9.00002" }), snaps.sap)
    expect(f).toMatchObject({ budget: 1000, real: 300, compromisso: 200, saldo: 500 })
    expect(f.peps).toHaveLength(2)
    expect(f.rcs.map(r => r.rc)).toEqual(["1", "2"])
    expect(f.rcsAbertas.map(r => r.rc)).toEqual(["1"])
  })
  it("sem a linha do pai, soma os filhos", () => {
    const so = { ...snaps.sap!, peps: snaps.sap!.peps.filter(x => x.pep !== "504-E.99.9.00002") }
    expect(financeiroDoProjeto(projeto({ pep: "504-E.99.9.00002" }), so)).toMatchObject({ real: 50, compromisso: 0 })
  })
  it("filho cadastrado debaixo do pai não conta em dobro", () => {
    const f = financeiroDoProjeto(projeto({ pep: "504-E.99.9.00002", pepsFilhos: ["504-E.99.9.00002.01"] }), snaps.sap)
    expect(f).toMatchObject({ real: 300, compromisso: 200, saldo: 500 })
  })
  it("budget cadastrado na Central prevalece", () => {
    expect(financeiroDoProjeto(projeto({ pep: "504-E.99.9.00002", budget: 2000 }), snaps.sap).saldo).toBe(1500)
  })
  it("RC com status B (pedido criado) e sem pendência não é aberta", () => {
    expect(rcAberta({ rc: "9", valor: 1, statusMe5a: "B", pendentes: [] })).toBe(false)
    expect(rcAberta({ rc: "9", valor: 1, statusMe5a: "A", pendentes: [] })).toBe(true)
    expect(rcAberta({ rc: "9", valor: 1, statusMe5a: "N", pendentes: ["GE"], eliminada: true })).toBe(false)
  })
  it("sem PEP não pega nada", () => {
    expect(financeiroDoProjeto(projeto({}), snaps.sap).temDados).toBe(false)
  })
})

describe("documentos e Alocados", () => {
  it("liga pelos textos-chave e ordena pelos mais parados", () => {
    const docs = docsDoProjeto(projeto({ greendocsChaves: ["000-E-XXX"] }), snaps.greendocs)
    expect(docs.map(d => d.item)).toEqual(["000-E-XXX-0004", "000-E-XXX-0005"])
    expect(docsDoProjeto(projeto({}), snaps.greendocs)).toEqual([])
  })
  it("sem chave, liga pelo PEP no nome do projeto do GreenDocs (só bloco C)", () => {
    const gd = { ...snaps.greendocs!, itens: [
      { item: "A", projeto: "504 - E.99.9.00002 - Estação", bloco: "C" as const },
      { item: "B", projeto: "504 - M.99.9.00007 - Outro", bloco: "C" as const },
      { item: "C", projeto: "504 - E.99.9.00002 - Estação", bloco: "A" as const },
    ] }
    expect(docsDoProjeto(projeto({ pep: "504-E.99.9.00002" }), gd).map(d => d.item)).toEqual(["A"])
  })
  it("termos do ciclo pelo PEP pai e pelos filhos", () => {
    const gd = { ...snaps.greendocs!, termos: [
      { pep: "504-E.99.9.00002", tipo: "TAP" as const, item: "T1", concluido: true },
      { pep: "504-E.99.9.00002.01", tipo: "TEP" as const, item: "T2", concluido: false },
      { pep: "504-M.99.9.00008", tipo: "TAP" as const, item: "T3", concluido: true },
    ] }
    expect(termosDoProjeto(projeto({ pep: "504-E.99.9.00002" }), gd).map(t => t.item)).toEqual(["T1", "T2"])
  })
  it("liga Alocados por id ou código", () => {
    expect(alocadosDoProjeto(projeto({ alocadosIds: ["epj-0500-0001"] }), snaps.alocados)).toHaveLength(1)
  })
  it("FAST pelo número", () => {
    const eng = { data: "", coletadoEm: "", ok: true, fasts: [{ numero: 12, titulo: "F" }] }
    expect(fastDoProjeto(projeto({ fast: 12 }), eng)?.titulo).toBe("F")
    expect(fastDoProjeto(projeto({}), eng)).toBeUndefined()
  })
})

describe("Zeev e Outlook", () => {
  const p = projeto({ nome: "Estação de Medição", pep: "504-E.99.9.00002", centrosCusto: ["2BR0405532 - Máquinas"], fast: 77 })
  it("Zeev liga pelo PEP, pela RC do projeto ou pelo centro de custo, sem repetir", () => {
    const zeev = {
      data: "", coletadoEm: "", ok: true, solicitacoes: [], tarefas: [{ id: "9", pep: "504-E.99.9.00002.01" }],
      historico: [
        { id: "1", pep: "504-E.99.9.00002.01", titulo: "pelo PEP" },
        { id: "2", rc: "1", titulo: "pela RC" },
        { id: "3", cc: "2BR0405532", titulo: "pelo CC do cartão" },
        { id: "4", formulario: [{ bloco: "x", campos: [{ rotulo: "Centro de custo", valor: "2BR0405532 - Máquinas" }] }], titulo: "pelo CC do formulário" },
        { id: "5", justificativa: "Pagar pelo CC: 2BR0405532 conforme", titulo: "pelo CC da justificativa" },
        { id: "6", pep: "504-M.99.9.00008", titulo: "de outro projeto" },
        { id: "9", pep: "504-E.99.9.00002.01", titulo: "repetido na lista de tarefas" },
      ],
    }
    const rcs = financeiroDoProjeto(p, snaps.sap).rcs
    expect(zeevDoProjeto(p, zeev, rcs).map(z => z.id)).toEqual(["1", "2", "3", "4", "5", "9"])
  })
  it("Zeev ligado à mão entra mesmo com o PEP de outro projeto no Zeev (o certo ainda não foi cadastrado)", () => {
    const zeev = { data: "", coletadoEm: "", ok: true, solicitacoes: [], tarefas: [], historico: [
      { id: "764424", pep: "504-M.99.9.00006.571", titulo: "OS com PEP antigo" }, { id: "7", pep: "504-M.99.9.00006.571", titulo: "outra do PEP antigo" },
    ] }
    const termopares = projeto({ nome: "Termopares", pep: "504-E.99.9.00004", zeevVinculados: ["764424"] })
    expect(zeevDoProjeto(termopares, zeev, []).map(z => z.id)).toEqual(["764424"])
    expect(zeevDoProjeto(projeto({ pep: "504-E.99.9.00004" }), zeev, [])).toEqual([])
  })
  it("e-mails e compromissos pelo nome, PEP em qualquer grafia, FAST; o assunto sugere o projeto", () => {
    const outlook = {
      data: "", coletadoEm: "", ok: true,
      emails: [
        { id: "a", assunto: "RE: 504 - E.99.9.00002 - medidores", recebido: "2026-10-20T10:00:00Z" },
        { id: "b", assunto: "Reunião", previa: "sobre a estação de medição amanhã", recebido: "2026-10-22T10:00:00Z" },
        { id: "c", assunto: "FAST 77 aprovado", recebido: "2026-10-21T10:00:00Z" },
        { id: "d", assunto: "Outro assunto", recebido: "2026-10-23T10:00:00Z" },
      ],
      agenda: [
        { id: "1", assunto: "Kickoff Estação de Medição", inicio: "2026-10-27T13:00:00" },
        { id: "2", assunto: "Almoço", inicio: "2026-10-24T12:00:00" },
      ],
    }
    expect(emailsDoProjeto(p, outlook).map(e => e.id)).toEqual(["b", "c", "a"])
    expect(compromissosDoProjeto(p, outlook).map(c => c.id)).toEqual(["1"])
    expect(projetoDoAssunto("Kickoff Estação de Medição", [projeto({ nome: "Outro" }), p])?.id).toBe(p.id)
    expect(projetoDoAssunto("Almoço", [p])).toBeUndefined()
    expect(projetoDoAssunto("Estação de Medição", [{ ...p, arquivado: true }])).toBeUndefined()
  })
})

describe("tarefas", () => {
  it("sugere cobrança de doc parado e acompanhamento de RC, sem repetir", () => {
    const p = projeto({ pep: "504-E.99.9.00002", greendocsChaves: ["000-E-XXX"] })
    const s = sugerirTarefas([p], snaps, [])
    expect(s.map(x => x.chave)).toEqual(["gd:000-E-XXX-0004::Aprovação", "sap:1:GC"])
    const feita: Tarefa = { id: "t_1", ...base, titulo: "x", status: "A fazer", chaveOrigem: "sap:1:GC" }
    expect(sugerirTarefas([p], snaps, [feita]).map(x => x.chave)).toEqual(["gd:000-E-XXX-0004::Aprovação"])
  })
  it("atraso só para tarefa aberta com prazo vencido", () => {
    const t: Tarefa = { id: "t_1", ...base, titulo: "x", status: "A fazer", prazo: "2026-10-20" }
    expect(tarefaAtrasada(t, "2026-10-21")).toBe(true)
    expect(tarefaAtrasada({ ...t, status: "Feito" }, "2026-10-21")).toBe(false)
    expect(diasEntre("2026-10-01", "2026-10-21")).toBe(20)
  })
})

describe("valor da RC em US$", () => {
  it("usa o US$ do SAP quando bate com o R$; senão converte o R$ pela PTAX", () => {
    expect(valorUsdDaRc({ valor: 250000, moeda: "BRL", valorUsd: 49881.28 }, 5.5)).toBe(49881.28)
    // a RC do NR20: R$ 632 mil guardada como US$ 521 mil
    expect(valorUsdDaRc({ valor: 632760.96, moeda: "BRL", valorUsd: 521653.8 }, 5.5007)).toBeCloseTo(115032.82, 1)
    expect(valorUsdDaRc({ valor: 1000, moeda: "BRL" }, 5)).toBe(200)
    expect(valorUsdDaRc({ valor: 1000, moeda: "BRL" })).toBeUndefined()
    expect(valorUsdDaRc({ valor: 80, moeda: "USD" })).toBe(80)
  })
})

describe("compromisso de pedido memorizado", () => {
  const p = { id: "p", nome: "Teste", pep: "504-E.99.9.00004" } as Projeto
  const sap = {
    data: "2026-11-09", coletadoEm: "", ok: true,
    peps: [{ pep: "504-E.99.9.00004", descricao: "", budget: 162000, real: 0, compromisso: 0, moeda: "USD" }],
    rcs: [
      { rc: "101", pep: "504-E.99.9.00004.771.01", valor: 94200.54, moeda: "BRL", valorUsd: 17196.79, pedido: "3600000001" },
      { rc: "102", pep: "504-E.99.9.00004.771.01", valor: 1000, moeda: "BRL", valorUsd: 200, pedido: "3600000002" },
    ],
    pedidos: [{ pedido: "3600000002", pep: "504-E.99.9.00004.771.01", compromissoUsd: 200 }],
    liberacaoPedidos: {
      "3600000001": { memorizado: true, liberadas: [], pendentes: [], conferidaEm: "2026-11-09" },
      "3600000002": { memorizado: true, liberadas: [], pendentes: [], conferidaEm: "2026-11-09" },
    },
    cambio: { usdBrl: 5.5, data: "2026-11-09", fonte: "PTAX/BCB" },
  } as unknown as Snapshots["sap"]
  it("soma o valor da RC do pedido memorizado (fora do SAP); o que já tem partida na S_ALR não entra", () => {
    const f = financeiroDoProjeto(p, sap)
    expect(f.compromissoSap).toBe(0)
    expect(f.foraDoSap).toEqual([{ pedido: "3600000001", rcs: ["101"], valor: 17196.79 }])
    expect(f.compromisso).toBe(17196.79)
    expect(f.saldo).toBeCloseTo(162000 - 17196.79)
  })
  it("pedido não memorizado não entra", () => {
    const f = financeiroDoProjeto(p, { ...sap!, liberacaoPedidos: {} })
    expect(f.foraDoSap).toEqual([])
    expect(f.compromisso).toBe(0)
  })
})

describe("documentosDoUsuario: abertos sem mínimo de dias, Liberado fora", () => {
  const gd = { data: "", coletadoEm: "", ok: true, itens: [
    { item: "N5", bloco: "C" as const, projeto: "Proj X", etapa: "[DE] Para Comentários - Desenhos (Múltipla)", comQuem: "Toni", diasParado: 5 },
    { item: "N9", bloco: "C" as const, projeto: "Proj X", etapa: "[DE] Emissão", comQuem: "Ana", diasParado: 9 },
    { item: "L9", bloco: "C" as const, projeto: "Proj X", etapa: "[DE] Liberado", diasParado: 9 },
  ] } as Snapshots["greendocs"]
  const r = documentosDoUsuario([projeto({ greendocsProjetos: ["Proj X"] })], gd)
  it("docsAbertos inclui o de 5 dias; docsParados não; Liberado em nenhum", () => {
    expect(r.docsAbertos.map(x => x.d.item).sort()).toEqual(["N5", "N9"])
    expect(r.docsParados.map(x => x.d.item)).toEqual(["N9"])
  })
})

describe("sugerirTarefas: Liberado não vira cobrança (30/11/2026)", () => {
  it("doc Liberado parado não sugere 'Cobrar'", () => {
    const gd = { data: "", coletadoEm: "", ok: true, itens: [
      { item: "L1", bloco: "C" as const, projeto: "Proj L", etapa: "[DE] Liberado", comQuem: "?", diasParado: 9 },
    ] } as Snapshots["greendocs"]
    const s = sugerirTarefas([projeto({ greendocsProjetos: ["Proj L"] })], { ...snaps, greendocs: gd }, [])
    expect(s.filter(x => x.chave.startsWith("gd:"))).toEqual([])
  })
})

describe("vinculos não importa documentosPainel (ciclo vinculos > documentosPainel > cobranca > pessoas > vinculos)", () => {
  it("etapaEncerrada vem de src/regras/documentos.ts, não do documentosPainel", async () => {
    const { default: src } = await import("./vinculos.ts?raw")
    expect(src).not.toMatch(/from "\.\/documentosPainel"/)
    expect(src).toContain('etapaEncerrada } from "../regras/documentos.ts"')
  })
})

describe("realizado sem pedido (Termopares, 04/12/2026: US$ 392 no PEP e nenhuma linha nas compras)", () => {
  const ped = (realUsd: number) => ({ pedido: "36" + realUsd, realUsd })
  it("o realizado do PEP que nenhum pedido explica vira valor a mostrar", () => {
    expect(realSemPedido({ real: 392, moeda: "USD", pedidos: [ped(0)] })).toBe(392)
    expect(realSemPedido({ real: 1000, pedidos: [ped(600.4), ped(100)] })).toBe(299.6)
  })
  it("pedidos explicam tudo (ou mais), arredondamento do SAP e carteira em R$: nada a mostrar", () => {
    expect(realSemPedido({ real: 700, moeda: "USD", pedidos: [ped(700.4)] })).toBe(0)
    expect(realSemPedido({ real: 700, moeda: "USD", pedidos: [ped(900)] })).toBe(0)
    expect(realSemPedido({ real: 0, moeda: "USD", pedidos: [] })).toBe(0)
    expect(realSemPedido({ real: 5000, moeda: "BRL", pedidos: [] })).toBe(0)
  })
})

describe("termo ligado à mão (08/12/2026)", () => {
  const l = { tipo: "TEP" as const, docId: 9, item: "000-U-XXX-0009", etapa: "Aprovação Adicional Gerentes", concluido: false, comQuem: "Pessoa Velha", desde: "2026-06-01", ligadoEm: "2026-11-01T10:00:00.000Z" }
  const gd = (termos: unknown[], coletadoEm = "2026-12-08T08:00:00.000Z") => ({ data: "2026-12-08", coletadoEm, ok: true, itens: [], termos }) as unknown as Parameters<typeof termosDoProjeto>[1]
  it("a coleta leu: vale só a situação dela, nada da guardada na hora de ligar", () => {
    const t = termosDoProjeto(projeto({ pep: "504-E.99.9.00002", termosLigados: [l] }), gd([{ pep: "504-E.99.9.00001", tipo: "TEP", item: l.item, docId: 9, concluido: true, etapa: "TEP Finalizado" }]))
    expect(t).toHaveLength(1)
    expect(t[0]).toMatchObject({ concluido: true, etapa: "TEP Finalizado", tipo: "TEP" })
    expect(t[0].comQuem).toBeUndefined()
    expect(t[0].desde).toBeUndefined()
  })
  it("a coleta não trouxe (saiu por prazo): a situação guardada fica, mas sem ninguém", () => {
    const [t] = termosDoProjeto(projeto({ pep: "504-E.99.9.00002", termosLigados: [l] }), gd([]))
    expect(t).toMatchObject({ item: l.item, etapa: l.etapa, concluido: false })
    expect(t.comQuem).toBeUndefined()
  })
  it("ligado depois da última coleta: mostra o que se viu na hora de ligar", () => {
    const [t] = termosDoProjeto(projeto({ pep: "504-E.99.9.00002", termosLigados: [{ ...l, ligadoEm: "2026-12-08T09:00:00.000Z" }] }), gd([]))
    expect(t.comQuem).toBe("Pessoa Velha")
  })
})
