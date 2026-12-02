// Barra do "Trazer do GreenDocs" (02/12/2026): quanto falta, pelo ritmo até agora.

/** "faltam ~28 min" pelo ritmo até agora; sem ritmo ainda (menos de 3 prontos), nada. */
export function estimativaRestante(a: { feitos: number; falhas: number; total: number; inicio: string }, agora: number): string {
  const prontos = a.feitos + a.falhas
  const passou = agora - Date.parse(a.inicio)
  if (prontos < 3 || passou <= 0 || prontos >= a.total) return ""
  const min = Math.ceil(((a.total - prontos) * passou) / prontos / 60000)
  return min <= 1 ? "falta menos de 1 min" : min < 60 ? `faltam ~${min} min` : `faltam ~${Math.floor(min / 60)} h ${min % 60} min`
}
