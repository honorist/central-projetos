import { describe, expect, it } from "vitest"
import type { StatusPedido } from "./tipos"
import { compararRcPedido, valorDoPedido, valorMudou } from "./valorPedido"

const st = (itens: [number, boolean?][], moeda = "BRL") => ({ pedido: "1", moeda, situacao: "aberto", sobra: 0, conferidoEm: "2026-12-10",
  itens: itens.map(([valor, eliminado], i) => ({ item: String(i + 1), valor, eliminado: !!eliminado, remessaFinal: false, faturaFinal: false, entregue: 0 })) }) as StatusPedido

describe("valor do pedido x valor da RC (10/12/2026)", () => {
  it("soma só os itens não eliminados", () => {
    expect(valorDoPedido(st([[100], [50, true], [25.5]]))).toEqual({ valor: 125.5, moeda: "BRL" })
    expect(valorDoPedido(undefined)).toBeUndefined()
  })
  it("pedido maior que a RC: diferença e percentual", () => {
    const c = compararRcPedido([{ valor: 1000, moeda: "BRL" }], st([[1100]]))
    expect(c).toMatchObject({ pedido: { valor: 1100 }, rc: { valor: 1000 }, diferenca: 100, pct: 0.1 })
    expect(valorMudou(c)).toBe(true)
  })
  it("igual (centavos) não conta como mudança; moedas diferentes não comparam", () => {
    expect(valorMudou(compararRcPedido([{ valor: 1000, moeda: "BRL" }], st([[1000.4]])))).toBe(false)
    const c = compararRcPedido([{ valor: 1000, moeda: "BRL" }], st([[200]], "USD"))
    expect(c?.diferenca).toBeUndefined()
    expect(valorMudou(c)).toBe(false)
  })
})
