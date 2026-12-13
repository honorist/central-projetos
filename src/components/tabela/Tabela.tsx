// Tabela padrão da Central (13/12/2026): a mesma tabela em todas as telas, com busca, ordem pelo título, filtro por
// coluna, escolher colunas, agrupar com total, Excel e seleção para agir em lote. A lógica fica em lib/tabela.ts.

import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react"
import {
  getCoreRowModel, getExpandedRowModel, getFilteredRowModel, getGroupedRowModel, getSortedRowModel, useReactTable,
  type ColumnFiltersState, type ExpandedState, type RowSelectionState, type Updater,
} from "@tanstack/react-table"
import { ChevronDown, ChevronRight } from "lucide-react"
import { useLembrado } from "@/lib/lembrar"
import { cn } from "@/lib/utils"
import { colunasTanstack, limparPrefs, linhasParaExportar, opcoesTabela, visibilidade, type AcaoLote, type ColunaTabela, type PrefsTabela } from "@/lib/tabela"
import { Vazio } from "../comum"
import { BarraTabela } from "./BarraTabela"

const aplicar = <T,>(u: Updater<T>, atual: T): T => (typeof u === "function" ? (u as (v: T) => T)(atual) : u)

export interface TabelaProps<L> {
  /** Chave das preferências lembradas no navegador. */
  id: string
  /** Nome do arquivo do Excel. */
  nome: string
  linhas: L[]
  colunas: ColunaTabela<L>[]
  chave: (l: L) => string
  ordemPadrao?: { col: string; desc: boolean }
  /** Além de "Exportar selecionadas", que toda tabela tem. */
  acoes?: AcaoLote<L>[]
  /** Controles próprios da tela, à direita da barra. */
  extras?: ReactNode
  /** Texto quando não há linha nenhuma. */
  vazio?: string
  /** Recebe as linhas que a busca e os filtros deixam na tela (para os totais de cima da tela). */
  aoFiltrar?: (linhas: L[]) => void
}

