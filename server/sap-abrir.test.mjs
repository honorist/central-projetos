// Abrir o SAP logado pelo menu "Link rápido": no PC abre e entra; na nuvem pede ao PC pela ponte (07/12/2026).
import { describe, expect, it, vi } from "vitest"
import { abrirSap, atenderAcaoSap, logarPorProcesso, PC_NAO_ABRIU_SAP } from "./sap-abrir.mjs"

describe("abrir o SAP logado", () => {
  it("no PC com SAP GUI: faz o login (com o ambiente do cofre) e diz se já estava logado", async () => {
    const logar = vi.fn(async () => ({ ok: true, jaEstava: false }))
    expect(await abrirSap({ achar: () => "/opt/sap/saplogon.exe", logar })).toEqual({ status: 200, ok: true, jaEstava: false })
    expect(logar).toHaveBeenCalledOnce()
  })
  it("sem SAP GUI no PC: 404 sem tentar logar", async () => {
    const logar = vi.fn()
    expect(await abrirSap({ achar: () => "", logar })).toEqual({ status: 404, erro: "O SAP GUI não está instalado neste PC" })
    expect(logar).not.toHaveBeenCalled()
  })
  it("login falhou: 502 com o motivo", async () => {
    const r = await abrirSap({ achar: () => "x", logar: async () => ({ ok: false, erro: "senha errada" }) })
    expect(r).toEqual({ status: 502, erro: "Não deu para abrir o SAP logado: senha errada" })
  })
  it("na nuvem: pede ao PC pela ponte (ação sap:abrir) e não procura o SAP aqui", async () => {
    const achar = vi.fn()
    const ponte = { temChave: () => true, pedirAcao: vi.fn(() => ({ id: "p1" })), aguardar: vi.fn(async () => ({ situacao: "ok", resultado: { jaEstava: true } })) }
    expect(await abrirSap({ nuvem: true, ponte, achar })).toEqual({ status: 200, ok: true, jaEstava: true })
    expect(ponte.pedirAcao).toHaveBeenCalledWith("sap:abrir", {})
    expect(achar).not.toHaveBeenCalled()
  })
  it("na nuvem: sem ponte 409, PC não respondeu 504, falhou no PC 502", async () => {
    expect((await abrirSap({ nuvem: true, ponte: null })).status).toBe(409)
    const ponte = r => ({ temChave: () => true, pedirAcao: () => ({ id: "p" }), aguardar: async () => r })
    expect(await abrirSap({ nuvem: true, ponte: ponte(null) })).toEqual({ status: 504, erro: PC_NAO_ABRIU_SAP })
    expect(await abrirSap({ nuvem: true, ponte: ponte({ situacao: "erro", erro: "sem senha" }) })).toEqual({ status: 502, erro: "sem senha" })
  })
  it("lado do PC: só a ação sap:abrir; erro vira exceção para a ponte", async () => {
    let marcou = 0
    expect(await atenderAcaoSap({ abrir: async () => ({ ok: true, jaEstava: false }), marcar: () => marcou++ })("sap:abrir")).toEqual({ jaEstava: false })
    expect(marcou).toBe(1) // a coleta em andamento não fecha este SAP (09/12/2026)
    await expect(atenderAcaoSap({ abrir: async () => ({ ok: false, erro: "x" }), marcar: () => {} })("sap:abrir")).rejects.toThrow("x")
    await expect(atenderAcaoSap({ abrir: async () => ({ ok: true }), marcar: () => {} })("sap:outra")).rejects.toThrow(/desconhecida/)
  })
  it("logarPorProcesso lê a última linha JSON do script; sem JSON, erro", async () => {
    const rodar = (saida, err = null) => (_c, _a, _o, cb) => cb(err, saida)
    expect(await logarPorProcesso({}, { rodar: rodar("log\n{\"ok\":true,\"jaEstava\":true}\n") })).toEqual({ ok: true, jaEstava: true })
    expect((await logarPorProcesso({}, { rodar: rodar("", Object.assign(new Error("x"), { killed: true })) })).erro).toMatch(/demorou/)
  })
})
