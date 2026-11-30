// Projetos favoritos (estrela) e os últimos abertos. Os favoritos valem nos dois PCs: ficam num registro
// da coleção "visoes" (lib/preferencias); os que estavam só no navegador deste PC sobem uma vez. Os últimos
// abertos continuam por PC (cada máquina tem o seu uso). A estrela na página do projeto, na lista e a busca
// (Ctrl+K) leem daqui e mudam juntas.

import { useSyncExternalStore } from "react"
import { useShallow } from "zustand/react/shallow"
import { useCentral } from "@/store/useCentral"
import { favoritosDe, juntarFavoritos, registroDeFavoritos, TELA_FAVORITOS } from "./preferencias"

const CHAVE_FAV = "central-favoritos"
const CHAVE_REC = "central-recentes"
export const MAX_RECENTES = 5

const ler = (k: string): string[] => {
  try { const v = JSON.parse(localStorage.getItem(k) ?? "[]"); return Array.isArray(v) ? v.filter(x => typeof x === "string") : [] } catch { return [] }
}
let recentes = ler(CHAVE_REC)
const ouvintes = new Set<() => void>()
const avisar = () => ouvintes.forEach(f => f())
const gravar = (k: string, v: string[]) => { try { localStorage.setItem(k, JSON.stringify(v)) } catch { /* só nesta sessão */ } }
const assinar = (f: () => void) => { ouvintes.add(f); return () => { ouvintes.delete(f) } }

/** Recente: o aberto agora vai para o começo, sem repetir, até 5. Puro, para teste. */
export const comRecente = (lista: string[], id: string, max = MAX_RECENTES) => [id, ...lista.filter(x => x !== id)].slice(0, max)

/** Os favoritos sobem para o topo, cada grupo na ordem em que já estava. Puro, para teste. */
export const favoritosPrimeiro = <T,>(lista: T[], id: (x: T) => string, favs: string[]) =>
  favs.length ? [...lista.filter(x => favs.includes(id(x))), ...lista.filter(x => !favs.includes(id(x)))] : lista

// uma gravação por vez: dois cliques seguidos não criam dois registros de favoritos
let fila: Promise<unknown> = Promise.resolve()
function gravarFavoritos(calcular: (atuais: string[]) => string[]) {
  fila = fila.then(async () => {
    const { visoes, criar, salvar } = useCentral.getState()
    const reg = registroDeFavoritos(visoes), nova = calcular(favoritosDe(visoes))
    return reg ? salvar("visoes", { ...reg, estado: nova }) : criar("visoes", { nome: "Favoritos", tipo: "tabela", tela: TELA_FAVORITOS, estado: nova })
  }).catch(() => null)
  return fila
}

export function alternarFavorito(id: string) {
  gravarFavoritos(atuais => (atuais.includes(id) ? atuais.filter(x => x !== id) : [...atuais, id]))
}

/** Sobe uma vez os favoritos que estavam só no navegador deste PC (chamado quando a Central termina de carregar). */
export async function subirFavoritosLocais() {
  const locais = ler(CHAVE_FAV)
  if (!locais.length) return
  const antes = favoritosDe(useCentral.getState().visoes)
  if (locais.some(x => !antes.includes(x))) await gravarFavoritos(atuais => juntarFavoritos(atuais, locais))
  // só esquece os do navegador depois de conferir que estão todos na lista sincronizada
  const depois = favoritosDe(useCentral.getState().visoes)
  if (locais.every(x => depois.includes(x))) { try { localStorage.removeItem(CHAVE_FAV) } catch { /* fica para a próxima */ } }
}

export function registrarRecente(id: string) {
  if (recentes[0] === id) return
  recentes = comRecente(recentes, id)
  gravar(CHAVE_REC, recentes)
  avisar()
}

export const useFavoritos = () => useCentral(useShallow(s => favoritosDe(s.visoes)))
export const useRecentes = () => useSyncExternalStore(assinar, () => recentes)
