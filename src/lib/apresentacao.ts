// Modo apresentação da página do projeto: a Central inteira em tela cheia, sem o cabeçalho e o menu,
// letra maior (classe .apresentacao no <html>, ver index.css). Diferente do useTelaCheia (lib/telaCheia),
// que põe só um bloco em tela cheia: aqui os diálogos e as dicas continuam aparecendo.

import { useEffect, useState } from "react"

const CLASSE = "apresentacao"

export function useApresentacao() {
  const [ativo, setAtivo] = useState(() => document.documentElement.classList.contains(CLASSE))
  useEffect(() => {
    // Esc do navegador sai da tela cheia: tira a classe junto
    const mudou = () => {
      const cheia = !!document.fullscreenElement
      document.documentElement.classList.toggle(CLASSE, cheia)
      setAtivo(cheia)
    }
    document.addEventListener("fullscreenchange", mudou)
    // saiu da página do projeto apresentando: volta ao normal
    return () => {
      document.removeEventListener("fullscreenchange", mudou)
      if (document.documentElement.classList.contains(CLASSE)) {
        document.documentElement.classList.remove(CLASSE)
        if (document.fullscreenElement) void document.exitFullscreen()
      }
    }
  }, [])
  async function alternar() {
    if (document.fullscreenElement) { await document.exitFullscreen(); return }
    try {
      await document.documentElement.requestFullscreen()
    } catch {
      // sem permissão de tela cheia: apresenta assim mesmo, só sem esconder a barra do navegador
      document.documentElement.classList.add(CLASSE)
      setAtivo(true)
    }
  }
  function sair() {
    if (document.fullscreenElement) void document.exitFullscreen()
    document.documentElement.classList.remove(CLASSE)
    setAtivo(false)
  }
  return { ativo, alternar, sair }
}
