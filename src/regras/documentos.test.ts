import { describe, expect, it } from "vitest"
import { DIAS_DOC_PARADO, docParado, docPendente, etapaEncerrada } from "./documentos.ts"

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
