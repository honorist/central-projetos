import { describe, expect, it } from "vitest"

// Guarda dos módulos de src/regras: precisam subir no Node 24 (type stripping) e no Vite.
const todos = import.meta.glob<string>("./*.ts", { query: "?raw", import: "default", eager: true })

const arquivos = Object.entries(todos).filter(([caminho]) => !caminho.endsWith(".test.ts"))

describe("guarda de imports em src/regras", () => {
  it("o glob da pasta resolve", () => {
    expect(typeof todos).toBe("object")
  })

  for (const [caminho, texto] of arquivos) {
    describe(caminho, () => {
      it("não usa o alias @/", () => {
        expect(texto).not.toMatch(/from\s+["']@\//)
      })
      it("não importa react nem node:", () => {
        expect(texto).not.toMatch(/from\s+["'](react|node:)/)
      })
      it("imports relativos terminam em .ts", () => {
        expect(texto).not.toMatch(/from\s+["']\.\.?\/[^"']*(?<!\.ts)["']/)
      })
      it("não usa enum nem namespace", () => {
        expect(texto).not.toMatch(/^\s*(export\s+)?(const\s+)?enum\s/m)
        expect(texto).not.toMatch(/\bnamespace\s+\w+/)
      })
    })
  }
})
