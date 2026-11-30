// Layout tipo Notion: página dividida em duas colunas com divisor arrastável e,
// na coluna da esquerda, painéis empilhados que dá para reordenar (arrastar pela
// alça) e recolher. Largura, ordem e recolhidos ficam no navegador.

import { useRef, useState, type ReactNode } from "react"
import { ArrowDown, ArrowLeftRight, ArrowUp, ChevronDown, ChevronRight, GripVertical, MoreHorizontal, RotateCcw } from "lucide-react"
import { cn } from "@/lib/utils"
import { mover, normalizar, posicaoNoPainel } from "@/lib/layoutPaineis"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"

function lerJson<T>(chave: string, padrao: T): T {
  try { return { ...padrao, ...JSON.parse(localStorage.getItem(chave) ?? "{}") } } catch { return padrao }
}

/** Duas colunas; a direita fica fixa na tela e o divisor muda a largura dela. */
export function DuasColunas({ chave, esquerda, direita, padrao = 400, min = 300, max = 720 }: {
  chave: string; esquerda: ReactNode; direita: ReactNode; padrao?: number; min?: number; max?: number
}) {
  const [largura, setLargura] = useState(() => Number(localStorage.getItem(chave)) || padrao)
  const [arrastando, setArrastando] = useState(false)

  function iniciar(e: React.PointerEvent<HTMLDivElement>) {
    e.preventDefault()
    const x0 = e.clientX
    const l0 = largura
    let atual = l0
    setArrastando(true)
    const mover = (ev: PointerEvent) => {
      atual = Math.min(max, Math.max(min, l0 + (x0 - ev.clientX)))
      setLargura(atual)
    }
    const soltar = () => {
      window.removeEventListener("pointermove", mover)
      window.removeEventListener("pointerup", soltar)
      localStorage.setItem(chave, String(atual))
      setArrastando(false)
    }
    window.addEventListener("pointermove", mover)
    window.addEventListener("pointerup", soltar)
  }

  return (
    <div className={cn("flex flex-col gap-4 lg:flex-row lg:gap-0", arrastando && "cursor-col-resize select-none")}>
      <div className="min-w-0 flex-1">{esquerda}</div>
      <div role="separator" aria-orientation="vertical" aria-label="Largura do painel da direita (setas ajustam, Home volta ao padrão)" tabIndex={0}
        title="Arraste para mudar a largura (duplo clique volta ao padrão; com foco, setas ajustam)"
        onPointerDown={iniciar} onDoubleClick={() => { setLargura(padrao); localStorage.setItem(chave, String(padrao)) }}
        onKeyDown={e => {
          const passo = e.key === "ArrowLeft" ? 24 : e.key === "ArrowRight" ? -24 : e.key === "Home" ? null : undefined
          if (passo === undefined) return
          e.preventDefault()
          const nova = passo === null ? padrao : Math.max(240, Math.min(window.innerWidth * 0.7, largura + passo))
          setLargura(nova)
          localStorage.setItem(chave, String(nova))
        }}
        className="group hidden w-5 shrink-0 cursor-col-resize justify-center outline-none focus-visible:ring-2 focus-visible:ring-primary lg:flex">
        <span className={cn("h-full w-px bg-border transition-colors group-hover:w-0.5 group-hover:bg-primary", arrastando && "w-0.5 bg-primary")} />
      </div>
      <aside className="shrink-0 lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:w-[var(--larg)] lg:self-start lg:overflow-y-auto"
        style={{ "--larg": `${largura}px` } as React.CSSProperties}>
        {direita}
      </aside>
    </div>
  )
}

export interface Painel {
  id: string
  titulo: string
  acao?: ReactNode
  conteudo: ReactNode
}

/**
 * Painéis em colunas (refeito em 06/11/2026: o arrastar antigo era ruim). Arrasta pela barra do título
 * (o painel inteiro vai junto como fantasma), um espaço tracejado mostra onde ele vai cair, solta em
 * qualquer ponto, inclusive no fim e na outra coluna. O menu ⋯ faz o mesmo sem arrastar. A seta recolhe.
 */
