// Grafo como o do Obsidian: fundo escuro, bolinhas ligadas por linhas finas e física. Passar
// o mouse acende o nó e os vizinhos e apaga o resto; os nomes aparecem ao aproximar. Arraste o
// fundo para mover, um nó para puxar, roda para zoom; clique abre. Desenhado em canvas (leve no
// PC fraco). O detalhe abre numa janela no meio da tela (DetalheItem), sem painel lateral.

import { useEffect, useMemo, useRef, useState } from "react"
import { forceCenter, forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY, type Simulation, type SimulationLinkDatum, type SimulationNodeDatum } from "d3-force"
import { ExternalLink, List, Maximize, SlidersHorizontal } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import * as api from "@/lib/api"
import { ir } from "@/lib/rota"
import { data } from "@/lib/format"
import { parDaRc } from "@/lib/vinculos"
import { useCentral } from "@/store/useCentral"
import { chaveNome } from "@/lib/rede"
import type { LigacaoGrafo, NoGrafo, RefFolha, TipoNo } from "@/lib/mapaMental"
import { Dias, ValorReaisTexto, ValorUsd } from "./comum"

const COR: Record<TipoNo, string> = {
  projeto: "#A882FF", reuniao: "#4FC08D", pedido: "#F2994A", empresa: "#EB6F92", documento: "#56B6F2", pessoa: "#7AA2F7", tema: "#E0C14A",
  tarefa: "#C3E88D", alocado: "#2DD4BF", demanda: "#D4A373", contrato: "#B0B7C3",
}
const NOME: Record<TipoNo, string> = {
  projeto: "Projetos", reuniao: "Reuniões", pedido: "Pedidos", empresa: "Empresas", documento: "Documentos", pessoa: "Pessoas", tema: "Temas",
  tarefa: "Tarefas", alocado: "Alocados", demanda: "Demandas", contrato: "Contratos",
}
const TIPOS = Object.keys(COR) as TipoNo[]
const FUNDO = "#1E1E1E"
const DESTAQUE = "#A882FF"

type No = NoGrafo & SimulationNodeDatum
type Lig = SimulationLinkDatum<No>

const raio = (n: NoGrafo) => (n.tipo === "projeto" ? 9 + Math.min(8, Math.sqrt(n.grau)) : 3.5 + Math.min(9, Math.sqrt(n.grau) * 1.4))

