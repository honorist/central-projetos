import { describe, expect, it } from "vitest"
import { memoUltima } from "./memo"

describe("memoUltima", () => {
  it("mesmos argumentos (mesmos objetos): não calcula de novo e devolve o mesmo resultado", () => {
    let contas = 0
    const f = memoUltima((lista: number[], hoje: string) => { contas++; return { soma: lista.reduce((a, b) => a + b, 0), hoje } })
    const lista = [1, 2, 3]
    const r1 = f(lista, "2026-11-11")
    expect(f(lista, "2026-11-11")).toBe(r1)
    expect(contas).toBe(1)
  })
  it("argumento diferente (outro objeto ou outro dia): calcula de novo", () => {
    let contas = 0
    const f = memoUltima((lista: number[], hoje: string) => { contas++; return lista.length + hoje.length })
    const lista = [1]
    f(lista, "a"); f([1], "a"); f(lista, "b")
    expect(contas).toBe(3)
  })
})
