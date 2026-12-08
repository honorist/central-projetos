import { describe, expect, it } from "vitest"
import { barraDinheiro, barraPrazo, situacaoTermos } from "./cabecalhoProjeto"

describe("faixa do projeto: barra de prazo", () => {
  it("quanto do tempo já passou e quantos dias faltam", () => {
    expect(barraPrazo("2026-10-20", "2027-07-15", "2026-11-05")).toEqual({ pct: 6, faltam: 252, atrasado: false })
  })
  it("passou do fim: 100% e atrasado", () => {
    expect(barraPrazo("2026-01-01", "2026-06-30", "2026-11-05")).toMatchObject({ pct: 100, atrasado: true })
  })
  it("antes do início: 0%; sem datas: nada", () => {
    expect(barraPrazo("2027-01-01", "2027-06-30", "2026-11-05")?.pct).toBe(0)
    expect(barraPrazo(undefined, "2027-06-30", "2026-11-05")).toBeNull()
  })
})

describe("faixa do projeto: barra de dinheiro", () => {
  it("realizado e compromisso em % do orçamento", () => {
    expect(barraDinheiro({ budget: 162000, real: 0, compromisso: 17197, saldo: 144803 })).toEqual({ realPct: 0, comprPct: 11, estourou: false })
  })
  it("gasto acima do orçamento: as barras cabem em 100% e marca estourou", () => {
    expect(barraDinheiro({ budget: 100, real: 80, compromisso: 40, saldo: -20 })).toEqual({ realPct: 67, comprPct: 33, estourou: true })
  })
  it("sem orçamento: nada", () => {
    expect(barraDinheiro({ budget: 0, real: 10, compromisso: 0, saldo: -10 })).toBeNull()
  })
})

describe("faixa do projeto: os 3 termos em bolinhas", () => {
  it("TAP concluído, TRP não emitido, TRD em andamento (etapa própria), TEP não emitido", () => {
    const termos = [
      { tipo: "TAP", item: "000-U-XXX-0025", concluido: true },
      { tipo: "TRD", item: "000-U-XXX-0031", concluido: false, etapa: "Aprovação Adicional Especialistas", comQuem: "Pedro" },
    ]
    expect(situacaoTermos(termos).map(t => [t.sigla, t.situacao])).toEqual([["TAP", "ok"], ["TRP", "nao"], ["TRD", "andamento"], ["TEP", "nao"]])
    expect(situacaoTermos(termos)[2].detalhe).toBe("TRD 000-U-XXX-0031: aprovação Especialistas com Pedro")
    expect(situacaoTermos(termos)[3].detalhe).toBe("Não emitido no GreenDocs")
  })
})

describe("faixa do projeto: termo finalizado na origem (08/12/2026)", () => {
  it("TAP Finalizado e Migrado para Meridian contam como aprovados mesmo sem a marca de concluído", () => {
    const termos = [
      { tipo: "TAP", item: "000-U-XXX-0001", concluido: false, etapa: "TAP Finalizado", comQuem: "Pessoa Velha" },
      { tipo: "TEP", item: "000-U-XXX-0002", concluido: false, etapa: "[DOC] Migrado para Meridian" },
    ]
    const s = situacaoTermos(termos)
    expect(s.map(t => [t.sigla, t.situacao])).toEqual([["TAP", "ok"], ["TRP", "nao"], ["TRD", "nao"], ["TEP", "ok"]])
    expect(s[0].detalhe).toBe("TAP 000-U-XXX-0001: concluído")
  })
})
