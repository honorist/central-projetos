import { describe, expect, it } from "vitest"
import { partesComSiglas } from "./siglas"

describe("siglas do glossário", () => {
  it("acha a sigla (e o plural com s) só como palavra inteira", () => {
    expect(partesComSiglas("RCs paradas na liberação")).toEqual([{ texto: "RCs", sigla: "RC" }, { texto: " paradas na liberação" }])
    expect(partesComSiglas("PEPs filhos")).toEqual([{ texto: "PEPs", sigla: "PEP" }, { texto: " filhos" }])
    expect(partesComSiglas("Abertura (TAP)")).toEqual([{ texto: "Abertura (" }, { texto: "TAP", sigla: "TAP" }, { texto: ")" }])
    expect(partesComSiglas("Carteira por projeto")).toEqual([{ texto: "Carteira por projeto" }])
    expect(partesComSiglas("PEPINO e ARCO")).toEqual([{ texto: "PEPINO e ARCO" }])
  })
})
