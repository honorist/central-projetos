// Tabela padrão da Central (13/12/2026): as colunas da tela traduzidas para o TanStack Table, que faz busca,
// ordem, filtro por coluna, seleção e agrupamento sem visual próprio. O desenho fica em components/tabela.
// Aqui não entra React para o vitest rodar sem navegador.

import type { ReactNode } from "react"
import type { ColumnDef, FilterFn, Row, SortingFn, Table } from "@tanstack/react-table"

export type ValorTabela = string | number | null | undefined

export interface ColunaTabela<L> {
  id: string
  titulo: string
  /** Busca, ordem, filtro, agrupar e exportar usam este valor. */
  valor: (l: L) => ValorTabela
  /** Desenho da célula; sem ele mostra o valor. */
  celula?: (l: L) => ReactNode
  /** Texto a mais que a busca procura (o que a célula mostra além do valor, como as RCs do pedido). */
  busca?: (l: L) => string
  /** O que vai para o Excel; sem ele vai o valor. */
  exportar?: (l: L) => unknown
  /** Mostrado na linha de cada grupo. */
  total?: (linhas: L[]) => ReactNode
  /** Números alinhados à direita. */
  direita?: boolean
  /** Ordena por este valor em vez do valor mostrado (prioridade: Alta, Média, Baixa e não em ordem alfabética). */
  ordenarPor?: (l: L) => ValorTabela
  /** Primeiro clique ordena do maior para o menor. */
  descPrimeiro?: boolean
  /** Oferece as etiquetas com os valores da coluna. */
  filtro?: boolean
  agrupavel?: boolean
  /** Começa escondida. */
  escondida?: boolean
  classe?: string
  /** Título não ordena (coluna só de botões). */
  semOrdem?: boolean
  /** Fica fora do Excel (coluna só de botões). */
  semExcel?: boolean
  /** Só vai para o Excel, nunca aparece na tela (link, CNPJ, PEP: o que a planilha de antes trazia). */
  soExcel?: boolean
}

export interface AcaoLote<L> { rotulo: string; executar: (linhas: L[]) => void }

/** O que a tabela lembra no navegador. */
export interface PrefsTabela { ordem: { col: string; desc: boolean } | null; escondidas: string[]; agrupar: string | null }

export const VAZIO_FILTRO = "(vazio)"

const vazio = (v: unknown): v is null | undefined | "" => v === null || v === undefined || v === ""
/** "" e null viram undefined: o TanStack põe undefined no fim nos dois sentidos da ordem. */
const normal = (v: ValorTabela) => (vazio(v) ? undefined : v)
const rotulo = (v: ValorTabela) => (vazio(v) ? VAZIO_FILTRO : String(v))
const semAcento = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()

const ordenar: SortingFn<unknown> = (a, b, id) => {
  const x = a.getValue<ValorTabela>(id), y = b.getValue<ValorTabela>(id)
  return typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), "pt-BR", { numeric: true })
}

/** Ordem por uma chave própria da coluna; vazio continua no fim (o TanStack olha o valor da coluna para isso). */
const ordenarPorChave = <L,>(chave: (l: L) => ValorTabela): SortingFn<L> => (a, b) => {
  const x = normal(chave(a.original)), y = normal(chave(b.original))
  if (x === undefined || y === undefined) return x === y ? 0 : x === undefined ? 1 : -1
  return typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), "pt-BR", { numeric: true })
}

const filtroValores: FilterFn<unknown> = (row, id, escolhidos: string[]) =>
  !escolhidos?.length || escolhidos.includes(rotulo(row.getValue<ValorTabela>(id)))

/** Busca sem acento e sem diferença de maiúscula, em todas as colunas. */
export const buscaGlobal: FilterFn<unknown> = (row: Row<unknown>, id: string, busca: string) => {
  const col = (row._getAllCellsByColumnId()[id]?.column.columnDef.meta as { coluna?: ColunaTabela<unknown> } | undefined)?.coluna
  const v = col?.busca ? col.busca(row.original) : row.getValue<ValorTabela>(id)
  return !vazio(v) && semAcento(String(v)).includes(semAcento(String(busca ?? "").trim()))
}

/**
 * Opções que toda tabela usa: a busca vale em toda coluna, mesmo vazia na primeira linha. Sem paginação, o
 * "volta para a página 1" do TanStack só pedia um render a mais a cada render (laço na tela, 13/12/2026).
 */
export function opcoesTabela<L>() {
  return { globalFilterFn: buscaGlobal as FilterFn<L>, getColumnCanGlobalFilter: () => true, autoResetPageIndex: false, autoResetExpanded: false, enableMultiSort: false }
}