export function GrafoObsidian({ nos, ligacoes, aoClicar, busca = "", altura = "h-[72vh] min-h-[460px]" }: {
  nos: NoGrafo[]; ligacoes: LigacaoGrafo[]; aoClicar: (n: NoGrafo) => void; busca?: string; altura?: string
}) {
  const [ocultos, setOcultos] = useState<Set<TipoNo>>(new Set())
  const [filtros, setFiltros] = useState(false)
  const [mostrarLista, setMostrarLista] = useState(false)
  const [sobre, setSobre] = useState<NoGrafo | null>(null)
  const caixa = useRef<HTMLDivElement>(null)
  const tela = useRef<HTMLCanvasElement>(null)
  // estado do desenho fora do React: muda a cada quadro sem renderizar a página
  const g = useRef({
    nos: [] as No[], ligs: [] as Lig[], viz: new Map<string, Set<string>>(), t: { x: 0, y: 0, k: 1 }, l: 800, a: 500,
    sobre: null as string | null, termos: [] as string[], mexeu: false,
  })
  const sim = useRef<Simulation<No, Lig> | null>(null)
  const posicoes = useRef(new Map<string, { x: number; y: number }>())
  const arrasto = useRef<{ x: number; y: number; tx: number; ty: number; no?: No; moveu: boolean } | null>(null)

  const visiveis = useMemo(() => {
    const ns = nos.filter(n => !ocultos.has(n.tipo))
    const ids = new Set(ns.map(n => n.id))
    return { nos: ns, ligs: ligacoes.filter(l => ids.has(l.source) && ids.has(l.target)) }
  }, [nos, ligacoes, ocultos])

  // tamanho do canvas acompanha a caixa (e a densidade da tela)
  useEffect(() => {
    const el = caixa.current, c = tela.current
    if (!el || !c) return
    const ob = new ResizeObserver(() => {
      const dpr = window.devicePixelRatio || 1
      g.current.l = el.clientWidth; g.current.a = el.clientHeight
      c.width = el.clientWidth * dpr; c.height = el.clientHeight * dpr
      // até a pessoa mexer, o grafo acompanha o tamanho da caixa
      if (!g.current.mexeu) enquadrarEm(g.current)
      desenhar(c, g.current)
    })
    ob.observe(el)
    return () => ob.disconnect()
  }, [])

  // física: quem já estava na tela fica onde estava; nó novo nasce perto do centro
  useEffect(() => {
    const ns: No[] = visiveis.nos.map(n => ({ ...n, ...posicoes.current.get(n.id) }))
    const ligs: Lig[] = visiveis.ligs.map(l => ({ ...l }))
    const viz = new Map<string, Set<string>>()
    for (const l of visiveis.ligs) {
      if (!viz.has(l.source)) viz.set(l.source, new Set())
      if (!viz.has(l.target)) viz.set(l.target, new Set())
      viz.get(l.source)!.add(l.target); viz.get(l.target)!.add(l.source)
    }
    const novos = ns.filter(n => n.x === undefined).length > ns.length / 2
    const s = forceSimulation<No>(ns)
      .force("link", forceLink<No, Lig>(ligs).id(d => d.id).distance(l => ((l.source as No).tipo === "projeto" || (l.target as No).tipo === "projeto" ? 80 : 50)).strength(0.5))
      .force("carga", forceManyBody<No>().strength(n => (n.tipo === "projeto" ? -320 : -80)).distanceMax(480))
      .force("x", forceX<No>(0).strength(0.03))
      .force("y", forceY<No>(0).strength(0.03))
      .force("centro", forceCenter(0, 0))
      .force("colisao", forceCollide<No>(n => raio(n) + 2))
      .alphaDecay(0.03)
      .stop()
    if (novos) s.tick(120)
    const est = g.current
    Object.assign(est, { nos: ns, ligs, viz })
    if (novos) { est.mexeu = false; enquadrarEm(est) }
    let quadro = 0
    s.on("tick", () => {
      for (const n of ns) posicoes.current.set(n.id, { x: n.x!, y: n.y! })
      if (!quadro) quadro = requestAnimationFrame(() => { quadro = 0; if (tela.current) desenhar(tela.current, est) })
    })
    s.alpha(novos ? 0.25 : 0.5).restart()
    sim.current = s
    if (tela.current) desenhar(tela.current, est)
    return () => { s.stop(); cancelAnimationFrame(quadro) }
  }, [visiveis])

  useEffect(() => {
    g.current.termos = chaveNome(busca).split(/\s+/).filter(Boolean)
    if (tela.current) desenhar(tela.current, g.current)
  }, [busca])

  // roda do mouse: zoom no ponto do cursor (listener nativo para não rolar a página)
  useEffect(() => {
    const c = tela.current
    if (!c) return
    const roda = (e: WheelEvent) => {
      e.preventDefault()
      const r = c.getBoundingClientRect()
      const { t, l, a } = g.current
      const wx = (e.clientX - r.left - l / 2 - t.x) / t.k, wy = (e.clientY - r.top - a / 2 - t.y) / t.k
      const k = Math.min(5, Math.max(0.1, t.k * Math.exp(-e.deltaY * 0.0015)))
      g.current.t = { k, x: t.x + wx * (t.k - k), y: t.y + wy * (t.k - k) }
      g.current.mexeu = true
      desenhar(c, g.current)
    }
    c.addEventListener("wheel", roda, { passive: false })
    return () => c.removeEventListener("wheel", roda)
  }, [])

  const redesenhar = () => { if (tela.current) desenhar(tela.current, g.current) }
  const mundo = (e: React.PointerEvent) => {
    const r = tela.current!.getBoundingClientRect()
    const { t, l, a } = g.current
    return { x: (e.clientX - r.left - l / 2 - t.x) / t.k, y: (e.clientY - r.top - a / 2 - t.y) / t.k }
  }
  const acertar = (e: React.PointerEvent) => {
    const p = mundo(e)
    const folga = 4 / g.current.t.k
    let melhor: No | undefined, dist = Infinity
    for (const n of g.current.nos) {
      const d = Math.hypot(n.x! - p.x, n.y! - p.y)
      if (d < raio(n) + folga && d < dist) { melhor = n; dist = d }
    }
    return melhor
  }
  const focar = (n?: NoGrafo) => {
    const id = n?.id ?? null
    if (g.current.sobre === id) return
    g.current.sobre = id
    setSobre(n ?? null)
    redesenhar()
  }

  const contagem = useMemo(() => { const c = {} as Record<TipoNo, number>; for (const n of nos) c[n.tipo] = (c[n.tipo] ?? 0) + 1; return c }, [nos])
  const termosBusca = useMemo(() => chaveNome(busca).split(/\s+/).filter(Boolean), [busca])
  const gruposLista = useMemo(() => {
    const filtrados = visiveis.nos
      .filter(n => !termosBusca.length || termosBusca.every(x => chaveNome(`${n.rotulo} ${n.sub ?? ""}`).includes(x)))
      .slice()
      .sort((a, b) => b.grau - a.grau || a.rotulo.localeCompare(b.rotulo, "pt-BR"))
    return TIPOS.map(t => ({ tipo: t, itens: filtrados.filter(n => n.tipo === t) })).filter(x => x.itens.length > 0)
  }, [visiveis.nos, termosBusca])

  return (
    <div ref={caixa} className={`relative overflow-hidden rounded-xl border border-black/40 ${altura}`} style={{ background: FUNDO }}>
      <canvas ref={tela} aria-label="Grafo interativo do mapa mental" aria-hidden={mostrarLista} className="absolute inset-0 size-full touch-none" style={{ cursor: sobre ? "pointer" : "grab" }}
        onPointerDown={e => {
          tela.current!.setPointerCapture(e.pointerId)
          const no = acertar(e)
          arrasto.current = { x: e.clientX, y: e.clientY, tx: g.current.t.x, ty: g.current.t.y, no, moveu: false }
          if (no) { no.fx = no.x; no.fy = no.y; sim.current?.alphaTarget(0.25).restart() }
        }}
        onPointerMove={e => {
          const a = arrasto.current
          if (!a) { focar(acertar(e)); return }
          if (Math.abs(e.clientX - a.x) + Math.abs(e.clientY - a.y) > 3) a.moveu = true
          if (!a.moveu) return
          g.current.mexeu = true
          if (a.no) { const p = mundo(e); a.no.fx = p.x; a.no.fy = p.y }
          else { g.current.t = { ...g.current.t, x: a.tx + e.clientX - a.x, y: a.ty + e.clientY - a.y }; redesenhar() }
        }}
        onPointerUp={() => {
          const a = arrasto.current
          arrasto.current = null
          if (a?.no) { a.no.fx = null; a.no.fy = null; sim.current?.alphaTarget(0) }
          if (a && !a.moveu && a.no) aoClicar(a.no)
        }}
        onPointerLeave={() => { if (!arrasto.current) focar(undefined) }} />

      {mostrarLista && (
        <div role="region" aria-label="Lista acessível do mapa mental" className="absolute inset-0 overflow-y-auto bg-card p-4 pr-28 text-card-foreground">
          {!gruposLista.length ? (
            <p className="text-sm text-muted-foreground">Nenhum item visível com os filtros atuais.</p>
          ) : (
            <div className="space-y-4">
              {gruposLista.map(gr => (
                <section key={gr.tipo}>
                  <h3 className="mb-1.5 flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-muted-foreground">
                    <span className="size-2.5 rounded-full" style={{ background: COR[gr.tipo] }} />
                    {NOME[gr.tipo]} ({gr.itens.length})
                  </h3>
                  <ul className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
                    {gr.itens.map(n => (
                      <li key={n.id}>
                        <button type="button" onClick={() => aoClicar(n)}
                          className="flex w-full items-center justify-between gap-2 rounded-lg border bg-background px-2.5 py-1.5 text-left text-sm hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring">
                          <span className="min-w-0">
                            <span className="block truncate font-semibold">{n.rotulo}</span>
                            {n.sub && <span className="block truncate text-xs text-muted-foreground">{n.sub}</span>}
                          </span>
                          <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{n.grau}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="absolute right-3 top-3 flex flex-col items-end gap-2 text-xs text-[#D4D4D4]">
        <div className="flex gap-1">
          <button type="button" aria-pressed={mostrarLista} aria-label="Lista acessível do mapa" title="Lista acessível (teclado e leitor de tela)"
            className={`rounded-md p-1.5 hover:bg-white/10 ${mostrarLista ? "bg-primary text-primary-foreground" : "bg-white/5"}`}
            onClick={() => setMostrarLista(v => !v)}><List className="size-4" /></button>
          <button type="button" aria-label="Enquadrar tudo" title="Enquadrar tudo" className="rounded-md bg-white/5 p-1.5 hover:bg-white/10" onClick={() => { g.current.mexeu = false; enquadrarEm(g.current); redesenhar() }}><Maximize className="size-4" /></button>
          <button type="button" aria-pressed={filtros} aria-label="Filtros do mapa" title="Filtros" className={`rounded-md p-1.5 hover:bg-white/10 ${filtros ? "bg-white/15" : "bg-white/5"}`} onClick={() => setFiltros(f => !f)}><SlidersHorizontal className="size-4" /></button>
        </div>
        {filtros && (
          <div className="w-48 space-y-1 rounded-lg border border-white/10 bg-[#262626]/95 p-2.5 shadow-lg">
            <p className="mb-1 text-2xs font-semibold uppercase tracking-wide text-[#9A9A9A]">Grupos</p>
            {TIPOS.filter(t => contagem[t]).map(t => (
              <label key={t} className="flex cursor-pointer items-center gap-2">
                <input type="checkbox" className="accent-[#A882FF]" checked={!ocultos.has(t)}
                  onChange={() => setOcultos(o => { const n = new Set(o); if (n.has(t)) n.delete(t); else n.add(t); return n })} />
                <span className="size-2.5 rounded-full" style={{ background: COR[t] }} />
                <span className="flex-1">{NOME[t]}</span>
                <span className="tabular-nums text-[#8A8A8A]">{contagem[t]}</span>
              </label>
            ))}
          </div>
        )}
      </div>

      <div className="pointer-events-none absolute bottom-0 left-0 right-0 flex items-end justify-between gap-3 px-3 py-2 text-2xs text-[#9A9A9A]">
        {sobre
          ? <span className="max-w-[70%] truncate rounded bg-black/40 px-2 py-1 text-[#E6E6E6]"><span className="mr-1.5 inline-block size-2 rounded-full" style={{ background: COR[sobre.tipo] }} />
              <b>{sobre.rotulo}</b>{sobre.sub && <span className="text-[#A0A0A0]"> · {sobre.sub}</span>}<span className="text-[#808080]"> · {sobre.grau} {sobre.grau === 1 ? "ligação" : "ligações"}</span></span>
          : <span>Arraste para mover · roda para aproximar · mouse num nó acende as ligações · clique abre</span>}
        <span className="flex flex-wrap justify-end gap-x-3">
          {TIPOS.filter(t => contagem[t] && !ocultos.has(t)).map(t => <span key={t} className="flex items-center gap-1"><span className="size-2 rounded-full" style={{ background: COR[t] }} />{NOME[t]}</span>)}
        </span>
      </div>
    </div>
  )
}

type EstadoDesenho = {
  nos: No[]; ligs: Lig[]; viz: Map<string, Set<string>>; t: { x: number; y: number; k: number }; l: number; a: number; sobre: string | null; termos: string[]; mexeu: boolean
}

function enquadrarEm(est: EstadoDesenho) {
  const { nos: ns, l, a } = est
  if (!ns.length) return
  const xs = ns.map(n => n.x ?? 0), ys = ns.map(n => n.y ?? 0)
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
  const k = Math.max(0.15, Math.min(1.6, 0.88 * Math.min(l / (x1 - x0 + 80), a / (y1 - y0 + 80))))
  est.t = { k, x: -((x0 + x1) / 2) * k, y: -((y0 + y1) / 2) * k }
}

function desenhar(c: HTMLCanvasElement, est: EstadoDesenho) {
  const ctx = c.getContext("2d")
  if (!ctx) return
  const { nos: ns, ligs, viz, t, l, a, sobre: foco, termos } = est
  const dpr = window.devicePixelRatio || 1
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.fillStyle = FUNDO
  ctx.fillRect(0, 0, l, a)
  ctx.translate(l / 2 + t.x, a / 2 + t.y)
  ctx.scale(t.k, t.k)
  const vizinhos = foco ? viz.get(foco) ?? new Set<string>() : null
  const casa = (n: No) => !termos.length || termos.every(x => chaveNome(`${n.rotulo} ${n.sub ?? ""}`).includes(x))
  const apagado = (n: No) => (!!vizinhos && n.id !== foco && !vizinhos.has(n.id)) || (termos.length > 0 && !casa(n))

  ctx.lineWidth = 1 / t.k
  ctx.strokeStyle = foco ? "rgba(140,140,140,0.10)" : "rgba(150,150,150,0.32)"
  ctx.beginPath()
  for (const lg of ligs) {
    const s = lg.source as No, d = lg.target as No
    if (foco && (s.id === foco || d.id === foco)) continue
    ctx.moveTo(s.x!, s.y!); ctx.lineTo(d.x!, d.y!)
  }
  ctx.stroke()
  if (foco) {
    ctx.strokeStyle = DESTAQUE
    ctx.lineWidth = 1.6 / t.k
    ctx.beginPath()
    for (const lg of ligs) {
      const s = lg.source as No, d = lg.target as No
      if (s.id === foco || d.id === foco) { ctx.moveTo(s.x!, s.y!); ctx.lineTo(d.x!, d.y!) }
    }
    ctx.stroke()
  }

  for (const n of ns) {
    ctx.globalAlpha = apagado(n) ? 0.12 : 1
    ctx.fillStyle = n.id === foco ? DESTAQUE : COR[n.tipo]
    ctx.beginPath(); ctx.arc(n.x!, n.y!, raio(n), 0, Math.PI * 2); ctx.fill()
    if (termos.length && casa(n)) { ctx.strokeStyle = "#FFF"; ctx.lineWidth = 1.5 / t.k; ctx.stroke() }
  }
  ctx.globalAlpha = 1

  // nomes em tamanho de tela: aparecem ao aproximar; no foco, nos vizinhos e nos projetos sempre
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.textAlign = "center"
  ctx.textBaseline = "top"
  const pelaDistancia = Math.max(0, Math.min(1, (t.k - 0.75) / 0.6))
  for (const n of ns) {
    const sempre = n.id === foco || vizinhos?.has(n.id) || n.tipo === "projeto" || (termos.length > 0 && casa(n))
    const alfa = apagado(n) ? 0 : sempre ? 1 : pelaDistancia
    if (alfa <= 0.02) continue
    const sx = l / 2 + t.x + n.x! * t.k, sy = a / 2 + t.y + (n.y! + raio(n)) * t.k + 4
    if (sx < -200 || sx > l + 200 || sy < -20 || sy > a + 20) continue
    ctx.globalAlpha = alfa
    ctx.fillStyle = n.id === foco ? "#FFFFFF" : "#D4D4D4"
    ctx.font = n.tipo === "projeto" ? "600 13px Inter, system-ui, sans-serif" : "12px Inter, system-ui, sans-serif"
    ctx.fillText(n.rotulo.length > 42 ? `${n.rotulo.slice(0, 40)}…` : n.rotulo, sx, sy)
  }
  ctx.globalAlpha = 1
}

// --- detalhe de pedido, RC, OS, empresa e documento (janela no meio da tela) ---------------

function Campo({ rotulo, children }: { rotulo: string; children: React.ReactNode }) {
  if (children === undefined || children === null || children === "") return null
  return <div><dt className="text-xs text-muted-foreground">{rotulo}</dt><dd className="font-medium">{children}</dd></div>
}

/** US$ com o R$ no mouse (30/11/2026); só R$ converte pela PTAX do dia. Sem valor nenhum, o campo some. */
const valorPedido = (usd: number | undefined, brl: number | undefined, usdBrl?: number) =>
  usd != null || brl != null ? <ValorUsd usd={usd} brl={brl} usdBrl={usdBrl} /> : undefined

export function DetalheItem({ item, aoFechar }: { item: RefFolha | null; aoFechar: () => void }) {
  const usdBrl = useCentral(s => s.snaps.sap?.cambio?.usdBrl)
  if (!item || item.tipo === "reuniao" || item.tipo === "pessoa" || item.tipo === "tag" || item.tipo === "projeto" || item.tipo === "tarefa") return null
  const docId = item.tipo === "doc" ? item.d.docId : item.tipo === "termo" ? item.t.docId : undefined
  const titulo = item.tipo === "pedido" ? `Pedido ${item.pedido.pedido}`
    : item.tipo === "rc" ? (item.rc.pedido ? `Pedido ${item.rc.pedido}` : `RC ${item.rc.rc}`)
    : item.tipo === "zeev" ? `${item.z.processo ?? "Zeev"} ${item.z.id}`
    : item.tipo === "empresa" ? item.nome
    : item.tipo === "doc" ? `${item.d.item}${item.d.rev ? ` rev ${item.d.rev}` : ""}`
    : item.tipo === "alocado" ? item.a.nome
    : item.tipo === "demanda" ? `Demanda ${item.d.codigoDemanda || item.d.codigo || item.d.id}`
    : item.tipo === "contrato" ? `Contrato ${item.c.contrato}` : `${item.t.tipo} ${item.t.item}`
  return (
    <Dialog open onOpenChange={a => { if (!a) aoFechar() }}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{titulo}</DialogTitle>
          <DialogDescription>{{ pedido: "Pedido (SAP)", rc: "Requisição de compra (SAP)", zeev: "Solicitação no Zeev", empresa: "Empresa", doc: "Documento no GreenDocs", termo: "Termo do projeto no GreenDocs", alocado: "Trabalho dos alocados", demanda: "Demanda", contrato: "Contrato (SAP)" }[item.tipo]}</DialogDescription>
        </DialogHeader>
        <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-2">
          {item.tipo === "pedido" && <>
            <Campo rotulo="Descrição">{item.pedido.descricao}</Campo>
            <Campo rotulo="Fornecedor">{item.pedido.fornecedor}</Campo>
            <Campo rotulo="PEP">{item.pedido.pep}</Campo>
            <Campo rotulo="RCs">{item.pedido.rcs?.join(", ")}</Campo>
            <Campo rotulo="Realizado">{valorPedido(item.pedido.realUsd, item.pedido.realBrl, usdBrl)}</Campo>
            <Campo rotulo="Compromissado">{valorPedido(item.pedido.compromissoUsd, item.pedido.compromissoBrl, usdBrl)}</Campo>
          </>}
          {item.tipo === "rc" && <>
            <Campo rotulo="Descrição">{item.rc.descricao}</Campo>
            <Campo rotulo="RC">{`${item.rc.rc}${item.rc.item ? ` item ${item.rc.item}` : ""}`}</Campo>
            <Campo rotulo="Fornecedor">{item.rc.fornecedor}</Campo>
            <Campo rotulo="Valor">{(() => { const par = parDaRc(item.rc, usdBrl); return valorPedido(par.usd, par.brl, usdBrl) })()}</Campo>
            <Campo rotulo="Aguardando">{item.rc.aguardando ?? (item.rc.pendentes?.length ? item.rc.pendentes.join(", ") : undefined)}</Campo>
            <Campo rotulo="Liberadas">{item.rc.liberadas?.join(", ")}</Campo>
            <Campo rotulo="Criada em">{item.rc.criadaEm ? data(item.rc.criadaEm) : undefined}</Campo>
          </>}
          {item.tipo === "zeev" && <>
            <Campo rotulo="Título">{item.z.descritivo || item.z.titulo}</Campo>
            <Campo rotulo="Empresa">{item.z.empresa}</Campo>
            <Campo rotulo="Etapa">{item.z.etapa}</Campo>
            <Campo rotulo="Com quem">{item.z.comQuem}</Campo>
            <Campo rotulo="Estimativa">{item.z.estimativa ? <ValorReaisTexto texto={item.z.estimativa} usdBrl={usdBrl} /> : undefined}</Campo>
            <Campo rotulo="Aberta em">{item.z.aberturaEm}</Campo>
          </>}
          {item.tipo === "doc" && <>
            <Campo rotulo="Título">{item.d.titulo}</Campo>
            <Campo rotulo="Etapa">{item.d.etapa}</Campo>
            <Campo rotulo="Com quem">{item.d.comQuem}</Campo>
            <Campo rotulo="Parado">{item.d.diasParado != null ? <Dias dias={item.d.diasParado} /> : undefined}</Campo>
            <Campo rotulo="Fornecedor">{item.d.fornecedor}</Campo>
            <Campo rotulo="Disciplina">{item.d.disciplina}</Campo>
            <Campo rotulo="Prazo">{item.d.prazo ? data(item.d.prazo) : undefined}</Campo>
          </>}
          {item.tipo === "termo" && <>
            <Campo rotulo="Situação">{item.t.concluido ? "Concluído" : item.t.etapa}</Campo>
            <Campo rotulo="Com quem">{item.t.comQuem}</Campo>
            <Campo rotulo="PEP">{item.t.pep}</Campo>
          </>}
          {item.tipo === "alocado" && <>
            <Campo rotulo="Projetista">{item.a.projetista}</Campo>
            <Campo rotulo="Disciplina">{item.a.disciplina}</Campo>
            <Campo rotulo="Situação">{item.a.status}</Campo>
            <Campo rotulo="Avanço">{item.a.avanco != null ? `${item.a.avanco}%` : undefined}</Campo>
            <Campo rotulo="Previsão">{item.a.previsao ? data(item.a.previsao) : undefined}</Campo>
          </>}
          {item.tipo === "demanda" && <>
            <Campo rotulo="Título">{item.d.titulo}</Campo>
            <Campo rotulo="Situação">{item.d.statusTexto}</Campo>
            <Campo rotulo="Consultor">{item.d.consultor}</Campo>
            <Campo rotulo="Solicitante">{item.d.solicitante}</Campo>
          </>}
          {item.tipo === "contrato" && <>
            <Campo rotulo="Fornecedor">{item.c.fornecedor}</Campo>
            <Campo rotulo="Validade">{item.c.validadeFim}</Campo>
            <Campo rotulo="OS">{item.c.os?.join(", ")}</Campo>
            <Campo rotulo="RCs">{item.c.rcs?.length}</Campo>
          </>}
        </dl>
        {item.tipo === "empresa" && (
          <div>
            <p className="mb-1 text-xs font-bold uppercase text-muted-foreground">Ligado a esta empresa no projeto ({item.itens.length})</p>
            <div className="flex flex-wrap gap-1.5">{item.itens.map(i => <span key={i} className="rounded-full border px-2 py-0.5 text-xs">{i}</span>)}</div>
          </div>
        )}
        {(item.tipo === "zeev" || docId) && (
          <div className="flex flex-wrap gap-2">
            {item.tipo === "zeev" && <Button size="sm" variant="outline" onClick={() => { aoFechar(); ir(`/zeev/${item.z.id}`) }}>Abrir no Zeev da Central</Button>}
            {docId && <Button size="sm" variant="outline" onClick={() => window.open(api.urlArquivoGreendocs(docId), "_blank", "noreferrer")}><ExternalLink className="size-4" />Abrir arquivo</Button>}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
