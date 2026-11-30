import { describe, expect, it } from "vitest"
import type { Projeto, Snapshots, Tarefa } from "./tipos"
import { indicadoresHoje, linhasProjetosHoje, situacaoDasSms } from "./projetosHoje"

const base = { criadoEm: "2026-10-01T00:00:00Z", atualizadoEm: "2026-10-01T00:00:00Z" }
const proj = (x: Partial<Projeto>): Projeto => ({ id: "p", nome: "P", ...base, ...x })
const HOJE = "2026-11-28"

const snaps = {
  sap: {
    data: HOJE, coletadoEm: "", ok: true,
    peps: [
      { pep: "504-E.99.9.00002", budget: 100, real: 50, compromisso: 22, moeda: "USD" },
      { pep: "504-E.25.2.00020", budget: 100, real: 90, compromisso: 30, moeda: "USD" },
      { pep: "504-E.25.2.00030", budget: 1000, real: 10, compromisso: 0, moeda: "BRL" },
    ],
    rcs: [],
  },
  greendocs: {
    data: HOJE, coletadoEm: "", ok: true, itens: [],
    termos: [{ pep: "504-E.99.9.00002", tipo: "TAP", item: "T1", docId: 940392, concluido: false, etapa: "TAP Finalizado" }, { pep: "504-E.99.9.00002", tipo: "TRD", item: "T2", docId: 5, concluido: false, etapa: "Aprovação Adicional Gerentes" },
      { pep: "504-E.99.9.00002", tipo: "SM", item: "SM1", docId: 7, concluido: true }, { pep: "504-E.99.9.00002", tipo: "SM", item: "SM2", docId: 8, concluido: false, etapa: "Aprovação" }],
  },
} as unknown as Snapshots

describe("linhas da tela Hoje", () => {
  it("tira arquivado, Concluído e Cancelado", () => {
    const l = linhasProjetosHoje([proj({ id: "a" }), proj({ id: "b", arquivado: true }), proj({ id: "c", status: "Concluído" }), proj({ id: "d", status: "Cancelado" })], snaps, [], {}, HOJE)
    expect(l.map(x => x.projeto.id)).toEqual(["a"])
  })
  it("ordena vermelho, amarelo, verde e depois o nome", () => {
    const l = linhasProjetosHoje([
      proj({ id: "v", nome: "Verde", fim: "2027-06-30" }),
      proj({ id: "a", nome: "Amarelo", fim: "2026-12-08" }),
      proj({ id: "r", nome: "Vermelho", fim: "2026-11-01" }),
      proj({ id: "v2", nome: "Antes verde", fim: "2027-06-30" }),
    ], snaps, [], {}, HOJE)
    expect(l.map(x => x.projeto.nome)).toEqual(["Vermelho", "Amarelo", "Antes verde", "Verde"])
    expect(l[0].motivo).toMatch(/passou há 27 dia/)
  })
  it("orçamento null sem PEP ou sem SAP, nunca 0%", () => {
    expect(linhasProjetosHoje([proj({ id: "x" })], snaps, [], {}, HOJE)[0].orcamento).toBeNull()
    expect(linhasProjetosHoje([proj({ id: "x", pep: "504-E.99.9.00002" })], { ...snaps, sap: null } as Snapshots, [], {}, HOJE)[0].orcamento).toBeNull()
  })
  it("realizado, compromissado, saldo e barra; acima do orçamento", () => {
    const [o] = linhasProjetosHoje([proj({ id: "x", pep: "504-E.99.9.00002" })], snaps, [], {}, HOJE)
    expect(o.orcamento).toMatchObject({ orcamento: 100, realizado: 50, compromissado: 22, saldo: 28, barraRealizado: 0.5, barraCompromissado: 0.22, acima: false })
    expect(o.orcamento!.pct).toBeCloseTo(0.72)
    const [e] = linhasProjetosHoje([proj({ id: "y", pep: "504-E.25.2.00020" })], snaps, [], {}, HOJE)
    expect(e.orcamento).toMatchObject({ acima: true, barraRealizado: 0.75, barraCompromissado: 0.25 })
  })
  it("ciclo TAP > TRP > TRD > TEP, e as SMs à parte (várias)", () => {
    const [l] = linhasProjetosHoje([proj({ id: "x", pep: "504-E.99.9.00002" })], snaps, [], {}, HOJE)
    expect(l.termos.map(t => [t.sigla, t.situacao])).toEqual([["TAP", "ok"], ["TRP", "nao"], ["TRD", "andamento"], ["TEP", "nao"]])
    expect(l.sms.map(t => t.item)).toEqual(["SM1", "SM2"])
    expect(situacaoDasSms(l.sms)).toBe("andamento")
    expect(situacaoDasSms([])).toBe("nao")
    expect(l.termos[0].termos[0].docId).toBe(940392)
  })
  it("tarefas atrasadas só as abertas e o avanço físico pelo id", () => {
    const t = (x: Partial<Tarefa>) => ({ id: "t", titulo: "t", projetoId: "x", status: "A fazer", ...base, ...x }) as Tarefa
    const [l] = linhasProjetosHoje([proj({ id: "x" })], snaps, [t({ prazo: "2026-11-01" }), t({ prazo: "2026-11-01", status: "Feito" }), t({ prazo: "2026-12-30" })], { x: { previsto: 62, realizado: 48, desvio: -14 } }, HOJE)
    expect(l.tarefasAtrasadas).toBe(1)
    expect(l.fisico).toEqual({ previsto: 62, realizado: 48, desvio: -14 })
  })
})