export function PaineisEmColunas({ chave, paineis, colunas }: { chave: string; paineis: Painel[]; colunas: string[][] }) {
  const porId = new Map(paineis.map(p => [p.id, p]))
  const padrao = colunas.map(c => c.filter(id => porId.has(id)))
  const [salvo, setSalvo] = useState<{ colunas?: unknown; fechados: string[] }>(() => {
    const s = lerJson<{ colunas?: unknown; ordem?: string[]; fechados?: string[] }>(chave, {})
    // formato antigo (uma coluna só): { ordem }
    return { colunas: s.colunas ?? (s.ordem ? [s.ordem] : undefined), fechados: s.fechados ?? [] }
  })
  const layout = normalizar(salvo.colunas, padrao)
  const [arrastado, setArrastado] = useState<string | null>(null)
  const [alvo, setAlvo] = useState<{ col: number; pos: number } | null>(null)
  const refs = useRef(new Map<string, HTMLElement>())

  const gravar = (s: { colunas?: unknown; fechados: string[] }) => { setSalvo(s); localStorage.setItem(chave, JSON.stringify(s)) }
  const levar = (id: string, col: number, pos: number) => gravar({ ...salvo, colunas: mover(layout, id, col, pos) })
  const alternar = (id: string) => gravar({ ...salvo, fechados: salvo.fechados.includes(id) ? salvo.fechados.filter(x => x !== id) : [...salvo.fechados, id] })
  const fim = () => { setArrastado(null); setAlvo(null) }
  const marcar = (col: number, pos: number) => setAlvo(a => (a?.col === col && a.pos === pos ? a : { col, pos }))

  // soltar no próprio lugar não muda nada: aí não mostra o espaço
  const semEfeito = (col: number, pos: number) => {
    if (!arrastado) return true
    const de = layout[col].indexOf(arrastado)
    return de >= 0 && (pos === de || pos === de + 1)
  }
  const Espaco = () => (
    <div className="flex h-16 items-center justify-center rounded-xl border-2 border-dashed border-primary/60 bg-primary/5 text-xs font-semibold text-primary">
      Soltar aqui
    </div>
  )

  const coluna = (ids: string[], col: number) => (
    <div key={col} className="flex min-w-0 flex-col gap-4"
      onDragOver={e => { if (arrastado) e.preventDefault() }}
      onDrop={e => { e.preventDefault(); if (arrastado && alvo) levar(arrastado, alvo.col, alvo.pos); fim() }}>
      {ids.map((id, i) => {
        const p = porId.get(id)!
        const fechado = salvo.fechados.includes(id)
        const mostrar = alvo?.col === col && alvo.pos === i && !semEfeito(col, i)
        return (
          <div key={id} className="contents">
            {mostrar && <Espaco />}
            <section ref={el => { if (el) refs.current.set(id, el) }}
              onDragOver={e => {
                if (!arrastado) return
                e.preventDefault()
                const r = e.currentTarget.getBoundingClientRect()
                marcar(col, posicaoNoPainel(i, e.clientY, r.top, r.height))
              }}
              className={cn("group/painel rounded-xl border bg-card p-4 transition-opacity", arrastado === id && "opacity-40")}>
              <div draggable
                onDragStart={e => {
                  setArrastado(id)
                  e.dataTransfer.effectAllowed = "move"
                  e.dataTransfer.setData("text/plain", id)
                  const el = refs.current.get(id)
                  if (el) e.dataTransfer.setDragImage(el, 24, 20)
                }}
                onDragEnd={fim}
                title="Arraste pela barra do título para mudar o painel de lugar"
                className={cn("-mx-1 flex cursor-grab items-center gap-1.5 rounded-md px-1 active:cursor-grabbing", !fechado && "mb-3")}>
                <GripVertical className="size-4 shrink-0 text-muted-foreground/60 group-hover/painel:text-muted-foreground" />
                <button type="button" onClick={() => alternar(id)} aria-expanded={!fechado} className="flex min-w-0 items-center gap-1 rounded hover:text-primary" title={fechado ? "Abrir" : "Recolher"}>
                  {fechado ? <ChevronRight className="size-4 shrink-0" /> : <ChevronDown className="size-4 shrink-0" />}
                  <h2 className="titulo-secao truncate text-xs">{p.titulo}</h2>
                </button>
                <div className="ml-auto flex items-center gap-1">
                  {!fechado && p.acao}
                  <DropdownMenu modal={false}>
                    <DropdownMenuTrigger className="rounded p-1 text-muted-foreground/60 outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring group-hover/painel:text-muted-foreground" title="Mover este painel" aria-label={`Mover o painel ${p.titulo}`}>
                      <MoreHorizontal className="size-4" />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="min-w-52">
                      <DropdownMenuItem disabled={i === 0} onSelect={() => levar(id, col, i - 1)}><ArrowUp className="size-4" />Subir</DropdownMenuItem>
                      <DropdownMenuItem disabled={i === ids.length - 1} onSelect={() => levar(id, col, i + 2)}><ArrowDown className="size-4" />Descer</DropdownMenuItem>
                      {layout.length > 1 && layout.map((_, c) => c !== col && (
                        <DropdownMenuItem key={c} onSelect={() => levar(id, c, 0)}><ArrowLeftRight className="size-4" />Levar para a coluna {c === 0 ? "da esquerda" : c === layout.length - 1 ? "da direita" : c + 1}</DropdownMenuItem>
                      ))}
                      <DropdownMenuItem onSelect={() => alternar(id)}>{fechado ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}{fechado ? "Abrir" : "Recolher"}</DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem onSelect={() => gravar({ colunas: undefined, fechados: [] })}><RotateCcw className="size-4" />Voltar à arrumação padrão</DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              </div>
              {!fechado && p.conteudo}
            </section>
          </div>
        )
      })}
      {alvo?.col === col && alvo.pos === ids.length && !semEfeito(col, ids.length) && <Espaco />}
      {/* fim da coluna: soltar aqui leva o painel para o fim (e é o alvo de uma coluna vazia) */}
      <div className={cn("min-h-10 flex-1 rounded-xl", arrastado && "border-2 border-dashed border-transparent")}
        onDragOver={e => { if (arrastado) { e.preventDefault(); marcar(col, ids.length) } }} />
    </div>
  )

  if (layout.length === 1) return <div className="flex flex-col">{coluna(layout[0], 0)}</div>
  return (
    <div className={cn("grid items-stretch gap-4", layout.length === 2 ? "2xl:grid-cols-2" : "2xl:grid-cols-3")}>
      {layout.map((ids, c) => coluna(ids, c))}
    </div>
  )
}

/** Painéis numa coluna só (aba Documentos): o mesmo de cima. */
export function PaineisEmpilhados({ chave, paineis }: { chave: string; paineis: Painel[] }) {
  return <PaineisEmColunas chave={chave} paineis={paineis} colunas={[paineis.map(p => p.id)]} />
}
