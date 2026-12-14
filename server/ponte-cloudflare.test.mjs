import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterAll, describe, expect, it } from "vitest"
import { CODIGO_INVALIDO, criarRenovacaoCloudflare, emailDe, SEM_CLIENTE, SEM_EMAIL, SEM_PEDIDO, validarCodigo } from "./ponte-cloudflare.mjs"

const raiz = fs.mkdtempSync(path.join(os.tmpdir(), "ponte-cf-"))
afterAll(() => fs.rmSync(raiz, { recursive: true, force: true }))

function preparar({ cliente = true, ajudante }) {
  const base = fs.mkdtempSync(path.join(raiz, "c-"))
  const local = path.join(base, "local")
  const mcp = path.join(local, "mcp-demandas")
  fs.mkdirSync(mcp, { recursive: true })
  if (cliente) for (const a of ["cliente.mjs", "demandas.mjs", "caminhos.mjs"]) fs.writeFileSync(path.join(mcp, a), "")
  const pastaAjudante = path.join(base, "ajudante")
  fs.mkdirSync(pastaAjudante)
  if (ajudante) fs.writeFileSync(path.join(pastaAjudante, "cloudflare.mjs"), ajudante)
  return { local, pastaAjudante }
}

const FALSO = `import readline from "node:readline"
const it = readline.createInterface({ input: process.stdin })[Symbol.asyncIterator]()
const a = JSON.parse((await it.next()).value)
process.stdout.write(JSON.stringify(a.email === "a@b.c" && a.dirMcp.endsWith("mcp-demandas") ? { passo: "aguardando" } : { ok: false, erro: "pedido errado" }) + "\\n")
const b = JSON.parse((await it.next()).value)
process.stdout.write(JSON.stringify(b.codigo === "123456" ? { ok: true, sessaoAte: "2026-12-15T10:00:00.000Z" } : { ok: false, erro: "A Cloudflare recusou o código" }) + "\\n")
`

describe("renovação da Cloudflare pela ponte (14/12/2026)", () => {
  it("código de 6 dígitos e e-mail do corpo, da variável ou do Outlook", () => {
    expect(validarCodigo({ codigo: " 123456 " })).toBe("123456")
    for (const c of [{}, { codigo: 123456 }, { codigo: "12345" }, { codigo: "12a456" }]) expect(() => validarCodigo(c)).toThrow(CODIGO_INVALIDO)
    expect(emailDe({ email: "x@y.z" }, { conta: "o@y.z" }, {})).toBe("x@y.z")
    expect(emailDe({}, { conta: "o@y.z" }, { DEMANDAS_EMAIL: "v@y.z" })).toBe("v@y.z")
    expect(emailDe({}, { conta: "o@y.z" }, {})).toBe("o@y.z")
    expect(emailDe({ email: "sem arroba" }, null, {})).toBeNull()
  })

  it("pedir e mandar o código pelo ajudante; sem cliente, sem e-mail e sem pedido dão o 409", async () => {
    const env = {}
    const sem = preparar({ cliente: false })
    await expect(criarRenovacaoCloudflare({ ...sem, env }).pedir({ email: "a@b.c" })).rejects.toMatchObject({ status: 409, message: SEM_CLIENTE })
    const p = preparar({ ajudante: FALSO })
    const r = criarRenovacaoCloudflare({ ...p, env, agora: () => Date.parse("2026-12-14T10:00:00.000Z") })
    await expect(r.pedir({})).rejects.toMatchObject({ status: 409, message: SEM_EMAIL })
    expect(await r.pedir({ email: "a@b.c" })).toEqual({ situacao: "aguardando-codigo", pedidoEm: "2026-12-14T10:00:00.000Z" })
    expect(await r.codigo({ codigo: "123456" })).toEqual({ ok: true, sessaoAte: "2026-12-15T10:00:00.000Z" })
    await expect(r.codigo({ codigo: "123456" })).rejects.toMatchObject({ status: 409, message: SEM_PEDIDO })
    await r.pedir({ email: "a@b.c" })
    await expect(r.codigo({ codigo: "654321" })).rejects.toMatchObject({ status: 502, message: "A Cloudflare recusou o código" })
  }, 20000)
})
