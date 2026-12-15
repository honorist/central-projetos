// Menu do celular (02/12/2026): no celular os 8 grupos de menu do topo quebravam em várias linhas e tomavam a tela
// ("impossível navegar"). Abaixo de md o topo fica numa linha com o botão ☰, que abre este painel à esquerda com
// os mesmos grupos e abas do desktop (gruposDoMenu), botões grandes para o dedo, e no fim o que saiu do topo.
// Tocar numa aba navega e fecha o painel.

import { useState, type ReactNode } from "react"
import { Menu } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { gruposDoMenu } from "@/lib/menuAbas"
import { ir } from "@/lib/rota"
import { cn } from "@/lib/utils"
import type { Aba, SubAba } from "./BarraAbas"

export function MenuCelular({ abas, ativa, subAbas = {}, sub, rodape }: {
  abas: readonly Aba[]; ativa: string; subAbas?: Record<string, SubAba[]>; sub?: string
  /** o que saiu do topo no celular (Atualizar tudo, Exibição) */
  rodape?: ReactNode
}) {
  const [aberto, setAberto] = useState(false)
  const irPara = (caminho: string) => { setAberto(false); ir(caminho) }
  const item = (chave: string, Icone: Aba["icone"], rotulo: string, aqui: boolean, onClick: () => void, recuo = false) => (
    <button key={chave} type="button" onClick={onClick} aria-current={aqui ? "page" : undefined}
      className={cn("flex w-full items-center gap-3 rounded-lg px-3 py-3 text-left text-[15px] font-semibold", recuo && "pl-9 text-sm",
        aqui ? "bg-primary text-primary-foreground" : "text-foreground hover:bg-accent active:bg-accent")}>
      <Icone className="size-5 shrink-0" />{rotulo}
    </button>
  )
  return (
    <>
      <button type="button" onClick={() => setAberto(true)} aria-label="Abrir o menu" title="Menu"
        className="inline-flex size-10 shrink-0 items-center justify-center rounded-lg hover:bg-accent md:hidden">
        <Menu className="size-6" />
      </button>
      <Dialog open={aberto} onOpenChange={setAberto}>
        <DialogContent className="top-0 left-0 flex h-dvh w-[85vw] max-w-80 translate-x-0 translate-y-0 flex-col gap-0 rounded-none border-0 border-r p-0 sm:max-w-80 data-[state=closed]:zoom-out-100 data-[state=open]:zoom-in-100">
          <DialogTitle className="border-b px-4 py-4 text-base">Central de Projetos</DialogTitle>
          <DialogDescription className="sr-only">Abas da Central</DialogDescription>
          <nav className="flex-1 overflow-y-auto px-2 py-2" aria-label="Abas da Central">
            {gruposDoMenu(abas).map(g => (
              <div key={g.grupo} className="py-1">
                {!g.direto && <p className="px-3 pt-2 pb-1 text-2xs font-bold tracking-wide text-muted-foreground uppercase">{g.grupo}</p>}
                {g.abas.flatMap(a => [
                  item(a.id, a.icone, a.rotulo, a.id === ativa && !sub, () => irPara(`/${a.id}`)),
                  ...(subAbas[a.id] ?? []).map(s => item(`${a.id}/${s.id}`, s.icone, s.rotulo, a.id === ativa && sub === s.id,
                    () => (s.janela ? (setAberto(false), window.open(s.janela.url, s.janela.nome)) : irPara(`/${a.id}/${s.id}`)), true)),
                ])}
              </div>
            ))}
          </nav>
          {rodape && <div className="space-y-2 border-t p-3">{rodape}</div>}
        </DialogContent>
      </Dialog>
    </>
  )
}
