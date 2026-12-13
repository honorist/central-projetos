import { describe, expect, it } from "vitest"
import type { Projeto, Snapshots } from "./tipos"
import { chavePedidoAberto, pedidosAbertos, totalUsd, usdParaExportar, type PedidoAberto } from "./pedidosAbertos"
import { somaUsd } from "./format"
import { ordenarPor } from "./ordenar"

const base = { criadoEm: "2026-10-01T00:00:00Z", atualizadoEm: "2026-10-01T00:00:00Z" }
const projetos = [
  { id: "p1", nome: "Projeto Um", pep: "504-E.99.9.00001", ...base },
  { id: "p2", nome: "Projeto Fechado", pep: "504-E.99.9.00002", status: "Concluído", ...base },
] as Projeto[]
const item = (valor: number, entregue: number, faturado?: number, eliminado = false) =>
  ({ item: "1", valor, entregue, eliminado, remessaFinal: false, faturaFinal: false, ...(faturado !== undefined ? { faturado } : {}) })
const st = (pedido: string, situacao: string, itens: ReturnType<typeof item>[], data = "2026-11-10") => ({ pedido, moeda: "BRL", situacao, sobra: 0, conferidoEm: "2026-12-10", data, itens })
const sap = {
  data: "2026-12-10", coletadoEm: "", ok: true, peps: [],
  pedidos: [
    { pedido: "3600000001", pep: "504-E.99.9.00001.01", fornecedor: "FORNECEDOR A" },
    { pedido: "3600000002", pep: "504-E.99.9.00001.01" },
    { pedido: "3600000003", pep: "504-E.99.9.00001.01" },
    { pedido: "3600000004", pep: "504-E.99.9.00001.01" },
    { pedido: "3600000005", pep: "504-E.99.9.00002.01" },
  ],
  rcs: [{ rc: "101", pep: "504-E.99.9.00001.02", pedido: "3700000001", descricao: "Serviço de teste" }],
  contratos: [{ contrato: "4600000001", fornecedor: "FORNECEDOR C", fornecedorCodigo: "1", os: [], pedidos: 1, totalPedidos: 0, aFornecer: 0,
    itens: [{ pedido: "3600000009", item: "1", data: "", texto: "Mensalidade", eliminado: false, quantidade: 1, preco: 10, valor: 10, moeda: "BRL", aFornecer: 10 }] }],
  statusPedidos: {
    "3600000001": st("3600000001", "aberto", [item(1000, 0, 0)], "2026-10-01"),
    "3600000002": st("3600000002", "aberto", [item(1000, 400, 400), item(50, 0, 0, true)]),
    "3600000003": st("3600000003", "aberto", [item(1000, 1000, 600)]),
    "3600000004": st("3600000004", "concluido", [item(1000, 1000, 1000)]),
    "3600000005": st("3600000005", "aberto", [item(1000, 0, 0)]),
    "3600000009": st("3600000009", "aberto", [item(10, 0)], "2026-12-01"),
  },
  liberacaoPedidos: { "3700000001": { memorizado: false, liberadas: [], pendentes: ["27"], conferidaEm: "2026-12-10" } },
} as unknown as Snapshots["sap"]

