import { describe, expect, it } from "vitest"
import { dinheiroNaMoeda, dinheiroUsd, emUsd, formatBRL, formatUSD, numeroDeReais, somaUsd, textoUsd } from "./format"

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
describe("dinheiro na tela em US$ com R$ no mouse (30/11/2026)", () => {
  it("valor em US$: mostra o US$ e o R$ pela PTAX no title", () => {
    const d = dinheiroUsd({ usd: 100 }, 5)
    expect(d).toMatchObject({ texto: formatUSD(100), semCambio: false, usd: 100 })
    expect(d.titulo).toContain(formatBRL(500))
    expect(dinheiroUsd({ usd: 100, brl: 520 }, 5).titulo).toContain(formatBRL(520))
    expect(dinheiroNaMoeda(100, undefined, 5).texto).toBe(formatUSD(100))
  })
  it("só R$ com câmbio: converte pela PTAX e o R$ original fica no title", () => {
    const d = dinheiroNaMoeda(500, "BRL", 5)
    expect(d).toMatchObject({ texto: formatUSD(100), semCambio: false, usd: 100 })
    expect(d.titulo).toContain(formatBRL(500))
    expect(d.titulo).toContain("5,0000")
  })
  it("só R$ sem câmbio: mostra o R$ com aviso e não inventa taxa", () => {
    for (const taxa of [undefined, 0]) {
      const d = dinheiroUsd({ brl: 500 }, taxa)
      expect(d).toMatchObject({ texto: formatBRL(500), semCambio: true, usd: null })
      expect(textoUsd(d)).toBe(`${formatBRL(500)} (sem câmbio)`)
    }
    expect(dinheiroUsd({}, 5).texto).toBe("-")
  })
})

describe("valor em R$ que veio como texto (Zeev)", () => {
  it("lê os formatos do Zeev e recusa texto livre", () => {
    expect(numeroDeReais("R$ 76.000,00")).toBe(76000)
    expect(numeroDeReais("76.000,00")).toBe(76000)
    expect(numeroDeReais("1234,5")).toBe(1234.5)
    expect(numeroDeReais("6992097.18")).toBe(6992097.18)
    expect(numeroDeReais("76000")).toBe(76000)
    expect(numeroDeReais("a definir")).toBeUndefined()
    expect(numeroDeReais("")).toBeUndefined()
  })
})
