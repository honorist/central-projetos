import { describe, expect, it } from "vitest"
import type { Parada, Paradas } from "./tipos"
import { fimParada, fracaoAnel, janelaForaDaParada, paradasDoProjeto, situacaoParada } from "./paradas"

const g1: Parada = { inicio: "2027-03-15", duracaoDias: 14, janelaInicio: "2027-03-17", janelaFim: "2027-03-26", projetoIds: ["p_a"] }

describe("paradas gerais", () => {
  it("fim = início + duração - 1", () => {
    expect(fimParada(g1)).toBe("2027-03-28")
    expect(fimParada({ projetoIds: [] })).toBeNull()
  })
  it("situação em cada fase", () => {
    expect(situacaoParada({ projetoIds: ["p_a"] }, "2026-11-28")).toEqual({ tipo: "sem-data" })
    expect(situacaoParada(g1, "2026-11-28")).toEqual({ tipo: "futura", faltam: 107 })
    expect(situacaoParada(g1, "2027-03-15")).toEqual({ tipo: "andamento", dia: 1, de: 14 })
    expect(situacaoParada(g1, "2027-03-28")).toEqual({ tipo: "andamento", dia: 14, de: 14 })
    expect(situacaoParada(g1, "2027-04-02")).toEqual({ tipo: "encerrada", ha: 5 })
  })
  it("janela fora da parada", () => {
    expect(janelaForaDaParada(g1)).toBe(false)
    expect(janelaForaDaParada({ ...g1, janelaInicio: "2027-03-10" })).toBe(true)
    expect(janelaForaDaParada({ projetoIds: [], janelaInicio: "2027-03-10", janelaFim: "2027-03-12" })).toBe(false)
  })
  it("anel regressivo: cheio a 180+ dias, esvazia até o início; na parada, o que resta", () => {
    expect(fracaoAnel({ tipo: "futura", faltam: 400 })).toBe(1)
    expect(fracaoAnel({ tipo: "futura", faltam: 90 })).toBe(0.5)
    expect(fracaoAnel({ tipo: "andamento", dia: 1, de: 14 })).toBe(1)
    expect(fracaoAnel({ tipo: "andamento", dia: 14, de: 14 })).toBeCloseTo(1 / 14)
    expect(fracaoAnel({ tipo: "encerrada", ha: 3 })).toBe(0)
    expect(fracaoAnel({ tipo: "sem-data" })).toBe(0)
  })
  it("parada do projeto só se futura ou em andamento", () => {
    const ps: Paradas = { G1: g1, G2: { inicio: "2026-01-01", duracaoDias: 5, projetoIds: ["p_a"] } }
    expect(paradasDoProjeto(ps, "p_a", "2026-11-28")).toEqual([{ unidade: "G1", situacao: { tipo: "futura", faltam: 107 } }])
    expect(paradasDoProjeto(ps, "p_b", "2026-11-28")).toEqual([])
  })
})
