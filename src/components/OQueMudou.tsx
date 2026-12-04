// "O que mudou" (04/12/2026): as notas de cada versão, lidas de versoes.json (a mesma lista que trava o build).
// O sino de Novidades continua sendo só mudança de dados; aqui é o que mudou no aplicativo.

import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { data } from "@/lib/format"
import { NOTAS } from "@/lib/useNotasDeVersao"
import { rotuloVersao } from "@/lib/versao"

/** novas: as versões que levam a etiqueta "novo" (quem chama marca como vistas ao fechar). */
export function OQueMudou({ aberto, novas, aoFechar }: { aberto: boolean; novas: string[]; aoFechar: () => void }) {
  return (
    <Dialog open={aberto} onOpenChange={a => !a && aoFechar()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>O que mudou</DialogTitle>
          <DialogDescription>As mudanças de cada versão da Central, da mais nova para a mais antiga.</DialogDescription>
        </DialogHeader>
        {NOTAS.length === 0 && <p className="text-sm text-muted-foreground">Ainda não há nota de versão.</p>}
        <ol className="space-y-5">
          {NOTAS.map(n => (
            <li key={n.versao}>
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <span className="text-base font-bold tabular-nums">{rotuloVersao(n.versao)}</span>
                {novas.includes(n.versao) && <span className="rounded-full bg-primary px-1.5 py-0.5 text-2xs font-bold text-primary-foreground">novo</span>}
                <span className="text-xs text-muted-foreground">{data(n.data)}</span>
              </div>
              <p className="mt-0.5 text-sm font-semibold">{n.titulo}</p>
              <ul className="mt-1.5 list-disc space-y-1 pl-5 text-sm">
                {n.itens.map((t, i) => <li key={i}>{t}</li>)}
              </ul>
            </li>
          ))}
        </ol>
      </DialogContent>
    </Dialog>
  )
}
