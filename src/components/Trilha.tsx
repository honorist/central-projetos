// Trilha de navegação ("Projetos > Queima de H2 > Financeiro"): mostra onde a tela está e cada
// nível de cima é um link. O último item é a tela atual (sem link).

import { ChevronRight } from "lucide-react"
import { cn } from "@/lib/utils"

export interface Passo { rotulo: string; rota?: string }

export function Trilha({ passos, className }: { passos: Passo[]; className?: string }) {
  return (
    <nav aria-label="Você está em" className={cn("no-apresentar text-xs text-muted-foreground", className)}>
      <ol className="flex flex-wrap items-center gap-1">
        {passos.map((p, i) => {
          const ultimo = i === passos.length - 1
          return (
            <li key={`${i}-${p.rotulo}`} className="flex min-w-0 items-center gap-1">
              {i > 0 && <ChevronRight className="size-3 shrink-0" aria-hidden />}
              {p.rota && !ultimo
                ? <a href={`#${p.rota}`} className="max-w-64 truncate hover:text-primary hover:underline">{p.rotulo}</a>
                : <span className={cn("max-w-80 truncate", ultimo && "font-semibold text-foreground")} aria-current={ultimo ? "page" : undefined}>{p.rotulo}</span>}
            </li>
          )
        })}
      </ol>
    </nav>
  )
}
