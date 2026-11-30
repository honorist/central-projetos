// Lista de divisões das pessoas (editável na tela Pessoas, gravada em dados/divisoes.json).
// Um só pedido ao servidor para a tela toda; quem grava avisa os outros componentes abertos.

import { useEffect, useState } from "react"
import * as api from "./api"
import { config } from "@/lib/configPublica"

// sem a lista do servidor, as divisões da configuração (empresa.divisoes)
let atual: string[] | null = null
let carregando: Promise<void> | null = null
const ouvintes = new Set<(l: string[]) => void>()
const avisar = (l: string[]) => { atual = l; for (const f of ouvintes) f(l) }

function carregar() {
  carregando ??= api.divisoes().then(r => avisar(r.lista)).catch(() => { carregando = null })
  return carregando
}

/** As divisões e como gravar a lista nova (a ordem é a da tela, do organograma e do mercado). */
export function useDivisoes() {
  const [lista, setLista] = useState(() => atual ?? config().empresa.divisoes)
  useEffect(() => {
    ouvintes.add(setLista)
    carregar()
    return () => { ouvintes.delete(setLista) }
  }, [])
  const gravar = async (nova: string[]) => { const r = await api.gravarDivisoes(nova); avisar(r.lista); return r.lista }
  return { lista, gravar }
}
