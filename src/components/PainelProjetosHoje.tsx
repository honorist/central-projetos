// Tela Hoje, painel executivo (28/11/2026): números do topo (clique filtra) e a tabela compacta dos
// projetos ativos (clique abre o projeto). Físico do cronograma, orçamento em duas cores (Realizado e
// Compromissado), termos TAP/TRP/TEP clicáveis e pendências. Contas em lib/projetosHoje.

import { useEffect, useRef, useState, type ReactNode } from "react"
import { AlarmClock, FileClock, Receipt, Workflow } from "lucide-react"
import { useShallow } from "zustand/react/shallow"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import * as api from "@/lib/api"
import { rotaProjeto } from "@/lib/links"
import { indicadoresHoje, linhasProjetosHoje, situacaoDasSms, termoAprovado, type LinhaProjeto, type SiglaJanela } from "@/lib/projetosHoje"
import { ir } from "@/lib/rota"
import type { AvancoFisico } from "@/lib/tipos"
import { diasEntre, hojeISO } from "@/lib/vinculos"
import { cn } from "@/lib/utils"
import { useCentral } from "@/store/useCentral"
import { Contador } from "./comum"
import { JanelaTermo } from "./JanelaTermo"
import { Bolinha } from "./Semaforo"
import { dinheiroNaMoeda, formatBRL, textoUsd } from "@/lib/format"
import { useSerieSap } from "@/lib/useSerieSap"
import { saldoAcabaEm, saldoPerto } from "@/lib/projetosHoje"
import { mesCurto, pontosCurvaS } from "@/lib/curvaS"

/** Valor em mil, com ponto de milhar: 4050000 -> "4.050 mil". */
const mil = (v: number) => `${Math.round(v / 1000).toLocaleString("pt-BR")} mil`
const usd = (v: number) => `US$ ${mil(v)}`
/** O equivalente em R$ pela PTAX do dia (29/11/2026); sem câmbio, avisa. */
const emReais = (valorUsd: number, usdBrl?: number) => (usdBrl ? `Em R$ pela PTAX: ${formatBRL(valorUsd * usdBrl)}` : "Sem câmbio do dia: valor em R$ indisponível")
/**
 * Valor do projeto em US$ (30/11/2026): projeto em R$ converte pela PTAX do dia e o R$ original vai junto
 * (isto só aparece no mouse, dentro da Dica); sem câmbio, o R$ com o aviso "sem câmbio".
 */
const naMoeda = (v: number, moeda: string, usdBrl?: number) => {
  const d = dinheiroNaMoeda(v, moeda, usdBrl, usd)
  return moeda === "BRL" && d.usd !== null ? `${d.texto} (${formatBRL(v)})` : textoUsd(d)
}

type Filtro = "rcs" | "docs" | null
const COR_TERMO = { ok: "bg-[var(--marca-verde)]", andamento: "bg-[var(--status-warning)]", nao: "bg-muted-foreground/40" } as const
const TXT_TERMO = { ok: "aprovado", andamento: "em andamento", nao: "não emitido no GreenDocs" } as const

function Dica({ conteudo, children }: { conteudo: ReactNode; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent className="max-w-xs text-xs leading-relaxed">{conteudo}</TooltipContent>
    </Tooltip>
  )
}

/** Barras animadas: começam em 0 e crescem até o valor depois de montar. */
function useMontado() {
  const [m, setM] = useState(false)
  useEffect(() => { const t = setTimeout(() => setM(true), 120); return () => clearTimeout(t) }, [])
  return m
}

