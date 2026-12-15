// Barra das abas no topo, em menus por grupo: Hoje | Projetos ▾ | Documentos ▾ | Compras e contratos ▾ |
// Alocados | Meu dia ▾ | Integrações (grupo de uma aba só vira botão direto; grupos de 26/11/2026).
// Sempre cabe numa linha (antes as 12 abas passavam da borda e era preciso rolar para a direita, pedido do
// usuário de 05/11/2026). O botão do grupo mostra a aba em que você está.

import type { LucideIcon } from "lucide-react"
import { Check, ChevronDown, FileSignature } from "lucide-react"
import { ir } from "@/lib/rota"
import { gruposDoMenu, rotuloDoGrupo } from "@/lib/menuAbas"
import { cn } from "@/lib/utils"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"

/** secao: abas do mesmo assunto dentro do grupo, sob um título no menu (ex.: Contratos → Financeiro e Terceiros) */
export interface Aba { id: string; rotulo: string; icone: LucideIcon; grupo: string; secao?: string }
/** Sub-área de uma aba, que entra no menu como item direto (ex.: Report mensal e Pessoas, de Projetos). */
export interface SubAba { id: string; rotulo: string; icone: LucideIcon
  /** atalho que abre outro app numa janela própria em vez de navegar (ex.: Gestão FEL do estudo em destaque) */
  janela?: { url: string; nome: string } }

const estilo = (ativo: boolean) => cn(
  "flex items-center gap-2 whitespace-nowrap rounded-full px-4 py-2 text-sm font-semibold transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
  ativo ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent hover:text-accent-foreground data-[state=open]:bg-accent",
)

export function BarraAbas({ abas, ativa, atalhos, subAbas = {}, sub }: {
  abas: readonly Aba[]; ativa: string; atalhos: Record<string, string>
  /** sub-áreas por aba, que viram itens diretos do menu, logo abaixo da aba */
  subAbas?: Record<string, SubAba[]>
  /** sub-área aberta da aba ativa */
  sub?: string
}) {
  const subAtiva = (subAbas[ativa] ?? []).find(s => s.id === sub)
  // atalho por aba ("g z"): o mapa vem como letra -> aba
  const atalhoDe = Object.fromEntries(Object.entries(atalhos).map(([letra, id]) => [id, `g ${letra}`]))
  return (
    // no celular (abaixo de md) as abas ficam no menu ☰ (MenuCelular), 02/12/2026
    <nav className="hidden w-full flex-wrap items-center gap-1 md:flex" role="tablist" aria-label="Abas da Central">
      {gruposDoMenu(abas).map((g, i) => {
        const doGrupo = g.abas.some(a => a.id === ativa)
        const Icone = (doGrupo && subAtiva?.icone) || (g.abas.find(a => a.id === ativa) ?? g.abas[0]).icone
        return (
          <span key={g.grupo} className="flex items-center gap-1">
            {i > 0 && <span aria-hidden className="mx-1 h-6 w-px bg-border" />}
            {g.direto ? (
              <button type="button" role="tab" aria-selected={doGrupo} aria-current={doGrupo ? "page" : undefined}
                title={atalhoDe[g.abas[0].id] ? `${g.abas[0].rotulo} (${atalhoDe[g.abas[0].id]})` : undefined}
                onClick={() => ir(`/${g.abas[0].id}`)} className={estilo(doGrupo)}>
                <Icone className="size-4" />{g.abas[0].rotulo}
              </button>
            ) : (
              <DropdownMenu modal={false}>
                <DropdownMenuTrigger role="tab" aria-selected={doGrupo} aria-current={doGrupo ? "page" : undefined} className={estilo(doGrupo)}>
                  <Icone className="size-4" />{rotuloDoGrupo(g, ativa, subAtiva?.rotulo)}<ChevronDown className="size-3.5 opacity-70" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="min-w-56">
                  {g.abas.flatMap((a, j) => {
                    const aqui = a.id === ativa && !subAtiva
                    const anterior = g.abas[j - 1] as Aba | undefined
                    // começo de uma seção: título dela (não clicável); fim da seção: um separador
                    const titulo = a.secao && a.secao !== anterior?.secao
                      ? [<DropdownMenuLabel key={`secao-${a.secao}`} className="flex items-center gap-2 text-xs uppercase tracking-wide text-muted-foreground"><FileSignature className="size-4" />{a.secao}</DropdownMenuLabel>] : []
                    const fim = !a.secao && anterior?.secao ? [<DropdownMenuSeparator key={`fim-${anterior.secao}`} />] : []
                    return [
                      ...fim, ...titulo,
                      <DropdownMenuItem key={a.id} onSelect={() => ir(`/${a.id}`)} className={cn("gap-2", a.secao && "pl-7", aqui && "font-semibold text-primary")}>
                        <a.icone className="size-4" />{a.rotulo}
                        {aqui && <Check className="size-3.5" />}
                        {atalhoDe[a.id] && <DropdownMenuShortcut>{atalhoDe[a.id]}</DropdownMenuShortcut>}
                      </DropdownMenuItem>,
                      // sub-áreas logo abaixo da aba, um pouco recuadas
                      ...(subAbas[a.id] ?? []).map(s => {
                        const naSub = a.id === ativa && sub === s.id
                        return (
                          <DropdownMenuItem key={`${a.id}/${s.id}`} onSelect={() => s.janela ? window.open(s.janela.url, s.janela.nome) : ir(`/${a.id}/${s.id}`)} className={cn("gap-2 pl-7", naSub && "font-semibold text-primary")}>
                            <s.icone className="size-4" />{s.rotulo}
                            {naSub && <Check className="size-3.5" />}
                          </DropdownMenuItem>
                        )
                      }),
                    ]
                  })}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </span>
        )
      })}
    </nav>
  )
}
