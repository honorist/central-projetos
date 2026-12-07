// Abrir o SAP Logon pelo menu "Link rápido": só no PC, só com o SAP GUI instalado.
import { describe, expect, it, vi } from "vitest"
import { abrirSap } from "./sap-abrir.mjs"

const processoFalso = () => { const p = { on: vi.fn(() => p), unref: vi.fn() }; return p }

describe("abrir o SAP", () => {
  it("no PC com SAP GUI: abre o saplogon solto do servidor", async () => {
    const p = processoFalso()
    const lancar = vi.fn(() => p)
    const r = await abrirSap({ achar: () => "/opt/sap/saplogon.exe", lancar })
    expect(r).toEqual({ status: 200, ok: true })
    expect(lancar).toHaveBeenCalledWith("/opt/sap/saplogon.exe", [], { detached: true, stdio: "ignore" })
    expect(p.unref).toHaveBeenCalled()
  })
  it("sem SAP GUI no PC: 404 com o motivo, sem abrir nada", async () => {
    const lancar = vi.fn()
    expect(await abrirSap({ achar: () => "", lancar })).toEqual({ status: 404, erro: "O SAP GUI não está instalado neste PC" })
    expect(lancar).not.toHaveBeenCalled()
  })
  it("na nuvem: recusa sem procurar o SAP", async () => {
    const achar = vi.fn()
    const r = await abrirSap({ nuvem: true, achar, lancar: vi.fn() })
    expect(r.status).toBe(409)
    expect(r.erro).toMatch(/PC do trabalho/)
    expect(achar).not.toHaveBeenCalled()
  })
  it("o Windows recusou abrir: 500 com a mensagem", async () => {
    const r = await abrirSap({ achar: () => "/opt/sap/saplogon.exe", lancar: () => { throw new Error("acesso negado") } })
    expect(r).toEqual({ status: 500, erro: "Não deu para abrir o SAP: acesso negado" })
  })
})