function Rosca({ realizado, compromissado }: { realizado: number; compromissado: number }) {
  const montado = useMontado()
  const r = 15, c = 2 * Math.PI * r, k = Math.max(1, realizado + compromissado)
  const a1 = montado ? (c * realizado) / k : 0, a2 = montado ? (c * compromissado) / k : 0
  return (
    <svg width="40" height="40" viewBox="0 0 40 40" aria-hidden className="shrink-0">
      <circle cx="20" cy="20" r={r} fill="none" stroke="var(--muted)" strokeWidth="5" />
      <circle cx="20" cy="20" r={r} fill="none" stroke="var(--marca-lima)" strokeWidth="5" transform="rotate(-90 20 20)" strokeDasharray={`${a1 + a2} ${c}`} className="transition-[stroke-dasharray] duration-1000 ease-out" />
      <circle cx="20" cy="20" r={r} fill="none" stroke="var(--marca-verde-escuro)" strokeWidth="5" transform="rotate(-90 20 20)" strokeDasharray={`${a1} ${c}`} className="transition-[stroke-dasharray] duration-1000 ease-out" />
      <text x="20" y="23" textAnchor="middle" className="fill-foreground text-[9px] font-bold">{Math.round((realizado + compromissado) * 100)}%</text>
    </svg>
  )
}

