import { describe, expect, it } from "vitest"
import { IDS_TELAS } from "./acesso"
import { chaveAtiva, destinoDaChave, DESTINOS, montarMenu, mostraTitulo } from "./menuLateral"

const chaves = (m: ReturnType<typeof montarMenu>) => m.map(d => [d.destino, d.secoes.map(s => [s.titulo ?? "", s.itens.map(i => i.chave)])])

describe("menu lateral em 5 destinos (design de 04/12/2026)", () => {
  it("cada tela no destino do design, nesta ordem", () => {
    expect(chaves(montarMenu(undefined))).toEqual([
      ["Hoje", [["", ["hoje", "tarefas"]]]],
      ["Projetos", [["", ["projetos", "estudos", "projetos/report"]]]],
      ["Acompanhar", [
        ["Compras", ["financeiro", "zeev"]],
        ["Documentos", ["documentos", "status"]],
        ["Contratos e terceiros", ["terceiros", "demandas"]],
        ["Equipe", ["alocados", "projetos/pessoas"]],
        ["", ["projetos/apps", "orientacoes"]],
      ]],
      ["Anotações", [["", ["reunioes"]]]],
      ["Configurar", [["", ["integracoes"]]]],
    ])
  })
  it("toda tela do menu aparece uma vez só", () => {
    const telas = DESTINOS.flatMap(d => d.secoes.flatMap(s => s.itens)).filter(c => !c.includes("/"))
    expect([...telas].sort()).toEqual([...IDS_TELAS].sort())
  })
  it("os endereços continuam os de antes", () => {
    const rotas = montarMenu(undefined).flatMap(d => d.secoes.flatMap(s => s.itens.map(i => i.rota)))
    expect(rotas).toContain("/projetos/report")
    expect(rotas).toContain("/projetos/pessoas")
    expect(rotas).toContain("/projetos/apps")
    expect(rotas).toContain("/terceiros")
    expect(rotas).toContain("/integracoes")
  })
  it("tela não liberada não aparece; seção e destino vazios somem", () => {
    const m = montarMenu({ papel: "leitor", abas: ["hoje", "zeev"] })
    expect(chaves(m)).toEqual([["Hoje", [["", ["hoje"]]]], ["Acompanhar", [["Compras", ["zeev"]]]]])
  })
  it("Pessoas, Report e Análise de riscos seguem a liberação de Projetos", () => {
    const m = montarMenu({ papel: "editor", abas: ["projetos"] })
    expect(chaves(m)).toEqual([
      ["Projetos", [["", ["projetos", "projetos/report"]]]],
      ["Acompanhar", [["Equipe", ["projetos/pessoas"]], ["", ["projetos/apps"]]]],
    ])
  })
  it("o master vê tudo, mesmo com lista de telas", () => {
    expect(montarMenu({ papel: "master", abas: ["hoje"] }).length).toBe(5)
  })
  it("nomes da configuração e o atalho do estudo em destaque", () => {
    const m = montarMenu(undefined, { nomes: { demandas: "Fornecedor X" }, extras: { estudos: [{ chave: "estudo-destaque", rotulo: "Estudo (Gestão FEL)", rota: "/estudos", janela: { url: "/fel/1", nome: "fel" } }] } })
    const itens = m.flatMap(d => d.secoes.flatMap(s => s.itens))
    expect(itens.find(i => i.chave === "demandas")?.rotulo).toBe("Fornecedor X")
    const i = itens.findIndex(x => x.chave === "estudos")
    expect(itens[i + 1]).toMatchObject({ chave: "estudo-destaque", recuado: true, tela: "estudos" })
  })
  it("Configurar não repete o título; os outros mostram", () => {
    expect(montarMenu(undefined).map(mostraTitulo)).toEqual([true, true, true, true, false])
  })
})

describe("item aberto pelo endereço", () => {
  it("telas e sub-áreas", () => {
    expect(chaveAtiva([])).toBe("hoje")
    expect(chaveAtiva(["zeev", "123"])).toBe("zeev")
    expect(chaveAtiva(["projetos"])).toBe("projetos")
    expect(chaveAtiva(["projetos", "pessoas"])).toBe("projetos/pessoas")
    expect(chaveAtiva(["projetos", "apps"])).toBe("projetos/apps")
  })
  it("página do projeto conta como Projetos e o endereço antigo /reports como o Report", () => {
    expect(chaveAtiva(["projeto", "p_1", "financeiro"])).toBe("projetos")
    expect(chaveAtiva(["reports"])).toBe("projetos/report")
  })
  it("destino de cada item", () => {
    expect(destinoDaChave("tarefas")).toBe("Hoje")
    expect(destinoDaChave("projetos/pessoas")).toBe("Acompanhar")
    expect(destinoDaChave("reunioes")).toBe("Anotações")
    expect(destinoDaChave("agenda")).toBeUndefined()
  })
})
