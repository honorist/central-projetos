import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterAll, describe, expect, it } from "vitest"
import { gravarEquipeArquivo, lerEquipeArquivo } from "../server/equipe-status.mjs"
import { criarCredencial } from "./credencial.mjs"

const pasta = fs.mkdtempSync(path.join(os.tmpdir(), "status-app-teste-"))
afterAll(() => fs.rmSync(pasta, { recursive: true, force: true }))

describe("credencial (DPAPI do Windows)", () => {
  const cred = criarCredencial(pasta)
  const senha = "Teste#123 com espaço e acentuação"

  it("salva protegida, lê de volta e apaga", async () => {
    expect(await cred.ler()).toBeNull()
    await cred.salvar("pessoa@exemplo.com", senha)
    const bruto = fs.readFileSync(path.join(pasta, "credenciais.json"), "utf8")
    expect(bruto).not.toContain(senha)
    expect(bruto).toContain("pessoa@exemplo.com")
    expect(await cred.ler()).toEqual({ email: "pessoa@exemplo.com", senha })
    expect(await cred.email()).toBe("pessoa@exemplo.com")
    await cred.apagar()
    expect(await cred.ler()).toBeNull()
    expect(await cred.email()).toBeNull()
  }, 60000)

  it("arquivo estragado: pede a senha de novo em vez de quebrar", async () => {
    fs.writeFileSync(path.join(pasta, "credenciais.json"), JSON.stringify({ email: "x@y", senha: "nao-e-dpapi" }))
    expect(await cred.ler()).toBeNull()
  }, 30000)
})

describe("lista de nomes do app", () => {
  it("grava limpa e lê", async () => {
    const arq = path.join(pasta, "equipe.json")
    expect(await lerEquipeArquivo(arq)).toEqual([])
    const l = await gravarEquipeArquivo(arq, [{ nome: " Ana Souza " }, { nome: "ana souza" }, { nome: "" }, { nome: "Bia", nomesGreenDocs: "Beatriz Lima; B. Lima" }])
    expect(l).toEqual([
      { nome: "Ana Souza", cargo: "", nomesGreenDocs: [] },
      { nome: "Bia", cargo: "", nomesGreenDocs: ["Beatriz Lima", "B. Lima"] },
    ])
    expect(await lerEquipeArquivo(arq)).toEqual(l)
  })
})
