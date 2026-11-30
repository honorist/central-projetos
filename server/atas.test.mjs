import { describe, expect, it } from "vitest"
import { htmlDaAta, limparNomes, normalizarTag } from "./atas.mjs"

describe("atas e notas de reunião", () => {
  it("nomes candidatos: tira empresa entre parênteses, emails, repetidos, listas e eu mesmo", () => {
    expect(limparNomes(["Clarice Fontes (Empx Brasil); CH e ExO; Bruna dal Monte (Empx Brasil)", "clarice fontes", "Ana Souza", "x@exemplo.com", "Mateus"]))
      .toEqual(["Clarice Fontes", "CH e ExO", "Bruna dal Monte"])
  })
  it("tags normalizadas para ligar uma reunião na outra", () => {
    expect(normalizarTag("#Caldeira de Recuperação")).toBe("caldeira-de-recuperação")
    expect(normalizarTag("  RC/compras ")).toBe("rc-compras")
  })
  it("e-mail da ata: sem @ nos nomes, sem a linha de tags, listas em <ul>", () => {
    const h = htmlDaAta({ titulo: "Termopares", data: "2026-10-23", texto: "Resumo: Com @Carla <ok>.\n\nPendências:\n- Emitir RC (@Mateus)\n\nTags: #termopares" })
    expect(h).toContain("<p><b>Resumo:</b> Com Carla &lt;ok&gt;.</p>")
    expect(h).toContain("<ul><li>Emitir RC (Mateus)</li></ul>")
    expect(h).not.toContain("#termopares")
    expect(h).toContain("(23/10/2026)")
  })
})
