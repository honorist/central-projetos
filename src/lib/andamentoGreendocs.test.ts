import { describe, expect, it } from "vitest"
import { estimativaRestante } from "./andamentoGreendocs"

describe("quanto falta no Trazer do GreenDocs", () => {
  const inicio = "2026-12-02T19:13:00.000Z"
  const t = (min: number) => Date.parse(inicio) + min * 60000
  it("pelo ritmo: 332 de 1.167 em 11 min faltam ~28 min", () => {
    expect(estimativaRestante({ feitos: 330, falhas: 2, total: 1167, inicio }, t(11))).toBe("faltam ~28 min")
  })
  it("mais de 1 h, menos de 1 min, sem ritmo ainda e já terminado", () => {
    expect(estimativaRestante({ feitos: 10, falhas: 0, total: 1000, inicio }, t(1))).toBe("faltam ~1 h 39 min")
    expect(estimativaRestante({ feitos: 99, falhas: 0, total: 100, inicio }, t(10))).toBe("falta menos de 1 min")
    expect(estimativaRestante({ feitos: 2, falhas: 0, total: 100, inicio }, t(1))).toBe("")
    expect(estimativaRestante({ feitos: 100, falhas: 0, total: 100, inicio }, t(30))).toBe("")
  })
})
