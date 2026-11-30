import { afterEach, beforeEach, describe, expect, it } from "vitest"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { criarAnexosFel } from "./anexos-fel.mjs"

let dados
const b64 = s => Buffer.from(s).toString("base64")

beforeEach(async () => { dados = await fs.mkdtemp(path.join(os.tmpdir(), "anexos-fel-")) })
afterEach(async () => { await fs.rm(dados, { recursive: true, force: true }) })

describe("anexos da Gestão FEL", () => {
  it("salva, lista e não sobrescreve", async () => {
    const a = criarAnexosFel(dados)
    expect(await a.salvar("fel_f94", "proposta.pdf", b64("%PDF-1.4 teste"))).toBe("proposta.pdf")
    expect(await a.salvar("fel_f94", "proposta.pdf", b64("%PDF-1.4 outra"))).toBe("proposta (2).pdf")
    const lista = await a.listar("fel_f94")
    expect(lista.map(x => x.nome)).toEqual(["proposta (2).pdf", "proposta.pdf"])
    expect(lista[1].tamanho).toBe(14)
  })

  it("estudo sem anexos lista vazio", async () => {
    expect(await criarAnexosFel(dados).listar("fel_f1")).toEqual([])
  })

  it("recusa id de estudo e nome de arquivo fora do padrão", async () => {
    const a = criarAnexosFel(dados)
    await expect(a.salvar("../projetos", "x.pdf", b64("x"))).rejects.toThrow("Estudo inválido")
    expect(() => a.caminho("fel_f94", "../segredo.json")).toThrow()
    await expect(a.salvar("fel_f94", "virus.exe", b64("x"))).rejects.toThrow()
  })

  it("remover manda para a lixeira", async () => {
    const a = criarAnexosFel(dados)
    await a.salvar("fel_f94", "proposta.pdf", b64("%PDF"))
    await a.remover("fel_f94", "proposta.pdf")
    expect(await a.listar("fel_f94")).toEqual([])
    const lixo = await fs.readdir(path.join(dados, "_lixeira", "gestaofel-anexos", "fel_f94"))
    expect(lixo).toHaveLength(1)
    expect(lixo[0].endsWith("proposta.pdf")).toBe(true)
  })
})
