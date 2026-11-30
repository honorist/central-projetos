import { describe, expect, it } from "vitest"
import { faixaIdade, idadePorProjeto, linhasDocs, rankingSegura } from "./documentosPainel"
import type { GdItem } from "./tipos"

const d = (x: Partial<GdItem>): GdItem => ({ item: "X", ...x })
const comigo = [d({ item: "A1", bloco: "A", diasParado: 2, comQuem: "Ana" })]
const parados = [
  { d: d({ item: "999-K-FOR-0020-1", empresa: "EMPX", comQuem: "Bruno Costa", diasParado: 7 }), p: { id: "p1", nome: "Medição de gás" } },
  { d: d({ item: "999-003-10011", empresa: "", comQuem: "VITOR BASTOS", diasParado: 13 }), p: { id: "p2", nome: "Queima de H2" } },
  { d: d({ item: "T1", empresa: "FORNECEDOR A", comQuem: "Fulano, Beltrano", diasParado: 181 }), p: { id: "p2", nome: "Queima de H2" } },
  { d: d({ item: "T2", empresa: "FORNECEDOR A", comQuem: "Fulano", diasParado: 40 }), p: { id: "p2", nome: "Queima de H2" } },
  { d: d({ item: "A9", empresa: "FORNECEDOR B-ENGENHARIA", diasParado: 506 }), p: { id: "p2", nome: "Queima de H2" } },
]

describe("Documentos: faixas de idade", () => {
  it("até 7, 7 a 15, 15 a 30 e mais de 30 dias", () => {
    expect([0, 6, 7, 14, 15, 29, 30, 506].map(faixaIdade)).toEqual(["0-7", "0-7", "7-15", "7-15", "15-30", "15-30", "30+", "30+"])
  })
})

describe("Documentos: com quem está (empresa ou fornecedor)", () => {
  const l = linhasDocs(comigo, parados)
  it("comigo e empresa vazia ou a da configuração são da empresa; o resto é fornecedor", () => {
    expect(l.map(x => [x.d.item, x.comEmpresa])).toEqual([["A1", true], ["999-K-FOR-0020-1", true], ["999-003-10011", true], ["T1", false], ["T2", false], ["A9", false]])
  })
  it("quem segura: na empresa a pessoa; no fornecedor a empresa", () => {
    expect(l.map(x => x.quem)).toEqual(["Comigo", "Bruno Costa", "VITOR BASTOS", "FORNECEDOR A", "FORNECEDOR A", "FORNECEDOR B-ENGENHARIA"])
  })
  it("projeto de cada um (o comigo não tem)", () => {
    expect(l.map(x => x.projeto ?? "-")).toEqual(["-", "Medição de gás", "Queima de H2", "Queima de H2", "Queima de H2", "Queima de H2"])
  })
})

describe("Documentos: quem segura mais", () => {
  it("por quantidade, com o mais antigo de cada um", () => {
    expect(rankingSegura(linhasDocs(comigo, parados).filter(x => !x.comEmpresa))).toEqual([
      { quem: "FORNECEDOR A", n: 2, maxDias: 181, comEmpresa: false },
      { quem: "FORNECEDOR B-ENGENHARIA", n: 1, maxDias: 506, comEmpresa: false },
    ])
  })
})

describe("Documentos: idade por projeto", () => {
  it("quantos em cada faixa, o projeto com mais primeiro", () => {
    expect(idadePorProjeto(linhasDocs(comigo, parados))).toEqual([
      { projeto: "Queima de H2", total: 4, faixas: { "0-7": 0, "7-15": 1, "15-30": 0, "30+": 3 } },
      { projeto: "Medição de gás", total: 1, faixas: { "0-7": 0, "7-15": 1, "15-30": 0, "30+": 0 } },
    ])
  })
})
