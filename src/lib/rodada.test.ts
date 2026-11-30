import { describe, expect, it } from "vitest"
import { FOLGA_RODADA_MIN, dadoAtrasado, rodadaPrevista } from "./rodada"

const em = (d: number, h: number, m = 0) => new Date(2026, 10, d, h, m)

describe("rodada prevista da coleta (8h e 13h)", () => {
  it("antes da primeira do dia vale a das 13h de ontem", () => {
    expect(rodadaPrevista(em(29, 7))).toEqual(em(28, 13))
  })
  it("entre as duas, a das 8h; depois das 13h, a das 13h", () => {
    expect(rodadaPrevista(em(29, 9))).toEqual(em(29, 8))
    expect(rodadaPrevista(em(29, 15))).toEqual(em(29, 13))
  })
  it("folga de 4 h (decisão do usuário, 29/11/2026)", () => {
    expect(FOLGA_RODADA_MIN).toBe(240)
  })
})

describe("dado atrasado", () => {
  it("dado das 8h depois da folga da rodada das 13h: atrasado", () => {
    expect(dadoAtrasado(em(29, 8, 5).toISOString(), em(29, 17, 30), 240)).toBe(true)
  })
  it("dado da rodada das 13h: em dia", () => {
    expect(dadoAtrasado(em(29, 13, 20).toISOString(), em(29, 17, 30), 240)).toBe(false)
  })
  it("ainda dentro da folga: em dia, mesmo sem o dado novo", () => {
    expect(dadoAtrasado(em(29, 8, 5).toISOString(), em(29, 15), 240)).toBe(false)
  })
  it("sem data: atrasado", () => {
    expect(dadoAtrasado(undefined, em(29, 17, 30), 240)).toBe(true)
  })
  it("só a data (snapshot antigo sem coletadoEm) do dia anterior: atrasado", () => {
    expect(dadoAtrasado("2026-11-28", em(29, 13), 240)).toBe(true)
  })
})
