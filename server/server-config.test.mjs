// GET /api/config (com sessão) e a subida sem configuração: mensagem clara e código 1, nunca a pilha crua.
import { spawn } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { configPublica, lerConfig } from "./config.mjs"

const SERVIDOR = path.resolve(import.meta.dirname, "server.mjs")
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "central-servidor-cfg-"))
const dist = path.join(tmp, "dist")
fs.mkdirSync(path.join(dist, "assets"), { recursive: true })
fs.writeFileSync(path.join(dist, "index.html"), "<!doctype html><html><body>teste</body></html>")
const envTeste = extra => ({ ...process.env, PORT: "0", CENTRAL_DADOS: path.join(tmp, "dados"), CENTRAL_COFRE: path.join(tmp, "cred.json"), CENTRAL_LOGS: path.join(tmp, "logs"), CENTRAL_DIST: dist, CENTRAL_LOCAL: path.join(tmp, "local"), CENTRAL_OUTLOOK_AUTO_MIN: "0", TEMP: tmp, TMP: tmp, ...extra })
const JSON_CENTRAL = { "Content-Type": "application/json", "X-Central": "1" }

/** Roda o servidor até ele sair; devolve { codigo, saida }. */
const rodarAteSair = env => new Promise(ok => {
  const p = spawn(process.execPath, [SERVIDOR], { env, windowsHide: true })
  let saida = ""
  p.stdout.on("data", d => { saida += d })
  p.stderr.on("data", d => { saida += d })
  const t = setTimeout(() => p.kill(), 20000)
  p.on("exit", codigo => { clearTimeout(t); ok({ codigo, saida }) })
})

describe("subida sem configuração", () => {
  it("arquivo ausente: mensagem clara e código 1, sem pilha", async () => {
    const { codigo, saida } = await rodarAteSair(envTeste({ CENTRAL_CONFIG: path.join(tmp, "nao-existe.json") }))
    expect(codigo).toBe(1)
    expect(saida).toContain("Falta config/central.json: copie de config/central.exemplo.json")
    expect(saida).not.toMatch(/\n\s+at /)
  }, 25000)
  it("campo faltando: diz qual campo e sai com código 1", async () => {
    const cfg = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, "..", "config", "central.exemplo.json"), "utf8"))
    delete cfg.pessoas
    const arq = path.join(tmp, "incompleta.json")
    fs.writeFileSync(arq, JSON.stringify(cfg))
    const { codigo, saida } = await rodarAteSair(envTeste({ CENTRAL_CONFIG: arq }))
    expect(codigo).toBe(1)
    expect(saida).toContain("falta o campo pessoas.eu")
    expect(saida).not.toMatch(/\n\s+at /)
  }, 25000)
})

describe("subida sem as subchaves que o código lê", () => {
  const semCampo = async (apagar, nome) => {
    const cfg = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, "..", "config", "central.exemplo.json"), "utf8"))
    apagar(cfg)
    const arq = path.join(tmp, `sem-${nome}.json`)
    fs.writeFileSync(arq, JSON.stringify(cfg))
    return rodarAteSair(envTeste({ CENTRAL_CONFIG: arq }))
  }
  it("sem mcps.sap: código 1 e diz o campo, sem pilha", async () => {
    const { codigo, saida } = await semCampo(c => { delete c.mcps.sap }, "mcps-sap")
    expect(codigo).toBe(1)
    expect(saida).toContain("falta o campo mcps.sap")
    expect(saida).not.toMatch(/\n\s+at /)
  }, 25000)
  it("sem sistemas.zeev: código 1 e diz o campo, sem pilha", async () => {
    const { codigo, saida } = await semCampo(c => { delete c.sistemas.zeev }, "sistemas-zeev")
    expect(codigo).toBe(1)
    expect(saida).toContain("falta o campo sistemas.zeev")
    expect(saida).not.toMatch(/\n\s+at /)
  }, 25000)
})

