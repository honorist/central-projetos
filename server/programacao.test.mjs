import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { definirConfig, obterConfig } from "./config.mjs"

describe("slide da programação semanal", () => {
  it("gera sem a pasta do MCP do GreenDocs (servidor da nuvem)", async () => {
    const pasta = fs.mkdtempSync(path.join(os.tmpdir(), "prog-slide-"))
    process.env.CENTRAL_PROGRAMACAO_DIR = pasta
    delete process.env.PPTXGEN_DIR
    const cfg = obterConfig()
    definirConfig({ ...cfg, mcps: { ...cfg.mcps, greendocs: path.join(pasta, "nao-existe") } })
    const { gerarSlideProgramacao } = await import("./programacao.mjs")
    const linha = { os: "134", nome: "Teste", consultor: "Fulano", projetista: "Sandro", prioridade: false }
    const arq = await gerarSlideProgramacao({
      inicio: "2026-12-07", fim: "2026-12-11",
      contagem: { concluidos: 0, parciais: 0, semana: 0, backlog: 1, pendencias: 0 },
      backlog: [linha],
    })
    expect(fs.statSync(arq).size).toBeGreaterThan(1000)
    definirConfig(cfg)
  })
})
