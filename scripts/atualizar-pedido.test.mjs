import { describe, expect, it } from "vitest"
import { aplicarPedido } from "./atualizar-pedido.mjs"

describe("atualizar um pedido no snapshot do SAP (botão da linha)", () => {
  const snap = () => ({
    data: "2026-10-30", statusPedidos: { X: { situacao: "aberto" } },
    contratos: [
      { contrato: "1", valorFixado: 1000, totalPedidos: 400, aFornecer: 300, saldo: 600, itens: [{ pedido: "A", item: "1", valor: 400, aFornecer: 300, eliminado: false }] },
      { contrato: "2", valorFixado: 500, totalPedidos: 100, aFornecer: 0, saldo: 400, itens: [{ pedido: "B", item: "1", valor: 100, aFornecer: 0, eliminado: false }] },
    ],
  })
  const encerradoA = { pedido: "A", situacao: "encerrado", sobra: 300, itens: [{ item: "1", valor: 400, eliminado: false, remessaFinal: true, faturaFinal: false, entregue: 100 }], conferidoEm: "2026-10-30" }

  it("guarda a situação e recalcula só o contrato do pedido", () => {
    const s = aplicarPedido(snap(), encerradoA)
    expect(s.statusPedidos.A.situacao).toBe("encerrado")
    expect(s.statusPedidos.X.situacao).toBe("aberto")
    expect(s.contratos[0]).toMatchObject({ totalPedidos: 100, saldo: 900, devolvido: 300, aFornecer: 0 })
    expect(s.contratos[1]).toEqual(snap().contratos[1])
  })
  it("snapshot sem statusPedidos nem contratos ainda", () => {
    const s = aplicarPedido({ data: "2026-10-30" }, encerradoA)
    expect(s.statusPedidos.A.sobra).toBe(300)
    expect(s.contratos).toBeUndefined()
  })
})
