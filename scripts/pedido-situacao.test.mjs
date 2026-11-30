import { describe, expect, it } from "vitest"
import { entregueDoHistorico, precisaMe23n, recalcularContrato, situacaoDaMe2n, situacaoPedido, statusDeContrato } from "./pedido-situacao.mjs"

const item = (o = {}) => ({ item: "1", valor: 100, eliminado: false, remessaFinal: false, faturaFinal: false, entregue: 0, ...o })

describe("situação do pedido (ME23N)", () => {
  it("aberto: falta entregar e não tem marca de encerramento", () => {
    expect(situacaoPedido([item({ entregue: 40 })])).toEqual({ situacao: "aberto", sobra: 0 })
  })
  it("concluído: entregue por inteiro, com ou sem a marca", () => {
    expect(situacaoPedido([item({ entregue: 100 })])).toEqual({ situacao: "concluido", sobra: 0 })
    expect(situacaoPedido([item({ entregue: 100, remessaFinal: true })])).toEqual({ situacao: "concluido", sobra: 0 })
  })
  it("encerrado com saldo: remessa final (ou fatura final) antes de entregar tudo; a sobra é o que não foi entregue", () => {
    expect(situacaoPedido([item({ entregue: 70, remessaFinal: true })])).toEqual({ situacao: "encerrado", sobra: 30 })
    expect(situacaoPedido([item({ entregue: 0, faturaFinal: true })])).toEqual({ situacao: "encerrado", sobra: 100 })
  })
  it("item encerrado com sobra e outro ainda aberto: o pedido segue aberto, mas a sobra já volta", () => {
    expect(situacaoPedido([item({ entregue: 70, remessaFinal: true }), item({ item: "2", entregue: 10 })])).toEqual({ situacao: "aberto", sobra: 30 })
  })
  it("item eliminado não conta; pedido todo eliminado é 'eliminado'", () => {
    expect(situacaoPedido([item({ entregue: 100 }), item({ item: "2", eliminado: true })])).toEqual({ situacao: "concluido", sobra: 0 })
    expect(situacaoPedido([item({ eliminado: true })])).toEqual({ situacao: "eliminado", sobra: 0 })
  })
})

describe("valor entregue no histórico do pedido (ME23N)", () => {
  const colunas = [{ nome: "BEWTK" }, { nome: "BWART" }, { nome: "WRBTR" }, { nome: "WAERS" }]
  it("usa a linha de total das entradas de mercadoria/serviço", () => {
    // 3699999004 em 30/10/2026: o total das faturas também começa com "Oper. Entrada" e não pode somar
    const linhas = [["WE", "101", "204.474,83", "BRL"], ["Oper. Entrada mercadorias", "", "397.743,45", "BRL"], ["RE-L", "", "46.390,22", "BRL"], ["Oper. Entrada faturas", "", "360.952,19", "BRL"]]
    expect(entregueDoHistorico({ colunas, linhas })).toBe(397743.45)
  })
  it("sem entrada de mercadoria: vale o total faturado; sem histórico: zero", () => {
    expect(entregueDoHistorico({ colunas, linhas: [["RE-L", "", "10,00", "BRL"], ["Oper. Entrada faturas", "", "10,00", "BRL"]] })).toBe(10)
    expect(entregueDoHistorico({ colunas, linhas: [] })).toBe(0)
  })
  it("estorno (valor com sinal de menos) desconta", () => {
    expect(entregueDoHistorico({ colunas, linhas: [["Oper. Entrada mercadorias", "", "1.000,00", "BRL"], ["Oper. Entrada mercadorias", "", "200,00-", "BRL"]] })).toBe(800)
  })
})

