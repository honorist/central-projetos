import { describe, expect, it } from "vitest"
import { choques, conferirNota, proximaVersao } from "./frente.mjs"

describe("orquestrador das frentes", () => {
  it("recurso sobe o número do meio, correção sobe o último", () => {
    expect(proximaVersao("0.11.0", "recurso")).toBe("0.12.0")
    expect(proximaVersao("0.11.3", "correcao")).toBe("0.11.4")
  })
  it("nota da frente: tipo, título, 1 a 6 itens, sem travessão", () => {
    expect(conferirNota({ tipo: "correcao", titulo: "T", itens: ["a"] })).toEqual([])
    expect(conferirNota({ tipo: "x", titulo: "", itens: [] })).toHaveLength(3)
    expect(conferirNota({ tipo: "recurso", titulo: "T", itens: ["a — b"] })[0]).toMatch(/travessão/)
    expect(conferirNota(null)[0]).toMatch(/objeto/)
  })
  it("aponta o arquivo que mais de uma frente está mexendo", () => {
    expect(choques({ a: ["x.ts", "y.ts"], b: ["y.ts"], c: ["z.ts"] })).toEqual({ "y.ts": ["a", "b"] })
  })
})
