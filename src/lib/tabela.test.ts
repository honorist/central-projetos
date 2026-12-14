import { describe, expect, it } from "vitest"
import {
  createTable, getCoreRowModel, getExpandedRowModel, getFilteredRowModel, getGroupedRowModel, getSortedRowModel,
  type TableOptionsResolved, type TableState,
} from "@tanstack/react-table"
import {
  VAZIO_FILTRO, colunasTanstack, juntarIds, noTopoPrimeiro, opcoesTabela, podarSelecao, selecaoDasVisiveis, separarIds, visibilidade, limparPrefs, linhasParaExportar, valoresDoFiltro, type ColunaTabela, type PrefsTabela,
} from "./tabela"

interface Linha { id: string; cidade?: string; nome: string; valor?: number }

const LINHAS: Linha[] = [
  { id: "a", cidade: "São Paulo", nome: "RC 10", valor: 10 },
  { id: "b", cidade: "Osasco", nome: "RC 2", valor: 9 },
  { id: "c", cidade: "SAO JOSE", nome: "Ábaco", valor: undefined },
  { id: "d", cidade: "", nome: "Zebra", valor: 100 },
  { id: "e", cidade: "São Paulo", nome: "beta", valor: 1 },
]

const COLUNAS: ColunaTabela<Linha>[] = [
  { id: "cidade", titulo: "Cidade", valor: l => l.cidade, filtro: true, agrupavel: true },
  { id: "nome", titulo: "Nome", valor: l => l.nome },
  { id: "valor", titulo: "Valor", valor: l => l.valor },
]

/** Uma tabela do TanStack sem React, com o estado dado, como o componente monta. */
function montar(estado: Partial<TableState> = {}, linhas = LINHAS) {
  const opcoes: TableOptionsResolved<Linha> = {
    data: linhas,
    columns: colunasTanstack(COLUNAS),
    getRowId: l => l.id,
    ...opcoesTabela<Linha>(),
    getCoreRowModel: getCoreRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getGroupedRowModel: getGroupedRowModel(),
    getExpandedRowModel: getExpandedRowModel(),
    state: {},
    onStateChange: () => {},
    renderFallbackValue: null,
  }
  const t = createTable(opcoes)
  t.setOptions(o => ({ ...o, state: { ...t.initialState, ...estado } }))
  return t
}
const ids = (t: ReturnType<typeof montar>) => t.getRowModel().rows.map(r => r.id)

