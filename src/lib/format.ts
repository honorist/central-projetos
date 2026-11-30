// Formatação PT-BR: única camada onde números viram texto (steering §3).

const brl = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

const brlMM = new Intl.NumberFormat("pt-BR", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

const num = new Intl.NumberFormat("pt-BR", {
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
})

export function formatBRL(valor: number): string {
  return brl.format(valor)
}

const usd = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

export function formatUSD(valor: number): string {
  return usd.format(valor)
}

/** Converte um valor em BRL para USD pela cotação; 0 se cotação inválida. */
export function brlParaUSD(valorBRL: number, cotacaoUSD: number): number {
  return cotacaoUSD > 0 ? valorBRL / cotacaoUSD : 0
}

/** Valor em R$ milhões, com sufixo, ex.: 12.345.678 → "R$ 12,35 MM" */
export function formatBRLMM(valor: number): string {
  return `R$ ${brlMM.format(valor / 1_000_000)} MM`
}

/** Percentual a partir de fração, ex.: 0.0612 → "6,12%" */
export function formatPct(fracao: number, casas = 2): string {
  return `${new Intl.NumberFormat("pt-BR", {
    minimumFractionDigits: casas,
    maximumFractionDigits: casas,
  }).format(fracao * 100)}%`
}

export function formatNumero(valor: number): string {
  return num.format(valor)
}

/** Data ISO (yyyy-mm-dd) → "dd/mm/aaaa"; datas são strings ISO no domínio. */
export function formatData(iso: string): string {
  const [ano, mes, dia] = iso.split("-")
  if (!ano || !mes || !dia) return iso
  return `${dia}/${mes}/${ano}`
}

/** Valor na moeda informada; sem moeda confirmada sai só o número. */
export function formatValor(valor: number, moeda?: string): string {
  if (moeda === "BRL") return formatBRL(valor)
  if (moeda === "USD") return formatUSD(valor)
  return num.format(Math.round(valor))
}

/**
 * Valor em US$ (29/11/2026: somas com moedas diferentes saem em US$, com R$ no mouse). US$ ou sem moeda
 * (a carteira do SAP é em dólar): o próprio valor; R$ com a PTAX do dia: convertido; senão null.
 */
export function emUsd(valor: number, moeda: string | undefined, usdBrl?: number): number | null {
  if (!moeda || moeda === "USD") return valor
  if (moeda === "BRL" && usdBrl && usdBrl > 0) return valor / usdBrl
  return null
}

/** Soma em US$; completa = todos converteram. Sem converter, porMoeda tem a soma de cada moeda (não mistura). */
export function somaUsd(itens: { valor: number; moeda?: string }[], usdBrl?: number) {
  let usd = 0, completa = true
  const porMoeda: Record<string, number> = {}
  for (const i of itens) {
    const m = i.moeda || "USD"
    porMoeda[m] = (porMoeda[m] ?? 0) + i.valor
    const v = emUsd(i.valor, i.moeda, usdBrl)
    if (v === null) completa = false
    else usd += v
  }
  return { usd, brl: usdBrl ? usd * usdBrl : 0, porMoeda, completa }
}

/** Texto da soma: "US$ 200" (R$ no title) ou, sem câmbio, "US$ 100 + R$ 500 (sem câmbio do dia)". */
export function textoSoma(s: ReturnType<typeof somaUsd>): { texto: string; titulo?: string } {
  if (s.completa) return { texto: formatUSD(s.usd), titulo: s.brl ? `${formatBRL(s.brl)} pela PTAX do dia` : undefined }
  return { texto: `${Object.entries(s.porMoeda).map(([m, v]) => formatValor(v, m)).join(" + ")} (sem câmbio do dia)` }
}

/** Data ISO curta ou completa, ou vazio → "dd/mm/aaaa" ou "-". */
export function data(iso?: string): string {
  return iso ? formatData(iso.slice(0, 10)) : "-"
}

/** Só a hora de um ISO completo ("2026-10-23T14:05:00") → "14:05"; vazio sem hora. */
export const hhmm = (iso?: string): string => (iso && iso.length > 10 ? iso.slice(11, 16) : "")

/** "dd/mm" de uma data ISO; vazio sem data. */
export const ddmm = (iso?: string): string => (iso ? data(iso).slice(0, 5) : "")

/** "dd/mm/aaaa hh:mm" (sem a hora quando o ISO é só a data); vazio sem data. */
export const dataHora = (iso?: string): string => (iso ? `${data(iso)} ${hhmm(iso)}`.trim() : "")

/** Mês ISO (yyyy-mm) → "mmm/aa" PT-BR, ex.: "2026-07" → "jul/26" */
export function formatMes(isoMes: string): string {
  const meses = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"]
  const [ano, mes] = isoMes.split("-")
  const idx = Number(mes) - 1
  if (!ano || idx < 0 || idx > 11) return isoMes
  return `${meses[idx]}/${ano.slice(2)}`
}
