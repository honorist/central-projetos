// Faixa no topo quando a sessão do Zeev caiu (29/11/2026): o servidor confere de hora em hora; aqui só se lê
// o resultado (a cada 5 min). "Entrar" abre a janela de login manual do Zeev. A Central nunca loga sozinha.

import { useQuery } from "@tanstack/react-query"
import { AlertTriangle } from "lucide-react"
import { toast } from "sonner"
import * as api from "@/lib/api"

type Sessao = Awaited<ReturnType<typeof api.sessoes>>[number]

export function AvisoSessao() {
  const { data: lista = [] } = useQuery<Sessao[]>({ queryKey: ["sessoes"], queryFn: api.sessoes, refetchInterval: 5 * 60000, refetchOnWindowFocus: true })
  const caidas = lista.filter(s => s.estado === "vencida")
  if (!caidas.length) return null
  return (
    <div className="no-apresentar flex w-full items-center gap-2 border-b border-[#F2B705] bg-[#FFF8DB] px-4 py-1.5 text-xs text-[var(--selo-aviso-texto-forte)]">
      <AlertTriangle className="size-3.5 shrink-0" />
      <span className="truncate">{caidas.map(s => s.texto).join(" · ")}</span>
      {caidas.some(s => s.sistema === "Zeev") && (
        <button type="button" className="ml-auto shrink-0 font-semibold underline"
          onClick={async () => { try { await api.entrarZeev(); toast.info("Janela de login do Zeev aberta: entre com usuário, senha e código.") } catch (e) { toast.error((e as Error).message) } }}>
          Entrar no Zeev
        </button>
      )}
    </div>
  )
}
