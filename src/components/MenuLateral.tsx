// Menu lateral (R3 da reformulação, 14/12/2026): os 5 destinos à esquerda, no lugar das abas do topo.
// No desktop fica fixo ao lado da tela e recolhe para só os ícones (lembrado neste PC); no celular a mesma
// lista abre na gaveta do botão ☰ (MenuCelular). Cores e formas são as das abas de antes: item aberto em
// bg-primary, o resto em texto apagado com fundo de destaque ao passar o mouse.
// v0.26.0: o menu cabe na janela (grupos que abrem e fecham pelo título, lembrados neste PC, e sombra no pé
// quando há mais embaixo), Fixados e Recentes no topo, número de pendências em cada item (a conta do quadro
// Pendências do Hoje), marcador verde que desliza até o item aberto e, recolhido, a lista inteira por cima
// da tela ao passar o mouse. Animações só as de index.css; com "menos movimento" nada anima.

import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type FocusEvent, type MouseEvent } from "react"
import type { LucideIcon } from "lucide-react"
import { ChartColumn, CheckSquare, ChevronDown, ClipboardList, FileText, FolderKanban, HardHat, History, IdCard, Lightbulb, Network, PanelLeftClose, PanelLeftOpen, PlugZap, Presentation, ShieldAlert, Star, Sunrise, TreePine, UsersRound, Wallet, Workflow, Wrench } from "lucide-react"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { ATALHO_TELA } from "@/lib/acesso"
import { destinoDoItem, gruposIniciais, mostraTitulo, type DestinoMenu, type ItemMenu } from "@/lib/menuLateral"
import { ir } from "@/lib/rota"
import { cn } from "@/lib/utils"
import { Contador } from "./comum"

const ICONE: Record<string, LucideIcon> = {
  hoje: Sunrise, tarefas: CheckSquare, projetos: FolderKanban, estudos: Lightbulb, "estudo-destaque": TreePine, "projetos/report": ChartColumn,
  financeiro: Wallet, zeev: Workflow, documentos: FileText, status: Presentation, terceiros: HardHat, demandas: Wrench,
  alocados: ClipboardList, "projetos/pessoas": UsersRound, "projetos/apps": ShieldAlert, orientacoes: IdCard, reunioes: Network, integracoes: PlugZap,
}
/** Os projetos de Fixados e Recentes levam o ícone do grupo. */
const ICONE_GRUPO: Record<string, LucideIcon> = { Fixados: Star, Recentes: History }
const ATALHO_DE: Record<string, string> = Object.fromEntries(Object.entries(ATALHO_TELA).map(([letra, id]) => [id, `g ${letra}`]))
/** a curva do cp-sobe (index.css): o marcador desliza no mesmo passo da cascata */
const CURVA = "cubic-bezier(0.22, 0.61, 0.36, 1)"
const pendencias = (n: number) => `${n.toLocaleString("pt-BR")} pendência${n === 1 ? "" : "s"}`

/** Abre o item: navega, ou abre o outro app na janela dele. */
function abrirItem(i: ItemMenu) {
  if (i.janela) window.open(i.janela.url, i.janela.nome)
  else ir(i.rota)
}

/** "Menos movimento" do Windows/navegador: nada anima (o número aparece direto, o marcador pula). */
const MENOS = "(prefers-reduced-motion: reduce)"
const midia = () => (typeof window !== "undefined" ? window.matchMedia?.(MENOS) : undefined)
const assinarMovimento = (f: () => void) => { const m = midia(); m?.addEventListener("change", f); return () => m?.removeEventListener("change", f) }
const useMenosMovimento = () => useSyncExternalStore(assinarMovimento, () => !!midia()?.matches, () => false)

/** Número de pendências do item: conta até o valor e, quando sobe depois de uma coleta, pulsa duas vezes. */
function SeloMenu({ n, rotulo }: { n: number; rotulo: string }) {
  const menos = useMenosMovimento()
  const [antes, setAntes] = useState(n)
  const [pulsando, setPulsando] = useState(false)
  if (n !== antes) { setAntes(n); if (n > antes) setPulsando(true) }
  return (
    <span title={`${pendencias(n)} em ${rotulo}`} onAnimationEnd={() => setPulsando(false)}
      style={pulsando ? { animationIterationCount: 2 } : undefined}
      className={cn("ml-auto shrink-0 rounded-full bg-[var(--selo-aviso-fundo)] px-1.5 py-px text-2xs font-bold text-[var(--selo-aviso-texto-forte)] tabular-nums", pulsando && "cp-pulso")}>
      {menos ? n.toLocaleString("pt-BR") : <Contador valor={n} />}
    </span>
  )
}

