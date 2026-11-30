// Bloco do Resumo do projeto: o checklist do próximo gate (lib/checklist). O que a Central confere sozinha
// vem marcado e não se mexe; o resto é marcado à mão e fica gravado no projeto (p.checklist).

import { Check, Circle, Lock } from "lucide-react"
import { chaveItem, type Gate } from "@/lib/checklist"
import type { Projeto } from "@/lib/tipos"
import { cn } from "@/lib/utils"
import { Secao } from "./comum"

export function ChecklistGate({ p, gate, muda }: { p: Projeto; gate: Gate; muda: (x: Partial<Projeto>) => void }) {
  const marcar = (id: string, ok: boolean) => {
    const proximo = { ...(p.checklist ?? {}) }
    if (ok) proximo[chaveItem(gate.id, id)] = true
    else delete proximo[chaveItem(gate.id, id)]
    muda({ checklist: Object.keys(proximo).length ? proximo : undefined })
  }
  const feitos = gate.itens.length - gate.faltam
  return (
    <Secao titulo={`Checklist: ${gate.titulo}`} acao={
      <span className={cn("rounded-full px-2 py-0.5 text-xs font-semibold", gate.pronto ? "bg-[var(--green-100)] text-[var(--green-900)]" : "bg-[var(--selo-aviso-fundo)] text-[var(--selo-aviso-texto)]")}>
        {gate.pronto ? "pronto" : `${feitos} de ${gate.itens.length}`}
      </span>
    }>
      <ul className="grid gap-1 sm:grid-cols-2">
        {gate.itens.map(i => (
          <li key={i.id}>
            <label className={cn("flex items-start gap-2 rounded-md px-1.5 py-1 text-sm", !i.auto && "cursor-pointer hover:bg-accent")}
              title={i.auto ? "A Central confere sozinha (pelos dados do projeto)" : "Marque quando estiver feito"}>
              {i.auto ? (
                <span className={cn("mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full", i.ok ? "bg-primary text-primary-foreground" : "border text-muted-foreground")}>
                  {i.ok ? <Check className="size-3" /> : <Circle className="size-2" />}
                </span>
              ) : (
                <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-[var(--marca-verde-escuro)]" checked={i.ok} onChange={e => marcar(i.id, e.target.checked)} />
              )}
              <span className={cn(i.ok && "text-muted-foreground line-through decoration-muted-foreground/40")}>{i.texto}</span>
              {i.auto && <Lock className="mt-1 size-3 shrink-0 text-muted-foreground/50" aria-label="conferido pela Central" />}
            </label>
          </li>
        ))}
      </ul>
    </Secao>
  )
}
