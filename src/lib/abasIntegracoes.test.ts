import { describe, expect, it } from "vitest"
import { ABAS_INTEGRACOES, abaIntegracoes } from "./abasIntegracoes"

describe("abas da Integrações (02/12/2026)", () => {
  it("sem aba ou aba desconhecida abre Coletas; o link antigo de senhas abre Senhas e acesso", () => {
    expect(abaIntegracoes(undefined)).toBe("coletas")
    expect(abaIntegracoes("")).toBe("coletas")
    expect(abaIntegracoes("xyz")).toBe("coletas")
    expect(abaIntegracoes("ponte")).toBe("ponte")
    expect(abaIntegracoes("senhas")).toBe("acesso")
    expect(ABAS_INTEGRACOES.map(a => a.id)).toEqual(["coletas", "ponte", "acesso", "registro"])
  })
})
