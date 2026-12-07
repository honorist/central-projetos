// "Melhorar para diretoria": o pedido à IA e a limpeza do que volta.
import { describe, expect, it } from "vitest"
import { limparResposta, pedidoDiretoria } from "./texto-diretoria.mjs"

describe("Melhorar para diretoria", () => {
  it("o pedido manda manter as marcações de markdown que o usuário escreveu (07/12/2026)", () => {
    const p = pedidoDiretoria({ campo: "entregas", texto: "**Valmet** recebida", contexto: "" })
    expect(p).toContain("Mantenha exatamente as marcações **negrito**, *itálico* e as linhas de título (#)")
    expect(p).not.toContain("Sem marcadores")
  })
  it("a limpeza mantém ** e * no texto; só tira o marcador do começo da linha", () => {
    expect(limparResposta("entregas", "**A** feito\n- B\n* *C*")).toBe("**A** feito\nB\n*C*")
    expect(limparResposta("destaque", "**2 de 3**\norçamentos")).toBe("**2 de 3** orçamentos")
  })
  it("campo inválido e texto vazio continuam recusados", () => {
    expect(() => pedidoDiretoria({ campo: "x", texto: "a" })).toThrow("Campo inválido")
    expect(() => pedidoDiretoria({ campo: "riscos", texto: "  " })).toThrow("Escreva o texto")
  })
})
