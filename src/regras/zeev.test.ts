import { describe, expect, it } from "vitest"
import { processoDeCompra, processoIgnorado } from "./zeev.ts"

describe("processoDeCompra", () => {
  it("reconhece requisição de compra, CAPEX e RC no nome", () => {
    expect(processoDeCompra("Requisição de Compra")).toBe(true)
    expect(processoDeCompra("CAPEX - aprovação")).toBe(true)
    expect(processoDeCompra("RC 1234 - Material")).toBe(true)
  })
  it("não confunde com outros processos (o \b impede rc dentro de palavra)", () => {
    expect(processoDeCompra("Ordem de Serviço")).toBe(false)
    expect(processoDeCompra("Recursos humanos")).toBe(false)
    expect(processoDeCompra(undefined)).toBe(false)
  })
})

describe("processoIgnorado", () => {
  it("ignora e-mails para visitantes e práticas ambientais", () => {
    expect(processoIgnorado("E-mails para visitantes")).toBe(true)
    expect(processoIgnorado("Práticas ambientais")).toBe(true)
  })
  it("não ignora compra", () => {
    expect(processoIgnorado("Requisição de Compra")).toBe(false)
  })
})
