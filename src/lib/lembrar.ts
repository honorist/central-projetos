// Filtro que a tela lembra entre uma visita e outra (busca, situação, agrupamento): fica
// no navegador deste PC. Se o armazenamento não estiver disponível, vale só na sessão.

import { useState } from "react"

export function useLembrado<T>(chave: string, inicial: T): [T, (v: T) => void] {
  const k = `central-filtro:${chave}`
  const [v, setV] = useState<T>(() => {
    try {
      const s = localStorage.getItem(k)
      return s === null ? inicial : (JSON.parse(s) as T)
    } catch {
      return inicial
    }
  })
  const guardar = (novo: T) => {
    setV(novo)
    try { localStorage.setItem(k, JSON.stringify(novo)) } catch { /* sem armazenamento: só nesta sessão */ }
  }
  return [v, guardar]
}