describe("tabela padrão", () => {
  it('busca "sao" acha "São Paulo" e "SAO JOSE", não acha "Osasco"', () => {
    expect(ids(montar({ globalFilter: "sao" })).sort()).toEqual(["a", "c", "e"])
  })

  it("busca procura também na coluna vazia na primeira linha", () => {
    const linhas = [{ id: "x", nome: "Alfa" }, { id: "y", cidade: "Guaíra", nome: "Beta" }]
    expect(ids(montar({ globalFilter: "guaira" }, linhas))).toEqual(["y"])
  })

  it("ordem crescente e decrescente deixam vazio no fim", () => {
    expect(ids(montar({ sorting: [{ id: "valor", desc: false }] }))).toEqual(["e", "b", "a", "d", "c"])
    expect(ids(montar({ sorting: [{ id: "valor", desc: true }] }))).toEqual(["d", "a", "b", "e", "c"])
    expect(ids(montar({ sorting: [{ id: "cidade", desc: true }] })).at(-1)).toBe("d")
    expect(ids(montar({ sorting: [{ id: "cidade", desc: false }] })).at(-1)).toBe("d")
  })

  it("número ordena como número e texto em pt-BR com numeric", () => {
    expect(ids(montar({ sorting: [{ id: "nome", desc: false }] }))).toEqual(["c", "e", "b", "a", "d"])
  })

  it("filtro com dois valores mostra só as linhas deles", () => {
    expect(ids(montar({ columnFilters: [{ id: "cidade", value: ["Osasco", "SAO JOSE"] }] })).sort()).toEqual(["b", "c"])
  })

  it('"(vazio)" no filtro acha as linhas sem valor', () => {
    expect(ids(montar({ columnFilters: [{ id: "cidade", value: [VAZIO_FILTRO] }] }))).toEqual(["d"])
  })

  it('valoresDoFiltro conta e ordena em pt-BR, com "(vazio)" por último', () => {
    expect(valoresDoFiltro(LINHAS, COLUNAS[0])).toEqual([
      { valor: "Osasco", n: 1 }, { valor: "SAO JOSE", n: 1 }, { valor: "São Paulo", n: 2 }, { valor: VAZIO_FILTRO, n: 1 },
    ])
  })

  it("agrupar por cidade dá um grupo por cidade com as linhas certas", () => {
    const grupos = montar({ grouping: ["cidade"] }).getRowModel().rows.filter(r => r.getIsGrouped())
    const porCidade = Object.fromEntries(grupos.map(g => [String(g.groupingValue), g.subRows.map(s => s.id).sort()]))
    expect(porCidade).toEqual({ "São Paulo": ["a", "e"], Osasco: ["b"], "SAO JOSE": ["c"], [VAZIO_FILTRO]: ["d"] })
  })

  it("linhasParaExportar devolve as filtradas na ordem da tela", () => {
    const t = montar({ globalFilter: "sao", sorting: [{ id: "valor", desc: true }] })
    expect(linhasParaExportar(t, false).map(l => l.id)).toEqual(["a", "e", "c"])
  })

  it("só as selecionadas que o filtro deixa ver", () => {
    const t = montar({ rowSelection: { a: true, b: true }, globalFilter: "sao" })
    expect(linhasParaExportar(t, true).map(l => l.id)).toEqual(["a"])
  })

  it("redesenhar com a mesma ordem não pede mudança de estado (sem laço na tela)", async () => {
    let pedidos = 0
    const t = montar({ sorting: [{ id: "valor", desc: true }], grouping: [] })
    t.setOptions(o => ({ ...o, onStateChange: () => { pedidos++ } }))
    for (let i = 0; i < 3; i++) {
      // a tela monta listas novas com o mesmo conteúdo a cada render
      t.setOptions(o => ({ ...o, state: { ...o.state, sorting: [{ id: "valor", desc: true }], grouping: [] } }))
      t.getRowModel()
    }
    await Promise.resolve()
    expect(pedidos).toBe(0)
  })

  it("agrupar sem ordem não duplica as linhas exportadas", () => {
    expect(linhasParaExportar(montar({ grouping: ["cidade"] }), false).map(l => l.id).sort()).toEqual(["a", "b", "c", "d", "e"])
  })

  it("a coluna agrupada aparece mesmo escondida", () => {
    expect(visibilidade(["cidade", "nome"], "cidade")).toEqual({ nome: false })
    expect(visibilidade(["nome"], null)).toEqual({ nome: false })
  })

  it("busca procura no texto extra da coluna (busca), não só no valor", () => {
    const cols: ColunaTabela<Linha>[] = [...COLUNAS.slice(0, 2).map(c => c.id === "nome" ? { ...c, busca: (l: Linha) => `${l.nome} RC 777${l.id}` } : c)]
    const t = createTable({
      data: LINHAS, columns: colunasTanstack(cols), getRowId: l => l.id, ...opcoesTabela<Linha>(),
      getCoreRowModel: getCoreRowModel(), getFilteredRowModel: getFilteredRowModel(),
      state: {}, onStateChange: () => {}, renderFallbackValue: null,
    } as TableOptionsResolved<Linha>)
    t.setOptions(o => ({ ...o, state: { ...t.initialState, globalFilter: "777b" } }))
    expect(t.getRowModel().rows.map(r => r.id)).toEqual(["b"])
  })

  it("vazios ficam no fim e na ordem original nos dois sentidos", () => {
    const l = Array.from({ length: 16 }, (_, i) => ({ id: `r${i}`, nome: "a", valor: i % 2 ? i : undefined }))
    const vaziosEmOrdem = l.filter(x => x.valor === undefined).map(x => x.id)
    const cheios = l.filter(x => x.valor !== undefined).map(x => x.id)
    expect(ids(montar({ sorting: [{ id: "valor", desc: false }] }, l))).toEqual([...cheios, ...vaziosEmOrdem])
    expect(ids(montar({ sorting: [{ id: "valor", desc: true }] }, l))).toEqual([...[...cheios].reverse(), ...vaziosEmOrdem])
  })

  it("só uma coluna de ordem por vez (Shift+clique não acumula)", () => {
    expect(opcoesTabela().enableMultiSort).toBe(false)
  })

  it("identificador com | continua inteiro depois de juntar e separar", () => {
    expect(separarIds(juntarIds(["X|0", "a", "b|c|1"]))).toEqual(["X|0", "a", "b|c|1"])
    expect(separarIds(juntarIds([]))).toEqual([])
    expect(podarSelecao({ "X|0": true }, separarIds(juntarIds(["X|0"])))).toEqual({ "X|0": true })
  })

  it("coluna sem ordem não ordena ao clicar no título", () => {
    const [c] = colunasTanstack<Linha>([{ id: "acoes", titulo: "Ações", valor: () => null, semOrdem: true }])
    expect(c.enableSorting).toBe(false)
  })

  it("podarSelecao tira marcas de linhas que sumiram dos dados", () => {
    expect(podarSelecao({ a: true, z: true, b: false }, ["a", "b", "c"])).toEqual({ a: true })
    const igual = { a: true }
    expect(podarSelecao(igual, ["a"])).toBe(igual)
  })

  it("limparPrefs aguenta preferência corrompida no navegador", () => {
    const ruim = { ordem: "valor", escondidas: "nome", agrupar: 3 } as unknown as PrefsTabela
    expect(limparPrefs(ruim, COLUNAS)).toEqual({ ordem: null, escondidas: [], agrupar: null })
    expect(limparPrefs(null as unknown as PrefsTabela, COLUNAS)).toEqual({ ordem: null, escondidas: [], agrupar: null })
  })

  it("limparPrefs tira coluna que não existe mais de escondidas, ordem e agrupar", () => {
    expect(limparPrefs({ ordem: { col: "velha", desc: true }, escondidas: ["nome", "velha"], agrupar: "velha" }, COLUNAS))
      .toEqual({ ordem: null, escondidas: ["nome"], agrupar: null })
    expect(limparPrefs({ ordem: { col: "valor", desc: true }, escondidas: [], agrupar: "cidade" }, COLUNAS))
      .toEqual({ ordem: { col: "valor", desc: true }, escondidas: [], agrupar: "cidade" })
  })

  it("marca de linha escondida pela busca não volta ao limpar a busca", () => {
    const marcadas = { a: true, b: true, e: true }
    // com a busca, só as de São Paulo aparecem: a marca da b (Osasco) sai
    const comBusca = montar({ globalFilter: "paulo", rowSelection: marcadas })
    const guardada = selecaoDasVisiveis(marcadas, linhasParaExportar(comBusca, false), l => l.id)
    expect(guardada).toEqual({ a: true, e: true })
    // busca limpa: a b aparece de novo, desmarcada
    const semBusca = montar({ rowSelection: guardada })
    expect(linhasParaExportar(semBusca, true).map(l => l.id).sort()).toEqual(["a", "e"])
    // nada mudou: o mesmo objeto (a tabela não redesenha à toa)
    expect(selecaoDasVisiveis(guardada, linhasParaExportar(semBusca, false), l => l.id)).toBe(guardada)
  })

  it("coluna com ordenarPor ordena pela chave dela e deixa vazio no fim nos dois sentidos", () => {
    const peso: Record<string, number> = { Alta: 1, "Média": 2, Baixa: 3 }
    type P = { id: string; prio?: string }
    const lista: P[] = [{ id: "m", prio: "Média" }, { id: "v" }, { id: "b", prio: "Baixa" }, { id: "a", prio: "Alta" }]
    const cols: ColunaTabela<P>[] = [{ id: "prio", titulo: "Prioridade", valor: l => l.prio, ordenarPor: l => (l.prio ? peso[l.prio] : null) }]
    const ordem = (desc: boolean) => {
      const t = createTable({
        data: lista, columns: colunasTanstack(cols), getRowId: (l: P) => l.id, ...opcoesTabela<P>(),
        getCoreRowModel: getCoreRowModel(), getSortedRowModel: getSortedRowModel(),
        state: {}, onStateChange: () => {}, renderFallbackValue: null,
      } as TableOptionsResolved<P>)
      t.setOptions(o => ({ ...o, state: { ...t.initialState, sorting: [{ id: "prio", desc }] } }))
      return t.getRowModel().rows.map(r => r.id)
    }
    expect(ordem(false)).toEqual(["a", "m", "b", "v"])
    expect(ordem(true)).toEqual(["b", "m", "a", "v"])
  })

  it("noTopoPrimeiro sobe as marcadas e mantém a ordem de cada grupo", () => {
    expect(noTopoPrimeiro(["a", "b", "c", "d"], x => x === "c" || x === "b")).toEqual(["b", "c", "a", "d"])
    const l = ["a", "b"]
    expect(noTopoPrimeiro(l, () => false)).toBe(l)
    expect(noTopoPrimeiro(l)).toBe(l)
  })
})