const CHAVE_GRUPOS = "central-menu-grupos"
const lerGrupos = (): Record<string, boolean> => {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(CHAVE_GRUPOS) ?? "{}")
    return v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter(([, x]) => typeof x === "boolean")) : {}
  } catch { return {} }
}

/**
 * A lista dos destinos, a mesma no desktop e no celular. recolhido = só os ícones (nome no balão);
 * grande = botões maiores para o dedo (gaveta do celular); tudoAberto = sem recolher grupos (a lista
 * inteira que abre por cima do menu recolhido).
 */
export function ListaMenu({ menu, ativa, recolhido = false, grande = false, tudoAberto = false, contadores = {}, aoAbrir }: {
  menu: DestinoMenu[]; ativa: string; recolhido?: boolean; grande?: boolean; tudoAberto?: boolean
  /** número de pendências por item (sem número quando falta) */
  contadores?: Partial<Record<string, number>>
  /** além de abrir (a gaveta do celular fecha) */
  aoAbrir?: () => void
}) {
  const menos = useMenosMovimento()
  const destinoAtivo = destinoDoItem(menu, ativa)
  const [salvos, setSalvos] = useState(lerGrupos)
  // começa achando que cabe; medido logo depois de desenhar (antes de aparecer na tela)
  const [cabe, setCabe] = useState(true)
  // a pessoa fechou o grupo do item aberto: vale até a próxima navegação, quando ele abre sozinho de novo
  const [ativoFechado, setAtivoFechado] = useState(false)
  const [ativaAntes, setAtivaAntes] = useState(ativa)
  if (ativa !== ativaAntes) { setAtivaAntes(ativa); setAtivoFechado(false) }
  const recolhe = !recolhido && !tudoAberto
  const abertos = gruposIniciais(menu.map(d => d.destino), salvos, destinoAtivo, cabe)
  if (destinoAtivo && ativoFechado) abertos[destinoAtivo] = false
  const aberto = (d: DestinoMenu) => !recolhe || !mostraTitulo(d) || abertos[d.destino]

  // não cabe na altura da janela: os grupos sem o item aberto (e que a pessoa não escolheu) começam fechados
  const raiz = useRef<HTMLDivElement>(null)
  const totalItens = menu.reduce((s, d) => s + d.secoes.reduce((t, x) => t + x.itens.length, 0), 0)
  useLayoutEffect(() => {
    const r = raiz.current?.parentElement
    if (!recolhe || !cabe || !r) return
    if (r.scrollHeight > r.clientHeight + 1) setCabe(false)
  }, [recolhe, cabe, totalItens])

  const alternar = (d: string, e: MouseEvent<HTMLButtonElement>) => {
    const abrir = !abertos[d]
    if (d === destinoAtivo) setAtivoFechado(!abrir)
    const novos = { ...salvos, [d]: abrir }
    setSalvos(novos)
    try { localStorage.setItem(CHAVE_GRUPOS, JSON.stringify(novos)) } catch { /* só nesta sessão */ }
    // abriu: traz o grupo para a vista (quando ele está no pé da lista)
    const grupo = e.currentTarget.closest("[role=group]")
    if (abrir && grupo) requestAnimationFrame(() => grupo.scrollIntoView({ block: "nearest" }))
  }

  // o item aberto sempre à vista (entrar por um endereço lá de baixo, como #/zeev)
  const ativoAberto = !destinoAtivo || !recolhe || abertos[destinoAtivo]
  useEffect(() => {
    raiz.current?.querySelector<HTMLElement>("[aria-current=page]")?.scrollIntoView({ block: "nearest" })
  }, [ativa, ativoAberto])

  // marcador que desliza: um fundo verde só, levado por transform até o item aberto
  const [marca, setMarca] = useState<{ top: number; left: number; width: number; height: number } | null>(null)
  const [deslizar, setDeslizar] = useState(false)
  const medir = useCallback(() => {
    const b = raiz.current?.querySelector<HTMLElement>("[aria-current=page]")
    const m = b && b.offsetParent ? { top: b.offsetTop, left: b.offsetLeft, width: b.offsetWidth, height: b.offsetHeight } : null
    setMarca(a => (a && m && a.top === m.top && a.left === m.left && a.width === m.width && a.height === m.height ? a : m))
  }, [])
  const abertosChave = JSON.stringify(abertos)
  useLayoutEffect(medir, [medir, ativa, recolhido, grande, abertosChave, totalItens])
  useEffect(() => {
    const el = raiz.current
    if (!el || typeof ResizeObserver === "undefined") return
    const obs = new ResizeObserver(medir)
    obs.observe(el)
    return () => obs.disconnect()
  }, [medir])
  // só desliza depois da primeira posição (abrir a Central não traz o marcador lá do topo)
  useEffect(() => {
    if (!marca || deslizar) return
    const q = requestAnimationFrame(() => setDeslizar(true))
    return () => cancelAnimationFrame(q)
  }, [marca, deslizar])

  const botao = (i: ItemMenu, d: DestinoMenu) => {
    const aqui = i.chave === ativa
    const Icone = ICONE[i.chave] ?? ICONE_GRUPO[d.destino] ?? FolderKanban
    const atalho = ATALHO_DE[i.chave]
    const n = contadores[i.chave]
    // sempre dentro do Tooltip (o balão só existe recolhido): o botão não é recriado quando a lista abre
    // por cima do menu recolhido, e o foco do Tab continua nele
    return (
      <Tooltip key={i.chave}>
        <TooltipTrigger asChild>
          <button type="button" onClick={() => { aoAbrir?.(); abrirItem(i) }} aria-current={aqui ? "page" : undefined}
            aria-label={recolhido ? `${i.rotulo}${n ? `, ${pendencias(n)}` : ""}` : undefined}
            title={recolhido ? undefined : atalho ? `${i.rotulo} (${atalho})` : i.chave.startsWith("projeto/") ? i.rotulo : undefined}
            className={cn("relative flex w-full items-center gap-3 rounded-lg text-left font-semibold transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
              grande ? "px-3 py-3 text-[15px]" : "px-3 py-2 text-sm",
              recolhido && "justify-center px-0",
              i.recuado && !recolhido && (grande ? "pl-9 text-sm" : "pl-9 text-xs"),
              // o fundo verde do item aberto é o marcador (antes de medir, o próprio item pinta)
              aqui ? cn("text-primary-foreground", !marca && "bg-primary") : grande ? "text-foreground hover:bg-accent active:bg-accent" : "text-muted-foreground hover:bg-accent hover:text-accent-foreground")}
            // o texto do item aberto só fica branco quando o marcador chega (senão some no meio do caminho)
            style={aqui && deslizar && !menos ? { transitionDuration: "160ms", transitionDelay: "260ms" } : undefined}>
            <span className="relative shrink-0">
              <Icone className={grande ? "size-5" : "size-4"} />
              {recolhido && !!n && <span aria-hidden data-bolinha className="absolute -top-1 -right-1.5 size-2 rounded-full bg-[var(--status-warning)] ring-2 ring-card" />}
            </span>
            {!recolhido && <span className="min-w-0 truncate">{i.rotulo}</span>}
            {!recolhido && !!n && <SeloMenu n={n} rotulo={i.rotulo} />}
          </button>
        </TooltipTrigger>
        {recolhido && (
          <TooltipContent side="right">
            {i.rotulo}{!!n && <b className="ml-2">{pendencias(n)}</b>}{atalho && <span className="ml-2 opacity-70">{atalho}</span>}
          </TooltipContent>
        )}
      </Tooltip>
    )
  }

  return (
    <div ref={raiz} className="relative">
      {marca && (
        <div aria-hidden data-marcador className="pointer-events-none absolute top-0 left-0 rounded-lg bg-primary"
          style={{
            width: marca.width, height: marca.height, transform: `translate(${marca.left}px, ${marca.top}px)`,
            transition: deslizar && !menos ? `transform 420ms ${CURVA}, height 420ms ${CURVA}, width 200ms ${CURVA}` : "none",
          }} />
      )}
      {menu.map((d, n) => {
        const abre = aberto(d)
        return (
          <div key={d.destino} role="group" aria-label={d.destino} className="py-1">
            {recolhido
              ? n > 0 && <div aria-hidden className="mx-2 my-1 h-px bg-border" />
              : mostraTitulo(d) && (recolhe
                ? (
                  <button type="button" onClick={e => alternar(d.destino, e)} aria-expanded={abre}
                    title={abre ? `Fechar ${d.destino}` : `Abrir ${d.destino}`}
                    className="flex w-full items-center gap-1 rounded-md px-3 pt-2 pb-1 text-left text-2xs font-bold tracking-wide text-muted-foreground uppercase outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
                    <span className="flex-1">{d.destino}</span>
                    <ChevronDown aria-hidden className={cn("size-3.5 shrink-0 transition-transform motion-reduce:transition-none", !abre && "-rotate-90")} />
                  </button>
                )
                : <p className="px-3 pt-2 pb-1 text-2xs font-bold tracking-wide text-muted-foreground uppercase">{d.destino}</p>)}
            {abre && d.secoes.map((s, j) => (
              <div key={s.titulo ?? `s${j}`} className="cp-cascata space-y-0.5">
                {!recolhido && s.titulo && <p className="px-3 pt-2 pb-0.5 text-xs font-semibold text-muted-foreground">{s.titulo}</p>}
                {/* seção sem título depois de outra com título: um traço separa, para não parecer parte dela */}
                {!recolhido && !s.titulo && j > 0 && <div aria-hidden className="mx-3 my-1.5 h-px bg-border" />}
                {s.itens.map(i => botao(i, d))}
              </div>
            ))}
          </div>
        )
      })}
    </div>
  )
}

