// Selo "SAP há 3 h" no título de cada bloco que vem de coleta: de quando é o dado que está na tela.
// Cinza até 24 h, amarelo depois disso, vermelho se a última coleta falhou (com o motivo no title).
// A faixa AvisoDadoVelho (App) avisa no topo; o selo diz, bloco a bloco, de quando é o número.

import { useEffect, useState } from "react"
import { useCentral } from "@/store/useCentral"
import type { Fonte } from "@/lib/tipos"
import { cn } from "@/lib/utils"
import { nomesFonte } from "@/lib/configPublica"

// curto no selo: "Alocados" sem o nome da contratada
const nomes = (): Record<Fonte, string> => ({ ...nomesFonte(), alocados: "Alocados" })

/** "há 12 min", "há 3 h", "há 2 dias". */
function haQuanto(iso: string, agora: number): string {
  const min = Math.max(0, Math.round((agora - Date.parse(iso)) / 60000))
  return min < 60 ? `há ${min} min` : min < 48 * 60 ? `há ${Math.round(min / 60)} h` : `há ${Math.round(min / 1440)} dias`
}

/** O relógio do selo: anda de minuto em minuto ("há 5 min" vira "há 6 min" sem recarregar). */
function useAgora() {
  const [agora, setAgora] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setAgora(Date.now()), 60000)
    return () => clearInterval(t)
  }, [])
  return agora
}

export function SeloColeta({ fonte, className }: { fonte: Fonte; className?: string }) {
  const s = useCentral(st => st.status?.fontes[fonte])
  const agora = useAgora()
  if (!s?.coletadoEm) return <span className={cn("rounded-full bg-muted px-2 py-0.5 text-2xs text-muted-foreground", className)}>{nomes()[fonte]}: sem coleta</span>
  const horas = (agora - Date.parse(s.coletadoEm)) / 3600000
  const quando = new Date(s.coletadoEm).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })
  const cor = !s.ok ? "bg-[var(--selo-perigo-fundo)] text-[var(--selo-perigo-texto)]" : horas > 24 ? "bg-[var(--selo-aviso-fundo)] text-[var(--selo-aviso-texto)]" : "bg-muted text-muted-foreground"
  return (
    <span className={cn("whitespace-nowrap rounded-full px-2 py-0.5 text-2xs font-semibold", cor, className)}
      title={`${nomes()[fonte]} coletado em ${quando}${!s.ok && s.erro ? `\nA última tentativa falhou: ${s.erro}` : ""}`}>
      {nomes()[fonte]} {haQuanto(s.coletadoEm, agora)}{!s.ok ? " · falhou" : ""}
    </span>
  )
}
