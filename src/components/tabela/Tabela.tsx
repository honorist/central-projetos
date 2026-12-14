// Tabela padrão da Central (13/12/2026): a mesma tabela em todas as telas, com busca, ordem pelo título, filtro por
// coluna, escolher colunas, agrupar com total, Excel e seleção para agir em lote. A lógica fica em lib/tabela.ts.

import { Fragment, useEffect, useMemo, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react"
import {
  getCoreRowModel, getExpandedRowModel, getFilteredRowModel, getGroupedRowModel, getSortedRowModel, useReactTable,
  type ColumnFiltersState, type ExpandedState, type RowSelectionState, type Updater,
} from "@tanstack/react-table"
import { ChevronDown, ChevronRight } from "lucide-react"
import { useLembrado } from "@/lib/lembrar"
import { cn } from "@/lib/utils"
import { colunasTanstack, juntarIds, limparPrefs, linhasParaExportar, noTopoPrimeiro, opcoesTabela, podarSelecao, selecaoDasVisiveis, separarIds, visibilidade, type AcaoLote, type ColunaTabela, type PrefsTabela } from "@/lib/tabela"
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
  /** Coluna pela qual a tabela abre agrupada (até a pessoa escolher outra na barra). */
  agruparPadrao?: string
  /** Além de "Exportar selecionadas", que toda tabela tem. */
  acoes?: AcaoLote<L>[]
  /** Controles próprios da tela, à direita da barra. */
  extras?: ReactNode
  /** Texto quando não há linha nenhuma. */
  vazio?: string
  /** Recebe as linhas que a busca e os filtros deixam na tela (para os totais de cima da tela). */
  aoFiltrar?: (linhas: L[]) => void
  /** Clique na linha (fora de link, botão e caixa de marcar): abre o item. */
  aoClicar?: (l: L) => void
  /** Conteúdo que aparece numa linha inteira logo abaixo (a tela decide quando: devolva null para não mostrar). */
  detalhe?: (l: L) => ReactNode
  /** Linha de total no fim, com o total das colunas que têm total, sobre o que está na tela. */
  rodape?: boolean
  /** Botões "Marcar ..." que marcam, entre as linhas na tela, as que atendem a regra (ex.: com saldo a medir). */
  atalhosMarcar?: { rotulo: string; marca: (l: L) => boolean }[]
  /** Classe extra da linha (destaque de atraso, por exemplo). */
  classeLinha?: (l: L) => string | undefined
  /** Linhas que ficam sempre no topo, com qualquer ordem (favoritos); agrupada, vale a ordem de cada grupo. */
  noTopo?: (l: L) => boolean
}

/** Linhas desenhadas de cada vez: lista de milhares (RCs do Zeev) não trava a tela; "Mostrar mais" desenha o resto. */
const PAGINA = 200

const INTERATIVO = "a,button,input,select,textarea,label,[role=button],[role=menuitem]"

