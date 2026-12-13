// Barra da tabela padrão: busca, filtros por coluna, colunas, agrupar, Excel e, com linhas marcadas, as ações em lote.

import { useState, type ReactNode } from "react"
import type { Table } from "@tanstack/react-table"
import { Columns3, FileDown, Filter, Layers, Search, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuRadioGroup, DropdownMenuRadioItem,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { baixarXlsx } from "@/lib/exportarXlsx"
import type { ColunaExport } from "@/lib/exportar"
import { linhasParaExportar, valoresDoFiltro, type AcaoLote, type ColunaTabela } from "@/lib/tabela"

const BOTAO = "h-7 gap-1 text-xs"

export function BarraTabela<L>({ table, colunas, soExcel, linhas, nome, acoes, extras, agrupar, limpar }: {
  table: Table<L>
  colunas: ColunaTabela<L>[]
  soExcel: ColunaTabela<L>[]
  linhas: L[]
  nome: string
  acoes: AcaoLote<L>[]
  extras?: ReactNode
  agrupar: string | null
  limpar: () => void
}) {
  const [montando, setMontando] = useState(false)
  const visiveis = new Set(table.getVisibleLeafColumns().map(c => c.id))
  const exportaveis: ColunaExport<L>[] = [...colunas.filter(c => visiveis.has(c.id) && !c.semExcel), ...soExcel]
    .map(c => ({ titulo: c.titulo, valor: c.exportar ?? c.valor }))
  const excel = async (lista: L[], sufixo = "") => {
    setMontando(true)
    try { await baixarXlsx(nome + sufixo, exportaveis, lista) } finally { setMontando(false) }
  }
  const marcadas = linhasParaExportar(table, true)
  const filtros = table.getState().columnFilters
  const busca = String(table.getState().globalFilter ?? "")

  const barraLote = marcadas.length > 0 && (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-accent/40 px-2 py-1 text-xs">
      <span className="font-semibold">{marcadas.length} selecionada(s)</span>
      <Button size="sm" variant="outline" className={BOTAO} disabled={montando} onClick={() => excel(marcadas, " selecionadas")}>
        <FileDown className="size-3.5" />Exportar selecionadas
      </Button>
      {acoes.map(a => (
        <Button key={a.rotulo} size="sm" variant="outline" className={BOTAO} onClick={() => a.executar(marcadas)}>{a.rotulo}</Button>
      ))}
      <Button size="sm" variant="ghost" className={BOTAO} onClick={() => table.resetRowSelection()}><X className="size-3.5" />Desmarcar</Button>
    </div>
  )

  return (
    <div className="space-y-1.5">
      {barraLote}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <label className="relative">
          <Search className="pointer-events-none absolute left-2 top-1.5 size-3.5 text-muted-foreground" aria-hidden />
          <Input value={busca} onChange={e => table.setGlobalFilter(e.target.value)} placeholder="Buscar" aria-label="Buscar na tabela"
            className="h-7 w-44 pl-7 text-xs md:text-xs" />
        </label>
        {colunas.filter(c => c.filtro).map(c => {
          const col = table.getColumn(c.id)!
          const escolhidos = (col.getFilterValue() as string[] | undefined) ?? []
          const trocar = (v: string, marcar: boolean) => {
            const novo = marcar ? [...escolhidos, v] : escolhidos.filter(x => x !== v)
            col.setFilterValue(novo.length ? novo : undefined)
          }
          return (
            <DropdownMenu key={c.id} modal={false}>
              <DropdownMenuTrigger asChild>
                <Button size="sm" variant={escolhidos.length ? "secondary" : "outline"} className={BOTAO}>
                  <Filter className="size-3.5" />{c.titulo}{escolhidos.length > 0 && ` (${escolhidos.length})`}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="max-h-80 min-w-52 overflow-y-auto">
                {valoresDoFiltro(linhas, c).map(({ valor, n }) => (
                  <DropdownMenuCheckboxItem key={valor} checked={escolhidos.includes(valor)} onSelect={e => e.preventDefault()}
                    onCheckedChange={m => trocar(valor, !!m)}>
                    <span className="truncate">{valor}</span><span className="ml-auto pl-3 text-muted-foreground">{n}</span>
                  </DropdownMenuCheckboxItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )
        })}
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <Button size="sm" variant="outline" className={BOTAO}><Columns3 className="size-3.5" />Colunas</Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="min-w-48">
            {table.getAllLeafColumns().map(col => (
              <DropdownMenuCheckboxItem key={col.id} checked={col.getIsVisible()} onSelect={e => e.preventDefault()}
                onCheckedChange={m => col.toggleVisibility(!!m)}>
                {colunas.find(c => c.id === col.id)?.titulo}
              </DropdownMenuCheckboxItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => table.setColumnVisibility(Object.fromEntries(colunas.map(c => [c.id, true])))}>Mostrar todas</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        {colunas.some(c => c.agrupavel) && (
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <Button size="sm" variant={agrupar ? "secondary" : "outline"} className={BOTAO}>
                <Layers className="size-3.5" />{agrupar ? `Agrupado: ${colunas.find(c => c.id === agrupar)?.titulo}` : "Agrupar"}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="min-w-48">
              <DropdownMenuRadioGroup value={agrupar ?? ""} onValueChange={v => table.setGrouping(v ? [v] : [])}>
                <DropdownMenuRadioItem value="">Sem agrupar</DropdownMenuRadioItem>
                {colunas.filter(c => c.agrupavel).map(c => <DropdownMenuRadioItem key={c.id} value={c.id}>{c.titulo}</DropdownMenuRadioItem>)}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        <Button size="sm" variant="outline" className={BOTAO} disabled={montando || !linhas.length}
          title="Baixar em Excel o que está na tela (com a busca e os filtros)" onClick={() => excel(linhasParaExportar(table, false))}>
          <FileDown className="size-3.5" />{montando ? "Montando..." : "Excel"}
        </Button>
        {extras && <span className="ml-auto flex items-center gap-2">{extras}</span>}
      </div>
      {(filtros.length > 0 || busca) && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          {filtros.flatMap(f => ((f.value as string[]) ?? []).map(v => (
            <button key={`${f.id}:${v}`} type="button" className="inline-flex items-center gap-1 rounded-full border bg-card px-2 py-0.5 hover:bg-accent"
              onClick={() => { const resto = (f.value as string[]).filter(x => x !== v); table.getColumn(f.id)?.setFilterValue(resto.length ? resto : undefined) }}
              title="Tirar este filtro">
              {colunas.find(c => c.id === f.id)?.titulo}: {v}<X className="size-3" />
            </button>
          )))}
          <button type="button" onClick={limpar} className="rounded-full px-2 py-0.5 font-semibold text-primary hover:bg-accent">Limpar filtros</button>
        </div>
      )}
    </div>
  )
}
