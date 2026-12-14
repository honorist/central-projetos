import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { ARQ_MARCA, MARGEM_MS, concluirCodigo, lerMarca, marcarRenovada, marcarVencida, mesclarSessao, pedirCodigo, pronta, sessaoAteDe, validarCodigo } from "./demandas-sessao-nuvem.mjs"

let local
beforeEach(() => { local = fs.mkdtempSync(path.join(os.tmpdir(), "dsn-")) })
afterEach(() => fs.rmSync(local, { recursive: true, force: true }))

const T0 = Date.parse("2026-12-14T10:00:00.000Z")
const H = 3600000

describe("marca da sessão da nuvem", () => {
  it("sem marca não está pronta; renovada está até a sessão acabar (com margem)", () => {
    expect(lerMarca(local)).toBeNull()
    expect(pronta(lerMarca(local), true, T0)).toBe(false)
    marcarRenovada(local, new Date(T0 + 20 * H).toISOString(), T0)
    const m = lerMarca(local)
    expect(m).toEqual({ renovadaEm: new Date(T0).toISOString(), sessaoAte: new Date(T0 + 20 * H).toISOString() })
    expect(pronta(m, true, T0 + H)).toBe(true)
    expect(pronta(m, false, T0 + H)).toBe(false) // sem o cliente do MCP no volume
    expect(pronta(m, true, T0 + 20 * H - MARGEM_MS + 1)).toBe(false)
  })

  it("vencida depois da renovação deixa de estar pronta; renovar de novo volta", () => {
    marcarRenovada(local, new Date(T0 + 20 * H).toISOString(), T0)
    marcarVencida(local, T0 + H)
    expect(pronta(lerMarca(local), true, T0 + 2 * H)).toBe(false)
    marcarRenovada(local, new Date(T0 + 30 * H).toISOString(), T0 + 3 * H)
    expect(lerMarca(local).vencidaEm).toBeUndefined()
    expect(pronta(lerMarca(local), true, T0 + 4 * H)).toBe(true)
  })

  it("marca ilegível vale nenhuma; grava atômico no arquivo de nome fixo", () => {
    fs.writeFileSync(path.join(local, ARQ_MARCA), "{ruim")
    expect(lerMarca(local)).toBeNull()
    marcarVencida(local, T0)
    expect(JSON.parse(fs.readFileSync(path.join(local, ARQ_MARCA), "utf8"))).toEqual({ vencidaEm: new Date(T0).toISOString() })
    expect(fs.readdirSync(local)).toEqual([ARQ_MARCA])
  })
})

describe("validade e mescla da sessão", () => {
  const host = "demandas.exemplo.com"
  it("sessaoAte é o fim do cookie da Cloudflare Access do host; sem ele, 20 h", () => {
    const estado = { cookies: [
      { name: "CF_Authorization", domain: host, expires: (T0 + 23 * H) / 1000 },
      { name: "CF_Authorization", domain: "outro.exemplo.com", expires: (T0 + 2 * H) / 1000 },
      { name: "sessao", domain: host, expires: -1 },
    ] }
    expect(sessaoAteDe(estado, host, T0)).toBe(new Date(T0 + 23 * H).toISOString())
    expect(sessaoAteDe({ cookies: [] }, host, T0)).toBe(new Date(T0 + 20 * H).toISOString())
  })

  it("a sessão nova leva os cookies da antiga que ela não tem (o do próprio sistema)", () => {
    const antigo = { cookies: [{ name: "CF_Authorization", domain: host, value: "velho" }, { name: "sessao", domain: host, value: "s1" }] }
    const novo = { cookies: [{ name: "CF_Authorization", domain: host, value: "novo" }], origins: [] }
    expect(mesclarSessao(antigo, novo)).toEqual({ cookies: [{ name: "CF_Authorization", domain: host, value: "novo" }, { name: "sessao", domain: host, value: "s1" }], origins: [] })
    expect(mesclarSessao(null, novo)).toBe(novo)
  })

  it("o código tem 6 dígitos", () => {
    expect(validarCodigo("123456")).toBe("123456")
    expect(validarCodigo(" 123456 ")).toBe("123456")
    for (const c of ["12345", "1234567", "abcdef", null, 123456]) expect(() => validarCodigo(c), String(c)).toThrow(/6 dígitos/)
  })
})

describe("fluxo da renovação (página falsa)", () => {
  it("pede o código: abre, digita o e-mail e espera o campo do código", async () => {
    const passos = []
    const pagina = { abrir: async () => passos.push("abrir"), preencherEmail: async e => passos.push(`email ${e}`) }
    await pedirCodigo({ pagina, email: "eu@exemplo.com" })
    expect(passos).toEqual(["abrir", "email eu@exemplo.com"])
    await expect(pedirCodigo({ pagina, email: "" })).rejects.toThrow(/e-mail/)
  })

  it("conclui: digita o código, confere que entrou e salva", async () => {
    const passos = []
    const pagina = { enviarCodigo: async c => passos.push(`codigo ${c}`), noSistema: async () => true }
    const r = await concluirCodigo({ pagina, codigo: "654321", salvar: async () => { passos.push("salvar"); return "2026-12-15T06:00:00.000Z" } })
    expect(r).toEqual({ ok: true, sessaoAte: "2026-12-15T06:00:00.000Z" })
    expect(passos).toEqual(["codigo 654321", "salvar"])
  })

  it("código recusado não salva nada", async () => {
    let salvou = false
    const pagina = { enviarCodigo: async () => {}, noSistema: async () => false }
    await expect(concluirCodigo({ pagina, codigo: "654321", salvar: async () => { salvou = true } })).rejects.toThrow(/recusou o código/)
    expect(salvou).toBe(false)
  })
})
