// Painel lateral padrão da Central (OS do Zeev, RC, documento, FAST): abre por cima, à
// direita, com cabeçalho fixo, botões de ação e o conteúdo rolando. Também o botão de
// fixar o item no topo da Hoje e o de imprimir/salvar em PDF só o painel.

import { useState, type ReactNode } from "react"
import { Loader2, Pin, PinOff, Printer } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { useCentral } from "@/store/useCentral"
import { useShallow } from "zustand/react/shallow"
import type { Fixado } from "@/lib/tipos"
import { cn } from "@/lib/utils"

export function PainelLateral({ titulo, subtitulo, acoes, children, onFechar, largo }: {
  titulo: ReactNode
  subtitulo?: ReactNode
  acoes?: ReactNode
  children: ReactNode
  onFechar: () => void
  largo?: boolean
}) {
  return (
    <Dialog open onOpenChange={a => !a && onFechar()}>
      <DialogContent data-imprimir className={cn("top-0 left-auto right-0 flex h-dvh max-h-dvh w-full max-w-none translate-x-0 translate-y-0 flex-col gap-0 rounded-none border-l p-0", largo ? "sm:max-w-5xl" : "sm:max-w-3xl")}>
        <DialogHeader className="border-b p-4 pr-12 text-left">
          <DialogTitle className="flex flex-wrap items-center gap-2">
            {titulo}
            <span className="ml-auto flex flex-wrap gap-1.5 print:hidden">
              {acoes}
              <Button size="sm" variant="ghost" title="Imprimir ou salvar em PDF só este painel" onClick={() => imprimirPainel()}><Printer className="size-4" /></Button>
            </span>
          </DialogTitle>
          {subtitulo && <DialogDescription>{subtitulo}</DialogDescription>}
        </DialogHeader>
        <div className="flex-1 space-y-5 overflow-y-auto p-4 text-sm print:overflow-visible">{children}</div>
      </DialogContent>
    </Dialog>
  )
}

/** Imprime só o painel aberto (o CSS de impressão esconde o resto da Central). */
function imprimirPainel() {
  document.body.classList.add("imprimindo-painel")
  const limpar = () => { document.body.classList.remove("imprimindo-painel"); window.removeEventListener("afterprint", limpar) }
  window.addEventListener("afterprint", limpar)
  window.print()
}

/** Fixa (ou solta) o item no topo da Hoje; vale em todos os PCs. */
export function BotaoFixar({ item }: { item: Omit<Fixado, "id" | "criadoEm" | "atualizadoEm"> }) {
  const { fixados, criar, remover } = useCentral(useShallow(s => ({ fixados: s.fixados, criar: s.criar, remover: s.remover })))
  const atual = fixados.find(f => f.tipo === item.tipo && f.chave === item.chave)
  const [gravando, setGravando] = useState(false)
  const alternar = async () => {
    if (gravando) return
    setGravando(true)
    try { await (atual ? remover("fixados", atual.id) : criar("fixados", item)) } finally { setGravando(false) }
  }
  return (
    <Button size="sm" variant={atual ? "secondary" : "ghost"} disabled={gravando} title={atual ? "Soltar do topo da Hoje" : "Fixar no topo da Hoje"} onClick={alternar}>
      {gravando ? <Loader2 className="size-4 animate-spin" /> : atual ? <PinOff className="size-4" /> : <Pin className="size-4" />}{atual ? "Fixado" : "Fixar"}
    </Button>
  )
}

/** Título de seção dentro do painel. */
export function SecaoPainel({ titulo, acao, children }: { titulo: string; acao?: ReactNode; children: ReactNode }) {
  return (
    <section>
      <div className="mb-2 flex items-center gap-2"><h3 className="titulo-secao text-xs">{titulo}</h3><div className="ml-auto">{acao}</div></div>
      {children}
    </section>
  )
}
