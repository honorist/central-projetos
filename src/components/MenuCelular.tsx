// Menu do celular (02/12/2026): abaixo de md o topo fica numa linha com o botão ☰, que abre esta gaveta à
// esquerda com o mesmo menu lateral do desktop (os 5 destinos, desde 14/12/2026), botões grandes para o dedo,
// e no fim o que saiu do topo. Tocar num item navega e fecha a gaveta.

import { useState, type ReactNode } from "react"
import { Menu } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import type { DestinoMenu } from "@/lib/menuLateral"
import { ListaMenu } from "./MenuLateral"

export function MenuCelular({ menu, ativa, rodape }: {
  menu: DestinoMenu[]; ativa: string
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
          <nav className="flex-1 overflow-y-auto px-2 py-2" aria-label="Destinos da Central">
            <ListaMenu menu={menu} ativa={ativa} grande aoAbrir={() => setAberto(false)} />
          </nav>
          {rodape && <div className="space-y-2 border-t p-3">{rodape}</div>}
        </DialogContent>
      </Dialog>
    </>
  )
}
