import { describe, expect, it } from "vitest"
import { rotuloVersao } from "./versao"

describe("rótulo da versão (topo, ao lado do nome)", () => {
  it("mostra maior.menor e o terceiro número só quando não é zero", () => {
    expect(rotuloVersao("1.0.0")).toBe("v1.0")
    expect(rotuloVersao("1.4.0")).toBe("v1.4")
    expect(rotuloVersao("1.4.2")).toBe("v1.4.2")
    expect(rotuloVersao("2")).toBe("v2.0")
  })
  it("sem versão, nada", () => {
    expect(rotuloVersao("")).toBe("")
    expect(rotuloVersao(undefined)).toBe("")
  })
})
