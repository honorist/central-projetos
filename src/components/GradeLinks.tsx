// Grade de blocos do Link rápido (13/12/2026): Abrir SAP em destaque no alto e cada site num bloco com o ícone
// e a cor da configuração. Serve ao menu do topo (Item = DropdownMenuItem, que mantém teclado e foco do menu)
// e ao rodapé do menu do celular (sem Item: link e botão simples).
import { createElement, type ReactNode } from "react"
import { AppWindow } from "lucide-react"
import { iconeDoLink, type LinkRapidoCfg } from "@/lib/linksRapidos"
import { cn } from "@/lib/utils"

type PropsItem = { children: ReactNode; asChild?: boolean; onSelect?: () => void; className?: string }

const BLOCO = "flex w-[84px] flex-col items-center gap-1.5 rounded-md p-2 text-center outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring data-[highlighted]:bg-accent"

function Selo({ l }: { l: LinkRapidoCfg }) {
  const icone = createElement(iconeDoLink(l.icone), { className: "size-5 text-current" }) // text-current: o item do menu pintaria de cinza ícone sem cor própria
  return l.cor
    ? <span className="grid size-10 place-items-center rounded-lg" style={{ background: `color-mix(in srgb, ${l.cor} 15%, transparent)`, color: l.cor }}>{icone}</span>
    : <span className="grid size-10 place-items-center rounded-lg bg-muted text-foreground">{icone}</span>
}

export function GradeLinks({ links, sap, aoAbrirSap, Item }: { links: LinkRapidoCfg[]; sap: boolean; aoAbrirSap: () => void; Item?: (p: PropsItem) => ReactNode }) {
  const sapCls = "flex w-full items-center justify-start gap-2 rounded-md px-2 py-1.5 text-sm font-medium outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring data-[highlighted]:bg-accent"
  const botaoSap = Item
    ? <Item onSelect={aoAbrirSap} className={sapCls}><AppWindow className="size-4" />Abrir SAP</Item>
    : <button type="button" onClick={aoAbrirSap} className={sapCls}><AppWindow className="size-4" />Abrir SAP</button>
  const bloco = (l: LinkRapidoCfg) => {
    const a = <a href={l.url} target="_blank" rel="noreferrer" className={cn(BLOCO, Item && "cursor-default")}><Selo l={l} /><span className="line-clamp-2 text-xs leading-tight">{l.rotulo}</span></a>
    return Item ? <Item key={l.url} asChild className={BLOCO}>{a}</Item> : <span key={l.url}>{a}</span>
  }
  return (
    <div className="flex flex-col gap-1">
      {sap && botaoSap}
      {sap && links.length > 0 && <div data-separador className="-mx-1 my-1 h-px bg-border" />}
      {links.length > 0 && <div className="grid grid-cols-3 gap-1">{links.map(bloco)}</div>}
    </div>
  )
}
