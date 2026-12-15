// Avisos do Windows: notificação do navegador (aparece no canto da tela do Windows) quando chega algo
// de lib/avisos (RC liberada, documento 15+ dias parado, coleta que falhou), mesmo com a Central
// minimizada. Ligado neste PC; o App confere a cada 2 min com a aba oculta enquanto estiver ligado.

import { useEffect, useSyncExternalStore } from "react"
import { useCentral } from "@/store/useCentral"
import { avisosAgora, avisosNovos } from "./avisos"
import { ir } from "./rota"

const CHAVE_LIGADO = "central-avisos-windows"
const CHAVE_VISTOS = "central-avisos-vistos"
const POR_VEZ = 4

const suportado = () => typeof window !== "undefined" && "Notification" in window
let ligado = (() => { try { return localStorage.getItem(CHAVE_LIGADO) === "ligado" } catch { return false } })()
const ouvintes = new Set<() => void>()
const assinar = (f: () => void) => { ouvintes.add(f); return () => { ouvintes.delete(f) } }

const lerVistos = (): string[] | null => { try { const v = localStorage.getItem(CHAVE_VISTOS); return v ? (JSON.parse(v) as string[]) : null } catch { return null } }
const gravarVistos = (v: string[]) => { try { localStorage.setItem(CHAVE_VISTOS, JSON.stringify(v)) } catch { /* só nesta sessão */ } }

/** Liga (pede a permissão do navegador na primeira vez) ou desliga. Ao ligar, o que já existe conta como visto. */
export async function ligarAvisos(quer: boolean): Promise<"ligado" | "desligado" | "negado" | "sem-suporte"> {
  if (!quer) { ligado = false; try { localStorage.setItem(CHAVE_LIGADO, "desligado") } catch { /* */ } ouvintes.forEach(f => f()); return "desligado" }
  if (!suportado()) return "sem-suporte"
  const perm = Notification.permission === "granted" ? "granted" : await Notification.requestPermission()
  if (perm !== "granted") return "negado"
  ligado = true
  try { localStorage.setItem(CHAVE_LIGADO, "ligado"); localStorage.removeItem(CHAVE_VISTOS) } catch { /* */ }
  ouvintes.forEach(f => f())
  return "ligado"
}

export const useAvisosLigados = () => useSyncExternalStore(assinar, () => ligado && suportado() && Notification.permission === "granted")

/** Chamado uma vez no App: a cada coleta nova, mostra no Windows o que ainda não foi avisado. */
export function useAvisosWindows() {
  const ativo = useAvisosLigados()
  const snaps = useCentral(s => s.snaps)
  const status = useCentral(s => s.status)
  useEffect(() => {
    if (!ativo || !status) return
    const { novos, vistos } = avisosNovos(avisosAgora(snaps, status), lerVistos())
    gravarVistos(vistos)
    for (const a of novos.slice(0, POR_VEZ)) {
      const n = new Notification(a.titulo, { body: a.corpo, tag: a.chave, icon: "/icone-central.svg" })
      n.onclick = () => { window.focus(); if (a.rota) ir(a.rota); n.close() }
    }
    if (novos.length > POR_VEZ) new Notification(`Mais ${novos.length - POR_VEZ} aviso(s) na Central`, { body: "Abra a Central para ver", tag: "central-mais" })
  }, [ativo, snaps, status])
  return ativo
}
