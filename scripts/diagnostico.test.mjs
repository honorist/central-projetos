import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { diagnosticar } from "./diagnostico.mjs"

describe("diagnóstico do PC", () => {
  it("lista os itens com ok/falha, aceita o resumo do cofre e grava o resultado em dados/_pcs", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "central-diag-"))
    const r = await diagnosticar({ dados: tmp, cofre: { sistemas: [{ id: "zeev", rotulo: "Zeev", completo: true }, { id: "sap", rotulo: "SAP", completo: false }] }, porta: 1 })
    expect(r.pc).toBe(os.hostname())
    expect(r.itens.length).toBeGreaterThan(12)
    expect(r.itens.find(i => i.nome === "Node.js")).toMatchObject({ ok: true })
    expect(r.itens.find(i => i.nome === "Senha no cofre: Zeev")).toMatchObject({ ok: true })
    expect(r.itens.find(i => i.nome === "Senha no cofre: SAP")).toMatchObject({ ok: false, dica: expect.stringMatching(/Senhas dos sistemas/) })
    expect(r.itens.find(i => i.nome === "Porta 1")).toMatchObject({ ok: false })
    expect(r.ok).toBe(false)
    expect(r.falhas).toBeGreaterThan(0)
    const gravado = JSON.parse(fs.readFileSync(path.join(tmp, "_pcs", `${os.hostname()}-diagnostico.json`), "utf8"))
    expect(gravado.itens.length).toBe(r.itens.length)
  }, 30000)
})
