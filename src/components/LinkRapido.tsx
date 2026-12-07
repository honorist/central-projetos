// Link rápido (07/12/2026): no topo, um menu com "Abrir SAP" (abre logado; na nuvem, no PC do trabalho pela ponte) e os sites de uso diário.
// Os endereços vêm de linksRapidos em config/central.json (não ficam no código). No celular a mesma lista
// entra no rodapé do menu ☰ (LinksRapidosCelular).

import { AppWindow, ExternalLink, Link2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { abrirSap } from "@/lib/api"
import { config, linksRapidos, podeAbrirSap } from "@/lib/configPublica"

async function pedirSap() {
  const id = toast.loading(config().noPc ? "Abrindo o SAP e entrando..." : "Pedindo ao PC do trabalho para abrir o SAP e entrar...")
  try {
    const r = await abrirSap()
    toast.success(r.jaEstava ? "O SAP já estava aberto e logado no PC" : "SAP aberto e logado no PC", { id })
  } catch (e) {
    toast.error(e instanceof Error ? e.message : "Não deu para abrir o SAP", { id })
  }
}

export function LinkRapido() {
  const links = linksRapidos()
  const sap = podeAbrirSap()
  if (!sap && links.length === 0) return null
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" title="Link rápido: SAP e os sites de uso diário" className="gap-1.5">
          <Link2 className="size-4" /><span className="hidden xl:inline">Link rápido</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-56">
        <DropdownMenuLabel>Link rápido</DropdownMenuLabel>
        {sap && (
          <DropdownMenuItem onSelect={() => { void pedirSap() }} className="gap-2">
            <AppWindow className="size-4" />Abrir SAP
          </DropdownMenuItem>
        )}
        {sap && links.length > 0 && <DropdownMenuSeparator />}
        {links.map(l => (
          <DropdownMenuItem key={l.url} asChild className="gap-2">
            <a href={l.url} target="_blank" rel="noreferrer"><ExternalLink className="size-4" />{l.rotulo}</a>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** A mesma lista para o rodapé do menu do celular. */
export function LinksRapidosCelular() {
  const links = linksRapidos()
  const sap = podeAbrirSap()
  if (!sap && links.length === 0) return null
  return (
    <div className="flex flex-wrap items-center gap-2">
      {sap && <Button variant="outline" size="sm" onClick={() => { void pedirSap() }}><AppWindow className="size-4" />Abrir SAP</Button>}
      {links.map(l => (
        <Button key={l.url} variant="outline" size="sm" asChild>
          <a href={l.url} target="_blank" rel="noreferrer"><ExternalLink className="size-4" />{l.rotulo}</a>
        </Button>
      ))}
    </div>
  )
}
