import { describe, expect, it } from "vitest"
import type { DiaSap, Projeto } from "./tipos"
import { porSemana, serieGastoCarteira, serieRcsAbertas } from "./tendencia"

const p = (id: string, pep: string, extra: Partial<Projeto> = {}) => ({ id, nome: id, pep, criadoEm: "", atualizadoEm: "", ...extra }) as Projeto

describe("tendência de 8 semanas (29/11/2026)", () => {
  it("porSemana: o ponto mais recente até cada semana, sem repetir", () => {
    const pts = [{ data: "2026-11-10", v: 1 }, { data: "2026-11-20", v: 2 }, { data: "2026-11-28", v: 3 }]
    expect(porSemana(pts, 3, "2026-11-29").map(x => x.v)).toEqual([1, 2, 3])
    expect(porSemana(pts, 8, "2026-11-29").map(x => x.data)).toEqual(["2026-11-10", "2026-11-20", "2026-11-28"])
  })
  it("RCs abertas só dos projetos ativos (sem pedido nem eliminada)", () => {
    const serie = [{ data: "2026-11-29", peps: [], rcs: [
      { rc: "1", pep: "A.1", pendentes: ["GE"] }, { rc: "2", pep: "A.1", pedido: "45" }, { rc: "3", pep: "B.1", pendentes: ["GE"] },
    ] }] as unknown as DiaSap[]
    expect(serieRcsAbertas(serie, [p("a", "A"), p("b", "B", { status: "Concluído" })])).toEqual([{ data: "2026-11-29", valor: 1, pilha: [{ rotulo: "Em liberação", valor: 1 }, { rotulo: "Esperando pedido", valor: 0 }], detalhe: [{ rotulo: "a", valor: 1, itens: ["1"], partes: [{ rotulo: "em liberação", valor: 1 }] }] }])
  })
  it("Realizado + Compromissado da carteira em US$ (R$ convertido pela PTAX do dia)", () => {
    const serie = [{ data: "2026-11-29", cambio: { usdBrl: 5 }, peps: [
      { pep: "A", budget: 100, real: 10, compromisso: 5, moeda: "USD" }, { pep: "B", budget: 100, real: 50, compromisso: 0, moeda: "BRL" },
    ], rcs: [] }] as unknown as DiaSap[]
    expect(serieGastoCarteira(serie, [p("a", "A"), p("b", "B")])).toEqual([{ data: "2026-11-29", valor: 25, pilha: [{ rotulo: "Realizado", valor: 20 }, { rotulo: "Compromissado", valor: 5 }], detalhe: [{ rotulo: "a", valor: 15, partes: [{ rotulo: "Realizado", valor: 10 }, { rotulo: "Compromissado", valor: 5 }] }, { rotulo: "b", valor: 10, partes: [{ rotulo: "Realizado", valor: 10 }] }] }])
  })
})
