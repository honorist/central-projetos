import { describe, expect, it } from "vitest"
import { lerNumero, mostrarNumero } from "./numero"

describe("número digitado", () => {
  it("pt-BR, teclado numérico, milhar e decimal", () => {
    expect(lerNumero("1.234,56")).toBe(1234.56)
    expect(lerNumero("1234.56")).toBe(1234.56)
    expect(lerNumero("1.234")).toBe(1234)
    expect(lerNumero("12.345.678")).toBe(12345678)
    expect(lerNumero("1.5")).toBe(1.5)
    expect(lerNumero("1,5")).toBe(1.5)
    expect(lerNumero(" 42 ")).toBe(42)
    expect(lerNumero("-300")).toBe(-300)
  })
  it("o que não é número vira null (o campo marca e não apaga o que foi digitado)", () => {
    expect(lerNumero("mil")).toBeNull()
    expect(lerNumero("1.2.3,4,5")).toBeNull()
    expect(lerNumero("")).toBeNull()
  })
  it("mostra inteiro sem milhar (FAST 1234, não 1.234) e valores com milhar", () => {
    expect(mostrarNumero(1234, true)).toBe("1234")
    expect(mostrarNumero(1234)).toBe("1.234")
    expect(mostrarNumero(undefined)).toBe("")
  })
})
