import { describe, expect, it } from "vitest"
import type { GdItem, Projeto, SapRc, Tarefa } from "./tipos"
import type { Financeiro } from "./vinculos"
import { piorCor, saudeProjeto } from "./saudeProjeto"

const base = { criadoEm: "2026-10-01T00:00:00Z", atualizadoEm: "2026-10-01T00:00:00Z" }
const projeto = (x: Partial<Projeto> = {}): Projeto => ({ id: "p_1", nome: "NR20", pep: "504-M.99.9.00008", fim: "2026-12-31", ...base, ...x })
const fin = (x: Partial<Financeiro> = {}): Financeiro => ({ budget: 100, real: 50, compromisso: 20, compromissoSap: 20, foraDoSap: [], saldo: 30, consumoPct: 0.7, pedidos: [], peps: [], rcs: [], rcsAbertas: [], temDados: true, ...x })
const rc = (criadaEm: string): SapRc => ({ rc: `1${criadaEm}`, valor: 10, criadaEm })
const doc = (diasParado: number): GdItem => ({ item: `D${diasParado}`, diasParado })
const tarefa = (prazo: string): Tarefa => ({ id: `t${prazo}`, titulo: "x", projetoId: "p_1", status: "A fazer", prazo, ...base })
const HOJE = "2026-10-28"

describe("semáforo do projeto", () => {
  it("tudo em dia: verde, com o motivo", () => {
    const s = saudeProjeto(projeto(), { fin: fin(), docs: [], tarefas: [], hoje: HOJE })
    expect(Object.values(s).map(i => i.cor)).toEqual(["verde", "verde", "verde", "verde", "verde"])
    expect(s.custo.motivo).toMatch(/^70% do orçamento/)
    expect(piorCor(s)).toBe("verde")
  })
  it("prazo: fim perto amarelo, fim passado vermelho, sem fim cinza, concluído verde", () => {
    expect(saudeProjeto(projeto({ fim: "2026-11-10" }), { fin: fin(), docs: [], tarefas: [], hoje: HOJE }).prazo).toMatchObject({ cor: "amarelo", motivo: expect.stringContaining("13 dia") })
    expect(saudeProjeto(projeto({ fim: "2026-10-20" }), { fin: fin(), docs: [], tarefas: [], hoje: HOJE }).prazo).toMatchObject({ cor: "vermelho", motivo: expect.stringContaining("há 8") })
    expect(saudeProjeto(projeto({ fim: undefined }), { fin: fin(), docs: [], tarefas: [], hoje: HOJE }).prazo.cor).toBe("cinza")
    expect(saudeProjeto(projeto({ fim: "2026-01-01", status: "Concluído" }), { fin: fin(), docs: [], tarefas: [], hoje: HOJE }).prazo.cor).toBe("verde")
  })
  it("custo pelo farol do report: até o orçamento verde, até +10% amarelo, acima vermelho; sem SAP cinza", () => {
    expect(saudeProjeto(projeto(), { fin: fin({ real: 90, compromisso: 15 }), docs: [], tarefas: [], hoje: HOJE }).custo.cor).toBe("amarelo")
    expect(saudeProjeto(projeto(), { fin: fin({ real: 100, compromisso: 20 }), docs: [], tarefas: [], hoje: HOJE }).custo.cor).toBe("vermelho")
    expect(saudeProjeto(projeto({ pep: undefined }), { fin: fin({ temDados: false }), docs: [], tarefas: [], hoje: HOJE }).custo).toEqual({ cor: "cinza", motivo: "Sem PEP cadastrado" })
  })
  it("custo amarelo antes de estourar: no ritmo atual o saldo acaba antes do fim do projeto", () => {
    const antes = saudeProjeto(projeto(), { fin: fin(), docs: [], tarefas: [], previsao: { data: "2026-12-01", jaEstourou: false, emDias: 34 }, hoje: HOJE })
    expect(antes.custo).toEqual({ cor: "amarelo", motivo: "70% do orçamento usado; no ritmo atual o saldo acaba por volta de 01/12/2026, antes do fim (31/12/2026)" })
    const depois = saudeProjeto(projeto(), { fin: fin(), docs: [], tarefas: [], previsao: { data: "2027-03-01", jaEstourou: false, emDias: 124 }, hoje: HOJE })
    expect(depois.custo.cor).toBe("verde")
  })
  it("documentos parados, RCs velhas e tarefas atrasadas", () => {
    const s = saudeProjeto(projeto(), {
      fin: fin({ rcsAbertas: [rc("2026-10-20"), rc("2026-09-10")] }),
      docs: [doc(2), doc(8)],
      tarefas: [tarefa("2026-10-01"), tarefa("2026-10-02"), tarefa("2026-10-03"), { ...tarefa("2026-10-04"), status: "Feito" }],
      hoje: HOJE,
    })
    expect(s.docs).toEqual({ cor: "amarelo", motivo: "1 documento(s) parado(s) 7+ dias" })
    expect(s.rcs).toEqual({ cor: "amarelo", motivo: "1 RC(s) aberta(s) há mais de 30 dias" })
    expect(s.tarefas).toEqual({ cor: "vermelho", motivo: "3 tarefa(s) atrasada(s)" })
    expect(piorCor(s)).toBe("vermelho")
    expect(saudeProjeto(projeto(), { fin: fin(), docs: [doc(16)], tarefas: [], hoje: HOJE }).docs.cor).toBe("vermelho")
    expect(saudeProjeto(projeto(), { fin: fin({ rcsAbertas: [rc("2026-08-01")] }), docs: [], tarefas: [], hoje: HOJE }).rcs.cor).toBe("vermelho")
  })
})
