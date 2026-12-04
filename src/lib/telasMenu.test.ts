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
      ["documentos", "status", "zeev", "financeiro", "terceiros", "demandas", "alocados"],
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
