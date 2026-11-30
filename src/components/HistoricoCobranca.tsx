// Ao lado do Cobrar (29/11/2026): quantas vezes o item já foi cobrado (só as achadas nos Itens Enviados)
// e, em amarelo, o rascunho que ainda não saiu.

import { rotuloHistorico, type historicoDoItem } from "@/lib/cobrados"

export function HistoricoCobranca({ h, hoje }: { h: ReturnType<typeof historicoDoItem>; hoje: string }) {
  const r = rotuloHistorico(h, hoje)
  if (!r.enviado && !r.pendente) return null
  return (
    <span className="mt-0.5 block text-3xs leading-tight">
      {r.enviado && <span className="block text-muted-foreground" title={`última: ${h.enviadas.at(-1)?.assunto ?? ""}`}>{r.enviado}</span>}
      {r.pendente && <span className="block font-semibold text-[var(--selo-aviso-texto-forte)]" title="Criado na Central, mas não achado nos Itens Enviados do Outlook">{r.pendente}</span>}
    </span>
  )
}