export function Tabela<L>({ id, nome, linhas, colunas: todasColunas, chave, ordemPadrao, agruparPadrao, acoes = [], extras, vazio = "Nada por aqui.", aoFiltrar, aoClicar, detalhe, rodape, classeLinha, atalhosMarcar, noTopo }: TabelaProps<L>) {
  // colunas só do Excel não entram na tela (nem em Colunas); a barra junta de volta ao exportar
  const colunas = useMemo(() => todasColunas.filter(c => !c.soExcel), [todasColunas])
  const padrao: PrefsTabela = { ordem: ordemPadrao ?? null, escondidas: colunas.filter(c => c.escondida).map(c => c.id), agrupar: agruparPadrao ?? null }
  const [guardadas, guardar] = useLembrado<PrefsTabela>(`tabela:${id}`, padrao)
  const prefs = limparPrefs({ ...padrao, ...guardadas }, colunas)
  const [busca, setBusca] = useState("")
  const [filtros, setFiltros] = useState<ColumnFiltersState>([])
  const [selecaoGuardada, setSelecao] = useState<RowSelectionState>({})
  // marcas de linhas que sumiram (coleta nova, troca de projetos para contratos) não valem mais
  const idsTxt = juntarIds(linhas.map(chave))
  const selecao = useMemo(() => podarSelecao(selecaoGuardada, separarIds(idsTxt)), [selecaoGuardada, idsTxt])
  const [abertos, setAbertos] = useState<ExpandedState>(true)
  const [limite, setLimite] = useState(PAGINA)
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
    onSortingChange: u => { const s = aplicar(u, sorting); guardar({ ...prefs, ordem: s[0] ? { col: s[0].id, desc: s[0].desc } : null }); setLimite(PAGINA) },
    onColumnVisibilityChange: u => {
      const v = aplicar(u, columnVisibility)
      guardar({ ...prefs, escondidas: colunas.filter(c => (v[c.id] ?? !prefs.escondidas.includes(c.id)) === false).map(c => c.id) })
    },
    onGroupingChange: u => { const g = aplicar(u, grouping); guardar({ ...prefs, agrupar: g[0] ?? null }); setAbertos(true); setLimite(PAGINA) },
    onGlobalFilterChange: u => { setBusca(aplicar(u, busca)); setLimite(PAGINA) },
    onColumnFiltersChange: u => { setFiltros(aplicar(u, filtros)); setLimite(PAGINA) },
    onRowSelectionChange: u => setSelecao(aplicar(u, selecao)),
    onExpandedChange: u => setAbertos(aplicar(u, abertos)),
    // sem ordem padrão, a lista chega na ordem da tela (mais crítico primeiro, cronograma): o terceiro clique volta a ela
    enableSortingRemoval: !ordemPadrao,
    autoResetExpanded: false,
    getCoreRowModel: getCoreRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getGroupedRowModel: getGroupedRowModel(),
    getExpandedRowModel: getExpandedRowModel(),
  })

  const visiveis = linhasParaExportar(table, false)
  const chaveVisiveis = visiveis.map(chave).join("|")
  // busca (da tela ou da tabela) ou filtro mudou: as marcas ficam só nas linhas que aparecem, senão a linha
  // marcada que sumiu na busca voltava marcada ao limpar (ajuste no próprio desenho, sem efeito)
  const [visiveisAntes, setVisiveisAntes] = useState(chaveVisiveis)
  if (visiveisAntes !== chaveVisiveis) {
    setVisiveisAntes(chaveVisiveis)
    setSelecao(s => selecaoDasVisiveis(s, visiveis, chave))
  }
  // avisa a tela quando o conjunto visível muda ou quando chegam dados novos (coleta, câmbio): a lista nova a
  // cada render não pode disparar de novo, por isso a chave e a lista de entrada, e não a lista calculada
  useEffect(() => { aoFiltrar?.(visiveis) }, [chaveVisiveis, linhas]) // eslint-disable-line react-hooks/exhaustive-deps

  // sem linhas, os controles da tela (situação, "só com pendência") continuam à mão: sem eles não dá para voltar atrás
  if (!linhas.length) return (
    <div className="space-y-2">
      {extras && <div className="flex flex-wrap items-center justify-end gap-2 text-xs">{extras}</div>}
      <Vazio>{vazio}</Vazio>
    </div>
  )
  const limpar = () => { setBusca(""); setFiltros([]) }
  const todas = agruparCol ? table.getRowModel().rows : noTopoPrimeiro(table.getRowModel().rows, noTopo && (r => noTopo(r.original)))
  // agrupada, desenha tudo: cortar em 200 partiria um grupo ao meio
  const rows = agruparCol ? todas : todas.slice(0, limite)
  const cols = table.getVisibleLeafColumns()
  const atalhos = atalhosMarcar?.map(a => {
    const alvo = visiveis.filter(a.marca)
    return alvo.length > 0 && (
      <button key={a.rotulo} type="button" className="rounded px-2 py-0.5 text-xs font-semibold text-primary hover:bg-accent"
        title="Marca, entre as linhas na tela, as que atendem" onClick={() => setSelecao(Object.fromEntries(alvo.map(l => [chave(l), true])))}>
        {a.rotulo} ({alvo.length})
      </button>
    )
  })
  const extrasComAtalhos = atalhos?.some(Boolean) ? <>{atalhos}{extras}</> : extras
  const clicar = aoClicar && ((e: MouseEvent, l: L) => { if (!(e.target as HTMLElement).closest(INTERATIVO)) aoClicar(l) })

  return (
    <div className="space-y-2">
      <BarraTabela table={table} colunas={colunas} soExcel={todasColunas.filter(c => c.soExcel)} linhas={linhas} nome={nome} acoes={acoes} extras={extrasComAtalhos} agrupar={prefs.agrupar} limpar={limpar} />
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
                  if (!col.getCanSort()) return <th key={col.id} className={cn("select-none py-1", c.direita && "text-right")}>{c.titulo}</th>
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
                    <tr className={cn("border-t align-top", clicar && "cursor-pointer hover:bg-accent/30 focus:bg-muted/60 focus:outline-none", classeLinha?.(row.original), row.getIsSelected() && "bg-accent/50")}
                      onClick={clicar ? e => clicar(e, row.original) : undefined}
                      // J e K (atalho da Central) param na linha que abre algo, e Enter abre, como nas tabelas de antes
                      {...(aoClicar ? { "data-linha": true, tabIndex: 0, onKeyDown: (e: KeyboardEvent<HTMLTableRowElement>) => {
                        if (e.target !== e.currentTarget) return
                        if (e.key === "Enter") aoClicar(row.original)
                        // setas andam entre as linhas da mesma tabela (o painel Hoje fazia assim)
                        const vizinha = e.key === "ArrowDown" ? e.currentTarget.nextElementSibling : e.key === "ArrowUp" ? e.currentTarget.previousElementSibling : null
                        let alvo = vizinha
                        while (alvo && !alvo.hasAttribute("data-linha")) alvo = e.key === "ArrowDown" ? alvo.nextElementSibling : alvo.previousElementSibling
                        if (alvo instanceof HTMLElement) { e.preventDefault(); alvo.focus() }
                      } } : {})}>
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
                    {(() => { const d = detalhe?.(row.original); return d ? <tr><td /><td colSpan={cols.length} className="pb-2">{d}</td></tr> : null })()}
                  </Fragment>
                )
              })}
            </tbody>
            {rodape && (
              <tfoot>
                <tr className="border-t-2 font-semibold">
                  <td className="py-1" />
                  {cols.map((col, i) => {
                    const c = porId.get(col.id)!
                    return <td key={col.id} className={cn("py-1", c.direita && "text-right tabular-nums whitespace-nowrap")}>{c.total ? c.total(visiveis) : i === 0 ? "Total" : null}</td>
                  })}
                </tr>
              </tfoot>
            )}
          </table>
          {!agruparCol && todas.length > limite && (
            <div className="border-t p-2 text-center">
              <button type="button" className="rounded px-2 py-1 text-xs font-semibold text-primary hover:bg-accent" onClick={() => setLimite(l => l + PAGINA)}>
                Mostrar mais {Math.min(PAGINA, todas.length - limite)} (de {todas.length - limite} a mais)
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
