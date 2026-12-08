import { describe, expect, it } from "vitest"
import { lerValorBR } from "./valores.ts"

describe("lerValorBR", () => {
  it("lê o formato brasileiro e o ponto decimal", () => {
    expect(lerValorBR("R$ 1.234,56")).toBe(1234.56)
    expect(lerValorBR("1234,5")).toBe(1234.5)
    expect(lerValorBR("1500.5")).toBe(1500.5)
    expect(lerValorBR("1.500")).toBe(1500)
    expect(lerValorBR(1234.5)).toBe(1234.5)
  })
  it("devolve null para vazio, zero, negativo e lixo", () => {
    expect(lerValorBR(0)).toBeNull()
    expect(lerValorBR("")).toBeNull()
    expect(lerValorBR(-5)).toBeNull()
    expect(lerValorBR("abc")).toBeNull()
    expect(lerValorBR(null)).toBeNull()
    expect(lerValorBR(undefined)).toBeNull()
    expect(lerValorBR(Number.NaN)).toBeNull()
  })
})
