// Revisão da proposta da IA antes de gravar (29/11/2026, decisão do usuário: "eu reviso antes"). Decisões,
// combinados (o quê, quem, até quando) e riscos, todos editáveis; nada vira nota ou tarefa sem o Gravar.

import { useState } from "react"
import { Loader2, Plus, Save, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import type { Organizacao } from "@/lib/api"

const campo = "w-full rounded-md border bg-background px-2 py-1 text-sm"

function Lista({ titulo, itens, aoMudar, vazio }: { titulo: string; itens: string[]; aoMudar: (v: string[]) => void; vazio: string }) {
  return (
    <section>
      <h3 className="mb-1 text-xs font-bold uppercase tracking-wide text-muted-foreground">{titulo}</h3>
      {!itens.length && <p className="text-xs text-muted-foreground">{vazio}</p>}
      <div className="space-y-1">
        {itens.map((x, i) => (
          <div key={i} className="flex items-center gap-1">
            <input aria-label={`${titulo} ${i + 1}`} className={campo} value={x} onChange={e => aoMudar(itens.map((y, k) => (k === i ? e.target.value : y)))} />
            <button type="button" className="rounded p-1 text-muted-foreground hover:bg-secondary" aria-label={`Tirar ${titulo.toLowerCase()} ${i + 1}`} onClick={() => aoMudar(itens.filter((_, k) => k !== i))}><X className="size-4" /></button>
          </div>
        ))}
      </div>
      <Button size="sm" variant="ghost" className="mt-1 h-7 px-2 text-xs" onClick={() => aoMudar([...itens, ""])}><Plus className="size-3.5" />adicionar</Button>
    </section>
  )
}

export function RevisarOrganizacao({ proposta, aoGravar, aoFechar }: {
  proposta: Organizacao
  aoGravar: (o: Organizacao) => Promise<void>
  aoFechar: () => void
}) {
  const [o, setO] = useState<Organizacao>(proposta)
  const [gravando, setGravando] = useState(false)
  const mudaComb = (i: number, x: Partial<Organizacao["combinados"][number]>) => setO({ ...o, combinados: o.combinados.map((c, k) => (k === i ? { ...c, ...x } : c)) })
  async function gravar() {
    setGravando(true)
    try {
      // linhas em branco não entram
      await aoGravar({
        decisoes: o.decisoes.map(x => x.trim()).filter(Boolean),
        riscos: o.riscos.map(x => x.trim()).filter(Boolean),
        combinados: o.combinados.map(c => ({ texto: c.texto.trim(), quem: c.quem?.trim() || null, prazo: c.prazo || null })).filter(c => c.texto),
      })
    } finally {
      setGravando(false)
    }
  }
  return (
    <Dialog open onOpenChange={a => !a && !gravando && aoFechar()}>
      <DialogContent className="flex max-h-[90vh] flex-col gap-3 sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Revisar antes de gravar</DialogTitle>
          <DialogDescription>A IA organizou o texto. Corrija, tire ou acrescente. Cada combinado vira uma tarefa do projeto.</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1">
          <Lista titulo="Decisões" itens={o.decisoes} aoMudar={v => setO({ ...o, decisoes: v })} vazio="Nenhuma decisão encontrada." />
          <section>
            <h3 className="mb-1 text-xs font-bold uppercase tracking-wide text-muted-foreground">Combinados</h3>
            {!o.combinados.length && <p className="text-xs text-muted-foreground">Nenhum combinado encontrado.</p>}
            {!!o.combinados.length && (
              <div className="grid grid-cols-[1fr_11rem_9.5rem_auto] items-center gap-1 text-2xs text-muted-foreground">
                <span>O quê</span><span>Quem</span><span>Até</span><span />
              </div>
            )}
            <div className="space-y-1">
              {o.combinados.map((c, i) => (
                <div key={i} className="grid grid-cols-[1fr_11rem_9.5rem_auto] items-center gap-1">
                  <input aria-label={`Combinado ${i + 1}`} className={campo} value={c.texto} onChange={e => mudaComb(i, { texto: e.target.value })} />
                  <input aria-label={`Quem faz o combinado ${i + 1}`} className={campo} value={c.quem ?? ""} placeholder="eu" onChange={e => mudaComb(i, { quem: e.target.value })} />
                  <span className="relative">
                    <input type="date" aria-label={`Prazo do combinado ${i + 1}`} className={campo} value={c.prazo ?? ""} onChange={e => mudaComb(i, { prazo: e.target.value || null })} />
                    {!c.prazo && <span className="pointer-events-none absolute right-8 top-1/2 -translate-y-1/2 rounded bg-[var(--selo-aviso-fundo)] px-1 text-3xs text-[var(--selo-aviso-texto-forte)]">sem prazo</span>}
                  </span>
                  <button type="button" className="rounded p-1 text-muted-foreground hover:bg-secondary" aria-label={`Tirar combinado ${i + 1}`} onClick={() => setO({ ...o, combinados: o.combinados.filter((_, k) => k !== i) })}><X className="size-4" /></button>
                </div>
              ))}
            </div>
            <Button size="sm" variant="ghost" className="mt-1 h-7 px-2 text-xs" onClick={() => setO({ ...o, combinados: [...o.combinados, { texto: "", quem: null, prazo: null }] })}><Plus className="size-3.5" />adicionar</Button>
          </section>
          <Lista titulo="Riscos" itens={o.riscos} aoMudar={v => setO({ ...o, riscos: v })} vazio="Nenhum risco encontrado." />
        </div>
        <div className="flex items-center gap-2">
          <Button onClick={gravar} disabled={gravando}>{gravando ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}Gravar</Button>
          <Button variant="outline" onClick={aoFechar} disabled={gravando}>Cancelar</Button>
          <p className="ml-auto text-xs text-muted-foreground">Quem vazio ou "eu": a tarefa é sua. Sem prazo: fica marcada "sem prazo".</p>
        </div>
      </DialogContent>
    </Dialog>
  )
}
