import { describe, expect, it } from "vitest"
import { alvosComEscolhidos, normalizarContratos } from "./contratos-acompanhados.mjs"

describe("contratos escolhidos na aba Contratos", () => {
  it("limpa números, tira repetidos e vazios e ignora valor inválido", () => {
    expect(normalizarContratos([
      { contrato: "4699-999005", fornecedorCodigo: " 70001 ", fornecedor: " FORNECEDOR A ", valor: "2000000" },
      { contrato: "4699999005" },
      { contrato: "" },
      { contrato: "4699999002", valor: "abc" },
    ])).toEqual([
      { contrato: "4699999005", valor: 2000000, fornecedorCodigo: "70001", fornecedor: "FORNECEDOR A" },
      { contrato: "4699999002" },
    ])
    expect(() => normalizarContratos({})).toThrow()
  })

  it("a coleta do SAP soma aos do Zeev só os escolhidos com fornecedor que não estão no Zeev", () => {
    const zeev = [{ contrato: "4699999002", fornecedorCodigo: "700004", os: ["1"] }]
    expect(alvosComEscolhidos(zeev, [
      { contrato: "4699999002", fornecedorCodigo: "999" },
      { contrato: "4699999005", fornecedorCodigo: "70001", fornecedor: "FORNECEDOR A" },
      { contrato: "4600000001" },
    ])).toEqual([
      zeev[0],
      { contrato: "4699999005", fornecedorCodigo: "70001", fornecedor: "FORNECEDOR A", os: [] },
    ])
  })
})
