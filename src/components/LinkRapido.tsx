// Link rápido (07/12/2026): no topo, um menu com "Abrir SAP" (abre logado; na nuvem, no PC do trabalho pela ponte) e os sites de uso diário.
// Os endereços vêm de linksRapidos em config/central.json (não ficam no código). No celular a mesma lista
// entra no rodapé do menu ☰ (LinksRapidosCelular). Desde 13/12/2026 os dois mostram a grade de blocos (GradeLinks).

import { Link2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { GradeLinks } from "@/components/GradeLinks"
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
      <DropdownMenuContent align="end" className="w-auto p-2">
        <DropdownMenuLabel>Link rápido</DropdownMenuLabel>
        <GradeLinks links={links} sap={sap} aoAbrirSap={() => { void pedirSap() }} Item={DropdownMenuItem} />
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
    <GradeLinks links={links} sap={sap} aoAbrirSap={() => { void pedirSap() }} />
  )
}
