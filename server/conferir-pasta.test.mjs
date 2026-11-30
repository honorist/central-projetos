import { describe, expect, it } from "vitest"
import { marcarNaPasta, normalizarNome } from "./conferir-pasta.mjs"

describe("conferência GreenDocs x pasta", () => {
  it("acha o código no nome sem ligar para pontuação, espaço, acento e maiúscula", () => {
    const nomes = ["382-003-10007 Rev2.PDF", "382 E FOR 0031 relatório.docx"].map(normalizarNome)
    const r = marcarNaPasta([{ item: "382-003-10007" }, { item: "382-E-FOR-0031" }, { item: "382-003-10008" }], nomes)
    expect(r.map(i => i.naPasta)).toEqual([true, true, false])
  })
  it("código curto demais nunca casa", () => {
    expect(marcarNaPasta([{ item: "A-1" }], [normalizarNome("a1 qualquer coisa.pdf")])[0].naPasta).toBe(false)
  })
})
