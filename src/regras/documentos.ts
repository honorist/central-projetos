// Regras dos documentos do GreenDocs: um lugar só para a tela e o servidor (07/12/2026).
// Antes a regra existia duas vezes (src/lib e server/series.mjs) e os números divergiam (370 x 382).
// Sem imports: este arquivo roda no Vite e direto no Node (type stripping).

/** Campos que as regras leem; o GdItem da tela e os itens do snapshot no servidor cabem aqui. */
export interface DocBasico {
  concluido?: boolean
  etapa?: string | null
  diasParado?: number | null
}

/** Parado = pendente há 7 dias ou mais. */
export const DIAS_DOC_PARADO = 7

/**
 * Liberado, Aprovado ou migrado para o Meridian: o fluxo terminou, não é pendência (30/11, 04/12 e 07/12/2026).
 * "Aprovado" só a etapa exata ("[DOC] Aprovado"); "Aprovação Adicional ..." continua pendência.
 * Também Finalizado ("TEP Finalizado"), Concluído, Cancelado, Obsoleto, Excluído e Para Informação (08/12/2026:
 * a Central mostrava com alguém o que o GreenDocs já tinha fechado). Coletor e telas usam esta mesma regra.
 */
export function etapaEncerrada(etapa?: string | null): boolean {
  const e = String(etapa ?? "").trim()
  // "Não Liberado" não é fim de fluxo (revisão 08/12/2026)
  return /(?<!n[ãa]o\s{1,3})liberado|migrado para (o )?meridian|finalizad[oa]|conclu[ií]d[oa]|cancelad[oa]|obsolet[oa]|exclu[ií]d[oa]|para informa[cç][aã]o/i.test(e)
    || /^(\[(DE|DOC)\]\s*)?aprovado$/i.test(e)
}

/** Campos do termo que a regra de aprovado lê. */
export interface TermoBasico {
  concluido?: boolean
  etapa?: string | null
}

/**
 * Termo aprovado: marcado concluído ou etapa Finalizado/Aprovado/Concluído (e Liberado/Migrado para o Meridian, fim
 * de fluxo dos termos antigos). Cancelado não é aprovado. Veio de projetosHoje para todas as telas usarem (08/12/2026).
 */
export const termoAprovado = (t: TermoBasico): boolean => !!t.concluido || /Finaliz|Aprovad|Conclu|(?<!n[ãa]o\s{1,3})Liberad|Migrad/i.test(t.etapa ?? "")

/** Pendente = não concluído e etapa não encerrada. */
export function docPendente(d: DocBasico): boolean {
  return !d.concluido && !etapaEncerrada(d.etapa)
}

/** Parado = pendente há `dias` dias ou mais (padrão DIAS_DOC_PARADO). */
export function docParado(d: DocBasico, dias: number = DIAS_DOC_PARADO): boolean {
  return docPendente(d) && (d.diasParado ?? 0) >= dias
}
