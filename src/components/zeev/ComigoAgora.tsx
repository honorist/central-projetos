// "Comigo agora": as tarefas do Zeev que estão com você, no topo da aba. Clicar no número
// abre o detalhe (se a solicitação estiver na memória); o link abre a tarefa no Zeev.

import { ExternalLink } from "lucide-react"
import type { ZeevItem } from "@/lib/tipos"
import { datasDaTarefa, ignorado, partesEtapa } from "@/lib/zeev"
import { data } from "@/lib/format"
import { hojeISO } from "@/lib/vinculos"
import { cn } from "@/lib/utils"
import { Dias } from "../comum"

export function ComigoAgora({ tarefas, memoria, aoAbrir }: { tarefas: ZeevItem[]; memoria: ZeevItem[]; aoAbrir: (z: ZeevItem) => void }) {
  const minhas = tarefas.filter(t => !ignorado(t))
  const ocultas = tarefas.length - minhas.length
  const porId = new Map(memoria.map(z => [z.id, z]))
  return (
    <section className="rounded-xl border bg-card p-3">
      <div className="mb-2 flex items-baseline gap-2">
        <h2 className="titulo-secao text-xs">Comigo agora</h2>
        <span className="text-xs text-muted-foreground">{minhas.length ? `${minhas.length} ${minhas.length === 1 ? "tarefa" : "tarefas"} no Zeev esperando você` : "nada esperando você no Zeev"}{ocultas > 0 && ` · ${ocultas} de OPA/visitantes ocultas`}</span>
      </div>
      {minhas.length > 0 && (
        <ul className="divide-y">
          {minhas.map(t => {
            const { codigo, nome } = partesEtapa(t.titulo)
            const z = porId.get(t.id)
            const d = datasDaTarefa(t, hojeISO())
            return (
              <li key={`${t.id}-${t.titulo}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5 text-sm">
                <button type="button" disabled={!z} onClick={() => z && aoAbrir(z)} title={z ? "Abrir o detalhe" : undefined}
                  className={cn("w-20 text-left font-bold tabular-nums", z && "text-[var(--selo-info-texto)] underline-offset-2 hover:underline")}>#{t.id}</button>
                <span className="min-w-64 flex-1">
                  {codigo && <span className={cn("mr-1 rounded px-1 py-0.5 text-2xs font-bold", t.atrasada ? "bg-[var(--selo-perigo-fundo)] text-[var(--selo-perigo-texto)]" : "bg-secondary")}>{codigo}</span>}
                  {nome}
                  <span className="ml-1 text-xs text-muted-foreground">· {t.processo}</span>
                </span>
                <span className="text-xs text-muted-foreground">desde {data(d.desde)}</span>
                <Dias dias={d.dias} />
                {t.atrasada && <span className="rounded-full bg-[var(--selo-perigo-fundo)] px-2 py-0.5 text-xs font-semibold text-[var(--selo-perigo-texto)]">atrasada{d.prazo && ` · prazo ${d.prazo}`}</span>}
                {t.url && <a className="inline-flex items-center gap-1 text-xs text-[var(--selo-info-texto)] underline" href={t.url} target="_blank" rel="noreferrer"><ExternalLink className="size-3.5" />fazer no Zeev</a>}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
