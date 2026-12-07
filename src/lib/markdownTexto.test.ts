import { describe, expect, it } from "vitest"
import { envolverMarca, htmlMd, limparMd } from "./markdownTexto"

const CASOS = ["**Valmet** recebida", "### Título", "# T1\n## T2", "- item\n    - sub", "* item com *ênfase*", "2 * 3 e *a", "**aberto", "#5 da lista",
  "**<x> & y**", "# Fase 1\n*nota*", "a\n\n  - *b* e **c**", ""]

describe("markdown dos textos do report (tela e e-mail)", () => {
  it("limpa e converte como o servidor", () => {
    expect(limparMd("- item\n    - sub")).toBe("• item\n    • sub")
    expect(htmlMd("**<x> & y**")).toBe("<b>&lt;x&gt; &amp; y</b>")
    expect(envolverMarca("abc def", 4, 7, "**")).toEqual({ valor: "abc **def**", ini: 6, fim: 9 })
    expect(envolverMarca("abc", 1, 1, "*")).toEqual({ valor: "a**bc", ini: 2, fim: 2 })
  })
  it("espelho: mesma saída de server/markdown-texto.mjs em todos os casos", async () => {
    // @ts-expect-error o servidor é .mjs sem tipos
    const srv = await import("../../server/markdown-texto.mjs")
    for (const c of CASOS) {
      expect(limparMd(c), c).toBe(srv.limparMd(c))
      expect(htmlMd(c), c).toBe(srv.htmlMd(c))
    }
  })
})
