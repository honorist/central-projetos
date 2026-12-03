import { describe, expect, it } from "vitest"
import { escritaPermitida, podeComprarZeev, SO_LEITURA } from "./permissoes.mjs"

const leitor = { papel: "leitor" }
describe("escritaPermitida", () => {
  it("GET passa para o leitor", () => {
    expect(escritaPermitida(leitor, "GET", "/api/projetos")).toBe(true)
  })
  it("leitor não grava (POST, PUT, DELETE)", () => {
    for (const m of ["POST", "PUT", "DELETE", "PATCH"]) expect(escritaPermitida(leitor, m, "/api/projetos")).toBe(false)
  })
  it("leitor troca a senha, sai e sai de todos", () => {
    for (const r of ["/api/acesso/minha-senha", "/api/acesso/sair", "/api/acesso/sair-de-todos"]) expect(escritaPermitida(leitor, "POST", r)).toBe(true)
  })
  it("editor e master gravam", () => {
    expect(escritaPermitida({ papel: "editor" }, "POST", "/api/projetos")).toBe(true)
    expect(escritaPermitida({ papel: "master" }, "DELETE", "/api/projetos/x")).toBe(true)
  })
  it("o usuário interno da coleta (sem papel) grava", () => {
    expect(escritaPermitida({ email: "sistema" }, "POST", "/api/integracoes/x")).toBe(true)
  })
  it("mensagem exata", () => {
    expect(SO_LEITURA).toBe("Seu usuário é só de leitura")
  })
})

describe("podeComprarZeev", () => {
  it("master sempre; editor só com a marca", () => {
    expect(podeComprarZeev({ papel: "master" })).toBe(true)
    expect(podeComprarZeev({ papel: "editor" })).toBe(false)
    expect(podeComprarZeev({ papel: "editor", podeComprarZeev: true })).toBe(true)
    expect(podeComprarZeev(null)).toBe(false)
  })
})
