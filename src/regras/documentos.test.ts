import { describe, expect, it } from "vitest"
import { DIAS_DOC_PARADO, docParado, docPendente, etapaEncerrada, termoAprovado } from "./documentos.ts"

describe("regras de documentos (07/12/2026)", () => {
  it("etapas que encerram o fluxo", () => {
    const etapas = ["[DE] Liberado", "[DOC] Liberado", "[DE] Migrado para Meridian", "[DOC] Aprovado", "Aprovado"]
    expect(etapas.map(etapaEncerrada)).toEqual(etapas.map(() => true))
  })
  it("etapas que continuam pendência", () => {
    const etapas = ["[DE] Emissão", "Aprovação Adicional Gerentes", "[DE] Para Aprovação", undefined]
    expect(etapas.map(etapaEncerrada)).toEqual(etapas.map(() => false))
  })
  it("docParado: limite de 7 dias, concluído e etapa encerrada não contam", () => {
    expect(DIAS_DOC_PARADO).toBe(7)
    expect(docParado({ diasParado: 7 })).toBe(true)
    expect(docParado({ diasParado: 6 })).toBe(false)
    expect(docParado({ diasParado: 30, concluido: true })).toBe(false)
    expect(docParado({ diasParado: 30, etapa: "[DOC] Aprovado" })).toBe(false)
    expect(docParado({ diasParado: 10 }, 15)).toBe(false)
    expect(docParado({})).toBe(false)
  })
  it("docPendente", () => {
    expect(docPendente({})).toBe(true)
    expect(docPendente({ concluido: true })).toBe(false)
    expect(docPendente({ etapa: "[DE] Liberado" })).toBe(false)
  })
})

describe("etapa final: uma regra só para coletor e telas (08/12/2026)", () => {
  it("fim de fluxo que a origem já fechou não é pendência", () => {
    const etapas = ["TEP Finalizado", "TAP Finalizado", "Concluído", "[DE] Cancelado", "Cancelada", "[DOC] Obsoleto", "[DOC] Para Informação",
      "[DOC] Migrado para o Meridian", "[DE] Excluído"]
    expect(etapas.map(etapaEncerrada)).toEqual(etapas.map(() => true))
  })
  it("etapas abertas de verdade continuam pendência (o nome parecido não basta)", () => {
    const etapas = ["Aprovação Preliminar", "[DE] Aprovação Preliminar", "Aprovação Adicional Gerentes + Aprovação Adicional Especialistas",
      "[DE] Análise CEDOC", "Preenchimento/Verificação TEP", "Coordenador de Engenharia", "[DOC] Para Comentários - Documentos (Múltipla)",
      "[DE]Versão para Fornecedor - Primário", "[DE] Reprovado", "[DE] Aprovado com comentários"]
    expect(etapas.map(etapaEncerrada)).toEqual(etapas.map(() => false))
  })
})

describe("termo aprovado: a mesma regra em todas as telas (08/12/2026)", () => {
  it("concluído ou etapa de fim de fluxo aprovado", () => {
    expect(termoAprovado({ concluido: true })).toBe(true)
    expect(["TAP Finalizado", "[DOC] Migrado para Meridian", "[DOC] Aprovado", "Concluído", "[DE] Liberado"].map(etapa => termoAprovado({ concluido: false, etapa }))).toEqual([true, true, true, true, true])
  })
  it("em andamento ou cancelado não é aprovado", () => {
    expect(["Aprovação Adicional Gerentes", "Preenchimento/Verificação TAP", "Cancelado", undefined].map(etapa => termoAprovado({ concluido: false, etapa }))).toEqual([false, false, false, false])
  })
})

describe("negação não é etapa final (08/12/2026, revisão)", () => {
  it("Não Liberado continua pendência e não é aprovado", () => {
    for (const etapa of ["Não Liberado", "[DE] Não Liberado", "Nao liberado"]) {
      expect(etapaEncerrada(etapa), etapa).toBe(false)
      expect(termoAprovado({ etapa }), etapa).toBe(false)
    }
    expect(etapaEncerrada("[DE] Liberado")).toBe(true)
  })
})
