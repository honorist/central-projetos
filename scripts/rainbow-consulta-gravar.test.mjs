import { describe, expect, it } from "vitest"
import { juntarConsulta, rotuloDaBusca, semCpf } from "./rainbow-consulta-gravar.mjs"
import { pedidoDeConsulta } from "../server/rotas/integracoes.mjs"

describe("consulta única do Rainbow: o CPF nunca é gravado (07/12/2026)", () => {
  it("a busca aparece como contrato, nome ou CPF mascarado", () => {
    expect(rotuloDaBusca("contrato", "4699990001")).toBe("Contrato 4699990001")
    expect(rotuloDaBusca("pessoa", "123.456.789-01")).toBe("CPF ***.***.***-01")
    expect(rotuloDaBusca("pessoa", "  Maria Silva ")).toBe("Maria Silva")
  })
  it("tira CPF de texto de alerta", () => {
    expect(semCpf("nada para 12345678901 nem 123.456.789-01")).toBe("nada para *** nem ***")
  })
  it("consulta nova no topo, a de mesmo id substituída, no máximo 20", () => {
    const velhas = Array.from({ length: 25 }, (_, i) => ({ id: `c${i}` }))
    const l = juntarConsulta(velhas, { id: "c3", nova: true })
    expect(l).toHaveLength(20)
    expect(l[0]).toEqual({ id: "c3", nova: true })
    expect(l.filter(c => c.id === "c3")).toHaveLength(1)
  })
  it("valida o pedido: contrato com dígitos, pessoa com nome ou CPF", () => {
    expect(pedidoDeConsulta({ tipo: "contrato", valor: "46 9999 0001" })).toEqual({ tipo: "contrato", valor: "4699990001" })
    expect(pedidoDeConsulta({ tipo: "contrato", valor: "12" }).erro).toBeTruthy()
    expect(pedidoDeConsulta({ tipo: "pessoa", valor: "123.456.789-01" })).toEqual({ tipo: "pessoa", valor: "12345678901" })
    expect(pedidoDeConsulta({ tipo: "pessoa", valor: "Mar" })).toEqual({ tipo: "pessoa", valor: "Mar" })
    expect(pedidoDeConsulta({ tipo: "pessoa", valor: "Jo" }).erro).toBeTruthy()
    expect(pedidoDeConsulta({ tipo: "pessoa", valor: "1234" }).erro).toBeTruthy()
    expect(pedidoDeConsulta({ tipo: "outro", valor: "x" }).erro).toBeTruthy()
  })
})
