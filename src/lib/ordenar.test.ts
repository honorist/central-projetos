import { describe, expect, it } from "vitest"
import { alternar, ordenarPor } from "./ordenar"
import { data, dataHora, ddmm, hhmm } from "./format"

describe("ordenação por coluna", () => {
  const lista = [{ n: "b", v: 2, d: "2026-10-01" }, { n: "a", v: 10, d: undefined }, { n: "c", v: 1, d: "2026-09-30" }]
  it("texto em pt-BR, número como número, vazio no fim; desc inverte mas vazio continua no fim", () => {
    expect(ordenarPor(lista, { col: "n", desc: false }, (x, c) => x[c as "n"]).map(x => x.n)).toEqual(["a", "b", "c"])
    expect(ordenarPor(lista, { col: "v", desc: false }, (x, c) => x[c as "v"]).map(x => x.v)).toEqual([1, 2, 10])
    expect(ordenarPor(lista, { col: "d", desc: true }, (x, c) => x[c as "d"]).map(x => x.n)).toEqual(["b", "c", "a"])
  })
  it("clique no cabeçalho: mesma coluna inverte, outra começa no padrão", () => {
    expect(alternar({ col: "n", desc: false }, "n")).toEqual({ col: "n", desc: true })
    expect(alternar({ col: "n", desc: true }, "v", true)).toEqual({ col: "v", desc: true })
  })
})

describe("datas em texto (lib/format)", () => {
  it("data, hora, dd/mm e data com hora", () => {
    expect(data("2026-10-23T14:05:00")).toBe("23/10/2026")
    expect(data(undefined)).toBe("-")
    expect(hhmm("2026-10-23T14:05:00")).toBe("14:05")
    expect(hhmm("2026-10-23")).toBe("")
    expect(ddmm("2026-10-23")).toBe("23/10")
    expect(dataHora("2026-10-23T14:05")).toBe("23/10/2026 14:05")
    expect(dataHora("2026-10-23")).toBe("23/10/2026")
    expect(dataHora(undefined)).toBe("")
  })
})
