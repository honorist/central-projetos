// Exportar uma tabela da tela para o Excel, sem biblioteca: CSV com BOM (acentos certos), separador ";"
// e número com vírgula decimal, que é o que o Excel em português abre direto com dois cliques.

export interface ColunaExport<L> {
  titulo: string
  valor: (linha: L) => unknown
}

const SEP = ";"

/** Uma célula: número com vírgula (sem milhar, para o Excel ler como número), data dd/mm/aaaa, texto entre aspas quando precisa. */
export function celula(v: unknown): string {
  if (v === null || v === undefined) return ""
  let t: string
  if (typeof v === "number") t = Number.isFinite(v) ? String(v).replace(".", ",") : ""
  else if (v instanceof Date) t = Number.isNaN(v.getTime()) ? "" : v.toLocaleDateString("pt-BR")
  else if (typeof v === "boolean") t = v ? "sim" : "não"
  else if (Array.isArray(v)) t = v.filter(x => x !== null && x !== undefined && x !== "").join(", ")
  else t = String(v)
  // data ISO pura (2026-10-28) vira 28/10/2026, para o Excel entender como data
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t)
  if (iso) t = `${iso[3]}/${iso[2]}/${iso[1]}`
  return /[";\r\n]/.test(t) || /^\s|\s$/.test(t) ? `"${t.replace(/"/g, '""')}"` : t
}

export function paraCsv<L>(colunas: ColunaExport<L>[], linhas: L[]): string {
  const cab = colunas.map(c => celula(c.titulo)).join(SEP)
  const corpo = linhas.map(l => colunas.map(c => celula(c.valor(l))).join(SEP))
  return `\uFEFF${[cab, ...corpo].join("\r\n")}\r\n`
}

/** "Documentos parados" -> "documentos-parados-2026-10-28.csv" */
export function nomeArquivo(nome: string, hoje = new Date()): string {
  const base = nome.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "tabela"
  const d = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, "0")}-${String(hoje.getDate()).padStart(2, "0")}`
  return `${base}-${d}.csv`
}

export function baixarCsv<L>(nome: string, colunas: ColunaExport<L>[], linhas: L[]) {
  const url = URL.createObjectURL(new Blob([paraCsv(colunas, linhas)], { type: "text/csv;charset=utf-8" }))
  const a = document.createElement("a")
  a.href = url
  a.download = nomeArquivo(nome)
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
