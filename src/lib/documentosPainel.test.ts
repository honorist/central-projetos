import { describe, expect, it } from "vitest"
import { etapaEncerrada, faixaIdade, idadePorProjeto, linhasDocs, papelDaEtapa, rankingSegura } from "./documentosPainel"
import type { GdItem } from "./tipos"

const d = (x: Partial<GdItem>): GdItem => ({ item: "X", ...x })
const comigo = [d({ item: "A1", bloco: "A", diasParado: 2, comQuem: "Ana" })]
const parados = [
  { d: d({ item: "999-K-FOR-0020-1", empresa: "EMPX", comQuem: "Bruno Quintanilha", diasParado: 7 }), p: { id: "p1", nome: "Medição de gás" } },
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
    expect(l.map(x => x.quens)).toEqual([["Comigo"], ["Bruno Quintanilha"], ["VITOR BASTOS"], ["Fulano", "Beltrano"], ["Fulano"], ["Sem responsável"]])
  })
  it("projeto de cada um (o comigo não tem)", () => {
    expect(l.map(x => x.projeto ?? "-")).toEqual(["-", "Medição de gás", "Queima de H2", "Queima de H2", "Queima de H2", "Queima de H2"])
  })
})

describe("Documentos: quem segura mais", () => {
  it("por quantidade, com o mais antigo de cada um", () => {
    expect(rankingSegura(linhasDocs(comigo, parados).filter(x => !x.comEmpresa)).map(r => [r.quem, r.n, r.maxDias])).toEqual([
      ["Fulano", 2, 181], ["Sem responsável", 1, 506], ["Beltrano", 1, 181],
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

describe("Documentos: papel pela etapa", () => {
  it("criando, verificando e outras", () => {
    expect([
      "[DE] Emissão", "[DOC] Emissão", "[DE]Versão para Fornecedor - Primário", "[DOC] Versão para Fornecedor Primário", "[DE] Versao para fornecedor",
      "[DE] Para Comentários - Desenhos (Múltipla)", "[DOC] Para Comentários - Documentos (Múltipla)", "[DE] Aprovação Preliminar",
      "Aprovação Adicional Gerentes", "Aprovação Adicional Especialistas", "[DOC] Análise CEDOC",
      "Etapa Nova Qualquer", undefined,
    ].map(papelDaEtapa)).toEqual([
      "criando", "criando", "criando", "criando", "criando",
      "verificando", "verificando", "verificando", "verificando", "verificando", "verificando",
      "outras", "outras",
    ])
  })
  it("Liberado é encerrado", () => {
    expect(["[DE] Liberado", "[DOC] Liberado", "[DE] Emissão"].map(etapaEncerrada)).toEqual([true, true, false])
    // migrado para o Meridian: o processo terminou (04/12/2026)
    expect(["[DE] Migrado para Meridian", "[DOC] Migrado para Meridian"].map(etapaEncerrada)).toEqual([true, true])
    // Aprovado também terminou (07/12/2026); aprovação adicional e "para aprovação" ainda não
    expect(["[DOC] Aprovado", "[DE] Aprovado", "Aprovado", "Aprovação Adicional Gerentes", "[DE] Para Aprovação"].map(etapaEncerrada)).toEqual([true, true, true, false, false])
  })
})

describe("Documentos: quem segura por papel", () => {
  const p = { id: "p1", nome: "Proj" }
  const l = linhasDocs([], [
    { d: d({ item: "V1", empresa: "EMPRESA", etapa: "[DOC] Análise CEDOC", comQuem: "Gabriel M, Vanessa T", diasParado: 9 }), p },
    { d: d({ item: "C1", empresa: "CONTRATADA X", etapa: "[DE] Emissão", comQuem: "Edson S, Elaine C", diasParado: 30 }), p },
    { d: d({ item: "C2", empresa: "", etapa: "[DE]Versão para Fornecedor - Primário", comQuem: "Fulano", diasParado: 8 }), p },
    { d: d({ item: "L1", empresa: "EMPRESA", etapa: "[DE] Liberado", diasParado: 8 }), p },
  ])
  it("Liberado não entra", () => expect(l.map(x => x.d.item)).toEqual(["V1", "C1", "C2"]))
  it("verificação: todos os nomes do Com quem; criação: a empresa (ou 'Sem empresa') com a equipe", () => {
    expect(l.map(x => [x.papel, x.quens, x.equipe])).toEqual([
      ["verificando", ["Gabriel M", "Vanessa T"], []],
      ["criando", ["CONTRATADA X"], ["Edson S", "Elaine C"]],
      ["criando", ["Sem empresa"], ["Fulano"]],
    ])
  })
  it("ranking conta o documento para cada nome e junta a equipe da empresa", () => {
    expect(rankingSegura(l).map(r => [r.quem, r.n, r.papel, r.equipe])).toEqual([
      ["CONTRATADA X", 1, "criando", ["Edson S", "Elaine C"]],
      ["Gabriel M", 1, "verificando", []],
      ["Vanessa T", 1, "verificando", []],
      ["Sem empresa", 1, "criando", ["Fulano"]],
    ])
  })
})

describe("Documentos: apelidos do GreenDocs viram uma pessoa só (30/11/2026)", () => {
  const p = { id: "p1", nome: "Proj" }
  const nomeDe = (n: string) => (["Ana B. Lima", "ANA ADMIN"].includes(n) ? "Ana Beatriz Lima" : n)
  const l = linhasDocs([], [
    { d: d({ item: "V1", empresa: "EMPRESA", etapa: "[DOC] Análise CEDOC", comQuem: "Gabriel M, Ana B. Lima, ANA ADMIN", diasParado: 4 }), p },
    { d: d({ item: "V2", empresa: "EMPRESA", etapa: "[DE] Aprovação Preliminar", comQuem: "ANA ADMIN", diasParado: 2 }), p },
  ], nomeDe)
  it("dois apelidos no mesmo documento contam uma vez", () => {
    expect(l.map(x => x.quens)).toEqual([["Gabriel M", "Ana Beatriz Lima"], ["Ana Beatriz Lima"]])
    expect(rankingSegura(l).map(r => [r.quem, r.n])).toEqual([["Ana Beatriz Lima", 2], ["Gabriel M", 1]])
  })
})
