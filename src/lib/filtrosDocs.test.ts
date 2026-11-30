import { describe, expect, it } from "vitest"
import type { GdItem } from "./tipos"
import { agruparDocs, filtrarDocs, opcoesDosDocs } from "./filtrosDocs"

const d = (x: Partial<GdItem>) => ({ item: "I", bloco: "C", ...x }) as GdItem
const DOCS = [
  d({ item: "A", comQuem: "Elton Sales, Elisa Sampaio", etapa: "[DE] Emissão", empresa: "Contratada Exemplo", disciplina: "Mecânica", agrupamento: "AX-9002", diasParado: 40 }),
  d({ item: "B", comQuem: "Gustavo Lima Prado", etapa: "[DE] Para Comentários - Desenhos (Múltipla)", empresa: "EMPX", disciplina: "Elétrica", agrupamento: "504 - E.23", diasParado: 10 }),
  d({ item: "C", comQuem: "Elisa Sampaio", etapa: "[DOC] Emissão", empresa: "Contratada Exemplo", agrupamento: "504 - E.23", diasParado: 3 }),
]

describe("filtrar e agrupar os documentos do projeto (29/11/2026)", () => {
  it("opções de cada filtro com a contagem; pessoa separada quando o documento está com várias; etapa sem [DE]/[DOC]", () => {
    const o = opcoesDosDocs(DOCS)
    expect(o.comQuem).toEqual([{ valor: "Elisa Sampaio", n: 2 }, { valor: "Elton Sales", n: 1 }, { valor: "Gustavo Lima Prado", n: 1 }])
    expect(o.etapa).toEqual([{ valor: "Emissão", n: 2 }, { valor: "Para Comentários - Desenhos (Múltipla)", n: 1 }])
    expect(o.empresa).toEqual([{ valor: "Contratada Exemplo", n: 2 }, { valor: "EMPX", n: 1 }])
    expect(o.disciplina).toEqual([{ valor: "Elétrica", n: 1 }, { valor: "Mecânica", n: 1 }, { valor: "Sem informação", n: 1 }])
  })
  it("filtros somam (E): pessoa, etapa, empresa, disciplina, projeto do GreenDocs e parado há N dias ou mais", () => {
    expect(filtrarDocs(DOCS, { comQuem: "Elisa Sampaio" }).map(x => x.item)).toEqual(["A", "C"])
    expect(filtrarDocs(DOCS, { comQuem: "Elisa Sampaio", etapa: "Emissão", parado: 7 }).map(x => x.item)).toEqual(["A"])
    expect(filtrarDocs(DOCS, { empresa: "EMPX" }).map(x => x.item)).toEqual(["B"])
    expect(filtrarDocs(DOCS, { disciplina: "Sem informação" }).map(x => x.item)).toEqual(["C"])
    expect(filtrarDocs(DOCS, { projetoGd: "504 - E.23", parado: 30 })).toEqual([])
    expect(filtrarDocs(DOCS, {})).toHaveLength(3)
  })
  it("agrupar: o grupo maior primeiro; faixa de dias na ordem do mais parado; sem agrupar é um grupo só", () => {
    expect(agruparDocs(DOCS, "empresa").map(g => [g.chave, g.itens.length])).toEqual([["Contratada Exemplo", 2], ["EMPX", 1]])
    expect(agruparDocs(DOCS, "parado").map(g => g.chave)).toEqual(["mais de 30 dias", "7 a 15 dias", "até 7 dias"])
    expect(agruparDocs(DOCS, "comQuem").map(g => [g.chave, g.itens.map(x => x.item)])).toEqual([["Elisa Sampaio", ["A", "C"]], ["Elton Sales", ["A"]], ["Gustavo Lima Prado", ["B"]]])
    expect(agruparDocs(DOCS, "nada")).toEqual([{ chave: "", itens: DOCS }])
  })
})
