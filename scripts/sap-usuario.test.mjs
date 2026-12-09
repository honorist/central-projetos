import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { marcarSapDoUsuario, usuarioPediuSapDesde } from "./sap-usuario.mjs"

const pasta = () => fs.mkdtempSync(path.join(os.tmpdir(), "sap-usuario-"))

describe("SAP pedido pelo usuário durante a coleta (09/12/2026)", () => {
  it("sem marca: a coleta pode fechar o que abriu", () => {
    expect(usuarioPediuSapDesde("2026-12-09T12:00:00Z", { pasta: pasta() })).toBe(false)
  })
  it("pedido depois do início da coleta: o SAP é do usuário", () => {
    const p = pasta()
    marcarSapDoUsuario({ pasta: p, agora: new Date("2026-12-09T12:00:50Z") })
    expect(usuarioPediuSapDesde("2026-12-09T12:00:00Z", { pasta: p })).toBe(true)
  })
  it("pedido antes do início da coleta não conta; sem início também não", () => {
    const p = pasta()
    marcarSapDoUsuario({ pasta: p, agora: new Date("2026-12-09T11:00:00Z") })
    expect(usuarioPediuSapDesde("2026-12-09T12:00:00Z", { pasta: p })).toBe(false)
    expect(usuarioPediuSapDesde(undefined, { pasta: p })).toBe(false)
  })
})