describe("pedidos abertos (10/12/2026)", () => {
  const r = pedidosAbertos(projetos, sap, "2026-12-10")
  const por = (p: string) => r.find(x => x.pedido === p)
  it("só os abertos dos projetos ativos, das RCs e dos contratos; concluído e projeto fechado ficam fora", () => {
    expect(r.map(x => x.pedido).sort()).toEqual(["3600000001", "3600000002", "3600000003", "3600000009", "3700000001"])
  })
  it("situação pelo recebido e pelo faturado", () => {
    expect(por("3600000001")).toMatchObject({ situacao: "não chegou nada", aReceber: 1000, aFaturar: 1000, fornecedor: "FORNECEDOR A", dias: 70 })
    expect(por("3600000002")).toMatchObject({ situacao: "chegou parte", valor: 1000, recebido: 400, aReceber: 600 }) // eliminado fora
    expect(por("3600000003")).toMatchObject({ situacao: "chegou tudo, falta faturar", aReceber: 0, aFaturar: 400 })
  })
  it("pedido de RC em aprovação entra; faturado não lido fica undefined (não vira zero)", () => {
    expect(por("3700000001")).toMatchObject({ situacao: "em aprovação", rcs: ["101"], descricao: "Serviço de teste" })
    expect(por("3600000009")).toMatchObject({ contrato: "4600000001", faturado: undefined, aFaturar: undefined, situacao: "não chegou nada" })
  })
  it("mais antigo primeiro", () => {
    expect(r[0].pedido).toBe("3600000001")
  })
})

describe("ordenação da tabela de pedidos abertos", () => {
  const lista = pedidosAbertos(projetos, sap, "2026-12-10")
  it("por projeto agrupa os pedidos do mesmo projeto e deixa contrato sem projeto junto", () => {
    const ord = ordenarPor(lista, { col: "projeto", desc: false }, (p, c) => chavePedidoAberto(p, c, 5))
    const nomes = ord.map(p => chavePedidoAberto(p, "projeto", 5))
    const vistos: unknown[] = []
    for (const n of nomes) { if (vistos.at(-1) !== n) { expect(vistos).not.toContain(n); vistos.push(n) } }
  })
  it("valor compara em US$ (R$ convertido pela PTAX)", () => {
    const p = lista[0]
    expect(chavePedidoAberto({ ...p, moeda: "BRL", valor: 500 }, "valor", 5)).toBe(100)
    expect(chavePedidoAberto({ ...p, moeda: "USD", valor: 150 }, "valor", 5)).toBe(150)
    expect(chavePedidoAberto({ ...p, faturado: undefined }, "faturado", 5)).toBeNull()
  })
})

describe("totalUsd", () => {
  const ped = (valor: number, moeda?: string): PedidoAberto =>
    ({ pedido: `P${valor}${moeda}`, rcs: [], valor, recebido: 0, aReceber: valor, situacao: "não chegou nada", moeda })
  const lista = [ped(500, "BRL"), ped(100, "USD")]

  it("totalUsd soma reais e dólares em US$ pelo câmbio", () => {
    expect(totalUsd(lista, p => p.valor, 5)).toBe(200)
  })

  it("totalUsd sem câmbio ignora os pedidos em reais, como somaUsd", () => {
    const hoje = somaUsd(lista.map(p => ({ valor: p.valor, moeda: p.moeda ?? "BRL" })), undefined).usd
    expect(totalUsd(lista, p => p.valor)).toBe(hoje)
    expect(totalUsd(lista, p => p.valor)).toBe(100)
  })

  it("totalUsd trata pedido sem moeda como reais e campo vazio como zero", () => {
    expect(totalUsd([ped(50), ped(10, "USD")], p => p.faturado, 5)).toBe(0)
    expect(totalUsd([ped(50)], p => p.valor, 5)).toBe(10)
  })
})

describe("usdParaExportar", () => {
  const ped = (valor: number, moeda?: string): PedidoAberto =>
    ({ pedido: "P", rcs: [], valor, recebido: 0, aReceber: valor, situacao: "não chegou nada", moeda })
  it("sem câmbio, pedido em reais sai vazio no Excel em vez do valor em R$", () => {
    expect(usdParaExportar(ped(500, "BRL"), p => p.valor)).toBeNull()
    expect(usdParaExportar(ped(100, "USD"), p => p.valor)).toBe(100)
    expect(usdParaExportar(ped(500, "BRL"), p => p.valor, 5)).toBe(100)
    expect(usdParaExportar(ped(500, "BRL"), p => p.faturado, 5)).toBeNull()
  })
})
