// Excel das RCs: valor na moeda original e o detalhe da liberação vão só para o Excel.
import { describe, expect, it } from "vitest"
import { colunasExcelRc } from "./vinculos"
import type { SapRc } from "./tipos"

const rc: SapRc = { rc: "1000", item: "10", valor: 1234.5, moeda: "USD", liberadas: ["GE", "GC"], pendentes: ["DC"], aguardando: "DC com o aprovador", liberadaDesdeOntem: true }

describe("colunas só do Excel das RCs", () => {
  it("valor e moeda originais, liberações feitas e pendentes", () => {
    const cols = colunasExcelRc<SapRc>()
    expect(cols.every(c => c.soExcel)).toBe(true)
    const linha = Object.fromEntries(cols.map(c => [c.titulo, c.valor(rc)]))
    expect(linha).toEqual({
      "Valor (moeda original)": 1234.5, Moeda: "USD", "Liberações feitas": "GE, GC", "Liberações pendentes": "DC",
      Aguardando: "DC com o aprovador", "Liberada hoje": "sim",
    })
  })

  it("campo que a coleta não trouxe fica vazio", () => {
    const linha = colunasExcelRc<SapRc>().map(c => c.valor({ rc: "1000", valor: 10 }))
    expect(linha).toEqual([10, null, null, null, null, null])
  })
})
