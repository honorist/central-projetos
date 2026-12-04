import { describe, expect, it } from "vitest"
import { compararVersao, exigeNota, notasNaoVistas, validarNotas } from "./notasVersao"

const n = (versao: string, data = "2026-12-04") => ({ versao, data, titulo: "T", itens: ["Item"] })

describe("validarNotas", () => {
  it("aceita lista certa", () => expect(validarNotas([n("1.10.0"), n("1.9.0", "2026-12-02")], "1.10.0")).toEqual([]))
  it("acusa versão do pacote sem nota", () =>
    expect(validarNotas([n("1.9.0")], "1.10.0")).toEqual(["A versão 1.10.0 do package.json não tem nota em versoes.json (a mais nova é 1.9.0)."]))
  it("acusa nota sem item e com mais de 6", () => {
    expect(validarNotas([{ ...n("1.10.0"), itens: [] }], "1.10.0")[0]).toContain("1.10.0: precisa de 1 a 6 itens")
    expect(validarNotas([{ ...n("1.10.0"), itens: Array(7).fill("x") }], "1.10.0")[0]).toContain("1 a 6 itens")
  })
  it("acusa ordem errada, versão repetida, data inválida e travessão", () => {
    expect(validarNotas([n("1.9.0"), n("1.10.0")], "1.9.0").join(" ")).toContain("fora de ordem")
    expect(validarNotas([n("1.10.0"), n("1.10.0")], "1.10.0").join(" ")).toContain("repetida")
    expect(validarNotas([n("1.10.0", "04/12/2026")], "1.10.0").join(" ")).toContain("data")
    expect(validarNotas([{ ...n("1.10.0"), itens: ["a — b"] }], "1.10.0").join(" ")).toContain("travessão")
  })
  it("acusa o que não é lista e lista vazia", () => {
    expect(validarNotas({}, "1.0.0")).toEqual(["versoes.json precisa ser uma lista de notas."])
    expect(validarNotas([], "1.0.0")).toEqual(["A versão 1.0.0 do package.json não tem nota em versoes.json (o arquivo está vazio)."])
  })
  it("acusa item que não é texto sem quebrar", () =>
    expect(validarNotas([{ ...n("1.0.0"), itens: [3] }], "1.0.0").join(" ")).toContain("texto"))
})

describe("notasNaoVistas", () => {
  const lista = [n("1.10.0"), n("1.9.0"), n("1.8.0")]
  it("devolve as acima da vista", () => expect(notasNaoVistas(lista, "1.8.0").map(x => x.versao)).toEqual(["1.10.0", "1.9.0"]))
  it("sem versão vista, só a mais nova", () => expect(notasNaoVistas(lista, undefined).map(x => x.versao)).toEqual(["1.10.0"]))
  it("nada novo", () => expect(notasNaoVistas(lista, "1.10.0")).toEqual([]))
  it("vista maior que todas (numeração recomeçou): só a mais nova", () =>
    expect(notasNaoVistas([n("0.1.0")], "1.9.0").map(x => x.versao)).toEqual(["0.1.0"]))
})

describe("exigeNota", () => {
  it("código sem nota exige", () => expect(exigeNota(["src/App.tsx"])).toBe(true))
  it("código com nota não exige", () => expect(exigeNota(["server/x.mjs", "versoes.json"])).toBe(false))
  it("teste, docs e dados não exigem", () =>
    expect(exigeNota(["src/lib/a.test.ts", "docs/x.md", "dados/p.json", "README.md", "scripts/b.test.mjs"])).toBe(false))
  it("barra do Windows", () => expect(exigeNota(["src\\App.tsx"])).toBe(true))
})

it("compararVersao trata 1.10 acima de 1.9", () => expect(compararVersao("1.10.0", "1.9.0")).toBeGreaterThan(0))