/**
 * A área que rola com a lista, com sombra no pé quando há mais embaixo (o Windows esconde a barra de
 * rolagem). A mesma no desktop e na gaveta do celular.
 */
export function NavMenu({ className, ...props }: Parameters<typeof ListaMenu>[0] & { className?: string }) {
  const rolagem = useRef<HTMLElement>(null)
  const [temMais, setTemMais] = useState(false)
  const conferir = useCallback(() => {
    const r = rolagem.current
    if (r) setTemMais(r.scrollTop + r.clientHeight < r.scrollHeight - 2)
  }, [])
  useEffect(() => {
    const r = rolagem.current
    if (!r || typeof ResizeObserver === "undefined") return
    const obs = new ResizeObserver(conferir)
    obs.observe(r)
    if (r.firstElementChild) obs.observe(r.firstElementChild)
    return () => obs.disconnect()
  }, [conferir])
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <nav ref={rolagem} onScroll={conferir} className={cn("min-h-0 flex-1 overflow-y-auto px-2 py-2", className)} aria-label="Destinos da Central">
        <ListaMenu {...props} />
      </nav>
      {temMais && <div aria-hidden data-tem-mais className="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-card to-transparent" />}
    </div>
  )
}

const CHAVE_RECOLHIDO = "central-menu-recolhido"