export function PainelProjetosHoje() {
  const { projetos, snaps, tarefas } = useCentral(useShallow(s => ({ projetos: s.projetos, snaps: s.snaps, tarefas: s.tarefas })))
  const [fisicos, setFisicos] = useState<Record<string, AvancoFisico>>({})
  const [lendoFisico, setLendoFisico] = useState(true)
  const [filtro, setFiltro] = useState<Filtro>(null)
  const [termo, setTermo] = useState<{ id: string; sigla: SiglaJanela } | null>(null)
  const montado = useMontado()
  const linhasRef = useRef<(HTMLTableRowElement | null)[]>([])
  const { dados: serieSap } = useSerieSap(snaps.sap?.coletadoEm ?? "")

  useEffect(() => {
    let vivo = true
    api.resumosCronogramas().then(r => vivo && setFisicos(r)).catch(() => {}).finally(() => vivo && setLendoFisico(false))
    return () => { vivo = false }
  }, [])

  const hoje = hojeISO()
  // mesma previsão de estouro da página do projeto (29/11/2026)
  const todas = linhasProjetosHoje(projetos, snaps, tarefas, fisicos, hoje, serieSap)
  const ind = indicadoresHoje(todas, snaps.sap?.cambio?.usdBrl)
  const linhas = todas.filter(l => filtro === "rcs" ? l.rcsAbertas > 0 : filtro === "docs" ? l.docsParados > 0 : true)
  const cart = ind.carteira

  const numeros: { id: Filtro; rotulo: string; valor: number; ruim?: boolean }[] = [
    { id: null, rotulo: "Projetos ativos", valor: ind.ativos },
    { id: "rcs", rotulo: "RCs abertas", valor: ind.rcsAbertas },
    { id: "docs", rotulo: "Docs parados", valor: ind.docsParados, ruim: true },
  ]
  const abrir = (l: LinhaProjeto) => ir(rotaProjeto(l.projeto.id))
  const teclas = (e: React.KeyboardEvent, i: number, l: LinhaProjeto) => {
    if (e.key === "Enter") { e.preventDefault(); abrir(l) }
    const passo = e.key === "j" || e.key === "ArrowDown" ? 1 : e.key === "k" || e.key === "ArrowUp" ? -1 : 0
    if (passo) { e.preventDefault(); e.stopPropagation(); linhasRef.current[Math.max(0, Math.min(linhas.length - 1, i + passo))]?.focus() }
  }

  return (
    <div className="space-y-3">
      {/* números do topo: faixa fina; clique filtra a tabela */}
      <div className="flex flex-wrap items-stretch gap-2">
        {numeros.map(n => (
          <button key={n.rotulo} type="button" onClick={() => setFiltro(f => (f === n.id ? null : n.id))} aria-pressed={filtro === n.id && n.id !== null}
            className={cn("flex items-center gap-2 rounded-lg border bg-card px-3 py-1.5 transition-colors hover:border-[var(--marca-verde)]", filtro === n.id && n.id && "border-[var(--marca-verde)] shadow-sm")}>
            <span className={cn("font-[family-name:var(--font-display)] text-2xl leading-none", n.ruim && n.valor ? "text-[var(--status-danger)]" : "text-foreground")}><Contador valor={n.valor} /></span>
            <span className="text-2xs font-semibold text-muted-foreground">{n.rotulo}</span>
          </button>
        ))}
        {cart.orcamento > 0 && (
          <Dica conteudo={<><b>Orçamento da carteira</b><br />Realizado: {usd(cart.realizado)}<br />Compromissado: {usd(cart.compromissado)}<br />Saldo: {usd(cart.orcamento - cart.realizado - cart.compromissado)}<br />Orçamento: {usd(cart.orcamento)}<br /><span className="opacity-80">{emReais(cart.orcamento, snaps.sap?.cambio?.usdBrl)} (orçamento)</span>{cart.foraDaSoma > 0 && <><br />{cart.foraDaSoma} projeto(s) em outra moeda fora da soma</>}</>}>
            <div className="flex min-w-60 flex-1 cursor-help items-center gap-2 rounded-lg border bg-card px-3 py-1">
              <Rosca realizado={cart.realizado / cart.orcamento} compromissado={cart.compromissado / cart.orcamento} />
              <div className="text-2xs leading-snug text-muted-foreground">
                <div className="font-bold text-foreground">Orçamento da carteira: {usd(cart.orcamento)}</div>
                <div><span className="mr-1 inline-block size-2 rounded-sm bg-[var(--marca-verde-escuro)]" />Realizado {usd(cart.realizado)}</div>
                <div><span className="mr-1 inline-block size-2 rounded-sm bg-[var(--marca-lima)]" />Compromissado {usd(cart.compromissado)}</div>
              </div>
            </div>
          </Dica>
        )}
      </div>

      <section className="rounded-xl border bg-card p-4">
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <h2 className="titulo-secao text-xs">Projetos ({linhas.length})</h2>
          {filtro && <button type="button" onClick={() => setFiltro(null)} className="rounded-full bg-muted px-2 text-2xs font-semibold">filtro: {filtro === "rcs" ? "RCs abertas" : "docs parados"} ✕</button>}
          <span className="ml-auto text-2xs text-muted-foreground">mais crítico primeiro · clique na linha (ou Enter) abre o projeto · J/K anda</span>
        </div>
        {!linhas.length ? <p className="py-6 text-center text-sm text-muted-foreground">{filtro ? "Nenhum projeto com esse filtro." : "Nenhum projeto ativo."}</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-2xs uppercase text-muted-foreground">
                <tr className="border-b"><th className="py-1.5 pr-2">Projeto</th><th className="pr-2">Físico</th><th className="pr-2">Orçamento</th><th className="pr-2">Termos</th><th>Pendências</th></tr>
              </thead>
              <tbody>
                {linhas.map((l, i) => (
                  <tr key={l.projeto.id} ref={el => { linhasRef.current[i] = el }} tabIndex={0} role="link" title={`Abrir ${l.projeto.nome}`}
                    onClick={() => abrir(l)} onKeyDown={e => teclas(e, i, l)}
                    className="cursor-pointer border-b border-border/60 whitespace-nowrap transition-colors last:border-0 hover:bg-[var(--marca-verde)]/5 focus-visible:bg-[var(--marca-verde)]/10 focus-visible:outline-none">
                    <td className="py-1.5 pr-3">
                      <span className="inline-flex items-center gap-2">
                        <Dica conteudo={l.motivo}><span className="inline-flex"><Bolinha cor={l.cor} /></span></Dica>
                        <b className="font-semibold">{l.projeto.nome}</b>
                        {l.projeto.status && l.projeto.status !== "Em andamento" && <span className="rounded-full bg-[var(--selo-aviso-fundo)] px-2 text-2xs font-semibold text-[var(--selo-aviso-texto)]">{l.projeto.status}</span>}
                      </span>
                    </td>
                    <td className="pr-3"><CelulaFisico f={l.fisico} lendo={lendoFisico && !!l.projeto.cronograma} montado={montado} /></td>
                    <td className="pr-3">
                      {!l.orcamento ? <span className="text-2xs text-muted-foreground">sem dado do SAP</span> : (
                        <Dica conteudo={<>Realizado: {naMoeda(l.orcamento.realizado, l.orcamento.moeda, snaps.sap?.cambio?.usdBrl)}<br />Compromissado: {naMoeda(l.orcamento.compromissado, l.orcamento.moeda, snaps.sap?.cambio?.usdBrl)}<br />Saldo: {naMoeda(l.orcamento.saldo, l.orcamento.moeda, snaps.sap?.cambio?.usdBrl)}<br />Orçamento: {naMoeda(l.orcamento.orcamento, l.orcamento.moeda, snaps.sap?.cambio?.usdBrl)}{l.orcamento.moeda !== "BRL" && <><br /><span className="opacity-80">{emReais(l.orcamento.orcamento, snaps.sap?.cambio?.usdBrl)} (orçamento)</span></>}</>}>
                          <span className="inline-flex cursor-help items-center gap-2">
                            <span className="flex h-2 w-16 overflow-hidden rounded-full bg-muted">
                              <span className="h-full bg-[var(--marca-verde-escuro)] transition-[width] duration-1000 ease-out" style={{ width: montado ? `${l.orcamento.barraRealizado * 100}%` : 0 }} />
                              <span className="h-full bg-[var(--marca-lima)] transition-[width] duration-1000 ease-out" style={{ width: montado ? `${l.orcamento.barraCompromissado * 100}%` : 0 }} />
                            </span>
                            <b className="tabular-nums">{Math.round(l.orcamento.pct * 100)}%</b>
                            {l.orcamento.acima && <span className="rounded-full bg-[var(--selo-perigo-fundo)] px-2 text-2xs font-semibold text-[var(--selo-perigo-texto)]">acima</span>}
                          </span>
                        </Dica>
                      )}
                      {/* quando o saldo acaba no ritmo atual e quanto sobra depois das RCs sem pedido (29/11/2026) */}
                      <SaldoFuturo acaba={saldoAcabaEm(l.previsao)} perto={saldoPerto(l.previsao, l.projeto.fim)} depoisRcs={l.saldoMenosRcs} usdBrl={snaps.sap?.cambio?.usdBrl} />
                    </td>
                    <td className="pr-3">
                      <span className="inline-flex gap-1">
                        {l.termos.map(t => (
                          <button key={t.sigla} type="button" title={`${t.sigla} (${t.nome}): ${TXT_TERMO[t.situacao]}${t.situacao === "andamento" ? t.termos.filter(d => d.desde).map(d => `, com ${d.comQuem || "?"} há ${diasEntre(d.desde!, hoje)} d`).join("") : ""}. Clique para abrir`}
                            onClick={e => { e.stopPropagation(); setTermo({ id: l.projeto.id, sigla: t.sigla }) }} onKeyDown={e => e.stopPropagation()}
                            className="inline-flex h-[22px] items-center gap-1 rounded-full border bg-card px-2 text-2xs font-extrabold text-[var(--marca-carvao)] hover:border-[var(--marca-verde)] focus-visible:border-[var(--marca-verde)] focus-visible:outline-none">
                            <span className={cn("size-2 rounded-full", COR_TERMO[t.situacao])} />{t.sigla}
                          </button>
                        ))}
                        <span className="mx-0.5 w-px self-stretch bg-border" aria-hidden />
                        <button type="button" title={`Solicitações de mudança: ${l.sms.length ? `${l.sms.length}, ${l.sms.filter(d => !termoAprovado(d)).length} em andamento` : "nenhuma"}. Clique para abrir`}
                          onClick={e => { e.stopPropagation(); setTermo({ id: l.projeto.id, sigla: "SM" }) }} onKeyDown={e => e.stopPropagation()}
                          className="inline-flex h-[22px] items-center gap-1 rounded-full border bg-card px-2 text-2xs font-extrabold text-[var(--marca-carvao)] hover:border-[var(--marca-verde)] focus-visible:border-[var(--marca-verde)] focus-visible:outline-none">
                          <span className={cn("size-2 rounded-full", COR_TERMO[situacaoDasSms(l.sms)])} />SM{l.sms.length ? ` ${l.sms.length}` : ""}
                        </button>
                      </span>
                    </td>
                    <td><Pendencias l={l} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-2xs text-muted-foreground">
          <span>Pendências:</span>
          <span className="inline-flex items-center gap-1"><Receipt className="size-3.5" />RCs abertas</span>
          <span className="inline-flex items-center gap-1"><FileClock className="size-3.5" />docs parados 7+ dias</span>
          <span className="inline-flex items-center gap-1"><Workflow className="size-3.5" />Zeev</span>
          <span className="inline-flex items-center gap-1"><AlarmClock className="size-3.5" />tarefas atrasadas</span>
          <span>· Físico: tracejado = planejado, verde = real, número = desvio em p.p.</span>
        </p>
      </section>
      {termo && todas.some(x => x.projeto.id === termo.id) && <JanelaTermo linha={todas.find(x => x.projeto.id === termo.id)!} sigla={termo.sigla} onFechar={() => setTermo(null)} />}
    </div>
  )
}

const CURVA_L = 96, CURVA_A = 28

/** Mini curva S: planejado tracejado, real em verde que se desenha ao abrir, bolinha no último mês real. */
function CurvaSMini({ c, montado }: { c: NonNullable<ReturnType<typeof pontosCurvaS>>; montado: boolean }) {
  return (
    <svg width={CURVA_L} height={CURVA_A} viewBox={`0 0 ${CURVA_L} ${CURVA_A}`} className="shrink-0 overflow-visible" aria-hidden>
      <line x1={0} y1={CURVA_A - 0.5} x2={CURVA_L} y2={CURVA_A - 0.5} className="stroke-border" strokeWidth={1} />
      {c.previsto && <path d={c.previsto} fill="none" className="stroke-muted-foreground" strokeWidth={1.25} strokeDasharray="3 2" strokeLinejoin="round" />}
      {c.realizado && <path d={c.realizado} fill="none" stroke="var(--marca-verde-escuro)" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"
        pathLength={1} strokeDasharray={1} strokeDashoffset={montado ? 0 : 1} style={{ transition: "stroke-dashoffset 1s ease-out" }} />}
      {c.ultimo && <circle cx={c.ultimo.x} cy={c.ultimo.y} r={2.5} fill="var(--marca-verde-escuro)" className={cn("transition-opacity duration-300", montado ? "opacity-100 delay-700" : "opacity-0")} />}
    </svg>
  )
}

function CelulaFisico({ f, lendo, montado }: { f: AvancoFisico | null; lendo: boolean; montado: boolean }) {
  if (!f) return <span className="text-2xs text-muted-foreground">{lendo ? "lendo cronograma..." : "-"}</span>
  if ("erro" in f) return <span className="text-2xs text-muted-foreground" title={f.erro}>cronograma não abriu</span>
  if (f.realizado === undefined) return <span className="text-2xs text-muted-foreground">sem % no cronograma</span>
  const dv = f.desvio ?? (f.previsto !== undefined ? f.realizado - f.previsto : undefined)
  const cor = dv === undefined ? "" : dv >= 0 ? "text-[var(--marca-verde-escuro)]" : dv >= -5 ? "text-[var(--selo-aviso-texto)]" : "text-[var(--selo-perigo-texto)]"
  // curva S (02/12/2026): planejado tracejado x real em verde, mês a mês; sem curva no cronograma, a barra de antes
  const curva = pontosCurvaS(f.curvaPrevista, f.curvaRealizada, CURVA_L, CURVA_A)
  return (
    <Dica conteudo={<>Avanço físico do cronograma<br />Planejado: {f.previsto ?? "-"}%<br />Real: {f.realizado}%{dv !== undefined && <><br />Desvio: {dv > 0 ? "+" : ""}{Math.round(dv)} p.p.</>}{f.dataStatus && <><br />Data de status: {f.dataStatus.split("-").reverse().join("/")}</>}{curva && <><br />Curva de {mesCurto(curva.de)} a {mesCurto(curva.ate)}</>}</>}>
      <span className="inline-flex cursor-help items-center gap-2">
        {curva ? <CurvaSMini c={curva} montado={montado} /> : (
          <span className="relative h-1.5 w-16 rounded-full bg-muted">
            <span className="absolute inset-y-0 left-0 rounded-full bg-[var(--chart-4)] transition-[width] duration-1000 ease-out" style={{ width: montado ? `${Math.min(100, f.realizado)}%` : 0 }} />
            {f.previsto !== undefined && <span className="absolute -top-1 h-3.5 w-0.5 bg-foreground" style={{ left: `${Math.min(100, f.previsto)}%` }} />}
          </span>
        )}
        <b className="tabular-nums">{Math.round(f.realizado)}%</b>
        {dv !== undefined && <span className={cn("text-2xs font-bold tabular-nums", cor)}>{dv > 0 ? "+" : ""}{Math.round(dv)}</span>}
      </span>
    </Dica>
  )
}

/** Cada ícone leva direto à lista dele na página do projeto (sem abrir a página geral). */
function Pendencias({ l }: { l: LinhaProjeto }) {
  const ir_ = (sub: string) => (e: React.MouseEvent | React.KeyboardEvent) => { e.stopPropagation(); ir(rotaProjeto(l.projeto.id, sub)) }
  const item = (chave: string, n: number, sub: string, titulo: string, icone: ReactNode, cor = "") => n > 0 && (
    <button key={chave} type="button" title={`${titulo}: abrir a lista`} onClick={ir_(sub)} onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); ir_(sub)(e) } else e.stopPropagation() }}
      className={cn("inline-flex items-center gap-0.5 rounded px-1 py-0.5 hover:bg-[var(--marca-verde)]/15 hover:underline focus-visible:outline-2 focus-visible:outline-[var(--marca-verde)]", cor)}>
      {icone}{n}
    </button>
  )
  const itens = [
    item("r", l.rcsAbertas, "financeiro", "RCs abertas", <Receipt className="size-3.5" />),
    item("d", l.docsParados, "documentos", "Docs parados 7+ dias", <FileClock className="size-3.5" />, l.docsParados >= 3 ? "text-[var(--selo-perigo-texto)]" : "text-[var(--selo-aviso-texto)]"),
    item("z", l.zeev, "zeev", "Zeev ligados ao projeto", <Workflow className="size-3.5" />),
    item("t", l.tarefasAtrasadas, "tarefas", "Tarefas atrasadas", <AlarmClock className="size-3.5" />, "text-[var(--selo-perigo-texto)]"),
  ].filter(Boolean)
  return itens.length ? <span className="inline-flex gap-1.5 text-xs font-bold">{itens}</span> : <span className="text-2xs text-muted-foreground">-</span>
}

/** "acaba em mm/aaaa" (vermelho se dentro do limite da previsão do semáforo) e o saldo depois das RCs sem pedido. */
function SaldoFuturo({ acaba, perto, depoisRcs, usdBrl }: { acaba: string | null; perto: boolean; depoisRcs: number | null; usdBrl?: number }) {
  if (!acaba && depoisRcs === null) return null
  return (
    <span className="mt-0.5 block text-2xs leading-tight text-muted-foreground">
      {acaba && <span className={cn("block", perto && "font-semibold text-[var(--selo-perigo-texto)]")} title="No ritmo dos últimos 60 dias (série do SAP)">
        {acaba === "já estourou" ? "saldo já estourou" : `saldo acaba em ${acaba.slice(5, 7)}/${acaba.slice(0, 4)}`}
      </span>}
      {depoisRcs !== null && <span className={cn("block", depoisRcs < 0 && "font-semibold text-[var(--selo-perigo-texto)]")} title={usdBrl ? `${formatBRL(depoisRcs * usdBrl)} pela PTAX` : undefined}>
        saldo após RCs em liberação: {usd(depoisRcs)}
      </span>}
    </span>
  )
}
