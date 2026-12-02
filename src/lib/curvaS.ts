// Mini curva S do físico na tela Hoje (02/12/2026): planejado (curvaPrevista do cronograma) x real
// (curvaRealizada), acumulados no fim de cada mês. Aqui só a conta do desenho; o SVG fica na tela.

export interface CurvaSDesenho {
  /** "d" do path SVG; null quando a curva não tem ponto */
  previsto: string | null
  realizado: string | null
  /** último ponto do real (a bolinha) */
  ultimo: { x: number; y: number } | null
  /** primeiro e último mês do eixo (AAAA-MM) */
  de: string
  ate: string
}

const r1 = (n: number) => Math.round(n * 10) / 10

/**
 * Pontos da curva numa caixa largura x altura. Eixo X: os meses das duas curvas juntos, em ordem; eixo Y: 0 a 100%.
 * Sem nenhum ponto nas duas, null.
 */
export function pontosCurvaS(
  prev: { mes: string; previsto: number }[] | undefined,
  real: { mes: string; realizado: number }[] | undefined,
  largura: number, altura: number, folga = 2,
): CurvaSDesenho | null {
  const p = (prev ?? []).filter(c => Number.isFinite(c.previsto))
  const r = (real ?? []).filter(c => Number.isFinite(c.realizado))
  const meses = [...new Set([...p.map(c => c.mes), ...r.map(c => c.mes)])].sort()
  if (!meses.length) return null
  const indice = new Map(meses.map((m, i) => [m, i]))
  const x = (mes: string) => r1(meses.length === 1 ? largura / 2 : folga + (indice.get(mes)! / (meses.length - 1)) * (largura - 2 * folga))
  const y = (v: number) => r1(altura - folga - (Math.min(100, Math.max(0, v)) / 100) * (altura - 2 * folga))
  const caminho = (pts: { x: number; y: number }[]) => (pts.length ? pts.map((q, i) => `${i ? "L" : "M"}${q.x} ${q.y}`).join(" ") : null)
  const ptsPrev = [...p].sort((a, b) => a.mes.localeCompare(b.mes)).map(c => ({ x: x(c.mes), y: y(c.previsto) }))
  const ptsReal = [...r].sort((a, b) => a.mes.localeCompare(b.mes)).map(c => ({ x: x(c.mes), y: y(c.realizado) }))
  return { previsto: caminho(ptsPrev), realizado: caminho(ptsReal), ultimo: ptsReal.at(-1) ?? null, de: meses[0], ate: meses.at(-1)! }
}

const MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"]
/** "2026-03" vira "mar/26". */
export const mesCurto = (mes: string) => `${MESES[Number(mes.slice(5, 7)) - 1] ?? "?"}/${mes.slice(2, 4)}`
