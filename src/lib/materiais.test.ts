import { describe, expect, it } from "vitest"
import { alertasDeMateriais, arvoreTagPai, frenteMateriais, resumoMateriais, tituloDoItem, type ItemMaterial } from "./materiais"

const HOJE = "2026-12-04"
const item = (x: Partial<ItemMaterial> = {}): ItemMaterial => ({ id: "i", tipo: "tag", aba: "A", tagPai: "771-21-010", campos: {}, situacao: "a-pedir", ...x })

describe("tituloDoItem", () => {
  it("usa a denominação do TAG, o texto breve ou o que voltou; sem nada, avisa", () => {
    expect(tituloDoItem(item({ campos: { "DENOMINAÇÃO DO TAG": "BOMBA" } }))).toBe("BOMBA")
    expect(tituloDoItem(item({ campos: { "TXT BREVE PT (ATE 40 CARACTERES)": "VALVULA" } }))).toBe("VALVULA")
    expect(tituloDoItem(item())).toBe("(sem descrição)")
  })
})

describe("resumoMateriais", () => {
  it("conta por situação e os pedidos há 7+ dias sem retorno", () => {
    const itens = [item(), item({ situacao: "pedido", pedidoEm: "2026-11-27" }), item({ situacao: "pedido", pedidoEm: "2026-11-28" }), item({ situacao: "criado" })]
    expect(resumoMateriais(itens, HOJE)).toEqual({ total: 4, aPedir: 1, pedidos: 2, criados: 1, atrasados: 1 })
  })
})

describe("frenteMateriais", () => {
  it("sem itens: cinza, dizendo onde cadastrar", () => {
    expect(frenteMateriais([], HOJE)).toEqual({ tom: "vazio", texto: "Nenhum item cadastrado na aba Materiais" })
  })
  it("pedido atrasado é perigo; a pedir ou aguardando é aviso; tudo criado é ok", () => {
    expect(frenteMateriais([item({ situacao: "pedido", pedidoEm: "2026-11-01" }), item()], HOJE)).toEqual({ tom: "perigo", texto: "0 de 2 criados · 1 pedido(s), 1 há 7+ dias · 1 a pedir" })
    expect(frenteMateriais([item(), item({ situacao: "criado" })], HOJE)).toEqual({ tom: "aviso", texto: "1 de 2 criados · 1 a pedir" })
    expect(frenteMateriais([item({ situacao: "criado" })], HOJE)).toEqual({ tom: "ok", texto: "1 de 1 criados" })
  })
})

describe("alertasDeMateriais", () => {
  it("cobrar os atrasados e pedir os que faltam", () => {
    const a = alertasDeMateriais([item({ situacao: "pedido", pedidoEm: "2026-11-01" }), item()], HOJE)
    expect(a).toEqual([
      { id: "materiais-atraso", nivel: "perigo", titulo: "1 pedido(s) de TAG ou material há 7+ dias sem retorno", acao: "cobrar" },
      { id: "materiais-pedir", nivel: "aviso", titulo: "1 item(ns) de TAG ou material ainda a pedir", acao: "pedir" },
    ])
    expect(alertasDeMateriais([item({ situacao: "criado" })], HOJE)).toEqual([])
  })
})

describe("arvoreTagPai", () => {
  it("agrupa pelo TAG-PAI, em ordem, sem diferenciar espaços e maiúsculas", () => {
    const r = arvoreTagPai([item({ id: "a", tagPai: "771-21-030" }), item({ id: "b", tagPai: " 771-21-010 " }), item({ id: "c", tagPai: "771-21-010" })])
    expect(r.map(g => [g.tagPai, g.itens.map(i => i.id)])).toEqual([["771-21-010", ["b", "c"]], ["771-21-030", ["a"]]])
  })
})
