import { spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { describe, expect, it } from "vitest"

// Módulos do servidor/scripts que importam src/regras, com caminho relativo à raiz do repositório.
// As próximas mudanças acrescentam aqui o seu caminho.
const MODULOS_SERVIDOR_COM_REGRAS = ["server/series.mjs", "scripts/zeev-coletar.mjs", "server/zeev-compra.mjs", "server/esquema.mjs", "scripts/greendocs-projetos.mjs"]

const RAIZ = path.resolve(import.meta.dirname, "..")

describe("subida no Node dos módulos que importam src/regras", () => {
  it.skipIf(MODULOS_SERVIDOR_COM_REGRAS.length === 0)("todos sobem sem erro de import", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "regras-"))
    for (const rel of MODULOS_SERVIDOR_COM_REGRAS) {
      const abs = path.join(RAIZ, rel)
      const r = spawnSync(
        process.execPath,
        ["--max-old-space-size=384", "--input-type=module", "-e", `await import(${JSON.stringify(pathToFileURL(abs).href)})`],
        { env: { ...process.env, CENTRAL_DADOS: tmp }, encoding: "utf8", windowsHide: true, timeout: 60000 },
      )
      expect(r.status, `${rel}: ${r.stderr}`).toBe(0)
      expect(r.stderr, rel).not.toMatch(/ERR_/)
    }
  }, 120000) // um processo do Node por módulo: com a suíte inteira rodando, passa dos 5 s padrão (08/12/2026)
})
