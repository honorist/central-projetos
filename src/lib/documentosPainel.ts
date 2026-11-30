// Engenharia → Documentos como painel de cobrança (05/11/2026): separa o que está com a empresa do que
// está com fornecedor, mostra quem segura mais e a idade por projeto, e põe tudo numa tabela só.

import { pessoasDe } from "./cobranca"
import type { GdItem } from "./tipos"
import { daEmpresa } from "@/lib/configPublica"

export const FAIXAS = ["0-7", "7-15", "15-30", "30+"] as const
export type Faixa = (typeof FAIXAS)[number]
export const ROTULO_FAIXA: Record<Faixa, string> = { "0-7": "até 7 d", "7-15": "7 a 15 d", "15-30": "15 a 30 d", "30+": "mais de 30 d" }

export const faixaIdade = (dias = 0): Faixa => (dias >= 30 ? "30+" : dias >= 15 ? "15-30" : dias >= 7 ? "7-15" : "0-7")

export interface LinhaDoc {
  d: GdItem; projeto?: string; projetoId?: string
  /** está com alguém da empresa (empresa vazia ou a da configuração, ou comigo); senão, com fornecedor */
  comEmpresa: boolean
  /** quem segura: na empresa a pessoa (a 1ª, se forem várias); no fornecedor a empresa */
  quem: string
  faixa: Faixa
}

const comAEmpresa = (empresa?: string) => !empresa?.trim() || daEmpresa(empresa)

/** Os documentos parados numa lista só: os comigo (bloco A) e os dos meus projetos. */
export function linhasDocs(comigo: GdItem[], parados: { d: GdItem; p: { id: string; nome: string } }[]): LinhaDoc[] {
  return [
    ...comigo.map(d => ({ d, comEmpresa: true, quem: "Comigo", faixa: faixaIdade(d.diasParado) })),
    ...parados.map(({ d, p }) => {
      const interno = comAEmpresa(d.empresa)
      return { d, projeto: p.nome, projetoId: p.id, comEmpresa: interno, quem: interno ? pessoasDe(d.comQuem)[0] ?? "Sem responsável" : d.empresa!.trim(), faixa: faixaIdade(d.diasParado) }
    }),
  ]
}

/** Quem segura mais documentos, com o mais antigo de cada um. */
export function rankingSegura(linhas: LinhaDoc[]) {
  const m = new Map<string, { quem: string; n: number; maxDias: number; comEmpresa: boolean }>()
  for (const l of linhas) {
    const r = m.get(l.quem) ?? { quem: l.quem, n: 0, maxDias: 0, comEmpresa: l.comEmpresa }
    r.n++; r.maxDias = Math.max(r.maxDias, l.d.diasParado ?? 0)
    m.set(l.quem, r)
  }
  return [...m.values()].sort((a, b) => b.n - a.n || b.maxDias - a.maxDias)
}

/** Quantos documentos de cada projeto em cada faixa de idade, o projeto com mais primeiro. */
export function idadePorProjeto(linhas: LinhaDoc[]) {
  const m = new Map<string, { projeto: string; total: number; faixas: Record<Faixa, number> }>()
  for (const l of linhas) {
    if (!l.projeto) continue
    const r = m.get(l.projeto) ?? { projeto: l.projeto, total: 0, faixas: { "0-7": 0, "7-15": 0, "15-30": 0, "30+": 0 } }
    r.total++; r.faixas[l.faixa]++
    m.set(l.projeto, r)
  }
  return [...m.values()].sort((a, b) => b.total - a.total)
}
