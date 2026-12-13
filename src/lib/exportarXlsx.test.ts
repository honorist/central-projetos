import { describe, expect, it } from "vitest"
import ExcelJS from "exceljs"
import { celulaXlsx, montarXlsx } from "./exportarXlsx"

describe("exportar para xlsx", () => {
  it("celulaXlsx mantém número, vira Date a data ISO e junta lista", () => {
    expect(celulaXlsx(12.5)).toBe(12.5)
    expect(celulaXlsx(Number.NaN)).toBeNull()
    expect(celulaXlsx(undefined)).toBeNull()
    expect(celulaXlsx(["RC 1", "", null, "RC 2"])).toBe("RC 1, RC 2")
    expect(celulaXlsx(true)).toBe("sim")
    const d = celulaXlsx("2026-10-28")
    expect(d).toBeInstanceOf(Date)
    expect((d as Date).toISOString().slice(0, 10)).toBe("2026-10-28")
    expect(celulaXlsx("texto")).toBe("texto")
  })

  it("montarXlsx gera planilha que o exceljs relê com o cabeçalho e as linhas na ordem", async () => {
    const linhas = [{ nome: "Ábaco", valor: 10 }, { nome: "Beta", valor: 2.5 }]
    const buf = await montarXlsx("Pedidos abertos", [
      { titulo: "Nome", valor: (l: typeof linhas[number]) => l.nome },
      { titulo: "Valor", valor: (l: typeof linhas[number]) => l.valor },
    ], linhas)
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(buf)
    const ws = wb.worksheets[0]
    expect(ws.name).toBe("Pedidos abertos")
    expect(ws.getRow(1).values).toEqual([undefined, "Nome", "Valor"])
    expect(ws.getRow(2).values).toEqual([undefined, "Ábaco", 10])
    expect(ws.getRow(3).values).toEqual([undefined, "Beta", 2.5])
    expect(ws.rowCount).toBe(3)
  })
  it("coluna com centavos sai com formato de milhar e duas casas; inteira fica sem", async () => {
    const linhas = [{ v: 1234.5678, d: 4 }, { v: 2, d: 10 }]
    const buf = await montarXlsx("T", [{ titulo: "Valor", valor: (l: typeof linhas[number]) => l.v }, { titulo: "Dias", valor: (l: typeof linhas[number]) => l.d }], linhas)
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buf)
    const ws = wb.worksheets[0]
    expect(ws.getCell("A2").numFmt).toBe("#,##0.00")
    expect(ws.getCell("A2").value).toBe(1234.5678)
    expect(ws.getCell("B2").numFmt ?? "General").not.toBe("#,##0.00")
  })
  it("lista muito grande não estoura a conta da largura da coluna", async () => {
    const linhas = Array.from({ length: 150000 }, (_, i) => ({ v: i }))
    await expect(montarXlsx("T", [{ titulo: "V", valor: (l: { v: number }) => l.v }], linhas)).resolves.toBeTruthy()
  }, 60000)
})