export function Tabela<L>({ id, nome, linhas, colunas, chave, ordemPadrao, acoes = [], extras, vazio = "Nada por aqui.", aoFiltrar }: TabelaProps<L>) {
  const padrao: PrefsTabela = { ordem: ordemPadrao ?? null, escondidas: colunas.filter(c => c.escondida).map(c => c.id), agrupar: null }
  const [guardadas, guardar] = useLembrado<PrefsTabela>(`tabela:${id}`, padrao)
  const prefs = limparPrefs({ ...padrao, ...guardadas }, colunas)
  const [busca, setBusca] = useState("")
  const [filtros, setFiltros] = useState<ColumnFiltersState>([])
  const [selecao, setSelecao] = useState<RowSelectionState>({})
  const [abertos, setAbertos] = useState<ExpandedState>(true)
  const porId = useMemo(() => new Map(colunas.map(c => [c.id, c])), [colunas])
  const columns = useMemo(() => colunasTanstack(colunas), [colunas])

  // o mesmo objeto enquanto a preferência não muda: lista nova a cada render faz o TanStack refazer tudo
  const ordemCol = prefs.ordem?.col, ordemDesc = prefs.ordem?.desc, escondidasTxt = prefs.escondidas.join("|"), agruparCol = prefs.agrupar
  const sorting = useMemo(() => (ordemCol ? [{ id: ordemCol, desc: !!ordemDesc }] : []), [ordemCol, ordemDesc])
  const columnVisibility = useMemo(() => visibilidade(escondidasTxt ? escondidasTxt.split("|") : [], agruparCol), [escondidasTxt, agruparCol])
  const grouping = useMemo(() => (agruparCol ? [agruparCol] : []), [agruparCol])

  const table = useReactTable({
    data: linhas,
    columns,
    getRowId: chave,
    ...opcoesTabela<L>(),
    state: { sorting, columnVisibility, grouping, globalFilter: busca, columnFilters: filtros, rowSelection: selecao, expanded: abertos },
    onSortingChange: u => { const s = aplicar(u, sorting); guardar({ ...prefs, ordem: s[0] ? { col: s[0].id, desc: s[0].desc } : null }) },
    onColumnVisibilityChange: u => {
      const v = aplicar(u, columnVisibility)
      guardar({ ...prefs, escondidas: colunas.filter(c => (v[c.id] ?? !prefs.escondidas.includes(c.id)) === false).map(c => c.id) })
    },
    onGroupingChange: u => { const g = aplicar(u, grouping); guardar({ ...prefs, agrupar: g[0] ?? null }); setAbertos(true) },
    onGlobalFilterChange: u => setBusca(aplicar(u, busca)),
    onColumnFiltersChange: u => setFiltros(aplicar(u, filtros)),
    onRowSelectionChange: u => setSelecao(aplicar(u, selecao)),
    onExpandedChange: u => setAbertos(aplicar(u, abertos)),
    enableSortingRemoval: false,
    autoResetExpanded: false,
    getCoreRowModel: getCoreRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getGroupedRowModel: getGroupedRowModel(),
    getExpandedRowModel: getExpandedRowModel(),
  })

  const visiveis = linhasParaExportar(table, false)
  const chaveVisiveis = visiveis.map(chave).join("|")
  // avisa a tela quando o conjunto visível muda ou quando chegam dados novos (coleta, câmbio): a lista nova a
  // cada render não pode disparar de novo, por isso a chave e a lista de entrada, e não a lista calculada
  useEffect(() => { aoFiltrar?.(visiveis) }, [chaveVisiveis, linhas]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!linhas.length) return <Vazio>{vazio}</Vazio>
  const limpar = () => { setBusca(""); setFiltros([]) }
  const rows = table.getRowModel().rows
  const cols = table.getVisibleLeafColumns()

  return (
    <div className="space-y-2">
      <BarraTabela table={table} colunas={colunas} linhas={linhas} nome={nome} acoes={acoes} extras={extras} agrupar={prefs.agrupar} limpar={limpar} />
      {!rows.length ? (
        <Vazio acao={{ rotulo: "Limpar filtros", onClick: limpar }}>Nenhuma linha com esses filtros.</Vazio>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs uppercase text-muted-foreground">
              <tr>
                <th className="w-6 py-1">
                  <input type="checkbox" aria-label="Marcar todas" className="size-3.5 accent-[var(--marca-verde-escuro)]"
                    checked={table.getIsAllRowsSelected()} ref={el => { if (el) el.indeterminate = table.getIsSomeRowsSelected() }}
                    onChange={table.getToggleAllRowsSelectedHandler()} />
                </th>
                {cols.map(col => {
                  const c = porId.get(col.id)!
                  const ordem = col.getIsSorted()
                  return (
                    <th key={col.id} className={cn("cursor-pointer select-none py-1 hover:text-foreground", c.direita && "text-right")}
                      aria-sort={ordem ? (ordem === "desc" ? "descending" : "ascending") : "none"} tabIndex={0} title="Ordenar por esta coluna"
                      onClick={col.getToggleSortingHandler()}
                      onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); col.toggleSorting() } }}>
                      {c.titulo}{ordem && <span className="ml-0.5" aria-hidden>{ordem === "desc" ? "▼" : "▲"}</span>}
                    </th>
                  )
                })}
              </tr>
            </thead>
            <tbody className="cp-cascata">
              {rows.map(row => {
                if (row.getIsGrouped()) {
                  const folhas = row.getLeafRows().filter(r => !r.getIsGrouped()).map(r => r.original)
                  return (
                    <tr key={row.id} className="border-t bg-muted/40 font-semibold">
                      <td className="py-1" />
                      {cols.map(col => {
                        const c = porId.get(col.id)!
                        if (col.id === row.groupingColumnId) return (
                          <td key={col.id} className="py-1 text-xs">
                            <button type="button" onClick={row.getToggleExpandedHandler()} aria-expanded={row.getIsExpanded()}
                              className="inline-flex items-center gap-1 rounded hover:text-primary">
                              {row.getIsExpanded() ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
                              {String(row.groupingValue)} <span className="font-normal text-muted-foreground">({folhas.length})</span>
                            </button>
                          </td>
                        )
                        return <td key={col.id} className={cn("py-1", c.direita && "text-right tabular-nums whitespace-nowrap")}>{c.total?.(folhas)}</td>
                      })}
                    </tr>
                  )
                }
                return (
                  <Fragment key={row.id}>
                    <tr className={cn("border-t align-top", row.getIsSelected() && "bg-accent/50")}>
                      <td className="py-1">
                        <input type="checkbox" aria-label="Marcar esta linha" className="size-3.5 accent-[var(--marca-verde-escuro)]"
                          checked={row.getIsSelected()} onChange={row.getToggleSelectedHandler()} />
                      </td>
                      {cols.map(col => {
                        const c = porId.get(col.id)!
                        const v = c.valor(row.original)
                        return (
                          <td key={col.id} className={cn("py-1", c.direita && "text-right tabular-nums whitespace-nowrap", c.classe)}>
                            {c.celula ? c.celula(row.original) : (v === null || v === undefined || v === "" ? "-" : v)}
                          </td>
                        )
                      })}
                    </tr>
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
