import { describe, expect, it } from "vitest"
import { mover, normalizar, posicaoNoPainel } from "./layoutPaineis"

describe("mover painéis entre posições e colunas", () => {
  const l = [["rcs", "todo"], ["zeev", "greendocs"]]
  it("desce e sobe na mesma coluna (posição contada com o painel ainda nela)", () => {
    expect(mover(l, "rcs", 0, 2)).toEqual([["todo", "rcs"], ["zeev", "greendocs"]])
    expect(mover(l, "todo", 0, 0)).toEqual([["todo", "rcs"], ["zeev", "greendocs"]])
  })
  it("soltar no próprio lugar não muda nada", () => {
    expect(mover(l, "rcs", 0, 0)).toBe(l)
    expect(mover(l, "rcs", 0, 1)).toBe(l)
  })
  it("passa para a outra coluna, no meio ou no fim", () => {
    expect(mover(l, "todo", 1, 1)).toEqual([["rcs"], ["zeev", "todo", "greendocs"]])
    expect(mover(l, "rcs", 1, 2)).toEqual([["todo"], ["zeev", "greendocs", "rcs"]])
  })
  it("coluna vazia aceita painel", () => {
    expect(mover([["a"], []], "a", 1, 0)).toEqual([[], ["a"]])
  })
})

describe("layout salvo x painéis de agora", () => {
  const padrao = [["rcs", "todo"], ["zeev", "greendocs"]]
  it("sem nada salvo: o padrão", () => {
    expect(normalizar(undefined, padrao)).toEqual(padrao)
  })
  it("mantém a ordem salva, tira painel que sumiu e põe o novo na coluna padrão dele", () => {
    expect(normalizar([["zeev", "velho"], ["rcs"]], padrao)).toEqual([["zeev", "todo"], ["rcs", "greendocs"]])
  })
  it("salvo com mais colunas: as de sobra vão para a última; uma coluna só vira a do padrão", () => {
    expect(normalizar([["todo"], ["zeev"], ["rcs"]], padrao)).toEqual([["todo"], ["zeev", "rcs", "greendocs"]])
    expect(normalizar([["greendocs", "rcs", "zeev", "todo"]], [["rcs", "todo", "zeev", "greendocs"]])).toEqual([["greendocs", "rcs", "zeev", "todo"]])
  })
  it("ignora lixo e repetido", () => {
    expect(normalizar([["rcs", "rcs", 3]], padrao)).toEqual([["rcs", "todo"], ["zeev", "greendocs"]])
    expect(normalizar("x", padrao)).toEqual(padrao)
  })
})

it("metade de cima do painel solta antes; de baixo, depois", () => {
  expect(posicaoNoPainel(2, 110, 100, 100)).toBe(2)
  expect(posicaoNoPainel(2, 160, 100, 100)).toBe(3)
})
