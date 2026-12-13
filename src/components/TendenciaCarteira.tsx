// Tendência de 8 semanas na Hoje (29/11/2026). Pedido do usuário: barras por semana, com o valor escrito em
// cima de cada uma (a linha anterior ficou "ruim e esquisita"). Um quadro por medida, uma cor, sem legenda
// (o título nomeia); a barra da semana atual em destaque; ao passar o mouse, a data e o valor exato.

import { useEffect, useMemo, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { useShallow } from "zustand/react/shallow"
import * as api from "@/lib/api"
import { formatBRL, formatUSD } from "@/lib/format"
import { porSemana, serieGastoCarteira, serieRcsAbertas, type PontoTendencia } from "@/lib/tendencia"
import { useSerieSap } from "@/lib/useSerieSap"
import { cn } from "@/lib/utils"
import { hojeISO } from "@/lib/vinculos"
import { useCentral } from "@/store/useCentral"

const SEMANAS = 8
/** cores das partes da barra, na ordem da pilha (a 1ª embaixo): verde e limão da marca (validadas para daltonismo) */
const CORES = ["#16874A", "#94C11F", "#888B8D"]

/** número curto para caber em cima da barra: 2,4 mi / 180 mil / 375 */
const curto = (v: number) => {
  const a = Math.abs(v)
  if (a >= 1e6) return `${(v / 1e6).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mi`
  if (a >= 1e3) return `${Math.round(v / 1e3).toLocaleString("pt-BR")} mil`
  return Math.round(v).toLocaleString("pt-BR")
}

export function TendenciaCarteira() {
  const { projetos, snaps } = useCentral(useShallow(s => ({ projetos: s.projetos, snaps: s.snaps })))
  const { dados: serie } = useSerieSap(snaps.sap?.coletadoEm ?? "")
  const docsQ = useQuery({
    queryKey: ["serie-docs-parados", "fonte:greendocs", snaps.greendocs?.coletadoEm],
    queryFn: () => api.serieDocsParados().then((r): PontoTendencia[] => r.map(x => ({ data: x.data, valor: x.parados, pilha: x.pilha, detalhe: x.porProjeto }))),
    retry: false,
  })
  // com erro mostra vazio (como antes), não o carregando
  const docs: PontoTendencia[] | null = docsQ.data ?? (docsQ.isError ? [] : null)
  const hoje = hojeISO()
  const rcs = useMemo(() => porSemana(serieRcsAbertas(serie, projetos), SEMANAS, hoje), [serie, projetos, hoje])
  const gasto = useMemo(() => porSemana(serieGastoCarteira(serie, projetos), SEMANAS, hoje), [serie, projetos, hoje])
  const usdBrl = snaps.sap?.cambio?.usdBrl

  return (
    <section className="rounded-xl border bg-card px-4 py-3">
      <h2 className="titulo-secao mb-2 text-xs">Por semana, últimas {SEMANAS}</h2>
      <div className="grid gap-5 sm:grid-cols-3">
        <Barras titulo="Docs parados" pontos={docs ?? []} carregando={docs === null} rotulo={curto} exato={v => String(v)} explica={v => `${v} ${v === 1 ? "documento parado" : "documentos parados"} há 7 dias ou mais no GreenDocs`} />
        <Barras titulo="RCs abertas" pontos={rcs} rotulo={curto} exato={v => String(v)} explica={v => `${v} ${v === 1 ? "RC ainda sem pedido" : "RCs ainda sem pedido"} (em liberação ou esperando pedido)`} />
        <Barras titulo="Realizado + Compromissado (US$)" pontos={gasto} rotulo={curto} exato={v => `${formatUSD(v)}${usdBrl ? ` (${formatBRL(v * usdBrl)} pela PTAX)` : ""}`} explica={v => `US$ ${curto(v)} entre Realizado e Compromissado nos projetos ativos`} />
      </div>
    </section>
  )
}

function Barras({ titulo, pontos, rotulo, exato, explica, carregando }: {
  titulo: string; pontos: PontoTendencia[]; rotulo: (v: number) => string; exato: (v: number) => string; carregando?: boolean
  /** a frase que explica o número da barra (o que aquilo é) */
  explica: (v: number) => string
}) {
  const [montado, setMontado] = useState(false)
  const [foco, setFoco] = useState<number | null>(null)
  useEffect(() => { const t = setTimeout(() => setMontado(true), 30); return () => clearTimeout(t) }, [])
  const dm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`
  if (carregando) return <div><p className="text-xs font-semibold text-muted-foreground">{titulo}</p><p className="mt-2 text-2xs text-muted-foreground">carregando...</p></div>
  if (!pontos.length) return <div><p className="text-xs font-semibold text-muted-foreground">{titulo}</p><p className="mt-2 text-2xs text-muted-foreground">sem histórico ainda</p></div>

  const max = Math.max(...pontos.map(p => p.valor), 1)
  const f = foco !== null ? pontos[foco] : null
  return (
    // fundo próprio por tema (pedido do usuário: ver a divisão entre os três)
    <div className="relative rounded-lg border bg-muted/40 px-3 py-2">
      <p className="text-xs font-semibold text-foreground">{titulo}</p>
      {/* legenda: as partes da barra (2 ou 3), cor e nome */}
      {pontos.at(-1)?.pilha?.length ? (
        <p className="mt-0.5 flex flex-wrap gap-x-3 text-2xs text-muted-foreground">
          {pontos.at(-1)!.pilha!.map((s, k) => <span key={s.rotulo} className="inline-flex items-center gap-1"><span className="inline-block size-2 rounded-sm" style={{ background: CORES[k] }} />{s.rotulo}</span>)}
        </p>
      ) : null}
      {/* barras: valor em cima de cada uma; a da semana atual em destaque; base comum */}
      <div className="mt-1 flex h-28 items-end gap-0.5 border-b border-border" role="img"
        aria-label={`${titulo}: ${pontos.map(p => `${dm(p.data)} ${exato(p.valor)}`).join("; ")}`} onMouseLeave={() => setFoco(null)}>
        {pontos.map((p, i) => {
          const atual = i === pontos.length - 1
          return (
            <div key={p.data} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end" onMouseEnter={() => setFoco(i)}>
              <span className={cn("mb-0.5 text-3xs leading-none tabular-nums", atual ? "font-bold text-foreground" : "text-muted-foreground")}>{rotulo(p.valor)}</span>
              {/* barra empilhada: a 1ª parte embaixo; semanas anteriores mais claras, a atual cheia */}
              <span className={cn("flex w-full max-w-7 flex-col-reverse gap-px overflow-hidden rounded-t-[4px] transition-[height] duration-700 ease-out",
                !atual && "opacity-55", foco === i && "opacity-100 ring-2 ring-[var(--marca-verde)]")}
                style={{ height: montado ? `${Math.max(2, (p.valor / max) * 100)}%` : 0, transitionDelay: `${i * 40}ms` }}>
                {(p.pilha?.length ? p.pilha : [{ rotulo: titulo, valor: p.valor }]).filter(s => s.valor > 0).map(s => (
                  <span key={s.rotulo} className="w-full" style={{ flexGrow: s.valor, flexBasis: 0, background: CORES[(p.pilha ?? []).findIndex(x => x.rotulo === s.rotulo)] ?? CORES[0] }} />
                ))}
              </span>
            </div>
          )
        })}
      </div>
      <div className="mt-0.5 flex gap-0.5">
        {pontos.map((p, i) => <span key={p.data} className={cn("min-w-0 flex-1 text-center text-3xs tabular-nums", i === pontos.length - 1 ? "font-semibold text-foreground" : "text-muted-foreground")}>{dm(p.data)}</span>)}
      </div>
      {/* resumo do que tem naquela semana: total e de onde vem, por projeto (o maior primeiro) */}
      {f && foco !== null && (
        <div className="pointer-events-none absolute left-1/2 top-full z-20 mt-1 w-80 -translate-x-1/2 rounded-lg border bg-popover p-3 text-xs text-popover-foreground shadow-lg">
          <p className="text-2xs text-muted-foreground">{titulo} · semana de {dm(f.data)}</p>
          <p className="mb-1 font-semibold">{explica(f.valor)}</p>
          {f.pilha?.length ? (
            <p className="mb-2 flex flex-wrap gap-x-3 text-2xs">
              {f.pilha.map((s, k) => <span key={s.rotulo} className="inline-flex items-center gap-1"><span className="inline-block size-2 rounded-sm" style={{ background: CORES[k] }} />{s.rotulo}: <b className="tabular-nums">{rotulo(s.valor)}</b></span>)}
            </p>
          ) : null}
          {f.detalhe?.length ? (
            <ul className="space-y-1.5">
              {f.detalhe.slice(0, 5).map(d => (
                <li key={d.rotulo}>
                  <p className="flex items-baseline gap-2">
                    <span className="min-w-0 flex-1 truncate font-semibold" title={d.rotulo}>{d.rotulo}</span>
                    <span className="shrink-0 font-bold tabular-nums">{rotulo(d.valor)}</span>
                  </p>
                  {d.partes?.length ? (
                    <p className="truncate text-2xs text-muted-foreground" title={d.partes.map(x => `${x.rotulo} ${rotulo(x.valor)}`).join(" · ")}>
                      {d.partes.slice(0, 3).map(x => `${x.rotulo} ${rotulo(x.valor)}`).join(" · ")}
                      {d.partes.length > 3 ? ` · outras ${rotulo(d.partes.slice(3).reduce((t, x) => t + x.valor, 0))}` : ""}
                    </p>
                  ) : null}
                </li>
              ))}
              {f.detalhe.length > 5 && <li className="text-2xs text-muted-foreground">e mais {f.detalhe.length - 5} projeto(s)</li>}
            </ul>
          ) : <p className="text-muted-foreground">{f.valor ? "sem detalhe por projeto nesta semana" : "nada nesta semana"}</p>}
        </div>
      )}
    </div>
  )
}