/** O menu à esquerda no desktop (some abaixo de md, onde o ☰ abre a gaveta). */
export function MenuLateral({ menu, ativa, contadores }: { menu: DestinoMenu[]; ativa: string; contadores?: Partial<Record<string, number>> }) {
  const [recolhido, setRecolhido] = useState(() => { try { return localStorage.getItem(CHAVE_RECOLHIDO) === "1" } catch { return false } })
  useEffect(() => { try { localStorage.setItem(CHAVE_RECOLHIDO, recolhido ? "1" : "0") } catch { /* só nesta sessão */ } }, [recolhido])
  // recolhido: o mouse parado (150 ms) ou o Tab abrem a lista inteira por cima da tela, sem empurrar a página
  const [espiando, setEspiando] = useState(false)
  const espera = useRef(0)
  useEffect(() => () => window.clearTimeout(espera.current), [])
  const entrar = () => { if (recolhido) { window.clearTimeout(espera.current); espera.current = window.setTimeout(() => setEspiando(true), 150) } }
  const sair = () => { window.clearTimeout(espera.current); setEspiando(false) }
  const focou = () => { if (recolhido) setEspiando(true) }
  const desfocou = (e: FocusEvent<HTMLElement>) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setEspiando(false) }
  const porCima = recolhido && espiando
  const Alternar = recolhido ? PanelLeftOpen : PanelLeftClose
  return (
    <aside aria-label="Menu da Central" onMouseEnter={entrar} onMouseLeave={sair} onFocus={focou} onBlur={desfocou}
      className={cn("no-apresentar sticky top-[var(--altura-topo,0px)] hidden h-[calc(100dvh-var(--altura-topo,0px))] shrink-0 border-r bg-card transition-[width] duration-200 motion-reduce:transition-none md:block",
        recolhido ? "w-14" : "w-[250px]", porCima && "z-30")}>
      <div data-por-cima={porCima ? "" : undefined}
        className={cn("flex h-full flex-col bg-card", porCima ? "absolute inset-y-0 left-0 z-30 w-[250px] border-r shadow-lg" : "w-full")}>
        <NavMenu menu={menu} ativa={ativa} contadores={contadores} recolhido={recolhido && !espiando} tudoAberto={porCima} />
        <button type="button" onClick={() => { setRecolhido(r => !r); sair() }} aria-expanded={!recolhido}
          title={recolhido ? "Abrir o menu" : "Recolher o menu"}
          className={cn("flex items-center gap-3 border-t px-5 py-2.5 text-xs font-semibold text-muted-foreground hover:bg-accent hover:text-accent-foreground", recolhido && !porCima && "justify-center px-0")}>
          <Alternar className="size-4 shrink-0" />{!recolhido ? "Recolher o menu" : porCima && "Abrir o menu"}
        </button>
      </div>
    </aside>
  )
}
