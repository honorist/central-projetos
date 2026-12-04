import { describe, expect, it } from "vitest"
import { frenteEap, situacaoDoPacote } from "./eap"

const HOJE = "2026-12-04"
const pac = (nome: string, realizado: number, baseline?: string, nivel = 1) => ({ nome, nivel, realizado, baseline })

describe("situacaoDoPacote", () => {
  it("concluído, atrasado (passou do término da linha de base), em andamento ou a iniciar", () => {
    expect(situacaoDoPacote(pac("a", 100, "2026-01-01"), HOJE)).toBe("concluido")
    expect(situacaoDoPacote(pac("a", 60, "2026-12-03"), HOJE)).toBe("atrasado")
    expect(situacaoDoPacote(pac("a", 60, "2026-12-04"), HOJE)).toBe("andamento")
    expect(situacaoDoPacote(pac("a", 0, "2027-01-01"), HOJE)).toBe("a-iniciar")
    expect(situacaoDoPacote(pac("a", 0), HOJE)).toBe("a-iniciar")
  })
})

describe("frenteEap", () => {
  it("sem cronograma ou sem pacotes: cinza, dizendo o que falta", () => {
    expect(frenteEap(undefined, HOJE)).toEqual({ tom: "vazio", texto: "Ligue o cronograma do projeto para ver a EAP" })
    expect(frenteEap([], HOJE)).toEqual({ tom: "vazio", texto: "O cronograma não tem pacotes (tarefas de nível 1)" })
  })
  it("conta os pacotes de nível 1; atraso em qualquer nível é perigo e diz quais", () => {
    const p = [pac("Engenharia", 100, "2026-01-01"), pac("Compras", 50, "2026-11-01"), pac("Montagem", 0, "2027-03-01"), pac("sub", 0, "2026-01-01", 2)]
    expect(frenteEap(p, HOJE)).toEqual({ tom: "perigo", texto: "1 de 3 pacotes concluídos · 2 atrasado(s): Compras, sub · 1 a iniciar" })
    expect(frenteEap(p.slice(0, 1), HOJE)).toEqual({ tom: "ok", texto: "1 de 1 pacotes concluídos" })
    expect(frenteEap([pac("Montagem", 20, "2027-03-01")], HOJE)).toEqual({ tom: "aviso", texto: "0 de 1 pacotes concluídos · 1 em andamento" })
  })
})
