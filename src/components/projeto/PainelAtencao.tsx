// "Onde agir agora" no Resumo (03/12/2026, revisto em 04/12): o que está vermelho ou amarelo no projeto, o mais grave primeiro.
// Cada cartão diz o que fazer e leva para a aba onde se resolve.

import { AlertCircle, AlertTriangle, CheckCircle2 } from "lucide-react"
import type { AbaDestino, Alerta } from "@/lib/atencaoProjeto"
import { cn } from "@/lib/utils"

export function PainelAtencao({ alertas, irPara }: { alertas: Alerta[]; irPara: (a: AbaDestino) => void }) {
  if (!alertas.length) {
    return (
      <div className="flex items-center gap-2 rounded-xl border border-[var(--marca-verde)]/30 bg-[var(--marca-verde)]/10 px-4 py-3 text-sm font-semibold text-[var(--marca-verde-escuro)]">
        <CheckCircle2 className="size-5 shrink-0" />Nada pedindo ação agora
      </div>
    )
  }
  const primeiroPerigo = alertas.findIndex(a => a.nivel === "perigo")
  return (
    <section aria-label="Pendências deste projeto" className="space-y-2">
      <h2 className="text-xs font-extrabold uppercase tracking-wide text-muted-foreground">Pendências deste projeto ({alertas.length})</h2>
      <div className="cp-cascata grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {alertas.map((a, i) => {
          const perigo = a.nivel === "perigo"
          const Icone = perigo ? AlertTriangle : AlertCircle
          return (
            <button key={a.id} type="button" onClick={() => irPara(a.irPara)} title={`Abrir ${a.irPara}`}
              className={cn("flex min-w-0 items-start gap-3 rounded-xl border px-3 py-2.5 text-left transition hover:shadow-md focus-visible:outline-2",
                perigo ? "border-[var(--selo-perigo-texto)]/30 bg-[var(--selo-perigo-fundo)] text-[var(--selo-perigo-texto)]" : "border-[var(--selo-aviso-texto)]/30 bg-[var(--selo-aviso-fundo)] text-[var(--selo-aviso-texto-forte)]")}>
              <Icone className={cn("mt-0.5 size-5 shrink-0", i === primeiroPerigo && "animate-pulse motion-reduce:animate-none")} />
              <span className="min-w-0 flex-1">
                <span className="block font-bold leading-snug">{a.titulo}</span>
                {a.detalhe && <span className="block text-xs opacity-80">{a.detalhe}</span>}
              </span>
              <span className="shrink-0 self-center whitespace-nowrap rounded-md border border-current/30 px-2 py-0.5 text-xs font-bold">{a.acao}</span>
            </button>
          )
        })}
      </div>
    </section>
  )
}
