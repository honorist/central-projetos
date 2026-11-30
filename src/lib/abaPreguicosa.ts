// Carregamento preguiçoso das abas com segunda chance. O React.lazy guarda a primeira falha do
// import para sempre: em 23/10/2026 o disco travou por minutos, o chunk da aba Integrações não veio
// e a aba ficou "sem abrir" até um F5 manual. Aqui: tenta de novo depois de 1,5 s e, se falhar de
// novo (ou se um chunk sumiu porque houve build novo), recarrega a página uma vez por sessão.

import { lazy, type ComponentType } from "react"

const CHAVE = "central-recarregou-chunk"
const esperar = (ms: number) => new Promise(r => setTimeout(r, ms))

function recarregarUmaVez(): boolean {
  try {
    if (sessionStorage.getItem(CHAVE)) return false
    sessionStorage.setItem(CHAVE, new Date().toISOString())
  } catch { /* sem sessionStorage: recarrega mesmo assim */ }
  window.location.reload()
  return true
}

/** Como `lazy`, mas tenta duas vezes e recarrega a Central se o chunk não vier. */
type Modulo<P> = { default: ComponentType<P> }

export function abaPreguicosa<P extends object>(importar: () => Promise<Modulo<P>>) {
  return lazy<ComponentType<P>>(async (): Promise<Modulo<P>> => {
    try {
      const m = await importar()
      try { sessionStorage.removeItem(CHAVE) } catch { /* ignora */ }
      return m
    } catch (primeiro) {
      await esperar(1500)
      try {
        return await importar()
      } catch (segundo) {
        if (recarregarUmaVez()) return new Promise<Modulo<P>>(() => {}) // a página vai embora; nada a renderizar
        throw segundo instanceof Error ? segundo : primeiro
      }
    }
  })
}

/** Chunk de dependência que sumiu depois de um build novo (evento do Vite): recarrega uma vez. */
export function instalarRecargaDeChunk() {
  window.addEventListener("vite:preloadError", e => {
    if (recarregarUmaVez()) e.preventDefault()
  })
}
