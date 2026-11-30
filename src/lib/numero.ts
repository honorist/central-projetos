// Leitura de número digitado: aceita "1.234,56" (pt-BR), "1234.56" (teclado numérico), "1.234"
// (milhar, como o campo mostra) e "1,5". Devolve null quando não é número.

export function lerNumero(texto: string): number | null {
  const t = texto.replace(/\s/g, "")
  if (!t || !/^-?[\d.,]+$/.test(t)) return null
  let limpo: string
  if (t.includes(",")) {
    // vírgula é o decimal; pontos são milhar
    limpo = t.replace(/\./g, "").replace(",", ".")
  } else {
    // só pontos: mais de um, ou um só seguido de exatamente 3 dígitos ("1.234"), é milhar; "1.5" e "1234.56" são decimais
    const pontos = (t.match(/\./g) ?? []).length
    limpo = pontos > 1 || /^-?\d{1,3}\.\d{3}$/.test(t) ? t.replace(/\./g, "") : t
  }
  const n = Number(limpo)
  return Number.isFinite(n) ? n : null
}

/** Como o campo mostra o número: inteiro sem separador (FAST, número de item) ou pt-BR com milhar. */
export function mostrarNumero(n: number | undefined, inteiro = false): string {
  if (n === undefined) return ""
  return inteiro ? String(n) : n.toLocaleString("pt-BR")
}
