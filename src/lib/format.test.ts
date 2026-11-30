import { describe, expect, it } from "vitest"
import { emUsd, somaUsd } from "./format"

describe("somas em US$ com R$ no mouse (29/11/2026)", () => {
  it("emUsd: US$ fica; R$ converte pela PTAX; sem câmbio ou outra moeda não converte", () => {
    expect(emUsd(500, "BRL", 5)).toBe(100)
    expect(emUsd(100, "USD")).toBe(100)
    expect(emUsd(100, undefined)).toBe(100)
    expect(emUsd(100, "EUR", 5)).toBeNull()
    expect(emUsd(500, "BRL")).toBeNull()
  })
  it("somaUsd com câmbio", () => {
    expect(somaUsd([{ valor: 100, moeda: "USD" }, { valor: 500, moeda: "BRL" }], 5)).toMatchObject({ usd: 200, brl: 1000, completa: true })
  })
  it("sem câmbio: não mistura moedas, devolve por moeda", () => {
    expect(somaUsd([{ valor: 100, moeda: "USD" }, { valor: 500, moeda: "BRL" }])).toMatchObject({ completa: false, porMoeda: { USD: 100, BRL: 500 } })
  })
})