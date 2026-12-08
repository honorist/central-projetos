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
 */
export function etapaEncerrada(etapa?: string | null): boolean {
  return /liberado|migrado para (o )?meridian|^(\[(DE|DOC)\]\s*)?aprovado$/i.test(String(etapa ?? "").trim())
}

/** Pendente = não concluído e etapa não encerrada. */
export function docPendente(d: DocBasico): boolean {
  return !d.concluido && !etapaEncerrada(d.etapa)
}

/** Parado = pendente há `dias` dias ou mais (padrão DIAS_DOC_PARADO). */
export function docParado(d: DocBasico, dias: number = DIAS_DOC_PARADO): boolean {
  return docPendente(d) && (d.diasParado ?? 0) >= dias
}
