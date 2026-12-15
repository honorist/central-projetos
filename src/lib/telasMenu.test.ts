import { describe, expect, it } from "vitest"
import { TELAS_MENU } from "./acesso"
import { gruposDoMenu } from "./menuAbas"

describe("menu em 5 destinos (reformulação, 04/12/2026)", () => {
  const grupos = gruposDoMenu(TELAS_MENU)
  it("são cinco, nesta ordem", () =>
    expect(grupos.map(g => g.grupo)).toEqual(["Hoje", "Projetos", "Acompanhar", "Anotações", "Configurar"]))
  it("cada tela no seu destino", () =>
    expect(grupos.map(g => g.abas.map(a => a.id))).toEqual([
      ["hoje"],
      ["projetos", "estudos"],
      ["documentos", "status", "zeev", "financeiro", "terceiros", "demandas", "alocados", "orientacoes"],
      ["tarefas", "reunioes"],
      ["integracoes"],
    ]))
  it("Hoje e Configurar são botões diretos", () => {
    expect(grupos[0].direto).toBe(true)
    expect(grupos[4].direto).toBe(true)
    expect(grupos[4].abas[0].rotulo).toBe("Configurar")
  })
  it("nenhuma tela repetida", () => expect(new Set(TELAS_MENU.map(t => t.id)).size).toBe(TELAS_MENU.length))
})

import { IDS_TELAS } from "./acesso"
it("a lista de ids e a do menu são a mesma", () => expect(TELAS_MENU.map(t => t.id)).toEqual([...IDS_TELAS]))

import { ATALHO_TELA, TELAS_BUSCA } from "./acesso"
it("os atalhos g+letra saem do mesmo registro, sem letra repetida", () => {
  expect(ATALHO_TELA).toEqual({ h: "hoje", p: "projetos", e: "estudos", d: "documentos", s: "status", a: "alocados", z: "zeev", m: "reunioes", t: "tarefas", f: "financeiro", r: "terceiros", i: "integracoes", o: "orientacoes" })
  const letras = TELAS_MENU.flatMap(t => (t.atalho ? [t.atalho] : []))
  expect(new Set(letras).size).toBe(letras.length)
})
it("a busca oferece todas as telas do menu, mais o Report mensal e as Pessoas logo depois de Projetos", () => {
  expect(TELAS_BUSCA.map(t => t.rota)).toEqual(["hoje", "projetos", "projetos/report", "projetos/pessoas", "estudos", "documentos", "status", "zeev", "financeiro", "terceiros", "demandas", "alocados", "orientacoes", "tarefas", "reunioes", "integracoes"])
  expect(TELAS_BUSCA.find(t => t.rota === "integracoes")?.rotulo).toBe("Configurar")
})
