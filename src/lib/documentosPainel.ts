// Engenharia → Documentos como painel de cobrança (05/11/2026): separa o que está com a empresa do que
// está com fornecedor, mostra quem segura mais e a idade por projeto, e põe tudo numa tabela só.

import { pessoasDe } from "./cobranca"
import { etapaEncerrada } from "./greendocs"
import type { GdItem } from "./tipos"
import { daEmpresa } from "@/lib/configPublica"

export const FAIXAS = ["0-7", "7-15", "15-30", "30+"] as const
export type Faixa = (typeof FAIXAS)[number]
export const ROTULO_FAIXA: Record<Faixa, string> = { "0-7": "até 7 d", "7-15": "7 a 15 d", "15-30": "15 a 30 d", "30+": "mais de 30 d" }

export const faixaIdade = (dias = 0): Faixa => (dias >= 30 ? "30+" : dias >= 15 ? "15-30" : dias >= 7 ? "7-15" : "0-7")

/**
 * Papel de quem segura o documento, pela etapa do GreenDocs (decisão do usuário, 30/11/2026):
 * criando = a contratada emitindo; verificando = a empresa comentando/aprovando; outras = etapa sem grupo.
 */
export type Papel = "criando" | "verificando" | "outras"
export const ROTULO_PAPEL: Record<Papel, string> = { criando: "Criando", verificando: "Verificando", outras: "Etapa sem grupo" }

const normal = (t?: string) => (t ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()

export function papelDaEtapa(etapa?: string): Papel {
  const e = normal(etapa)
  if (/emissao|versao para fornecedor/.test(e)) return "criando"
  if (/para comentarios|aprovacao|analise cedoc/.test(e)) return "verificando"
  return "outras"
}

// mora no greendocs.ts (só tipos) para o vinculos.ts não entrar em ciclo de import
export { etapaEncerrada } from "./greendocs"

export interface LinhaDoc {
  d: GdItem; projeto?: string; projetoId?: string
  /** está com alguém da empresa (empresa vazia ou a da configuração, ou comigo); senão, com fornecedor */
  comEmpresa: boolean
  papel: Papel
  /** quem segura: criando = a empresa; verificando/outras = todos os nomes do Com quem */
  quens: string[]
  /** criando: os nomes da equipe da contratada que estão no Com quem */
  equipe: string[]
  faixa: Faixa
}

const comAEmpresa = (empresa?: string) => !empresa?.trim() || daEmpresa(empresa)

/** Os documentos em aberto numa lista só: os comigo (bloco A) e os dos meus projetos; Liberado fica de fora. */
export function linhasDocs(
  comigo: GdItem[], parados: { d: GdItem; p: { id: string; nome: string } }[],
  /** nome do GreenDocs -> nome da pessoa no cadastro (outrosNomes): apelidos viram uma pessoa só */
  nomeDe: (nome: string) => string = n => n,
): LinhaDoc[] {
  return [
    ...comigo.filter(d => !etapaEncerrada(d.etapa))
      .map(d => ({ d, comEmpresa: true, papel: papelDaEtapa(d.etapa), quens: ["Comigo"], equipe: [], faixa: faixaIdade(d.diasParado) })),
    ...parados.filter(({ d }) => !etapaEncerrada(d.etapa)).map(({ d, p }) => {
      const papel = papelDaEtapa(d.etapa)
      const criando = papel === "criando"
      const nomes = criando ? pessoasDe(d.comQuem) : [...new Set(pessoasDe(d.comQuem).map(nomeDe))]
      return {
        d, projeto: p.nome, projetoId: p.id, comEmpresa: comAEmpresa(d.empresa), papel,
        quens: criando ? [d.empresa?.trim() || "Sem empresa"] : nomes.length ? nomes : ["Sem responsável"],
        equipe: criando ? nomes : [],
        faixa: faixaIdade(d.diasParado),
      }
    }),
  ]
}

/** Quem segura mais documentos, com o mais antigo de cada um; um documento conta para cada nome. */
export function rankingSegura(linhas: LinhaDoc[]) {
  const m = new Map<string, { quem: string; n: number; maxDias: number; comEmpresa: boolean; papel: Papel; equipe: string[] }>()
  for (const l of linhas) {
    for (const quem of l.quens) {
      const r = m.get(quem) ?? { quem, n: 0, maxDias: 0, comEmpresa: l.comEmpresa, papel: l.papel, equipe: [] }
      r.n++; r.maxDias = Math.max(r.maxDias, l.d.diasParado ?? 0)
      for (const p of l.equipe) if (!r.equipe.includes(p)) r.equipe.push(p)
      m.set(quem, r)
    }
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