describe("números do topo", () => {
  it("soma a carteira só em USD e conta o que ficou fora", () => {
    const l = linhasProjetosHoje([proj({ id: "a", pep: "504-E.99.9.00002" }), proj({ id: "b", pep: "504-E.25.2.00030" }), proj({ id: "c" })], snaps, [], {}, HOJE)
    expect(indicadoresHoje(l)).toEqual({ ativos: 3, rcsAbertas: 0, docsParados: 0, carteira: { orcamento: 100, realizado: 50, compromissado: 22, foraDaSoma: 1 } })
  })
})

import { docsParados, saldoAcabaEm, saldoPerto } from "./projetosHoje"

describe("docs parados: a mesma regra em toda tela (29/11/2026)", () => {
  it("não concluídos e parados 7 dias ou mais", () => {
    expect(docsParados([{ diasParado: 10, concluido: true }, { diasParado: 10 }, { diasParado: 3 }] as never)).toHaveLength(1)
  })
})

describe("carteira da Hoje em US$ (29/11/2026)", () => {
  const l = (moeda: string, orcamento: number) => ({ orcamento: { orcamento, realizado: 0, compromissado: 0, saldo: orcamento, moeda } }) as never
  it("projeto em R$ entra convertido pela PTAX", () => {
    expect(indicadoresHoje([l("USD", 100), l("BRL", 500)], 5).carteira).toMatchObject({ orcamento: 200, foraDaSoma: 0 })
  })
  it("sem câmbio, o projeto em R$ fica fora e é contado", () => {
    expect(indicadoresHoje([l("USD", 100), l("BRL", 500)]).carteira).toMatchObject({ orcamento: 100, foraDaSoma: 1 })
  })
})

import { saudeProjeto } from "./saudeProjeto"
import { financeiroDoProjeto } from "./vinculos"
import { curvaDoProjeto, previsaoEstouro } from "./sap-serie"

describe("a mesma bolinha de saúde na Hoje e na página do projeto (29/11/2026)", () => {
  const p = proj({ id: "a", pep: "504-E.99.9.00002" })
  // saldo 28, gastando 1/dia: zera em 28 dias
  const serie = [
    { data: "2026-10-29", peps: [{ pep: "504-E.99.9.00002", budget: 100, real: 20, compromisso: 22 }] },
    { data: HOJE, peps: [{ pep: "504-E.99.9.00002", budget: 100, real: 50, compromisso: 22 }] },
  ] as never
  it("com série: a linha traz a previsão e a cor de custo igual à de saudeProjeto com essa previsão", () => {
    const [linha] = linhasProjetosHoje([p], snaps, [], {}, HOJE, serie)
    const previsao = previsaoEstouro(curvaDoProjeto(serie, p))
    expect(linha.previsao).toEqual(previsao)
    const ref = saudeProjeto(p, { fin: financeiroDoProjeto(p, snaps.sap), docs: [], tarefas: [], previsao, hoje: HOJE })
    expect(linha.saude.custo).toEqual(ref.custo)
  })
  it("série com um ponto: sem previsão e a cor de antes", () => {
    const [linha] = linhasProjetosHoje([p], snaps, [], {}, HOJE, [serie[1]] as never)
    expect(linha.previsao).toBeNull()
    const [semSerie] = linhasProjetosHoje([p], snaps, [], {}, HOJE)
    expect(linha.saude.custo).toEqual(semSerie.saude.custo)
  })
})

