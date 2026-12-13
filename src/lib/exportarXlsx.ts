// Excel de verdade (xlsx) da tabela padrão (13/12/2026). O exceljs entra só no clique, por import(), para não
// pesar o site. Mesmas regras de célula do CSV de exportar.ts: número fica número e data ISO vira data.

import type { ColunaExport } from "./exportar"
import { nomeArquivo } from "./exportar"

export function celulaXlsx(v: unknown): string | number | Date | null {
  if (v === null || v === undefined) return null
  if (typeof v === "number") return Number.isFinite(v) ? v : null
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v
  if (typeof v === "boolean") return v ? "sim" : "não"
  if (Array.isArray(v)) return v.filter(x => x !== null && x !== undefined && x !== "").join(", ")
  const t = String(v)
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t)
  return iso ? new Date(Date.UTC(+iso[1], +iso[2] - 1, +iso[3])) : t
}

/** Nome de aba que o Excel aceita: até 31 letras, sem : \ / ? * [ ]. */
const nomeAba = (t: string) => t.replace(/[:\\/?*[\]]/g, " ").trim().slice(0, 31) || "Tabela"

export async function montarXlsx<L>(titulo: string, colunas: ColunaExport<L>[], linhas: L[]): Promise<ArrayBuffer> {
  const { default: ExcelJS } = await import("exceljs")
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet(nomeAba(titulo))
  ws.addRow(colunas.map(c => c.titulo)).font = { bold: true }
  for (const l of linhas) ws.addRow(colunas.map(c => celulaXlsx(c.valor(l))))
  ws.columns.forEach((col, i) => {
    const valores = linhas.map(l => celulaXlsx(colunas[i].valor(l)))
    // coluna com centavos sai como 1.234,56 no Excel; inteira (dias, quantidade) fica como está
    if (valores.some(v => typeof v === "number" && !Number.isInteger(v))) col.numFmt = "#,##0.00"
    // reduce e não Math.max(...): com centenas de milhares de linhas o espalhamento estoura a pilha
    const maior = valores.reduce<number>((m, v) => Math.max(m, v instanceof Date ? 10 : String(v ?? "").length), colunas[i].titulo.length)
    col.width = Math.min(60, Math.max(10, maior + 2))
  })
  ws.getRow(1).numFmt = "General"
  ws.views = [{ state: "frozen", ySplit: 1 }]
  return (await wb.xlsx.writeBuffer()) as ArrayBuffer
}

export async function baixarXlsx<L>(nome: string, colunas: ColunaExport<L>[], linhas: L[]): Promise<void> {
  const buf = await montarXlsx(nome, colunas, linhas)
  const url = URL.createObjectURL(new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }))
  const a = document.createElement("a")
  a.href = url
  a.download = nomeArquivo(nome).replace(/\.csv$/, ".xlsx")
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
