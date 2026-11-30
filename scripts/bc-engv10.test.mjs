import { describe, expect, it } from "vitest"
import { decodificarEntidades, htmlParaTexto } from "./bc-engv10.mjs"

describe("texto do EngV10", () => {
  it("acentos em entidade viram letra (inclusive maiúscula, número e escapado duas vezes)", () => {
    expect(decodificarEntidades("opera&ccedil;&atilde;o s&oacute; &eacute; poss&iacute;vel")).toBe("operação só é possível")
    expect(decodificarEntidades("&Ccedil;&Atilde;O &#231; &#xE7; 1&ordm; &ndash; ok")).toBe("ÇÃO ç ç 1º – ok")
    expect(decodificarEntidades("seguran&amp;ccedil;a")).toBe("segurança")
    expect(decodificarEntidades("&naoexiste; fica")).toBe("&naoexiste; fica")
  })
  it("HTML do editor vira texto com os acentos certos", () => {
    expect(htmlParaTexto("<p>Fun&ccedil;&atilde;o</p><ul><li>Prote&ccedil;&atilde;o</li></ul>")).toBe("Função\n\n- Proteção")
  })
})
