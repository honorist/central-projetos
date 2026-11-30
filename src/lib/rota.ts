// Rota pelo hash (#/projetos, #/projeto/p_xxx): funciona servido por arquivo,
// sem configurar nada no servidor.

import { useEffect, useState } from "react"
import { painelDaRota } from "./links"

export function ir(caminho: string) {
  window.location.hash = caminho
}

function ler() {
  return window.location.hash.replace(/^#\/?/, "").split("/").filter(Boolean)
}

/**
 * Voltar para uma tela devolve a rolagem em que ela estava (por endereço, só nesta aba do navegador).
 * A tela pode demorar a crescer (abas carregam sob demanda): tenta por até 1,5 s até caber.
 * Devolve a função que desliga (o App chama uma vez).
 */
export function lembrarRolagem(): () => void {
  const chave = (hash: string) => `central-rolagem:${tela(hash) || "hoje"}`
  let atual = window.location.hash
  let tempo = 0
  const guardar = () => {
    clearTimeout(tempo)
    tempo = window.setTimeout(() => { try { sessionStorage.setItem(chave(atual), String(Math.round(window.scrollY))) } catch { /* sem armazenamento */ } }, 150)
  }
  // a tela: a aba (#/financeiro) ou o projeto (#/projeto/p_x); trocar de seção dentro dela não mexe na rolagem
  const tela = (hash: string) => { const p = hash.replace(/^#\/?/, "").split("/"); return (p[0] === "projeto" ? p.slice(0, 2) : p.slice(0, 1)).join("/") }
  const mudou = () => {
    // painel por cima (#/rc, #/pedido): a tela de baixo continua onde estava
    if (painelDaRota(window.location.hash.replace(/^#\/?/, "").split("/").filter(Boolean))) return
    clearTimeout(tempo)
    const mesmaTela = tela(atual) === tela(window.location.hash)
    atual = window.location.hash
    if (mesmaTela) return
    let alvo = 0
    try { alvo = Number(sessionStorage.getItem(chave(atual))) || 0 } catch { /* sem armazenamento */ }
    const inicio = Date.now()
    const tentar = () => {
      const cabe = document.documentElement.scrollHeight - window.innerHeight >= alvo
      if (cabe || Date.now() - inicio > 1500) { window.scrollTo({ top: alvo }); return }
      requestAnimationFrame(tentar)
    }
    requestAnimationFrame(tentar)
  }
  window.addEventListener("scroll", guardar, { passive: true })
  window.addEventListener("hashchange", mudou)
  return () => { window.removeEventListener("scroll", guardar); window.removeEventListener("hashchange", mudou); clearTimeout(tempo) }
}

export function useRota(): string[] {
  const [partes, setPartes] = useState(ler)
  useEffect(() => {
    const mudou = () => setPartes(ler())
    window.addEventListener("hashchange", mudou)
    return () => window.removeEventListener("hashchange", mudou)
  }, [])
  return partes
}