export function colunasTanstack<L>(cols: ColunaTabela<L>[]): ColumnDef<L, ValorTabela>[] {
  return cols.map(c => ({
    id: c.id,
    header: c.titulo,
    accessorFn: (l: L) => normal(c.valor(l)),
    // o grupo das linhas sem valor se chama "(vazio)", como no filtro (sem isso o TanStack escreve "undefined")
    getGroupingValue: (l: L) => rotulo(c.valor(l)),
    sortingFn: c.ordenarPor ? ordenarPorChave(c.ordenarPor) : (ordenar as SortingFn<L>),
    sortUndefined: "last",
    sortDescFirst: !!c.descPrimeiro,
    enableSorting: !c.semOrdem,
    filterFn: filtroValores as FilterFn<L>,
    enableColumnFilter: !!c.filtro,
    enableGrouping: !!c.agrupavel,
    meta: { coluna: c },
  }))
}

/** Valores distintos da coluna com a contagem, em pt-BR, "(vazio)" por último. */
export function valoresDoFiltro<L>(linhas: L[], col: ColunaTabela<L>): { valor: string; n: number }[] {
  const n = new Map<string, number>()
  for (const l of linhas) { const r = rotulo(col.valor(l)); n.set(r, (n.get(r) ?? 0) + 1) }
  return [...n.entries()].map(([valor, q]) => ({ valor, n: q }))
    .sort((a, b) => (a.valor === VAZIO_FILTRO ? 1 : b.valor === VAZIO_FILTRO ? -1 : a.valor.localeCompare(b.valor, "pt-BR", { numeric: true })))
}

/** Preferência guardada com coluna que não existe mais (renomeada ou tirada) é ignorada. */
export function limparPrefs<L>(p: PrefsTabela, cols: ColunaTabela<L>[]): PrefsTabela {
  const existe = new Set(cols.map(c => c.id))
  // o navegador guarda texto: qualquer coisa fora do formato (editada à mão, versão velha) vira o padrão
  const ordem = p?.ordem
  const ordemOk = !!ordem && typeof ordem === "object" && typeof ordem.col === "string" && existe.has(ordem.col)
  return {
    ordem: ordemOk ? { col: ordem.col, desc: !!ordem.desc } : null,
    escondidas: Array.isArray(p?.escondidas) ? p.escondidas.filter(id => typeof id === "string" && existe.has(id)) : [],
    agrupar: typeof p?.agrupar === "string" && existe.has(p.agrupar) ? p.agrupar : null,
  }
}

// identificadores juntos num texto só (para o useMemo comparar): separador que não aparece em chave nenhuma, porque
// chaves como "contrato|0" e "item|rev|i" existem e o "|" partia cada uma em duas (13/12/2026)
const SEP = "\u0001"
export const juntarIds = (ids: string[]) => ids.join(SEP)
export const separarIds = (txt: string) => (txt ? txt.split(SEP) : [])

/** Marcas só das linhas que ainda existem; devolve o mesmo objeto quando nada muda (não redesenha à toa). */
export function podarSelecao(sel: Record<string, boolean>, ids: string[]): Record<string, boolean> {
  const existe = new Set(ids)
  const fica = Object.entries(sel).filter(([id, m]) => m && existe.has(id))
  return fica.length === Object.keys(sel).length ? sel : Object.fromEntries(fica)
}

/** Colunas escondidas no formato do TanStack; a coluna agrupada sempre aparece (é nela que fica o nome do grupo). */
export function visibilidade(escondidas: string[], agrupar: string | null): Record<string, boolean> {
  return Object.fromEntries(escondidas.filter(c => c !== agrupar).map(c => [c, false]))
}

/** As linhas como estão na tela (filtro e ordem), sem as de grupo; com soSelecionadas, só as marcadas visíveis. */
export function linhasParaExportar<L>(table: Table<L>, soSelecionadas: boolean): L[] {
  // desce pelos grupos em vez de usar flatRows: agrupado e sem ordem, o TanStack repete cada linha no flatRows
  const out: L[] = []
  const descer = (rows: Row<L>[]) => { for (const r of rows) {
    if (r.getIsGrouped()) descer(r.subRows)
    else if (!soSelecionadas || r.getIsSelected()) out.push(r.original)
  } }
  descer(table.getSortedRowModel().rows)
  return out
}

/**
 * Marcas só das linhas que a pessoa vê agora (busca da tela, busca da tabela, filtro por coluna). A tabela grava
 * o resultado quando o conjunto visível muda: sem isso, quem estava marcado e sumiu na busca voltava marcado ao
 * limpar a busca e entrava em "Exportar selecionadas" e nas ações em lote sem a pessoa ver.
 */
export function selecaoDasVisiveis<L>(sel: Record<string, boolean>, visiveis: L[], chave: (l: L) => string): Record<string, boolean> {
  return podarSelecao(sel, visiveis.map(chave))
}

/** As linhas que ficam sempre no topo (favoritos) sobem, cada grupo na ordem em que já estava. */
export function noTopoPrimeiro<T>(lista: T[], noTopo?: (x: T) => boolean): T[] {
  if (!noTopo) return lista
  const topo = lista.filter(noTopo)
  return topo.length ? [...topo, ...lista.filter(x => !noTopo(x))] : lista
}
