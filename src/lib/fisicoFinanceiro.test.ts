import { describe, expect, it } from "vitest"
import { LIMITE_ALERTA_PONTOS, fisicoFinanceiro } from "./fisicoFinanceiro"

const fin = (orcamento: number, realizado: number, compromisso: number) => ({ orcamento, realizado, compromisso })

describe("físico x financeiro (29/11/2026: os dois lado a lado, alerta a partir de 10 pontos)", () => {
  it("físico 45, Realizado 60%, Realizado + Compromissado 70%: as duas barras em alerta", () => {
    expect(LIMITE_ALERTA_PONTOS).toBe(10)
    expect(fisicoFinanceiro({ realizado: 45 }, fin(1_000_000, 600_000, 100_000))).toEqual({
      estado: "ok", fisicoPct: 45, realizadoPct: 60, comprometidoPct: 70, alertaRealizado: true, alertaComprometido: true,
    })
  })
  it("diferença de 5: sem alerta; de exatamente 10: alerta", () => {
    expect(fisicoFinanceiro({ realizado: 55 }, fin(100, 60, 0))).toMatchObject({ alertaRealizado: false, alertaComprometido: false })
    expect(fisicoFinanceiro({ realizado: 50 }, fin(100, 60, 0))).toMatchObject({ alertaRealizado: true })
  })
  it("físico à frente do gasto também alerta (diferença em módulo)", () => {
    expect(fisicoFinanceiro({ realizado: 70 }, fin(100, 50, 0))).toMatchObject({ alertaRealizado: true })
  })
  it("sem orçamento ou sem cronograma: sem conta e sem alerta", () => {
    expect(fisicoFinanceiro({ realizado: 40 }, fin(0, 10, 0))).toEqual({ estado: "sem-orcamento" })
    expect(fisicoFinanceiro(null, fin(100, 10, 0))).toEqual({ estado: "sem-cronograma" })
    expect(fisicoFinanceiro({ erro: "não abriu" }, fin(100, 10, 0))).toEqual({ estado: "sem-cronograma" })
    expect(fisicoFinanceiro({ previsto: 10 }, fin(100, 10, 0))).toEqual({ estado: "sem-cronograma" })
  })
})
