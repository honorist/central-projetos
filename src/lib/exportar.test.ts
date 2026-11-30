import { describe, expect, it } from "vitest"
import { celula, nomeArquivo, paraCsv } from "./exportar"

describe("exportar tabela para o Excel (CSV pt-BR)", () => {
  it("célula: número com vírgula, data ISO em dd/mm/aaaa, aspas quando tem ; ou aspas", () => {
    expect(celula(1234.5)).toBe("1234,5")
    expect(celula(Number.NaN)).toBe("")
    expect(celula("2026-10-28")).toBe("28/10/2026")
    expect(celula('Tubo 2" ; aço')).toBe('"Tubo 2"" ; aço"')
    expect(celula(["a", "", "b"])).toBe("a, b")
    expect(celula(true)).toBe("sim")
    expect(celula(undefined)).toBe("")
  })
  it("arquivo: BOM, cabeçalho, ; entre colunas e CRLF", () => {
    const csv = paraCsv([{ titulo: "Item", valor: (l: { i: string }) => l.i }, { titulo: "Valor (R$)", valor: () => 10.25 }], [{ i: "Válvula" }])
    expect(csv).toBe("\uFEFFItem;Valor (R$)\r\nVálvula;10,25\r\n")
  })
  it("nome do arquivo sem acento e com a data", () => {
    expect(nomeArquivo("Documentos parados (GreenDocs)", new Date(2026, 9, 8))).toBe("documentos-parados-greendocs-2026-10-08.csv")
  })
})
