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

/**
 * Valor de dinheiro para a tela (30/11/2026): sempre em US$, com o R$ só no mouse.
 * - usd conhecido (carteira do SAP, valor em US$ do SAP): mostra o US$; o R$ do title é o original
 *   (brl) ou o US$ pela PTAX do dia;
 * - só R$ (RC da ME5A, contrato) com PTAX do dia: converte para US$ e o R$ original vai no title;
 * - só R$ sem câmbio do dia: mostra o R$ e marca semCambio (a tela avisa "sem câmbio"); nunca inventa taxa.
 * formatoUsd troca o formato do US$ (ex.: "US$ 4.050 mil" ou sem centavos); fonteTaxa nomeia o câmbio no title.
 */
export interface DinheiroTela { texto: string; titulo?: string; semCambio: boolean; usd: number | null }
export function dinheiroUsd(
  v: { usd?: number; brl?: number },
  usdBrl?: number,
  formatoUsd: (n: number) => string = formatUSD,
  fonteTaxa = "PTAX do dia",
): DinheiroTela {
  const taxa = usdBrl && usdBrl > 0 ? usdBrl : undefined
  const ptax = taxa ? `${fonteTaxa}: US$ 1 = R$ ${taxa.toLocaleString("pt-BR", { minimumFractionDigits: 4, maximumFractionDigits: 4 })}` : ""
  if (v.usd !== undefined) {
    const titulo = v.brl !== undefined ? `Valor original: ${formatBRL(v.brl)}` : taxa ? `${formatBRL(v.usd * taxa)} pela ${ptax}` : "Sem câmbio do dia: valor em R$ indisponível"
    return { texto: formatoUsd(v.usd), titulo, semCambio: false, usd: v.usd }
  }
  if (v.brl === undefined) return { texto: "-", semCambio: false, usd: null }
  if (taxa) {
    const usd = v.brl / taxa
    return { texto: formatoUsd(usd), titulo: `Valor original: ${formatBRL(v.brl)} (convertido pela ${ptax})`, semCambio: false, usd }
  }
  return { texto: formatBRL(v.brl), titulo: "Sem câmbio do dia: valor original em R$, sem conversão para US$", semCambio: true, usd: null }
}

/** Mesmo que dinheiroUsd a partir de valor + moeda (BRL, USD ou vazio = US$ da carteira do SAP). Outra moeda sai como está. */
export function dinheiroNaMoeda(valor: number, moeda: string | undefined, usdBrl?: number, formatoUsd?: (n: number) => string, fonteTaxa?: string): DinheiroTela {
  if (moeda === "BRL") return dinheiroUsd({ brl: valor }, usdBrl, formatoUsd, fonteTaxa)
  if (!moeda || moeda === "USD") return dinheiroUsd({ usd: valor }, usdBrl, formatoUsd, fonteTaxa)
  return { texto: formatValor(valor, moeda), titulo: `Valor em ${moeda}, sem conversão para US$`, semCambio: true, usd: null }
}

/** Texto corrido (botão, email, CSV): "US$ 100,00" ou "R$ 500,00 (sem câmbio)". */
export const textoUsd = (d: DinheiroTela): string => (d.semCambio ? `${d.texto} (sem câmbio)` : d.texto)

/**
 * Número de um valor em R$ que veio como texto (Zeev: "R$ 76.000,00", "76.000,00", "6992097.18" ou "76000").
 * undefined quando não é um número (texto livre fica como está na tela).
 */
export function numeroDeReais(s?: string): number | undefined {
  const t = String(s ?? "").replace(/^R\$\s*/, "").trim()
  if (!t) return undefined
  let n: number
  if (/^-?\d{1,3}(\.\d{3})*(,\d+)?$/.test(t) || /^-?\d+,\d+$/.test(t)) n = Number(t.replace(/\./g, "").replace(",", "."))
  else if (/^-?\d+(\.\d+)?$/.test(t)) n = Number(t)
  else return undefined
  return Number.isFinite(n) ? n : undefined
}
