// Paradas gerais de G1 e G2 (tela Hoje): contas puras e o hook que lê e grava dados/paradas.json.
// Um pedido só ao servidor para a tela toda; quem grava avisa os outros componentes abertos (molde de divisoes.ts).

import { useEffect, useState } from "react"
import * as api from "./api"
import type { Parada, Paradas, Unidade } from "./tipos"
import { diasEntre } from "./vinculos"

export const UNIDADES: Unidade[] = ["G1", "G2"]
/** O anel começa cheio este tanto de dias antes da parada e esvazia até o início. */
export const DIAS_ANEL = 180

export type SituacaoParada =
  | { tipo: "sem-data" }
  | { tipo: "futura"; faltam: number }
  | { tipo: "andamento"; dia: number; de: number }
  | { tipo: "encerrada"; ha: number }

/** Soma dias em UTC (sem horário de verão no meio). */
export function somarDias(iso: string, n: number): string {
  const d = new Date(iso + "T00:00:00Z")
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

/** Fim = início + duração - 1; sem início ou duração, null. */
export function fimParada(p: Parada): string | null {
  return p.inicio && p.duracaoDias ? somarDias(p.inicio, p.duracaoDias - 1) : null
}

export function situacaoParada(p: Parada, hoje: string): SituacaoParada {
  const fim = fimParada(p)
  if (!fim || !p.inicio || !p.duracaoDias) return { tipo: "sem-data" }
  if (hoje < p.inicio) return { tipo: "futura", faltam: diasEntre(hoje, p.inicio) }
  if (hoje <= fim) return { tipo: "andamento", dia: diasEntre(p.inicio, hoje) + 1, de: p.duracaoDias }
  return { tipo: "encerrada", ha: diasEntre(fim, hoje) }
}

/** Janela de atividade que começa antes ou termina depois da parada (aceita, com aviso). */
export function janelaForaDaParada(p: Parada): boolean {
  const fim = fimParada(p)
  if (!fim || !p.inicio || !p.janelaInicio || !p.janelaFim) return false
  return p.janelaInicio < p.inicio || p.janelaFim > fim
}

/** Quanto do anel fica cheio: regressivo até o início; durante a parada, o que ainda resta dela. */
export function fracaoAnel(s: SituacaoParada): number {
  if (s.tipo === "futura") return Math.min(1, s.faltam / DIAS_ANEL)
  if (s.tipo === "andamento") return (s.de - s.dia + 1) / s.de
  return 0
}

/** Paradas em que o projeto está marcado e que ainda vão acontecer ou estão em andamento. */
export function paradasDoProjeto(ps: Paradas, projetoId: string, hoje: string): { unidade: Unidade; situacao: SituacaoParada }[] {
  return UNIDADES.filter(u => ps[u].projetoIds.includes(projetoId))
    .map(u => ({ unidade: u, situacao: situacaoParada(ps[u], hoje) }))
    .filter(x => x.situacao.tipo === "futura" || x.situacao.tipo === "andamento")
}

const VAZIAS: Paradas = { G1: { projetoIds: [] }, G2: { projetoIds: [] } }
let atual: Paradas = VAZIAS
let carregando: Promise<void> | null = null
const ouvintes = new Set<(p: Paradas) => void>()
const avisar = (p: Paradas) => { atual = p; for (const f of ouvintes) f(p) }

function carregar() {
  carregando ??= api.paradas().then(avisar).catch(() => { carregando = null })
  return carregando
}

/** As paradas gravadas e como gravar (manda a versão lida; o servidor recusa se o outro PC gravou depois). */
export function useParadas() {
  const [paradas, setParadas] = useState(atual)
  useEffect(() => {
    ouvintes.add(setParadas)
    carregar()
    return () => { ouvintes.delete(setParadas) }
  }, [])
  const gravar = async (nova: Paradas) => { const r = await api.gravarParadas(nova, atual.atualizadoEm); avisar(r); return r }
  const recarregar = async () => { carregando = null; await carregar() }
  return { paradas, gravar, recarregar }
}
