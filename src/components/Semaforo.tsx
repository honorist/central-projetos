// As bolinhas do semáforo do projeto (lib/saudeProjeto): cinco no cabeçalho da página, com o motivo
// ao passar o mouse, e uma só (a pior) na lista de Projetos.

import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { ROTULOS_SAUDE, piorCor, type CorSaude, type SaudeProjeto } from "@/lib/saudeProjeto"
import { cn } from "@/lib/utils"

const COR: Record<CorSaude, string> = {
  verde: "bg-[var(--marca-verde)]",
  amarelo: "bg-[var(--status-warning)]",
  vermelho: "bg-[var(--status-danger)]",
  cinza: "bg-muted-foreground/40",
}
const NOME_COR: Record<CorSaude, string> = { verde: "ok", amarelo: "atenção", vermelho: "problema", cinza: "sem dado" }

export function Bolinha({ cor, className }: { cor: CorSaude; className?: string }) {
  return <span aria-hidden className={cn("inline-block size-2.5 shrink-0 rounded-full", COR[cor], className)} />
}

/** As cinco: Prazo · Custo · Documentos · RCs · Tarefas. */
/** compacto: só as 5 bolinhas num selo (a linha das abas do projeto), com o nome e o motivo no tooltip. */
export function Semaforo({ saude, aoClicar, compacto }: { saude: SaudeProjeto; aoClicar?: (k: keyof SaudeProjeto) => void; compacto?: boolean }) {
  if (compacto) {
    return (
      <div className="flex items-center gap-1.5 rounded-full border bg-card px-2 py-1" aria-label="Semáforo do projeto">
        {(Object.keys(ROTULOS_SAUDE) as (keyof SaudeProjeto)[]).map(k => (
          <Tooltip key={k}>
            <TooltipTrigger asChild>
              <button type="button" onClick={() => aoClicar?.(k)} aria-label={`${ROTULOS_SAUDE[k]}: ${NOME_COR[saude[k].cor]}. ${saude[k].motivo}`} className="flex rounded-full hover:ring-2 hover:ring-ring/40">
                <Bolinha cor={saude[k].cor} />
              </button>
            </TooltipTrigger>
            <TooltipContent><b>{ROTULOS_SAUDE[k]}</b>: {saude[k].motivo}</TooltipContent>
          </Tooltip>
        ))}
      </div>
    )
  }
  return (
    <div className="flex flex-wrap items-center gap-1" aria-label="Semáforo do projeto">
      {(Object.keys(ROTULOS_SAUDE) as (keyof SaudeProjeto)[]).map(k => (
        <Tooltip key={k}>
          <TooltipTrigger asChild>
            <button type="button" onClick={() => aoClicar?.(k)} aria-label={`${ROTULOS_SAUDE[k]}: ${NOME_COR[saude[k].cor]}. ${saude[k].motivo}`}
              className="flex items-center gap-1 rounded-full border bg-card px-2 py-0.5 text-xs font-semibold hover:bg-accent">
              <Bolinha cor={saude[k].cor} />{ROTULOS_SAUDE[k]}
            </button>
          </TooltipTrigger>
          <TooltipContent>{saude[k].motivo}</TooltipContent>
        </Tooltip>
      ))}
    </div>
  )
}

/** A pior cor, com os cinco motivos no title (lista de Projetos). */
export function BolinhaSaude({ saude }: { saude: SaudeProjeto }) {
  const cor = piorCor(saude)
  const texto = (Object.keys(ROTULOS_SAUDE) as (keyof SaudeProjeto)[]).map(k => `${ROTULOS_SAUDE[k]}: ${saude[k].motivo}`).join("\n")
  return <span title={texto} role="img" aria-label={`Semáforo: ${NOME_COR[cor]}`} className="inline-flex"><Bolinha cor={cor} /></span>
}
