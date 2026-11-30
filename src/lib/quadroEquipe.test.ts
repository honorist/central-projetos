import { describe, expect, it } from "vitest"
import { iniciais, porChefe, quadroDaEquipe, SEM_DIVISAO, tirarDaEquipe } from "./quadroEquipe"
import type { MembroComPessoa } from "./organograma"

const m = (id: string, nome: string, divisao?: string, reportaA?: string): MembroComPessoa =>
  ({ pessoaId: id, ...(reportaA ? { reportaA } : {}), pessoa: { id, nome, ...(divisao ? { divisao } : {}) } }) as MembroComPessoa

const equipe = [
  m("h", "Ana Souza", "Engenharia"),
  m("g", "Gaspar Teixeira", "Engenharia", "h"),
  m("c", "Ciro Sampaio", "Implantação", "h"),
  m("b", "Beatriz Lins", "Implantação", "c"),
  m("x", "Fulano Sem Divisao"),
]

describe("quadroDaEquipe", () => {
  const q = quadroDaEquipe(equipe, ["Engenharia", "Implantação", "EMPX – Área"])
  it("uma coluna por divisão, na ordem da lista, com as vazias; sem divisão só se tiver alguém", () => {
    expect(q.map(c => c.divisao)).toEqual(["Engenharia", "Implantação", "EMPX – Área", SEM_DIVISAO])
    expect(q[2].linhas).toEqual([])
    expect(quadroDaEquipe(equipe.slice(0, 4), ["Engenharia"]).map(c => c.divisao)).toEqual(["Engenharia", "Implantação"])
  })
  it("subordinado recuado embaixo do chefe; chefe de outra coluna vira nome no cartão", () => {
    expect(q[0].linhas.map(l => [l.membro.pessoaId, l.nivel])).toEqual([["h", 0], ["g", 1]])
    expect(q[1].linhas.map(l => [l.membro.pessoaId, l.nivel, l.chefeFora])).toEqual([["c", 0, "Ana Souza"], ["b", 1, undefined]])
  })
  it("laço não some com ninguém", () => {
    const laco = quadroDaEquipe([m("a", "A A", "Engenharia", "b"), m("b", "B B", "Engenharia", "a")], ["Engenharia"])
    expect(laco[0].linhas.map(l => l.membro.pessoaId).sort()).toEqual(["a", "b"])
  })
})

describe("porChefe e tirarDaEquipe", () => {
  const base = equipe.map(x => ({ pessoaId: x.pessoaId, ...(x.reportaA ? { reportaA: x.reportaA } : {}) }))
  it("muda o chefe, tira o chefe e recusa laço", () => {
    expect((porChefe(base, "g", "c") as typeof base).find(x => x.pessoaId === "g")?.reportaA).toBe("c")
    expect((porChefe(base, "g") as typeof base).find(x => x.pessoaId === "g")).toEqual({ pessoaId: "g" })
    expect(porChefe(base, "h", "b")).toMatch(/abaixo/)
    expect(porChefe(base, "h", "h")).toMatch(/ela mesma/)
  })
  it("quem respondia a quem saiu sobe para o chefe dele", () => {
    const r = tirarDaEquipe(base, "c")
    expect(r.some(x => x.pessoaId === "c")).toBe(false)
    expect(r.find(x => x.pessoaId === "b")?.reportaA).toBe("h")
  })
})

describe("iniciais", () => {
  it("primeiro e último nome", () => {
    expect(iniciais("Ana Maria Dias Souza")).toBe("AS")
    expect(iniciais("Wagner")).toBe("W")
  })
})