describe("GET /api/config", () => {
  let filho, porta, saida = "", cookie = ""
  beforeAll(async () => {
    filho = spawn(process.execPath, [SERVIDOR], { env: envTeste({ CENTRAL_DADOS: path.join(tmp, "dados2"), CENTRAL_LOCAL: path.join(tmp, "local2") }), windowsHide: true })
    filho.stdout.on("data", d => { saida += d })
    filho.stderr.on("data", d => { saida += d })
    const fim = Date.now() + 20000
    while (!/127\.0\.0\.1:(\d+)/.test(saida)) {
      if (Date.now() > fim) throw new Error(`não subiu: ${saida}`)
      await new Promise(r => setTimeout(r, 50))
    }
    porta = Number(/127\.0\.0\.1:(\d+)/.exec(saida)[1])
    const r = await fetch(`http://127.0.0.1:${porta}/api/acesso/criar-master`, { method: "POST", headers: JSON_CENTRAL, body: JSON.stringify({ email: "master@teste.com", nome: "Master", senha: "senha-do-master-1" }) })
    cookie = (r.headers.getSetCookie().find(c => c.startsWith("central_sessao=")) ?? "").split(";")[0]
  }, 30000)
  afterAll(() => { filho?.kill() })

  it("com sessão: a configuração pública (sem pastas, MCPs, firebase nem termos)", async () => {
    const r = await fetch(`http://127.0.0.1:${porta}/api/config`, { headers: { ...JSON_CENTRAL, Cookie: cookie } })
    expect(r.status).toBe(200)
    const j = await r.json()
    // noPc: o servidor diz se roda no PC com Windows (libera "Abrir SAP" no menu Link rápido); sapPelaPonte: na nuvem, pelo PC
    expect(j).toEqual({ ...configPublica(lerConfig()), noPc: expect.any(Boolean), sapPelaPonte: expect.any(Boolean) })
    expect(JSON.stringify(j)).not.toMatch(/MCP_|apiKey|config\/marca/)
  })
  it("sem sessão: 401", async () => {
    const r = await fetch(`http://127.0.0.1:${porta}/api/config`, { headers: JSON_CENTRAL })
    expect(r.status).toBe(401)
  })
})

describe("GET /marca/<chave>", () => {
  let filho, porta, saida = "", cookie = ""
  beforeAll(async () => {
    // configuração com a pasta da marca num temporário: um logo de mentira e uma chave sem arquivo
    const marca = path.join(tmp, "marca")
    fs.mkdirSync(marca, { recursive: true })
    fs.writeFileSync(path.join(marca, "logo-de-teste.png"), "PNGFALSO")
    const cfg = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, "..", "config", "central.exemplo.json"), "utf8"))
    cfg.marca = { pasta: marca, arquivos: { logo: "logo-de-teste.png", icone: "nao-existe.png" } }
    const arq = path.join(tmp, "com-marca.json")
    fs.writeFileSync(arq, JSON.stringify(cfg))
    filho = spawn(process.execPath, [SERVIDOR], { env: envTeste({ CENTRAL_CONFIG: arq, CENTRAL_DADOS: path.join(tmp, "dados3"), CENTRAL_LOCAL: path.join(tmp, "local3") }), windowsHide: true })
    filho.stdout.on("data", d => { saida += d })
    filho.stderr.on("data", d => { saida += d })
    const fim = Date.now() + 20000
    while (!/127\.0\.0\.1:(\d+)/.test(saida)) {
      if (Date.now() > fim) throw new Error(`não subiu: ${saida}`)
      await new Promise(r => setTimeout(r, 50))
    }
    porta = Number(/127\.0\.0\.1:(\d+)/.exec(saida)[1])
    const r = await fetch(`http://127.0.0.1:${porta}/api/acesso/criar-master`, { method: "POST", headers: JSON_CENTRAL, body: JSON.stringify({ email: "master@teste.com", nome: "Master", senha: "senha-do-master-1" }) })
    cookie = (r.headers.getSetCookie().find(c => c.startsWith("central_sessao=")) ?? "").split(";")[0]
  }, 30000)
  afterAll(() => { filho?.kill() })

  it("com sessão: o arquivo da chave, com o tipo pela extensão", async () => {
    const r = await fetch(`http://127.0.0.1:${porta}/marca/logo`, { headers: { Cookie: cookie } })
    expect(r.status).toBe(200)
    expect(r.headers.get("content-type")).toBe("image/png")
    expect(await r.text()).toBe("PNGFALSO")
  })
  it("sem sessão: 401, sem o arquivo", async () => {
    const r = await fetch(`http://127.0.0.1:${porta}/marca/logo`, { redirect: "manual" })
    expect(r.status).toBe(401)
  })
  it("chave sem arquivo ou desconhecida: 404 com a mensagem", async () => {
    const r = await fetch(`http://127.0.0.1:${porta}/marca/icone`, { headers: { Cookie: cookie } })
    expect(r.status).toBe(404)
    // o detalhe (qual chave, qual pasta) fica só no log do servidor
    expect((await r.json()).erro).toBe("Arquivo da marca não configurado")
    const r2 = await fetch(`http://127.0.0.1:${porta}/marca/nada`, { headers: { Cookie: cookie } })
    expect(r2.status).toBe(404)
  })
})
