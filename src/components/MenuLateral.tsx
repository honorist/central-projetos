// Menu lateral (R3 da reformulação, 14/12/2026): os 5 destinos à esquerda, no lugar das abas do topo.
// No desktop fica fixo ao lado da tela e recolhe para só os ícones (lembrado neste PC); no celular a mesma
// lista abre na gaveta do botão ☰ (MenuCelular). Cores e formas são as das abas de antes: item aberto em
// bg-primary, o resto em texto apagado com fundo de destaque ao passar o mouse.

import { useEffect, useState } from "react"
import type { LucideIcon } from "lucide-react"
import { ChartColumn, CheckSquare, ClipboardList, FileText, FolderKanban, HardHat, IdCard, Lightbulb, Network, PanelLeftClose, PanelLeftOpen, PlugZap, Presentation, ShieldAlert, Sunrise, TreePine, UsersRound, Wallet, Workflow, Wrench } from "lucide-react"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { ATALHO_TELA } from "@/lib/acesso"
import { mostraTitulo, type DestinoMenu, type ItemMenu } from "@/lib/menuLateral"
import { ir } from "@/lib/rota"
import { cn } from "@/lib/utils"

const ICONE: Record<string, LucideIcon> = {
  hoje: Sunrise, tarefas: CheckSquare, projetos: FolderKanban, estudos: Lightbulb, "estudo-destaque": TreePine, "projetos/report": ChartColumn,
  financeiro: Wallet, zeev: Workflow, documentos: FileText, status: Presentation, terceiros: HardHat, demandas: Wrench,
  alocados: ClipboardList, "projetos/pessoas": UsersRound, "projetos/apps": ShieldAlert, orientacoes: IdCard, reunioes: Network, integracoes: PlugZap,
}
const ATALHO_DE: Record<string, string> = Object.fromEntries(Object.entries(ATALHO_TELA).map(([letra, id]) => [id, `g ${letra}`]))

/** Abre o item: navega, ou abre o outro app na janela dele. */
function abrirItem(i: ItemMenu) {
  if (i.janela) window.open(i.janela.url, i.janela.nome)
  else ir(i.rota)
}

/**
 * A lista dos destinos, a mesma no desktop e no celular. recolhido = só os ícones (nome no balão);
 * grande = botões maiores para o dedo (gaveta do celular).
 */
export function ListaMenu({ menu, ativa, recolhido = false, grande = false, aoAbrir }: {
  menu: DestinoMenu[]; ativa: string; recolhido?: boolean; grande?: boolean
  /** além de abrir (a gaveta do celular fecha) */
  aoAbrir?: () => void
}) {
  const botao = (i: ItemMenu) => {
    const aqui = i.chave === ativa
    const Icone = ICONE[i.chave] ?? FolderKanban
    const atalho = ATALHO_DE[i.chave]
    const el = (
      <button key={i.chave} type="button" onClick={() => { aoAbrir?.(); abrirItem(i) }} aria-current={aqui ? "page" : undefined}
        aria-label={recolhido ? i.rotulo : undefined}
        title={recolhido ? undefined : atalho ? `${i.rotulo} (${atalho})` : undefined}
        className={cn("flex w-full items-center gap-3 rounded-lg text-left font-semibold transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
          grande ? "px-3 py-3 text-[15px]" : "px-3 py-2 text-sm",
          recolhido && "justify-center px-0",
          i.recuado && !recolhido && (grande ? "pl-9 text-sm" : "pl-9 text-xs"),
          aqui ? "bg-primary text-primary-foreground" : grande ? "text-foreground hover:bg-accent active:bg-accent" : "text-muted-foreground hover:bg-accent hover:text-accent-foreground")}>
        <Icone className={cn("shrink-0", grande ? "size-5" : "size-4")} />
        {!recolhido && <span className="truncate">{i.rotulo}</span>}
      </button>
    )
    if (!recolhido) return el
    return (
      <Tooltip key={i.chave}>
        <TooltipTrigger asChild>{el}</TooltipTrigger>
        <TooltipContent side="right">{i.rotulo}{atalho && <span className="ml-2 opacity-70">{atalho}</span>}</TooltipContent>
      </Tooltip>
    )
  }
  return (
    <>
      {menu.map((d, n) => (
        <div key={d.destino} role="group" aria-label={d.destino} className="py-1">
          {recolhido
            ? n > 0 && <div aria-hidden className="mx-2 my-1 h-px bg-border" />
            : mostraTitulo(d) && <p className="px-3 pt-2 pb-1 text-2xs font-bold tracking-wide text-muted-foreground uppercase">{d.destino}</p>}
          {d.secoes.map((s, j) => (
            <div key={s.titulo ?? `s${j}`} className="space-y-0.5">
              {!recolhido && s.titulo && <p className="px-3 pt-2 pb-0.5 text-xs font-semibold text-muted-foreground">{s.titulo}</p>}
              {/* seção sem título depois de outra com título: um traço separa, para não parecer parte dela */}
              {!recolhido && !s.titulo && j > 0 && <div aria-hidden className="mx-3 my-1.5 h-px bg-border" />}
              {s.itens.map(botao)}
            </div>
          ))}
        </div>
      ))}
    </>
  )
}

const CHAVE_RECOLHIDO = "central-menu-recolhido"

/** O menu à esquerda no desktop (some abaixo de md, onde o ☰ abre a gaveta). */
export function MenuLateral({ menu, ativa }: { menu: DestinoMenu[]; ativa: string }) {
  const [recolhido, setRecolhido] = useState(() => { try { return localStorage.getItem(CHAVE_RECOLHIDO) === "1" } catch { return false } })
  useEffect(() => { try { localStorage.setItem(CHAVE_RECOLHIDO, recolhido ? "1" : "0") } catch { /* só nesta sessão */ } }, [recolhido])
  const Alternar = recolhido ? PanelLeftOpen : PanelLeftClose
  return (
    <aside aria-label="Menu da Central"
      className={cn("no-apresentar sticky top-[var(--altura-topo,0px)] hidden h-[calc(100dvh-var(--altura-topo,0px))] shrink-0 flex-col border-r bg-card transition-[width] duration-200 md:flex",
        recolhido ? "w-14" : "w-[250px]")}>
      <nav className="flex-1 overflow-y-auto px-2 py-2" aria-label="Destinos da Central">
        <ListaMenu menu={menu} ativa={ativa} recolhido={recolhido} />
      </nav>
      <button type="button" onClick={() => setRecolhido(r => !r)} aria-expanded={!recolhido}
        title={recolhido ? "Abrir o menu" : "Recolher o menu"}
        className={cn("flex items-center gap-3 border-t px-5 py-2.5 text-xs font-semibold text-muted-foreground hover:bg-accent hover:text-accent-foreground", recolhido && "justify-center px-0")}>
        <Alternar className="size-4 shrink-0" />{!recolhido && "Recolher o menu"}
      </button>
    </aside>
  )
}
