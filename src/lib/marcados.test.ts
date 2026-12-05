import { expect, it } from "vitest"
import { alternarMarcado, marcarTodos } from "./marcados"

it("alternarMarcado marca, desmarca e não muda o conjunto original", () => {
  const vazio: ReadonlySet<string> = new Set()
  const um = alternarMarcado(vazio, "a")
  expect([...um]).toEqual(["a"])
  expect(vazio.size).toBe(0)
  expect(alternarMarcado(um, "a").size).toBe(0)
})

it("marcarTodos mexe só nas linhas da tela", () => {
  const antes = new Set(["x"])
  expect([...marcarTodos(antes, ["a", "b"], true)].sort()).toEqual(["a", "b", "x"])
  expect([...marcarTodos(new Set(["x", "a", "b"]), ["a", "b"], false)]).toEqual(["x"])
})
