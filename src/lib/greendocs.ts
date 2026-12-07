// Análises dos documentos do GreenDocs: retrabalho por empresa (revisões e reprovações)
// e o mapa de documentos parados por pessoa e etapa.

import type { GdItem } from "./tipos"

/**
 * Liberado, Aprovado ou migrado para o Meridian: o fluxo terminou, não é pendência (30/11, 04/12 e 07/12/2026).
 * "Aprovado" só a etapa exata ("[DOC] Aprovado"); "Aprovação Adicional ..." continua pendência.
 */
export const etapaEncerrada = (etapa?: string) => /liberado|migrado para (o )?meridian|^(\[(DE|DOC)\]\s*)?aprovado$/i.test((etapa ?? "").trim())

/** "0", "A", "B", "1"... -> quantas revisões já houve (0/A = primeira emissão). */
export function numeroDaRevisao(rev?: string): number {
  const r = String(rev ?? "").trim().toUpperCase()
  if (!r) return 0
  if (/^\d+$/.test(r)) return Number(r)
  if (/^[A-Z]$/.test(r)) return r.charCodeAt(0) - 65
  return 0
}

export interface Retrabalho { empresa: string; itens: number; revMedia: number; comRevisao: number; reprovados: number }

/** Por empresa (projetista/fornecedor): média de revisões, quantos já passaram de uma revisão e quantos estão reprovados. */
export function retrabalhoPorEmpresa(itens: GdItem[]): Retrabalho[] {
  const m = new Map<string, GdItem[]>()
  for (const i of itens) {
    const e = (i.fornecedor || i.empresa || "").trim()
    if (!e) continue
    m.set(e, [...(m.get(e) ?? []), i])
  }
  return [...m.entries()].map(([empresa, lista]) => {
    const revs = lista.map(i => numeroDaRevisao(i.rev))
    return {
      empresa, itens: lista.length,
      revMedia: Math.round((revs.reduce((a, b) => a + b, 0) / lista.length) * 10) / 10,
      comRevisao: revs.filter(r => r >= 1).length,
      reprovados: lista.filter(i => /reprov|corrig|coment/i.test(i.etapa ?? "")).length,
    }
  }).sort((a, b) => b.revMedia - a.revMedia || b.reprovados - a.reprovados)
}

export interface MapaParados { pessoas: string[]; etapas: string[]; celula: (pessoa: string, etapa: string) => { n: number; maxDias: number } | undefined }

/** Pessoa x etapa: quantos documentos parados e o mais antigo, para o mapa de calor. */
export function mapaParados(itens: GdItem[], minDias = 1): MapaParados {
  const m = new Map<string, { n: number; maxDias: number }>()
  const totalPessoa = new Map<string, number>()
  const etapas = new Set<string>()
  for (const i of itens) {
    const d = i.diasParado ?? 0
    if (d < minDias || i.concluido || !i.comQuem) continue
    const etapa = (i.etapa ?? "?").replace(/^Aprovação Adicional /i, "Aprovação ")
    const k = `${i.comQuem}|${etapa}`
    const c = m.get(k) ?? { n: 0, maxDias: 0 }
    c.n++
    c.maxDias = Math.max(c.maxDias, d)
    m.set(k, c)
    etapas.add(etapa)
    totalPessoa.set(i.comQuem, (totalPessoa.get(i.comQuem) ?? 0) + 1)
  }
  return {
    pessoas: [...totalPessoa.entries()].sort((a, b) => b[1] - a[1]).map(([p]) => p),
    etapas: [...etapas].sort(),
    celula: (p, e) => m.get(`${p}|${e}`),
  }
}