describe("saldo acaba em e saldo depois das RCs sem pedido (29/11/2026)", () => {
  const p = proj({ id: "a", pep: "504-E.99.9.00002" })
  const comRcs = { ...snaps, sap: { ...snaps.sap, cambio: { usdBrl: 5, data: HOJE, fonte: "PTAX" }, peps: [{ pep: "504-E.99.9.00002", budget: 200000, real: 50000, compromisso: 50000, moeda: "USD" }],
    rcs: [{ rc: "1", pep: "504-E.99.9.00002.1", valor: 250000, moeda: "BRL", pendentes: ["GE"] }, { rc: "2", pep: "504-E.99.9.00002.1", valor: 999, pedido: "45" }] } } as never
  it("saldo US$ 100.000 menos a RC ainda com liberação pendente (R$ 250.000 a 5): US$ 50.000", () => {
    expect(linhasProjetosHoje([p], comRcs, [], {}, HOJE)[0].saldoMenosRcs).toBe(50000)
  })
  it("acaba em: data da previsão; 'já estourou'; null sem previsão", () => {
    expect(saldoAcabaEm({ data: "2027-01-15", jaEstourou: false } as never)).toBe("2027-01-15")
    expect(saldoAcabaEm({ data: HOJE, jaEstourou: true } as never)).toBe("já estourou")
    expect(saldoAcabaEm(null)).toBeNull()
  })
})

describe("saldo após RCs não conta em dobro (revisão 29/11)", () => {
  it("RC já liberada (sem pendência) já está no Compromissado do SAP: não desconta de novo", () => {
    const p = proj({ id: "a", pep: "504-E.99.9.00002" })
    const s = { ...snaps, sap: { ...snaps.sap, cambio: { usdBrl: 5, data: HOJE, fonte: "PTAX" }, peps: [{ pep: "504-E.99.9.00002", budget: 200000, real: 50000, compromisso: 50000, moeda: "USD" }],
      rcs: [{ rc: "1", pep: "504-E.99.9.00002.1", valor: 250000, moeda: "BRL", pendentes: [], liberadas: ["GE"], statusMe5a: "A" }] } } as never
    expect(linhasProjetosHoje([p], s, [], {}, HOJE)[0].saldoMenosRcs).toBe(100000)
  })
})
describe("cor de 'saldo acaba em' igual ao semáforo (revisão 29/11)", () => {
  it("com fim: vermelho se acaba antes do fim; sem fim: dentro de 90 dias; estourado sempre", () => {
    expect(saldoPerto({ data: "2027-01-10", jaEstourou: false, emDias: 120 } as never, "2027-02-01")).toBe(true)
    expect(saldoPerto({ data: "2027-03-10", jaEstourou: false, emDias: 30 } as never, "2027-02-01")).toBe(false)
    expect(saldoPerto({ data: "2027-01-10", jaEstourou: false, emDias: 60 } as never, undefined)).toBe(true)
    expect(saldoPerto({ data: "2027-06-10", jaEstourou: false, emDias: 200 } as never, undefined)).toBe(false)
    expect(saldoPerto({ data: "2026-11-01", jaEstourou: true } as never, undefined)).toBe(true)
    expect(saldoPerto(null, undefined)).toBe(false)
  })
})
describe("docsParados: Liberado não é pendência (30/11/2026)", () => {
  it("tira o Liberado mesmo parado há 7+ dias", () => {
    expect(docsParados([{ diasParado: 10, etapa: "[DE] Liberado" }, { diasParado: 10, etapa: "[DE] Emissão" }] as never)).toHaveLength(1)
  })
})
