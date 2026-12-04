import { describe, expect, it } from "vitest"
import { chegadasDoProjeto, etapasDoItem, frenteChegadas } from "./chegadas"
import type { SapPedido, StatusPedido } from "./tipos"

const ped = (pedido: string, x: Partial<SapPedido> = {}): SapPedido => ({ pedido, ...x })
const st = (pedido: string, situacao: StatusPedido["situacao"], itens: [number, number][] = []): StatusPedido =>
  ({ pedido, situacao, sobra: 0, conferidoEm: "2026-12-04", itens: itens.map(([valor, entregue], i) => ({ item: String(i), valor, entregue, eliminado: false, remessaFinal: false, faturaFinal: false })) })

describe("chegadasDoProjeto", () => {
  it("um pedido por linha, mesmo com várias partidas; a situação vem da leitura do SAP", () => {
    const status = { "1": st("1", "concluido", [[100, 100]]), "2": st("2", "aberto", [[100, 40], [100, 0]]), "3": st("3", "aberto", [[50, 0]]), "4": st("4", "encerrado"), "5": st("5", "eliminado") }
    const r = chegadasDoProjeto([ped("1", { descricao: "Bomba" }), ped("1"), ped("2"), ped("3"), ped("4"), ped("5"), ped("6")], status)
    expect(r.map(x => [x.pedido, x.situacao, x.pct])).toEqual([["2", "parcial", 20], ["3", "aguardando", 0], ["6", "sem-leitura", undefined], ["1", "entregue", 100], ["4", "encerrado", 100]])
    expect(r.find(x => x.pedido === "1")!.descricao).toBe("Bomba")
  })
  it("sem leitura de situação nenhuma: tudo sem leitura", () => {
    expect(chegadasDoProjeto([ped("9")], undefined)[0].situacao).toBe("sem-leitura")
  })
})

describe("frenteChegadas", () => {
  const l = (situacao: string) => ({ pedido: "1", situacao }) as ReturnType<typeof chegadasDoProjeto>[number]
  it("sem pedido: cinza; tudo entregue: verde; algo em aberto: amarelo", () => {
    expect(frenteChegadas([])).toEqual({ tom: "vazio", texto: "Nenhum pedido emitido ainda" })
    expect(frenteChegadas([l("entregue"), l("encerrado")])).toEqual({ tom: "ok", texto: "2 de 2 pedidos entregues" })
    expect(frenteChegadas([l("entregue"), l("parcial"), l("aguardando"), l("sem-leitura")])).toEqual({ tom: "aviso", texto: "1 de 4 pedidos entregues · 1 com entrega parcial · 1 aguardando entrega · 1 sem leitura no SAP" })
  })
})

describe("etapasDoItem", () => {
  const item = { id: "i", tipo: "codigo" as const, aba: "A", tagPai: "T", campos: {}, situacao: "a-pedir" as const }
  it("mostra até onde o item andou: código, pedido e chegada", () => {
    expect(etapasDoItem(item, {}).map(e => [e.rotulo, e.feito])).toEqual([["código", false], ["pedido", false], ["chegada", false]])
    const comPedido = { ...item, situacao: "criado" as const, retorno: "MBC1", pedido: "45" }
    expect(etapasDoItem(comPedido, { "45": st("45", "aberto", [[10, 0]]) }).map(e => [e.rotulo, e.feito])).toEqual([["código MBC1", true], ["pedido 45", true], ["chegada", false]])
    expect(etapasDoItem(comPedido, { "45": st("45", "concluido") }).map(e => e.feito)).toEqual([true, true, true])
  })
})
