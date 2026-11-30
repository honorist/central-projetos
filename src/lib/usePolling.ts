// Consulta periódica que respeita a aba: roda já e a cada `ms` enquanto a aba está visível;
// com a aba em segundo plano (document.hidden) para, e ao voltar roda na hora. Substitui os
// setInterval soltos das telas, que continuavam batendo no servidor com a Central minimizada.

import { useEffect, useRef } from "react"

/** msOculta: com a aba em segundo plano, em vez de parar, roda neste ritmo mais lento (os avisos do Windows usam). */
export function usePolling(fn: () => void | Promise<unknown>, ms: number, ativo = true, msOculta?: number) {
  const ref = useRef(fn)
  useEffect(() => { ref.current = fn }) // sempre a função mais recente, sem reiniciar o intervalo
  useEffect(() => {
    if (!ativo) return
    let t: ReturnType<typeof setInterval> | null = null
    const rodar = () => { void ref.current() }
    const desligar = () => { if (t) { clearInterval(t); t = null } }
    const ligar = (intervalo: number, ja: boolean) => { desligar(); if (ja) rodar(); t = setInterval(rodar, intervalo) }
    const visibilidade = () => {
      if (!document.hidden) ligar(ms, true)
      else if (msOculta) ligar(msOculta, false)
      else desligar()
    }
    visibilidade()
    document.addEventListener("visibilitychange", visibilidade)
    return () => { desligar(); document.removeEventListener("visibilitychange", visibilidade) }
  }, [ms, ativo, msOculta])
}
