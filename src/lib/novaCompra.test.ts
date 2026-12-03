import { describe, expect, it } from "vitest"
import { lerValorBR, pepAutomatico, pepsSugeridos, problemaDoPep, problemasDosItens, separarPorTipo, totalDaCompra, type ItemCompra } from "./novaCompra"
import type { Projeto } from "./tipos"

describe("lerValorBR (mesma regra do servidor)", () => {
  it("jeitos comuns", () => {
    expect(lerValorBR("1.500,50")).toBe(1500.5)
    expect(lerValorBR("1500.5")).toBe(1500.5)
    expect(lerValorBR("1.500")).toBe(1500)
    expect(lerValorBR("R$ 2.000,00")).toBe(2000)
  })
  it("recusa texto, zero e negativo", () => {
    expect(lerValorBR("abc")).toBeNull()
    expect(lerValorBR("0")).toBeNull()
    expect(lerValorBR("-3")).toBeNull()
  })
})

const item = (x: Partial<ItemCompra> = {}): ItemCompra => ({ descricao: "Montagem", quantidade: "1", valor: "100", codigoMaterial: "", ...x })
describe("problemasDosItens", () => {
  it("lista o que falta, citando a linha", () => {
    expect(problemasDosItens("servico", [item(), item({ descricao: " " }), item({ quantidade: "0" }), item({ valor: "x" })])).toEqual([
      "Item 2: falta a descrição", "Item 3: quantidade inválida", "Item 4: valor inválido",
    ])
  })
  it("equipamento pede o código do material", () => {
    expect(problemasDosItens("equipamento", [item()])).toEqual(["Item 1: falta o código do material SAP"])
    expect(problemasDosItens("equipamento", [item({ codigoMaterial: "100200" })])).toEqual([])
  })
  it("sem itens", () => {
    expect(problemasDosItens("servico", [])).toEqual(["Informe pelo menos um item"])
  })
})

describe("totalDaCompra", () => {
  it("soma quantidade vezes valor, ignorando linhas inválidas", () => {
    expect(totalDaCompra([item({ quantidade: "2", valor: "1.500,50" }), item({ valor: "x" })])).toBe(3001)
  })
})

describe("separarPorTipo", () => {
  it("itens para a API, com números", () => {
    expect(separarPorTipo([item({ quantidade: "2", valor: "1.000,00", codigoMaterial: " 77 " })])).toEqual([{ descricao: "Montagem", quantidade: 2, valor: 1000, codigoMaterial: "77" }])
  })
})

describe("problemaDoPep", () => {
  const p = { id: "p_x", nome: "X", pep: "504-E.99.9.00001" } as unknown as Projeto
  it("folha debaixo da raiz do projeto: ok", () => {
    expect(problemaDoPep("504-E.99.9.00001.703.03", p)).toBeNull()
  })
  it("incompleto ou de outro projeto", () => {
    expect(problemaDoPep("504-E.99.9.00001", p)).toBe("Informe o PEP completo da compra, até o último nível")
    expect(problemaDoPep("504-E.11.1.00002.703.03", p)).toBe("O PEP 504-E.11.1.00002.703.03 não é deste projeto")
  })
})

describe("pepsSugeridos", () => {
  it("os PEPs completos do SAP debaixo do projeto, sem repetir", () => {
    const p = { id: "p_x", nome: "X", pep: "504-E.99.9.00001" } as unknown as Projeto
    expect(pepsSugeridos(p, ["504-E.99.9.00001", "504-E.99.9.00001.703.03", "504-E.99.9.00001.703.03", "504-E.11.1.00002.703.03"])).toEqual(["504-E.99.9.00001.703.03"])
  })
})

describe("pepAutomatico", () => {
  const p = { id: "p_x", nome: "X", pep: "504-E.99.9.00001" } as unknown as Projeto
  it("raiz + a área do SAP + o final do tipo", () => {
    expect(pepAutomatico(p, ["504-E.99.9.00001", "504-E.99.9.00001.771"], "03")).toBe("504-E.99.9.00001.771.03")
  })
  it("cadastro já na área: usa direto", () => {
    expect(pepAutomatico({ ...p, pep: "504-E.99.9.00001.771" }, [], "01")).toBe("504-E.99.9.00001.771.01")
  })
  it("folhas do SAP também mostram a área", () => {
    expect(pepAutomatico(p, ["504-E.99.9.00001.771.02"], "04")).toBe("504-E.99.9.00001.771.04")
  })
  it("sem área ou com mais de uma: null (a pessoa escolhe)", () => {
    expect(pepAutomatico(p, ["504-E.99.9.00001"], "03")).toBeNull()
    expect(pepAutomatico(p, ["504-E.99.9.00001.771", "504-E.99.9.00001.773"], "03")).toBeNull()
  })
})
