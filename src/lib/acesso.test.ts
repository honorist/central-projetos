import { describe, expect, it } from "vitest"
import { eMaster, problemaDaSenha } from "./acesso"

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
