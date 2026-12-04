// Trilha das etapas da norma de gestão no topo do Resumo (04/12/2026): onde o projeto está.
// Clicar numa etapa marca ela como a atual (o padrão vem da fase do cadastro).

import { Check } from "lucide-react"
import { ETAPAS_NORMA, type EtapaNorma } from "@/lib/normaProjeto"
import { cn } from "@/lib/utils"

export function TrilhaNorma({ etapa, aoMudar, aoSeguirFase }: {
  etapa: EtapaNorma; aoMudar: (e: EtapaNorma) => void
  /** Só quando a etapa foi marcada à mão: desfaz e volta a seguir a fase do cadastro. */
  aoSeguirFase?: () => void
}) {
  const atual = ETAPAS_NORMA.indexOf(etapa)
  return (
    <nav aria-label="Etapas da norma de gestão" className="overflow-x-auto rounded-xl border bg-card px-3 py-3">
      <ol className="flex min-w-max items-center">
        {ETAPAS_NORMA.map((e, i) => {
          const feita = i < atual, aqui = i === atual
          return (
            <li key={e} className="flex items-center">
              {i > 0 && <span aria-hidden className={cn("mx-1 h-0.5 w-5 sm:w-8", i <= atual ? "bg-primary" : "bg-border")} />}
              <button type="button" onClick={() => !aqui && aoMudar(e)} aria-current={aqui ? "step" : undefined}
                title={aqui ? "Etapa atual do projeto" : `Marcar ${e} como a etapa atual`}
                className={cn("flex items-center gap-1.5 rounded-full px-2 py-1 text-sm transition-colors focus-visible:outline-2",
                  aqui ? "bg-primary font-bold text-primary-foreground" : feita ? "font-semibold text-[var(--marca-verde-escuro)] hover:bg-accent" : "text-muted-foreground hover:bg-secondary")}>
                <span aria-hidden className={cn("grid size-5 place-items-center rounded-full text-xs font-bold",
                  aqui ? "bg-white/25" : feita ? "bg-[var(--marca-verde)] text-white" : "border border-[var(--neutral-300)]")}>
                  {feita ? <Check className="size-3.5" /> : i + 1}
                </span>
                {e}
                <span className="sr-only">{feita ? " (concluída)" : aqui ? " (atual)" : " (a fazer)"}</span>
              </button>
            </li>
          )
        })}
        {aoSeguirFase && <li className="ml-3"><button type="button" className="text-xs text-muted-foreground underline hover:text-primary" onClick={aoSeguirFase} title="A etapa foi marcada à mão; voltar a tirar da fase do cadastro">seguir a fase do cadastro</button></li>}
      </ol>
    </nav>
  )
}
