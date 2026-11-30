// Sub-aba "OS abertas" dos Alocados da contratada: tudo o que está aberto no portal, com o status de lá,
// agrupado por projetista (padrão) ou por status. Clicar abre o detalhe da OS, de onde
// dá para mudar o status no portal (sempre com confirmação).

import { useMemo, useState } from "react"
import { ir } from "@/lib/rota"
import { rotaOs } from "@/lib/links"
import { ExternalLink, Search, Star } from "lucide-react"
import { useCentral } from "@/store/useCentral"
import { useShallow } from "zustand/react/shallow"
import type { BlocoSemana } from "@/lib/tipos"
import { contagemOs, ddmm, itensDaSemana, linhas, ORDEM_STATUS, osAbertas, semanaDe, semanaVizinha, urlPortal, type LinhaOs, type LinhaSemana } from "@/lib/programacao"
import { hojeISO } from "@/lib/vinculos"
import { data } from "@/lib/format"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { BotaoAtualizar, EstadoExecucao } from "./Atualizar"
import { Vazio } from "./comum"
import { ConfirmarPortal, DetalheOs } from "./ProgramacaoView"

const COR_STATUS: Record<string, string> = {
  Atrasado: "bg-[var(--selo-perigo-fundo)] text-[var(--selo-perigo-texto)]",
  Aguardando: "bg-[var(--selo-aviso-fundo)] text-[var(--selo-aviso-texto)]",
  "Em Execução": "bg-[var(--green-100)] text-[var(--green-900)]",
  "Em Avaliação": "bg-[var(--selo-info-fundo)] text-[var(--selo-info-texto)]",
}
const NA_SEMANA: Record<BlocoSemana, { t: string; c: string }> = {
  semana: { t: "nesta semana", c: "bg-[var(--marca-verde-escuro)] text-white" },
  pendencia: { t: "pendência", c: "bg-[#C0392B] text-white" },
  realizado: { t: "realizado", c: "bg-[#41AB34] text-white" },
  backlog: { t: "backlog", c: "bg-secondary text-muted-foreground" },
}

type Filtro = { tipo: "status" | "vencidas" | "prioridade" | "fora"; valor?: string } | null

