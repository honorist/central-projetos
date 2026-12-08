// Faixa de identidade do projeto (cabeçalho da página do projeto, 05/11/2026): as contas das duas
// barras finas (prazo e dinheiro) e dos três termos em bolinhas.

import { diasEntre } from "./vinculos"
import { termoAprovado } from "../regras/documentos.ts"

/** Prazo: quanto do tempo entre início e fim já passou (0 a 100) e quantos dias faltam. */
export function barraPrazo(inicio: string | undefined, fim: string | undefined, hoje: string) {
  if (!inicio || !fim) return null
  const total = diasEntre(inicio, fim)
  if (total <= 0) return null
  const passados = diasEntre(inicio, hoje)
  return {
    pct: Math.round(Math.min(100, Math.max(0, (passados / total) * 100))),
    faltam: diasEntre(hoje, fim),
    atrasado: hoje > fim,
  }
}

/** Dinheiro: realizado e compromisso em % do orçamento; acima do orçamento, as duas cabem em 100%. */
export function barraDinheiro(f: { budget: number; real: number; compromisso: number; saldo: number }) {
  if (!f.budget) return null
  const base = Math.max(f.budget, f.real + f.compromisso)
  return { realPct: Math.round((f.real / base) * 100), comprPct: Math.round((f.compromisso / base) * 100), estourou: f.saldo < 0 }
}

export const ETAPAS = [
  { sigla: "TAP", nome: "Abertura", tipos: ["TAP"] },
  { sigla: "TRP", nome: "Receb. provisório", tipos: ["TRP"] },
  { sigla: "TRD", nome: "Receb. definitivo", tipos: ["TRD"] },
  { sigla: "TEP", nome: "Encerramento", tipos: ["TEP"] },
] as const

interface Termo { tipo: string; item: string; rev?: string; concluido?: boolean; etapa?: string; comQuem?: string }

/**
 * Os três termos do ciclo: ok (todos aprovados), andamento ou não emitido, com o detalhe para o "passar o mouse".
 * Aprovado pela mesma regra da tela Hoje (termoAprovado): "TAP Finalizado" sem a marca de concluído aparecia
 * em andamento com a pessoa da etapa velha (08/12/2026).
 */
export function situacaoTermos(termos: Termo[]) {
  return ETAPAS.map(({ sigla, nome, tipos }) => {
    const doTipo = termos.filter(t => (tipos as readonly string[]).includes(t.tipo))
    const situacao = !doTipo.length ? "nao" as const : doTipo.every(termoAprovado) ? "ok" as const : "andamento" as const
    const detalhe = doTipo.length
      ? doTipo.map(t => `${t.tipo} ${t.item}${t.rev ? ` rev ${t.rev}` : ""}: ${termoAprovado(t) ? "concluído" : `${t.etapa?.replace(/^Aprovação Adicional /, "aprovação ") ?? "em andamento"}${t.comQuem ? ` com ${t.comQuem}` : ""}`}`).join("\n")
      : "Não emitido no GreenDocs"
    return { sigla, nome, situacao, detalhe }
  })
}
