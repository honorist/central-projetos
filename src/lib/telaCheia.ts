// Modo "Apresentar": o bloco da tela vai para tela cheia (sem o cabeçalho da Central).

import { useRef, useState } from "react"

export function useTelaCheia() {
  const ref = useRef<HTMLDivElement>(null)
  const [cheia, setCheia] = useState(false)
  async function alternar() {
    if (document.fullscreenElement) { await document.exitFullscreen(); setCheia(false); return }
    await ref.current?.requestFullscreen()
    setCheia(true)
    document.addEventListener("fullscreenchange", () => setCheia(!!document.fullscreenElement), { once: true })
  }
  return { ref, cheia, alternar }
}
