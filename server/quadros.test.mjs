import { afterEach, beforeEach, describe, expect, it } from "vitest"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { criarQuadros } from "./quadros.mjs"
import { ErroConflito } from "./armazem.mjs"

let dados
beforeEach(async () => { dados = await fs.mkdtemp(path.join(os.tmpdir(), "quadros-")) })
afterEach(async () => { await fs.rm(dados, { recursive: true, force: true }) })

const ret = { id: "e1", type: "rectangle", x: 0, y: 0 }

describe("quadro do projeto", () => {
  it("projeto sem quadro devolve null", async () => {
    expect(await criarQuadros(dados).obter("p_abc")).toBeNull()
  })

  it("grava, lê e confere a versão lida", async () => {
    const q = criarQuadros(dados)
    const r1 = await q.salvar("p_abc", { elementos: [ret], fundo: { viewBackgroundColor: "#fff" } })
    expect((await q.obter("p_abc")).elementos).toEqual([ret])
    const r2 = await q.salvar("p_abc", { elementos: [] }, { versao: r1.atualizadoEm })
    expect(r2.criadoEm).toBe(r1.criadoEm)
    await expect(q.salvar("p_abc", { elementos: [ret] }, { versao: r1.atualizadoEm })).rejects.toBeInstanceOf(ErroConflito)
    await q.salvar("p_abc", { elementos: [ret] }, { forcar: true })
    expect((await q.obter("p_abc")).elementos).toHaveLength(1)
  })

  it("guarda cópia do desenho anterior em _versoes/quadros", async () => {
    const q = criarQuadros(dados)
    const r1 = await q.salvar("p_abc", { elementos: [ret] })
    await q.salvar("p_abc", { elementos: [] }, { versao: r1.atualizadoEm })
    const v = await q.versoes("p_abc")
    expect(v).toHaveLength(1)
    expect(v[0].registro.elementos).toEqual([ret])
  })

  it("imagem é gravada uma vez e só aceita data URL de imagem", async () => {
    const q = criarQuadros(dados)
    const img = { id: "abc123", mimeType: "image/png", dataURL: "data:image/png;base64,iVBORw0KGgo=", created: 1 }
    expect(await q.salvarImagem("p_abc", img)).toEqual({ id: "abc123", nova: true })
    expect(await q.salvarImagem("p_abc", img)).toEqual({ id: "abc123", nova: false })
    expect(Object.keys(await q.imagens("p_abc"))).toEqual(["abc123"])
    await expect(q.salvarImagem("p_abc", { ...img, id: "x2", dataURL: "data:text/html;base64,PGI+" })).rejects.toThrow("Só imagens")
  })

  it("recusa projeto e imagem fora do padrão", async () => {
    const q = criarQuadros(dados)
    await expect(q.obter("../projetos")).rejects.toThrow("Projeto inválido")
    await expect(q.salvarImagem("p_abc", { id: "../x", dataURL: "data:image/png;base64,AA" })).rejects.toThrow("Imagem inválida")
    await expect(q.salvar("p_abc", { elementos: "x" })).rejects.toThrow()
  })
})
