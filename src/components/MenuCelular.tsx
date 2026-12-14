// Menu do celular (02/12/2026): abaixo de md o topo fica numa linha com o botão ☰, que abre esta gaveta à
// esquerda com o mesmo menu lateral do desktop (os 5 destinos, desde 14/12/2026), botões grandes para o dedo,
// e no fim o que saiu do topo. Desde a v0.26.0 com os grupos recolhíveis, Fixados, Recentes e os números do menu. Tocar num item navega e fecha a gaveta.

import { useState, type ReactNode } from "react"
import { Menu } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import type { DestinoMenu } from "@/lib/menuLateral"
import { NavMenu } from "./MenuLateral"

export function MenuCelular({ menu, ativa, contadores, rodape }: {
  menu: DestinoMenu[]; ativa: string
  /** número de pendências por item (o mesmo do menu do desktop) */
  contadores?: Partial<Record<string, number>>
  /** o que saiu do topo no celular (Atualizar tudo, Exibição) */
  rodape?: ReactNode
}) {
  const [aberto, setAberto] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setAberto(true)} aria-label="Abrir o menu" title="Menu"
        className="inline-flex size-10 shrink-0 items-center justify-center rounded-lg hover:bg-accent md:hidden">
        <Menu className="size-6" />
      </button>
      <Dialog open={aberto} onOpenChange={setAberto}>
        <DialogContent className="top-0 left-0 flex h-dvh w-[85vw] max-w-80 translate-x-0 translate-y-0 flex-col gap-0 rounded-none border-0 border-r p-0 sm:max-w-80 data-[state=closed]:zoom-out-100 data-[state=open]:zoom-in-100">
          <DialogTitle className="border-b px-4 py-4 text-base">Central de Projetos</DialogTitle>
          <DialogDescription className="sr-only">Destinos da Central</DialogDescription>
          {/* grupos que abrem e fecham, números e sombra de "tem mais" iguais aos do desktop */}
          <NavMenu menu={menu} ativa={ativa} contadores={contadores} grande aoAbrir={() => setAberto(false)} />
          {rodape && <div className="space-y-2 border-t p-3">{rodape}</div>}
        </DialogContent>
      </Dialog>
    </>
  )
}
