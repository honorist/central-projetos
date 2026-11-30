// Físico x financeiro (29/11/2026): duas barras lado a lado, Realizado e Realizado + Compromissado, cada uma
// com a marca do % físico do cronograma. Barra com 10 pontos ou mais de diferença fica em alerta, com o texto
// "gasto X pontos à frente do físico" (ou "atrás"). Versão compacta para a tabela da Hoje.

import { useEffect, useState } from "react"
import * as api from "@/lib/api"
import { fisicoFinanceiro, type FisicoFinanceiro as FF } from "@/lib/fisicoFinanceiro"
import type { AvancoFisico, Projeto } from "@/lib/tipos"
import { cn } from "@/lib/utils"
import { Secao } from "./comum"

const frase = (pct: number, fisico: number) => {
  const d = Math.round(pct - fisico)
  return d === 0 ? "igual ao físico" : `gasto ${Math.abs(d)} ${Math.abs(d) === 1 ? "ponto" : "pontos"} ${d > 0 ? "à frente" : "atrás"} do físico`
}

function Barra({ rotulo, pct, fisico, alerta, compacta }: { rotulo: string; pct: number; fisico: number; alerta: boolean; compacta?: boolean }) {
  const [montado, setMontado] = useState(false)
  useEffect(() => { const t = setTimeout(() => setMontado(true), 30); return () => clearTimeout(t) }, [])
  const escala = Math.max(100, pct, fisico)
  return (
    <div title={`${rotulo}: ${pct}% do orçamento · físico ${fisico}% · ${frase(pct, fisico)}`}>
      {!compacta && (
        <p className="flex items-baseline justify-between text-xs">
          <span className="text-muted-foreground">{rotulo}</span>
          <span className={cn("tabular-nums", alerta ? "font-semibold text-[var(--selo-aviso-texto-forte)]" : "text-foreground")}>{pct}% <span className="font-normal text-muted-foreground">· {frase(pct, fisico)}</span></span>
        </p>
      )}
      <span className={cn("relative block rounded-full bg-muted", compacta ? "h-1.5 w-20" : "mt-1 h-2.5 w-full")}>
        <span className={cn("absolute inset-y-0 left-0 rounded-full transition-[width] duration-1000 ease-out", alerta ? "bg-[var(--status-warning)]" : "bg-[var(--marca-verde-escuro)]")}
          style={{ width: montado ? `${(pct / escala) * 100}%` : 0 }} />
        <span className={cn("absolute w-0.5 bg-foreground", compacta ? "-top-1 h-3.5" : "-top-1 h-4.5")} style={{ left: `${(fisico / escala) * 100}%` }} aria-hidden />
      </span>
    </div>
  )
}

function Corpo({ r, compacta }: { r: FF; compacta?: boolean }) {
  if (r.estado !== "ok") return <span className="text-2xs text-muted-foreground">{r.estado === "sem-orcamento" ? "sem orçamento" : "sem cronograma"}</span>
  return (
    <div className={cn(compacta ? "space-y-1" : "space-y-3")}>
      <Barra rotulo="Realizado" pct={r.realizadoPct} fisico={r.fisicoPct} alerta={r.alertaRealizado} compacta={compacta} />
      <Barra rotulo="Realizado + Compromissado" pct={r.comprometidoPct} fisico={r.fisicoPct} alerta={r.alertaComprometido} compacta={compacta} />
    </div>
  )
}

/** Tabela da Hoje: as duas barras pequenas (o texto fica no mouse). */
export function FisicoFinanceiroCompacto({ fisico, fin }: { fisico: AvancoFisico | null; fin: { orcamento: number; realizado: number; compromisso: number } | null }) {
  if (!fin) return <span className="text-2xs text-muted-foreground">-</span>
  return <Corpo r={fisicoFinanceiro(fisico, fin)} compacta />
}

/** Resumo do projeto: busca o físico do cronograma ligado e mostra as duas barras com o texto. */
export function FisicoFinanceiroProjeto({ p, fin }: { p: Projeto; fin: { orcamento: number; realizado: number; compromisso: number } }) {
  const [fisico, setFisico] = useState<AvancoFisico | null>(null)
  const [lendo, setLendo] = useState(!!p.cronograma)
  useEffect(() => {
    if (!p.cronograma) return
    let vivo = true
    api.cronogramaDoProjeto(p.id)
      .then(r => vivo && setFisico({ previsto: r.previsto, realizado: r.realizado, desvio: r.desvio, dataStatus: r.dataStatus }))
      .catch(e => vivo && setFisico({ erro: (e as Error).message }))
      .finally(() => vivo && setLendo(false))
    return () => { vivo = false }
  }, [p.id, p.cronograma])
  return (
    <Secao titulo="Físico x financeiro">
      {lendo ? <p className="text-xs text-muted-foreground">lendo o cronograma...</p> : <Corpo r={fisicoFinanceiro(fisico, fin)} />}
    </Secao>
  )
}