export function AlocadosOs({ os }: { os?: string }) {
  const { snaps, semanas } = useCentral(useShallow(s => ({ snaps: s.snaps, semanas: s.semanas })))
  const snap = snaps.alocados
  const hoje = hojeISO()
  const { inicio } = semanaDe()
  const salva = semanas.find(s => s.inicio === inicio)
  const anterior = semanas.find(s => s.inicio === semanaVizinha(inicio, -1).inicio)
  const itens = useMemo(() => itensDaSemana(snap, inicio, salva, anterior), [snap, inicio, salva, anterior])
  const todas = useMemo(() => osAbertas(snap, itens, hoje), [snap, itens, hoje])
  const c = contagemOs(todas)
  const [filtro, setFiltro] = useState<Filtro>(null)
  const [projetista, setProjetista] = useState("")
  const [busca, setBusca] = useState("")
  const [agrupar, setAgrupar] = useState<"projetista" | "status">("projetista")
  const [portal, setPortal] = useState<{ l: LinhaSemana; status: string } | null>(null)
  const ls = useMemo(() => linhas(itens, snap), [itens, snap])

  const vistas = todas.filter(l => {
    if (filtro?.tipo === "status" && l.a.status !== filtro.valor) return false
    if (filtro?.tipo === "vencidas" && !l.vencida) return false
    if (filtro?.tipo === "prioridade" && !l.prioridade) return false
    if (filtro?.tipo === "fora" && l.naSemana && l.naSemana !== "backlog") return false
    if (projetista && l.projetista !== projetista) return false
    const t = busca.trim().toLowerCase()
    return !t || [l.a.id, l.a.nome, l.solicitante, l.projetista].join(" ").toLowerCase().includes(t)
  })
  const statusDe = (l: LinhaOs) => l.a.status ?? "Sem status"
  const ordemStatus = [...ORDEM_STATUS, ...new Set(vistas.map(statusDe).filter(s => !ORDEM_STATUS.includes(s)))]
  const grupos = agrupar === "status"
    ? ordemStatus.map(s => [s, vistas.filter(l => statusDe(l) === s)] as const).filter(([, g]) => g.length)
    : [...new Set(vistas.map(l => l.projetista))].sort((x, y) => (x === "A definir" ? 1 : y === "A definir" ? -1 : x.localeCompare(y)))
        .map(p => [p, vistas.filter(l => l.projetista === p)] as const)
  // a OS aberta vem do endereço (/alocados/os/<id>): da programação, das abertas ou, por fim, do que o portal tem dela
  const detalhe = useMemo<LinhaSemana | null>(() => {
    if (!os) return null
    const daSemana = ls.find(x => x.os === os)
    if (daSemana) return daSemana
    const l = todas.find(x => x.a.id === os)
    if (l) return { os, bloco: "backlog", prioridade: l.prioridade, nome: l.a.nome, consultor: "", solicitante: l.solicitante, projetista: l.projetista, status: l.a.status, avanco: l.a.avanco }
    const a = [...(snap?.projetos ?? []), ...(snap?.backlog ?? []), ...(snap?.concluidos ?? [])].find(x => x.id === os)
    return a ? { os, bloco: "backlog", prioridade: !!a.prioridadeValidada, nome: a.nome, consultor: "", solicitante: a.responsavelEmpresa ?? "", projetista: a.projetista ?? "", status: a.status, avanco: a.avanco } : null
  }, [os, ls, todas, snap])
  const abrir = (l: LinhaOs) => ir(rotaOs(l.a.id))
  const fecharDetalhe = () => ir("/alocados/os")
  const alternar = (f: NonNullable<Filtro>) => setFiltro(x => (x?.tipo === f.tipo && x.valor === f.valor ? null : f))

  if (!snap) return <Vazio>Ainda não há coleta do portal dos Alocados. Clique em "Atualizar portal".</Vazio>

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <BotaoAtualizar tarefa="alocados" rotulo="Atualizar portal" titulo="Lê o portal dos Alocados" />
        <EstadoExecucao tarefa="alocados" curto />
        <span className="text-xs text-muted-foreground">portal lido em {new Date(snap.coletadoEm).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}</span>
        <Button size="sm" variant="outline" className="ml-auto" onClick={() => window.open(urlPortal(), "_blank", "noreferrer")}><ExternalLink className="size-4" />Abrir o portal</Button>
      </div>

      <div className="flex flex-wrap gap-2">
        <Numero n={c.total} t="OS abertas" ativo={!filtro} onClick={() => setFiltro(null)} />
        {c.porStatus.map(([s, n]) => (
          <Numero key={s} n={n} t={s} cor={COR_STATUS[s]} ativo={filtro?.tipo === "status" && filtro.valor === s} onClick={() => alternar({ tipo: "status", valor: s })} />
        ))}
        <Numero n={c.vencidas} t="previsão vencida" cor="bg-[var(--selo-perigo-fundo)] text-[var(--selo-perigo-texto)]" ativo={filtro?.tipo === "vencidas"} onClick={() => alternar({ tipo: "vencidas" })} />
        <Numero n={c.prioridade} t="prioridade" ativo={filtro?.tipo === "prioridade"} onClick={() => alternar({ tipo: "prioridade" })} />
        <Numero n={c.fora} t="fora da programação" ativo={filtro?.tipo === "fora"} onClick={() => alternar({ tipo: "fora" })} />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <label className="flex min-w-60 items-center gap-2 rounded-full border bg-card px-3 py-1.5 text-sm">
          <Search className="size-4 text-muted-foreground" />
          <input className="flex-1 bg-transparent outline-none" placeholder="ID, projeto ou solicitante" value={busca} onChange={e => setBusca(e.target.value)} />
        </label>
        <select aria-label="Filtrar por projetista" className="h-8 rounded-full border bg-card px-3 text-sm" value={projetista} onChange={e => setProjetista(e.target.value)}>
          <option value="">Todos os projetistas</option>
          {[...new Set(todas.map(l => l.projetista))].sort().map(p => <option key={p} value={p}>{p}</option>)}
        </select>
        <div className="flex overflow-hidden rounded-full border text-sm">
          {(["projetista", "status"] as const).map(a => (
            <button key={a} type="button" onClick={() => setAgrupar(a)} className={cn("px-3 py-1", agrupar === a ? "bg-[var(--marca-verde-escuro)] text-white" : "bg-card hover:bg-muted")}>
              por {a}
            </button>
          ))}
        </div>
        {(filtro || projetista || busca) && <Button size="sm" variant="ghost" onClick={() => { setFiltro(null); setProjetista(""); setBusca("") }}>Limpar filtros</Button>}
      </div>

      {!vistas.length ? <Vazio>Nenhuma OS com esse filtro.</Vazio> : grupos.map(([grupo, g]) => (
        <section key={grupo} className="overflow-hidden rounded-xl border bg-card">
          <h3 className="flex flex-wrap items-center gap-2 border-b bg-muted/40 px-3 py-2 text-sm font-bold">
            {agrupar === "status"
              ? <span className={cn("rounded-full px-2 py-0.5 text-xs", COR_STATUS[grupo] ?? "bg-secondary")}>{grupo}</span>
              : <span>{grupo}</span>}
            <span className="text-muted-foreground">{g.length} OS</span>
            {agrupar === "projetista" && (
              <span className="ml-auto flex flex-wrap gap-1 text-2xs font-semibold">
                {ordemStatus.map(s => [s, g.filter(l => statusDe(l) === s).length] as const).filter(([, n]) => n).map(([s, n]) => (
                  <span key={s} className={cn("rounded-full px-2 py-0.5", COR_STATUS[s] ?? "bg-secondary")}>{n} {s}</span>
                ))}
                {g.some(l => l.vencida > 0) && <span className="rounded-full bg-[#C0392B] px-2 py-0.5 text-white">{g.filter(l => l.vencida > 0).length} vencida{g.filter(l => l.vencida > 0).length > 1 ? "s" : ""}</span>}
              </span>
            )}
          </h3>
          <ul className="divide-y">
            {g.map(l => (
              <li key={l.a.id}>
                <button type="button" onClick={() => abrir(l)} className="grid w-full gap-x-4 gap-y-1 px-3 py-2.5 text-left text-sm hover:bg-muted/40 md:grid-cols-[minmax(0,2.2fr)_minmax(0,1.3fr)_9rem_minmax(0,1fr)]">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <b className="tabular-nums">{l.a.id}</b>
                      <span className="truncate font-semibold">{l.a.nome}</span>
                      {l.prioridade && <Star className="size-3.5 shrink-0 fill-[#94C11F] text-[#94C11F]" aria-label="prioridade" />}
                    </div>
                    {l.a.observacao && <p className="truncate text-xs text-muted-foreground" title={l.a.observacao}>{l.a.observacao}</p>}
                  </div>
                  <div className="min-w-0 text-xs">
                    <p className="truncate"><span className="text-muted-foreground">Solicitante </span>{l.solicitante || "-"}</p>
                    <p className="truncate"><span className="text-muted-foreground">Projetista </span>{l.projetista}{l.a.disciplina ? ` · ${l.a.disciplina}` : ""}</p>
                  </div>
                  <div className="text-xs">
                    <div className="flex items-center gap-2">
                      <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-secondary"><span className="block h-full bg-[var(--marca-verde-escuro)]" style={{ width: `${Math.min(100, l.a.avanco ?? 0)}%` }} /></span>
                      <span className="w-9 text-right tabular-nums">{l.a.avanco ?? 0}%</span>
                    </div>
                    <p className={cn("mt-0.5", l.vencida > 0 && "font-bold text-[#C0392B]")}>
                      {l.a.previsao ? `previsão ${ddmm(l.a.previsao)}${l.vencida ? ` · vencida há ${l.vencida} ${l.vencida === 1 ? "dia" : "dias"}` : ""}` : "sem previsão"}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-end gap-1 text-2xs">
                    {agrupar === "projetista" && <span className={cn("rounded-full px-2 py-0.5 font-semibold", COR_STATUS[statusDe(l)] ?? "bg-secondary")}>{statusDe(l)}</span>}
                    {l.a.recebido && <span className="text-muted-foreground">recebida {/^\d{4}-\d{2}-\d{2}$/.test(l.a.recebido) ? data(l.a.recebido) : l.a.recebido}</span>}
                    {l.naSemana && l.naSemana !== "backlog"
                      ? <span className={cn("rounded-full px-2 py-0.5 font-bold", NA_SEMANA[l.naSemana].c)}>{NA_SEMANA[l.naSemana].t}</span>
                      : <span className="rounded-full border px-2 py-0.5 text-muted-foreground">{l.naSemana === "backlog" ? "backlog" : "fora da programação"}</span>}
                  </div>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}

      <details className="rounded-xl border bg-card p-3">
        <summary className="cursor-pointer text-sm font-semibold">Concluídas nos últimos 21 dias ({snap.concluidos?.length ?? 0})</summary>
        <ul className="mt-2 divide-y text-sm">
          {(snap.concluidos ?? []).map(a => (
            <li key={a.id} className="flex gap-3 py-1.5"><a href={`#${rotaOs(a.id)}`} className="font-bold tabular-nums hover:text-primary hover:underline" title="Abrir a OS">{a.id}</a><span className="flex-1 truncate">{a.nome}</span>
              <span className="text-xs text-muted-foreground">{a.projetista ?? ""}{a.concluidoEm ? ` · ${data(a.concluidoEm)}` : ""}</span></li>
          ))}
        </ul>
      </details>
      <DetalheOs l={detalhe} aoFechar={fecharDetalhe} aoMudarStatus={l => { fecharDetalhe(); setPortal({ l, status: l.status ?? "Em Execução" }) }} />
      <ConfirmarPortal pedido={portal} aoFechar={() => setPortal(null)} />
    </div>
  )
}

function Numero({ n, t, cor, ativo, onClick }: { n: number; t: string; cor?: string; ativo: boolean; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick}
      className={cn("flex items-baseline gap-1.5 rounded-xl border px-3 py-1.5 text-sm transition-colors", cor ?? "bg-card", ativo ? "ring-2 ring-[var(--marca-verde-escuro)]" : "hover:brightness-95")}>
      <b className="text-lg tabular-nums">{n}</b>{t}
    </button>
  )
}
