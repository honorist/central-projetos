import { describe, expect, it } from "vitest"
import { agruparVersoes, chaveDocumento } from "./revisoes"

describe("versões do mesmo documento", () => {
  it("tira a marca de versão do fim do nome", () => {
    const k = chaveDocumento("Interligação_Skid.pptx")
    expect(chaveDocumento("Interligação_Skid - V2.pptx")).toBe(k)
    expect(chaveDocumento("Interligação_Skid (2).pptx")).toBe(k)
    expect(chaveDocumento("Plano de Ataque - Skid_Rev01.pptx")).toBe(chaveDocumento("Plano de Ataque - Skid rev02.pptx"))
    expect(chaveDocumento("15550533 - Proposta Técnica Rev. 02.pdf")).toBe(chaveDocumento("15550533 - Proposta Técnica Rev. 01.pdf"))
    expect(chaveDocumento("ET Rev B.docx")).toBe(chaveDocumento("ET Rev A.docx"))
    expect(chaveDocumento("Lista R1.xlsx")).toBe(chaveDocumento("Lista R2.xlsx"))
  })
  it("não junta documentos diferentes nem extensões diferentes", () => {
    expect(chaveDocumento("BM 001_SETEMBRO.pdf")).not.toBe(chaveDocumento("BM 002_OUTUBRO.pdf"))
    expect(chaveDocumento("Skid.pdf")).not.toBe(chaveDocumento("Skid.pptx"))
    expect(chaveDocumento("Revisão geral.docx")).toBe("revisao geral.docx")
  })
  it("agrupa com a mais nova primeiro", () => {
    const g = agruparVersoes([
      { nome: "A.pptx", modificado: "2026-04-01T00:00:00Z" },
      { nome: "A - V2.pptx", modificado: "2026-08-01T00:00:00Z" },
      { nome: "B.pdf", modificado: "2026-01-01T00:00:00Z" },
    ])
    expect(g.map(x => x.map(a => a.nome))).toEqual([["A - V2.pptx", "A.pptx"], ["B.pdf"]])
  })
  it("foto e vídeo nunca agrupam (\"(1)\" do WhatsApp é outra foto)", () => {
    const g = agruparVersoes([
      { nome: "WhatsApp Image 2025-10-01 at 16.15.34.jpeg", modificado: null },
      { nome: "WhatsApp Image 2025-10-01 at 16.15.34 (1).jpeg", modificado: null },
    ])
    expect(g).toHaveLength(2)
  })
})
