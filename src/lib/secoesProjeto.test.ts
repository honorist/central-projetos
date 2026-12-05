import { describe, expect, it } from "vitest"
import { ABAS_PROJETO, SECOES_PROJETO, rotuloAbaProjeto, secaoDaAba } from "./secoesProjeto"

describe("projeto em 5 seções (reformulação, 04/12/2026)", () => {
  it("são cinco, nesta ordem", () =>
    expect(SECOES_PROJETO.map(s => s.nome)).toEqual(["Situação", "Financeiro e compras", "GreenDocs", "Equipe e trabalho", "Histórico"]))
  it("cada aba de hoje entra em uma seção só", () => {
    const todas = SECOES_PROJETO.flatMap(s => s.abas)
    expect(new Set(todas).size).toBe(todas.length)
    expect([...todas].sort()).toEqual(["APP", "Arquivos", "Equipe", "Financeiro", "GreenDocs", "Linha do tempo", "Mapa", "Materiais", "Mudanças", "Quadro", "Resumo", "Tarefas", "Zeev"])
  })
  it("a ordem das abas segue a das seções (as setas andam em sequência)", () =>
    expect(ABAS_PROJETO).toEqual(SECOES_PROJETO.flatMap(s => s.abas)))
  it("acha a seção da aba", () => {
    expect(secaoDaAba("Zeev").nome).toBe("Financeiro e compras")
    expect(secaoDaAba("Resumo").nome).toBe("Situação")
    expect(secaoDaAba("Linha do tempo").nome).toBe("Histórico")
  })
  it("o nome na tela da APP é Análise de riscos (APP); os outros ficam iguais", () => {
    expect(rotuloAbaProjeto("APP")).toBe("Análise de riscos (APP)")
    expect(rotuloAbaProjeto("Zeev")).toBe("Zeev")
  })
})

import { vizinhaNaSecao } from "./secoesProjeto"
it("as setas andam entre as abas da seção aberta e dão a volta", () => {
  expect(vizinhaNaSecao("Financeiro", 1)).toBe("Zeev")
  expect(vizinhaNaSecao("Materiais", 1)).toBe("Financeiro")
  expect(vizinhaNaSecao("Financeiro", -1)).toBe("Materiais")
  expect(vizinhaNaSecao("Resumo", 1)).toBe("Resumo")
})