describe("quando o pedido volta à ME23N", () => {
  const hoje = "2026-10-30"
  it("novo e aberto vão sempre; concluído/encerrado/eliminado nunca mais (só pelo botão do pedido)", () => {
    expect(precisaMe23n(undefined, hoje)).toBe(true)
    expect(precisaMe23n({ situacao: "aberto", conferidoEm: hoje }, hoje)).toBe(true)
    expect(precisaMe23n({ situacao: "concluido", conferidoEm: "2026-10-20" }, hoje)).toBe(false)
    expect(precisaMe23n({ situacao: "encerrado", conferidoEm: "2026-01-01" }, hoje)).toBe(false)
    expect(precisaMe23n({ situacao: "eliminado", conferidoEm: "2026-01-01" }, hoje)).toBe(false)
  })
})

describe("saldo do contrato com pedido encerrado", () => {
  const contrato = () => ({
    contrato: "4699999001", valorFixado: 1000, totalPedidos: 600, aFornecer: 300, saldo: 400,
    itens: [
      { pedido: "A", item: "1", valor: 400, aFornecer: 300, eliminado: false },
      { pedido: "B", item: "1", valor: 200, aFornecer: 0, eliminado: false },
      { pedido: "C", item: "1", valor: 50, aFornecer: 0, eliminado: true },
    ],
  })
  it("sobra do pedido encerrado volta ao saldo; o resto fica como a ME2N mostrou", () => {
    const st = { A: { situacao: "encerrado", sobra: 300, itens: [item({ valor: 400, entregue: 100, remessaFinal: true })] }, B: { situacao: "concluido", sobra: 0, itens: [item({ valor: 200, entregue: 200 })] } }
    const c = recalcularContrato(contrato(), st)
    expect(c).toMatchObject({ totalPedidos: 300, aFornecer: 0, saldo: 700, devolvido: 300 })
    expect(c.itens[0]).toMatchObject({ situacao: "encerrado", sobra: 300 })
    expect(c.itens[1]).toMatchObject({ situacao: "concluido" })
    expect(c.itens[1].sobra).toBeUndefined()
  })
  it("sem status conhecido, nada muda (só ganha devolvido 0)", () => {
    expect(recalcularContrato(contrato(), {})).toMatchObject({ totalPedidos: 600, aFornecer: 300, saldo: 400, devolvido: 0 })
  })
  it("contrato sem valor (nem SAP nem OS) continua sem saldo", () => {
    const c = { ...contrato(), valorFixado: undefined, saldo: undefined }
    expect(recalcularContrato(c, {}).saldo).toBeUndefined()
  })
})

describe("pedido só de contrato: situação pela ME2N da etapa 3 (sem ME23N, pedido do usuário em 06/11/2026)", () => {
  const it2 = (aFornecer, eliminado = false) => ({ item: "10", quantidade: 1, preco: 100, valor: 100, aFornecer, eliminado, moeda: "BRL" })
  it("algo a fornecer: aberto; nada a fornecer: concluído; tudo eliminado: eliminado", () => {
    expect(situacaoDaMe2n("1", [it2(40), it2(0)], "2026-11-06")).toMatchObject({ situacao: "aberto", fonte: "ME2N", conferidoEm: "2026-11-06", sobra: 0 })
    expect(situacaoDaMe2n("1", [it2(0), it2(50, true)], "2026-11-06").situacao).toBe("concluido")
    expect(situacaoDaMe2n("1", [it2(50, true)], "2026-11-06").situacao).toBe("eliminado")
    expect(situacaoDaMe2n("1", [it2(40)], "2026-11-06").itens[0]).toMatchObject({ entregue: 60, remessaFinal: false, faturaFinal: false })
  })
  it("mantém o que a ME23N já fechou (concluído, encerrado com saldo, eliminado); o resto vem da ME2N", () => {
    const itens = [it2(40)]
    expect(statusDeContrato({ situacao: "encerrado", sobra: 30 }, "1", itens, "2026-11-06")).toEqual({ situacao: "encerrado", sobra: 30 })
    expect(statusDeContrato({ situacao: "aberto", conferidoEm: "2026-10-01" }, "1", [it2(0)], "2026-11-06")).toMatchObject({ situacao: "concluido", fonte: "ME2N" })
    expect(statusDeContrato(undefined, "1", itens, "2026-11-06")).toMatchObject({ situacao: "aberto", fonte: "ME2N" })
  })
})
