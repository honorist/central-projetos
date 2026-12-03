import { describe, expect, it } from "vitest"
import { abaLiberada, eMaster, podeComprarZeev, podeEditar, primeiraAbaLiberada, problemaDaSenha, ROTULO_PAPEL } from "./acesso"

describe("problemaDaSenha", () => {
  it("pede pelo menos 8 caracteres", () => {
    expect(problemaDaSenha("1234567", "1234567")).toBe("A senha precisa ter pelo menos 8 caracteres")
  })
  it("avisa quando as duas senhas não são iguais", () => {
    expect(problemaDaSenha("12345678", "12345679")).toBe("As duas senhas não são iguais")
  })
  it("devolve vazio quando está tudo certo", () => {
    expect(problemaDaSenha("12345678", "12345678")).toBe("")
  })
})

describe("eMaster", () => {
  it("é master só com papel master", () => {
    expect(eMaster({ papel: "master" })).toBe(true)
    expect(eMaster({ papel: "editor" })).toBe(false)
  })
  it("sem usuário não é master", () => {
    expect(eMaster(undefined)).toBe(false)
  })
})

describe("papéis e telas liberadas (03/12/2026)", () => {
  const MENU = ["hoje", "projetos", "estudos", "zeev", "financeiro"]
  it("sem abas, toda tela é liberada", () => {
    expect(abaLiberada({ papel: "editor" }, "financeiro")).toBe(true)
  })
  it("com abas, só as da lista; o master vê tudo", () => {
    expect(abaLiberada({ papel: "leitor", abas: ["projetos"] }, "projetos")).toBe(true)
    expect(abaLiberada({ papel: "leitor", abas: ["projetos"] }, "financeiro")).toBe(false)
    expect(abaLiberada({ papel: "master", abas: ["projetos"] }, "financeiro")).toBe(true)
    expect(abaLiberada(undefined, "financeiro")).toBe(true)
  })
  it("primeira tela liberada segue a ordem do menu, não a da lista", () => {
    expect(primeiraAbaLiberada({ papel: "editor", abas: ["zeev", "projetos"] }, MENU)).toBe("projetos")
    expect(primeiraAbaLiberada({ papel: "editor" }, MENU)).toBe("hoje")
  })
  it("podeEditar é falso só para o leitor", () => {
    expect(podeEditar({ papel: "leitor" })).toBe(false)
    expect(podeEditar({ papel: "editor" })).toBe(true)
    expect(podeEditar({ papel: "master" })).toBe(true)
  })
  it("podeComprarZeev como no servidor", () => {
    expect(podeComprarZeev({ papel: "master" })).toBe(true)
    expect(podeComprarZeev({ papel: "editor" })).toBe(false)
    expect(podeComprarZeev({ papel: "editor", podeComprarZeev: true })).toBe(true)
  })
  it("rótulo do leitor", () => {
    expect(ROTULO_PAPEL.leitor).toBe("Só lê")
  })
})

describe("TELAS_MENU", () => {
  it("mesmos ids e ordem do servidor", async () => {
    const { TELAS_MENU } = await import("./acesso")
    // @ts-expect-error o servidor é .mjs sem tipos
    const { ABAS_CENTRAL } = await import("../../server/acesso.mjs")
    expect(TELAS_MENU.map(t => t.id)).toEqual([...ABAS_CENTRAL])
  })
})
