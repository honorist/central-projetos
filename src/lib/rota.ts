// Rota pelo hash (#/projetos, #/projeto/p_xxx), servida pelo TanStack Router (lib/roteador): funciona
// servido por arquivo, sem configurar nada no servidor. As telas usam só ir() e useRota().

import { useMemo } from "react"
import { useRouterState } from "@tanstack/react-router"
import { painelDaRota } from "./links"

// import tardio: o roteador importa o App, que importa esta lib (sem ciclo na carga)
let navegar: ((caminho: string) => void) | null = null
export function ligarNavegacao(fn: (caminho: string) => void) { navegar = fn }

export function ir(caminho: string) {
  const alvo = caminho.startsWith("/") ? caminho : `/${caminho}`
  if (window.location.hash.replace(/^#/, "") === alvo) return
  if (navegar) navegar(alvo)
  else window.location.hash = alvo
}

/** "/projeto/p_x/financeiro" -> ["projeto", "p_x", "financeiro"] */
export function partesDoCaminho(caminho: string): string[] {
  // sem decodeURIComponent: o roteador já decodificou o que é seguro e deixa "%25" e "%2F" como estão,
  // igual ao ler() de antes; a tela que precisa (Reuniões, Programação) decodifica a sua parte
  return caminho.split("/").filter(Boolean)
}

const hashAtual = () => window.location.hash

/**
 * Voltar para uma tela devolve a rolagem em que ela estava (por endereço, só nesta aba do navegador).
 * A tela pode demorar a crescer (abas carregam sob demanda): tenta por até 1,5 s até caber.
 * Devolve a função que desliga (o App chama uma vez).
 */
export function lembrarRolagem(): () => void {
  const chave = (hash: string) => `central-rolagem:${tela(hash) || "hoje"}`
  let atual = hashAtual()
  let tempo = 0
  const guardar = () => {
    clearTimeout(tempo)
    tempo = window.setTimeout(() => { try { sessionStorage.setItem(chave(atual), String(Math.round(window.scrollY))) } catch { /* sem armazenamento */ } }, 150)
  }
  // a tela: a aba (#/financeiro) ou o projeto (#/projeto/p_x); trocar de seção dentro dela não mexe na rolagem
  const tela = (hash: string) => { const p = hash.replace(/^#\/?/, "").split("/"); return (p[0] === "projeto" ? p.slice(0, 2) : p.slice(0, 1)).join("/") }
  const mudou = () => {
    // painel por cima (#/rc, #/pedido): a tela de baixo continua onde estava
    if (hashAtual() === atual) return
    if (painelDaRota(partesDoCaminho(hashAtual().replace(/^#/, "")))) return
    clearTimeout(tempo)
    const mesmaTela = tela(atual) === tela(hashAtual())
    atual = hashAtual()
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
  // o roteador troca o endereço por pushState, que não dispara hashchange: escuta os dois
  window.addEventListener("hashchange", mudou)
  window.addEventListener("popstate", mudou)
  const desligarRoteador = ouvirRoteador?.(mudou)
  return () => {
    window.removeEventListener("scroll", guardar); window.removeEventListener("hashchange", mudou); window.removeEventListener("popstate", mudou)
    desligarRoteador?.(); clearTimeout(tempo)
  }
}

let ouvirRoteador: ((fn: () => void) => () => void) | null = null
export function ligarOuvinte(fn: (cb: () => void) => () => void) { ouvirRoteador = fn }

export function useRota(): string[] {
  const caminho = useRouterState({ select: s => s.location.pathname })
  // mesmo array enquanto o caminho não muda (as telas usam rota[] em dependências de efeitos)
  return useMemo(() => partesDoCaminho(caminho), [caminho])
}
