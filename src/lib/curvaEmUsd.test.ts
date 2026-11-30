import { describe, expect, it } from "vitest"
import { curvaEmUsd, type PontoCurva } from "./sap-serie"

const ponto = (data: string, cambio?: number): PontoCurva => ({ data, budget: 1000, real: 500, compromisso: 250, saldo: 250, ...(cambio ? { cambio } : {}) })

describe("curva do gráfico em US$ (30/11/2026)", () => {
  it("carteira em US$ fica como está", () => {
    const c = [ponto("2026-11-01")]
    expect(curvaEmUsd(c, "USD", 5)).toEqual({ pontos: c, emUsd: true })
  })
  it("carteira em R$ converte cada ponto pela PTAX dele (ou a do dia)", () => {
    const r = curvaEmUsd([ponto("2026-11-01", 5), ponto("2026-11-02")], "BRL", 4)
    expect(r.emUsd).toBe(true)
    expect(r.pontos[0]).toMatchObject({ budget: 200, real: 100, cambio: 5 })
    expect(r.pontos[1]).toMatchObject({ budget: 250, real: 125, cambio: 4 })
  })
  it("sem câmbio fica em R$ e avisa", () => {
    expect(curvaEmUsd([ponto("2026-11-01")], "BRL").emUsd).toBe(false)
  })
})
