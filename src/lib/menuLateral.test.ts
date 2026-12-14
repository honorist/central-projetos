import { describe, expect, it } from "vitest"
import { IDS_TELAS } from "./acesso"
import { chaveAtiva, contadoresDoMenu, destinoDaChave, destinoDoItem, DESTINOS, gruposIniciais, itemAberto, montarMenu, mostraTitulo, secoesDeProjetos } from "./menuLateral"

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

describe("contadores do menu (a mesma conta do quadro Pendências do Hoje)", () => {
  const acoes = (tipos: string[]) => tipos.map(tipo => ({ tipo })) as Parameters<typeof contadoresDoMenu>[0]
  it("cada tipo no item dele e Hoje com o total", () => {
    expect(contadoresDoMenu(acoes(["rc", "rc", "zeev", "gd", "gd", "gd", "todo", "visita"]))).toEqual({
      hoje: 8, financeiro: 2, zeev: 1, documentos: 3, tarefas: 1, orientacoes: 1,
    })
  })
  it("sem número quando é zero", () => {
    expect(contadoresDoMenu(acoes(["zeev"]))).toEqual({ hoje: 1, zeev: 1 })
    expect(contadoresDoMenu([])).toEqual({})
  })
})

describe("Fixados e Recentes no topo do menu", () => {
  const projetos = [
    { id: "a", nome: "Alfa" }, { id: "b", nome: "Beta" }, { id: "c", nome: "Gama", arquivado: true },
    { id: "d", nome: "Delta" }, { id: "e", nome: "Épsilon" }, { id: "f", nome: "Zeta" }, { id: "g", nome: "Eta" },
  ]
  const itens = (m: ReturnType<typeof secoesDeProjetos>) => m.map(d => [d.destino, d.secoes.flatMap(s => s.itens.map(i => i.rotulo))])
  it("favoritos em Fixados e recentes que não são favoritos em Recentes, com o endereço do projeto", () => {
    const m = secoesDeProjetos({ favoritos: ["b", "a"], recentes: ["a", "d", "b", "e"], projetos })
    expect(itens(m)).toEqual([["Fixados", ["Beta", "Alfa"]], ["Recentes", ["Delta", "Épsilon"]]])
    expect(m[0].secoes[0].itens[0]).toMatchObject({ chave: "projeto/b", rota: "/projeto/b", tela: "projetos" })
  })
  it("arquivado ou apagado some; no máximo 5 em cada", () => {
    const m = secoesDeProjetos({ favoritos: ["c", "x", "a", "b", "d", "e", "f", "g"], recentes: [], projetos })
    expect(itens(m)).toEqual([["Fixados", ["Alfa", "Beta", "Delta", "Épsilon", "Zeta"]]])
  })
  it("seção vazia não aparece; sem Projetos liberado, nenhuma", () => {
    expect(secoesDeProjetos({ favoritos: [], recentes: [], projetos })).toEqual([])
    expect(itens(secoesDeProjetos({ favoritos: [], recentes: ["d"], projetos }))).toEqual([["Recentes", ["Delta"]]])
    expect(secoesDeProjetos({ favoritos: ["a"], recentes: ["d"], projetos, liberado: false })).toEqual([])
  })
})

describe("item aberto e o grupo dele", () => {
  const menu = [...secoesDeProjetos({ favoritos: ["a"], recentes: [], projetos: [{ id: "a", nome: "Alfa" }] }), ...montarMenu(undefined)]
  it("projeto da tela que está em Fixados ou Recentes marca o item dele; os outros marcam Projetos", () => {
    expect(itemAberto(["projeto", "a", "financeiro"], menu)).toBe("projeto/a")
    expect(itemAberto(["projeto", "z"], menu)).toBe("projetos")
    expect(itemAberto(["zeev", "12"], menu)).toBe("zeev")
  })
  it("o grupo do item", () => {
    expect(destinoDoItem(menu, "projeto/a")).toBe("Fixados")
    expect(destinoDoItem(menu, "zeev")).toBe("Acompanhar")
    expect(destinoDoItem(menu, "nada")).toBeUndefined()
  })
})

describe("grupos recolhíveis: quem começa aberto", () => {
  const destinos = ["Fixados", "Hoje", "Projetos", "Acompanhar", "Anotações"]
  it("cabendo na janela, todos abertos", () => {
    expect(gruposIniciais(destinos, {}, "Hoje", true)).toEqual({ Fixados: true, Hoje: true, Projetos: true, Acompanhar: true, "Anotações": true })
  })
  it("não cabendo, só o grupo do item aberto", () => {
    expect(gruposIniciais(destinos, {}, "Acompanhar", false)).toEqual({ Fixados: false, Hoje: false, Projetos: false, Acompanhar: true, "Anotações": false })
  })
  it("o que a pessoa fechou ou abriu fica lembrado, mas o grupo do item aberto sempre abre", () => {
    expect(gruposIniciais(destinos, { Hoje: false, Projetos: true, Acompanhar: false }, "Acompanhar", false))
      .toEqual({ Fixados: false, Hoje: false, Projetos: true, Acompanhar: true, "Anotações": false })
  })
})
