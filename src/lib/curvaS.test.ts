import { describe, expect, it } from "vitest"
import { mesCurto, pontosCurvaS } from "./curvaS"

describe("mini curva S do físico (tela Hoje)", () => {
  it("planejado e real no mesmo eixo de meses, 0% embaixo e 100% em cima", () => {
    const d = pontosCurvaS(
      [{ mes: "2026-01", previsto: 0 }, { mes: "2026-02", previsto: 50 }, { mes: "2026-03", previsto: 100 }],
      [{ mes: "2026-01", realizado: 0 }, { mes: "2026-02", realizado: 40 }],
      100, 24, 2,
    )!
    expect(d.previsto).toBe("M2 22 L50 12 L98 2")
    expect(d.realizado).toBe("M2 22 L50 14")
    expect(d.ultimo).toEqual({ x: 50, y: 14 })
    expect([d.de, d.ate]).toEqual(["2026-01", "2026-03"])
  })

  it("meses desalinhados e fora de ordem: o eixo junta os dois e ordena", () => {
    const d = pontosCurvaS([{ mes: "2026-03", previsto: 100 }, { mes: "2026-02", previsto: 50 }], [{ mes: "2026-01", realizado: 10 }], 100, 24, 2)!
    expect(d.previsto!.startsWith("M50 ")).toBe(true)
    expect(d.realizado!.startsWith("M2 ")).toBe(true)
    expect([d.de, d.ate]).toEqual(["2026-01", "2026-03"])
  })

  it("só o planejado: sem linha do real nem bolinha; um ponto só fica no meio", () => {
    const d = pontosCurvaS([{ mes: "2026-05", previsto: 30 }], undefined, 100, 24)!
    expect(d.realizado).toBeNull()
    expect(d.ultimo).toBeNull()
    expect(d.previsto!.startsWith("M50 ")).toBe(true)
  })

  it("sem curva nenhuma: null (a tela fica com a barra de reserva); valor acima de 100 não sai da caixa", () => {
    expect(pontosCurvaS([], [], 100, 24)).toBeNull()
    expect(pontosCurvaS(undefined, undefined, 100, 24)).toBeNull()
    expect(pontosCurvaS([{ mes: "2026-01", previsto: 140 }], undefined, 100, 24, 2)!.previsto).toBe("M50 2")
  })

  it("mês curto para a dica", () => {
    expect(mesCurto("2026-03")).toBe("mar/26")
  })
})
