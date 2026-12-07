import { describe, expect, it } from "vitest"
import { htmlMd, limparMd, runsMd } from "./markdown-texto.mjs"

describe("limparMd (texto sem as marcações)", () => {
  it("tira negrito, itálico e título; marcador vira • com o recuo", () => {
    expect(limparMd("**Valmet** recebida")).toBe("Valmet recebida")
    expect(limparMd("### Título")).toBe("Título")
    expect(limparMd("- item\n    - sub")).toBe("• item\n    • sub")
    expect(limparMd("* item com *ênfase*")).toBe("• item com ênfase")
  })
  it("asterisco sem par e # sem espaço ficam literais", () => {
    expect(limparMd("2 * 3 e *a")).toBe("2 * 3 e *a")
    expect(limparMd("#5 da lista")).toBe("#5 da lista")
  })
})

describe("htmlMd (e-mail)", () => {
  it("escapa antes de formatar", () => {
    expect(htmlMd("**<x> & y**")).toBe("<b>&lt;x&gt; &amp; y</b>")
    expect(htmlMd("# Fase 1\n*nota*")).toBe('<b style="color:#2E7D32">Fase 1</b><br><i>nota</i>')
  })
})

describe("runsMd (trechos do pptxgenjs)", () => {
  it("negrito, quebra de linha e título 2 pt maior em verde-escuro", () => {
    expect(runsMd("**A** b\n# T", { fontSize: 14 })).toEqual([
      { text: "A", options: { bold: true } }, { text: " b", options: { breakLine: true } },
      { text: "T", options: { bold: true, color: "2E7D32", fontSize: 16 } }])
  })
  it("linha vazia vira quebra; marcador com recuo; itálico", () => {
    expect(runsMd("a\n\n  - *b*", { fontSize: 14 })).toEqual([
      { text: "a", options: { breakLine: true } }, { text: "", options: { breakLine: true } },
      { text: "  • ", options: {} }, { text: "b", options: { italic: true } }])
  })
  it("sem marcação: um trecho por linha, igual ao texto", () => {
    expect(runsMd("2 * 3", { fontSize: 12 })).toEqual([{ text: "2 * 3", options: {} }])
  })
})
