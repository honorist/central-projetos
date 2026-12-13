// Curva S física do projeto no Resumo (03/12/2026): planejado (tracejado) x real, mês a mês, do cronograma
// ligado. Entrega o físico ao Resumo (aoCarregar) para os alertas não lerem o cronograma de novo.

import { useEffect, useMemo } from "react"
import { useQuery } from "@tanstack/react-query"
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"
import * as api from "@/lib/api"
import { mesCurto } from "@/lib/curvaS"
import type { AvancoFisico, Projeto, ResumoCronograma } from "@/lib/tipos"
import { Secao } from "../comum"
import { cn } from "@/lib/utils"

export function CurvaSProjeto({ p, aoCarregar }: { p: Projeto; aoCarregar?: (f: AvancoFisico | null) => void }) {
  const q = useQuery({ queryKey: ["cronograma-projeto", p.id, p.cronograma, "fonte:cronogramas"], queryFn: () => api.cronogramaDoProjeto(p.id), enabled: !!p.cronograma, retry: false })
  const crono = useMemo<ResumoCronograma | { erro: string } | null>(() => q.data ?? (q.error ? { erro: (q.error as Error).message } : null), [q.data, q.error])
  const lendo = !!p.cronograma && q.isPending
  useEffect(() => {
    if (!p.cronograma) { aoCarregar?.(null); return }
    const r = q.data
    if (r) aoCarregar?.({ previsto: r.previsto, realizado: r.realizado, desvio: r.desvio, dataStatus: r.dataStatus, pacotes: r.pacotes ?? [] })
    else if (q.error) aoCarregar?.({ erro: (q.error as Error).message })
    // aoCarregar muda a cada render do pai: avisa só quando muda o projeto ou o resultado
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.cronograma, q.data, q.error])

  const dados = useMemo(() => {
    if (!crono || "erro" in crono) return []
    const m = new Map<string, { mes: string; previsto?: number; realizado?: number }>()
    for (const c of crono.curvaPrevista ?? []) m.set(c.mes, { ...m.get(c.mes), mes: c.mes, previsto: c.previsto })
    for (const c of crono.curvaRealizada ?? []) m.set(c.mes, { ...m.get(c.mes), mes: c.mes, realizado: c.realizado })
    return [...m.values()].sort((a, b) => a.mes.localeCompare(b.mes))
  }, [crono])

  const r = crono && !("erro" in crono) ? crono : null
  const dv = r?.desvio ?? (r?.realizado !== undefined && r?.previsto !== undefined ? r.realizado - r.previsto : undefined)
  const corDv = dv === undefined ? "" : dv >= 0 ? "text-[var(--marca-verde-escuro)]" : dv >= -5 ? "text-[var(--selo-aviso-texto)]" : "text-[var(--selo-perigo-texto)]"
  const mesStatus = r?.dataStatus?.slice(0, 7)
  return (
    <div id="curva-s" className="scroll-mt-24">
      <Secao titulo="Curva S física">
        {!p.cronograma ? <p className="text-sm text-muted-foreground">Sem cronograma ligado. Ligue o .mpp do projeto em Cronograma, no topo da página.</p>
          : lendo ? <p className="text-sm text-muted-foreground">lendo o cronograma...</p>
          : crono && "erro" in crono ? <p className="text-sm text-muted-foreground">O cronograma não abriu: {crono.erro}</p>
          : !dados.length ? <p className="text-sm text-muted-foreground">O cronograma não tem a curva mês a mês (falta a linha de base).</p>
          : (
            <>
              <div className="h-56 w-full">
                <ResponsiveContainer>
                  <LineChart data={dados} margin={{ top: 8, right: 12, bottom: 0, left: -18 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                    <XAxis dataKey="mes" tickFormatter={mesCurto} tick={{ fontSize: 11 }} minTickGap={16} />
                    <YAxis domain={[0, 100]} tickFormatter={v => `${v}%`} tick={{ fontSize: 11 }} />
                    <Tooltip labelFormatter={v => mesCurto(String(v))} formatter={(v, n) => [`${Math.round(Number(v) * 10) / 10}%`, n === "previsto" ? "Planejado" : "Real"]} />
                    {mesStatus && <ReferenceLine x={mesStatus} stroke="var(--muted-foreground)" strokeDasharray="2 4" label={{ value: "status", fontSize: 10, position: "insideTopRight" }} />}
                    <Line type="monotone" dataKey="previsto" stroke="var(--chart-2)" strokeWidth={2} strokeDasharray="6 4" dot={false} connectNulls />
                    <Line type="monotone" dataKey="realizado" stroke="var(--marca-verde-escuro)" strokeWidth={2.5} dot={{ r: 2 }} connectNulls />
                  </LineChart>
                </ResponsiveContainer>
              </div>
              <p className="mt-1 text-sm">
                Planejado <b>{r?.previsto ?? "-"}%</b> · Real <b>{r?.realizado ?? "-"}%</b>
                {dv !== undefined && <> · <span className={cn("font-bold", corDv)}>Desvio {dv > 0 ? "+" : ""}{Math.round(dv)} p.p.</span></>}
                {r?.dataStatus && <span className="text-muted-foreground"> · status em {r.dataStatus.slice(0, 10).split("-").reverse().join("/")}</span>}
              </p>
              {!!r?.marcos.length && (
                <ul className="mt-2 flex flex-wrap gap-1.5 text-xs">
                  {r.marcos.slice(0, 8).map(m => (
                    <li key={m.nome + m.data} title={m.nome} className={cn("max-w-52 truncate rounded-full border px-2 py-0.5", m.concluido ? "bg-[var(--marca-verde)]/10 text-[var(--marca-verde-escuro)]" : "text-muted-foreground")}>
                      {m.concluido ? "✓ " : ""}{m.nome} · {m.data.slice(0, 10).split("-").reverse().join("/")}
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
      </Secao>
    </div>
  )
}
