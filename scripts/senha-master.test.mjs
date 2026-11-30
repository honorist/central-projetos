import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { criarAcesso } from "../server/acesso.mjs"
import { trocarSenhaMaster } from "./senha-master.mjs"

const segredo = "x".repeat(40)
const novoDados = () => fs.mkdtempSync(path.join(os.tmpdir(), "central-master-"))

describe("trocarSenhaMaster", () => {
  it("sem master: avisa para criar pela tela de login", () => {
    const r = trocarSenhaMaster({ dados: novoDados(), segredo, senha: "senhaboa123", repetir: "senhaboa123" })
    expect(r).toEqual({ ok: false, mensagem: "Ainda não existe master: crie pela tela de login da Central." })
  })
  it("senhas diferentes: recusa sem tocar no arquivo", () => {
    const dados = novoDados()
    criarAcesso({ dados, segredo }).criarMaster({ email: "m@x.com", nome: "M", senha: "antiga1234" })
    const antes = fs.readFileSync(path.join(dados, "acesso", "usuarios.json"), "utf8")
    const r = trocarSenhaMaster({ dados, segredo, senha: "senhaboa123", repetir: "outra12345" })
    expect(r).toEqual({ ok: false, mensagem: "As duas senhas não são iguais" })
    expect(fs.readFileSync(path.join(dados, "acesso", "usuarios.json"), "utf8")).toBe(antes)
  })
  it("senha curta: devolve a mensagem do erro", () => {
    const dados = novoDados()
    criarAcesso({ dados, segredo }).criarMaster({ email: "m@x.com", nome: "M", senha: "antiga1234" })
    const r = trocarSenhaMaster({ dados, segredo, senha: "curta", repetir: "curta" })
    expect(r).toEqual({ ok: false, mensagem: "A senha precisa ter pelo menos 8 caracteres" })
  })
  it("troca a senha, a antiga deixa de valer e a mensagem não traz a senha", () => {
    const dados = novoDados()
    criarAcesso({ dados, segredo }).criarMaster({ email: "m@x.com", nome: "M", senha: "antiga1234" })
    const r = trocarSenhaMaster({ dados, segredo, senha: "senhaboa123", repetir: "senhaboa123" })
    expect(r).toEqual({ ok: true, mensagem: "Senha do master trocada. As sessões antigas foram encerradas." })
    expect(r.mensagem).not.toContain("senhaboa123")
    const acesso = criarAcesso({ dados, segredo })
    expect(() => acesso.entrar("m@x.com", "antiga1234")).toThrow()
    expect(acesso.entrar("m@x.com", "senhaboa123").token).toBeTruthy()
  })
})
