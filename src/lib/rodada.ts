// Horário das rodadas agendadas da coleta (tarefa "Central de Projetos - coleta", 8h e 13h) e a regra da
// faixa "Dado velho" (29/11/2026): uma fonte fica atrasada quando não trouxe dado depois da última rodada
// prevista e já passou a folga. Antes a faixa só comparava a data: dado das 8h com a rodada das 13h
// falhando continuava parecendo de hoje.

export const HORAS_RODADA = [8, 13]
/** quanto esperar depois da rodada antes de chamar de atrasado (definido pelo usuário: 4 h) */
export const FOLGA_RODADA_MIN = 240

/** A última rodada do horário local que já passou (antes das 8h, a das 13h de ontem). */
export function rodadaPrevista(agora: Date): Date {
  for (const h of [...HORAS_RODADA].reverse()) {
    const r = new Date(agora.getFullYear(), agora.getMonth(), agora.getDate(), h)
    if (r <= agora) return r
  }
  return new Date(agora.getFullYear(), agora.getMonth(), agora.getDate() - 1, HORAS_RODADA.at(-1)!)
}

/**
 * Atrasado = sem dado depois da última rodada cuja folga já venceu (às 13h, com 4 h de folga, essa é a
 * das 8h de hoje: o dado de ontem já está atrasado, mesmo a rodada das 13h acabando de começar).
 * Sem data nenhuma: atrasado.
 */
export function dadoAtrasado(coletadoEm: string | undefined, agora: Date, folgaMin = FOLGA_RODADA_MIN): boolean {
  const quando = coletadoEm ? Date.parse(coletadoEm) : NaN
  if (Number.isNaN(quando)) return true
  return quando < rodadaPrevista(new Date(agora.getTime() - folgaMin * 60000)).getTime()
}
