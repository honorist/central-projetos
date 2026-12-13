import fs from "node:fs/promises"
import http from "node:http"
import os from "node:os"
import path from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { contaDe, itensDe, lerPasta, principal } from "./outlook-nuvem-entregar.mjs"

// respostas inventadas do conector, uma por chamada, como a tarefa na nuvem grava
const FIXTURES = path.join(import.meta.dirname, "fixtures", "outlook-nuvem")
const CHAVE = "chave-da-ponte-de-teste-0123456789"

describe("formato das respostas do conector", () => {
  it("lista crua, { value }, { results }, blocos de texto da ferramenta e texto JSON", () => {
    const a = { id: "a" }
    expect(itensDe([a])).toEqual([a])
    expect(itensDe({ value: [a] })).toEqual([a])
    expect(itensDe({ results: [a] })).toEqual([a])
    expect(itensDe([{ type: "text", text: JSON.stringify({ value: [a] }) }])).toEqual([a])
    expect(itensDe({ content: [{ type: "text", text: JSON.stringify([a]) }] })).toEqual([a])
    expect(itensDe(JSON.stringify({ results: [a] }))).toEqual([a])
    expect(itensDe({ value: [] })).toEqual([])
  })
  it("formato desconhecido é erro (sem mostrar o conteúdo)", () => {
    expect(() => itensDe({ outra: "coisa secreta" }, "emails-1.json")).toThrow(/emails-1\.json/)
    expect(() => itensDe({ outra: "coisa secreta" }, "emails-1.json")).not.toThrow(/secreta/)
    expect(() => itensDe("não é json")).toThrow()
  })
  it("conta: texto, { mail }, { userPrincipalName } ou blocos de texto", () => {
    expect(contaDe("ana@exemplo.com")).toBe("ana@exemplo.com")
    expect(contaDe({ mail: "ana@exemplo.com" })).toBe("ana@exemplo.com")
    expect(contaDe({ userPrincipalName: "ana@exemplo.com" })).toBe("ana@exemplo.com")
    expect(contaDe([{ type: "text", text: JSON.stringify({ mail: "ana@exemplo.com" }) }])).toBe("ana@exemplo.com")
    expect(contaDe({})).toBe("")
  })
})

describe("pasta da tarefa", () => {
  it("junta as páginas, tira repetidos por id, deixa só os não lidos e ordena do mais novo", async () => {
    const { bruto, contagem } = await lerPasta(FIXTURES)
    expect(bruto.conta).toBe("ana@exemplo.com")
    expect(bruto.emails.map(e => e.id)).toEqual(["m3", "m2", "m0"])
    expect(bruto.enviados.map(e => e.id)).toEqual(["s1"])
    expect(bruto.agenda.map(e => e.id)).toEqual(["e1", "e2", "e3"])
    expect(contagem).toEqual({ emails: 3, enviados: 1, agenda: 3 })
  })

  const pastas = []
  afterEach(async () => { for (const p of pastas.splice(0)) await fs.rm(p, { recursive: true, force: true }) })
  const pastaCom = async arquivos => {
    const p = await fs.mkdtemp(path.join(os.tmpdir(), "outlook-nuvem-"))
    pastas.push(p)
    for (const [n, v] of Object.entries(arquivos)) await fs.writeFile(path.join(p, n), typeof v === "string" ? v : JSON.stringify(v))
    return p
  }

  it("tetos do coletor: 200 e-mails, 200 enviados e 300 eventos por chamada", async () => {
    const muitos = (pref, n, extra = {}) => Array.from({ length: n }, (_, i) => ({ id: `${pref}${i}`, receivedDateTime: new Date(Date.UTC(2026, 11, 1) + i * 60000).toISOString(), ...extra }))
    const p = await pastaCom({
      "emails-1.json": { value: muitos("m", 150, { isRead: false }) },
      "emails-2.json": { value: muitos("n", 150, { isRead: false }) },
      "enviados-1.json": muitos("s", 250),
      "agenda-1.json": muitos("a", 350),
      "agenda-2.json": muitos("b", 10),
    })
    const { contagem, bruto } = await lerPasta(p)
    expect(contagem).toEqual({ emails: 200, enviados: 200, agenda: 310 })
    // os mais novos ficam
    expect(bruto.emails[0].id).toBe("m149")
  })

  it("sem conta.json a conta vai vazia; arquivo que não é da tarefa é ignorado; JSON quebrado é erro", async () => {
    const p = await pastaCom({ "emails-1.json": [], "outro.json": { x: 1 } })
    expect((await lerPasta(p)).bruto).toEqual({ conta: "", emails: [], enviados: [], agenda: [] })
    const q = await pastaCom({ "agenda-1.json": "{ quebrado" })
    await expect(lerPasta(q)).rejects.toThrow(/agenda-1\.json/)
  })
})

describe("entrega à Central", () => {
  const servidores = []
  afterEach(() => { for (const s of servidores.splice(0)) s.close() })

  /** Central falsa em 127.0.0.1 que guarda o pedido e responde `status`. */
  async function centralFalsa(status) {
    const visto = {}
    const s = http.createServer((req, res) => {
      const partes = []
      req.on("data", p => partes.push(p))
      req.on("end", () => {
        Object.assign(visto, { metodo: req.method, url: req.url, cabecalhos: req.headers, corpo: Buffer.concat(partes).toString("utf8") })
        res.writeHead(status, { "content-type": "application/json" })
        res.end(status === 200 ? '{"gravado":true}' : '{"erro":"Chave da ponte inválida"}')
      })
    })
    servidores.push(s)
    await new Promise(ok => s.listen(0, "127.0.0.1", ok))
    return { url: `http://127.0.0.1:${s.address().port}`, visto }
  }

  const rodar = async (args, env) => {
    const linhas = []
    const codigo = await principal(args, env, l => linhas.push(l))
    return { codigo, saida: linhas.join("\n") }
  }

  it("manda { bruto } com a chave no Authorization e imprime só contagens e o HTTP", async () => {
    const { url, visto } = await centralFalsa(200)
    const { codigo, saida } = await rodar([FIXTURES], { CENTRAL_URL: `${url}/`, CENTRAL_PONTE_CHAVE: CHAVE })
    expect(codigo).toBe(0)
    expect(visto.metodo).toBe("POST")
    expect(visto.url).toBe("/api/ponte/snapshot/outlook?de=nuvem")
    expect(visto.cabecalhos.authorization).toBe(`Bearer ${CHAVE}`)
    expect(visto.cabecalhos["content-type"]).toBe("application/json")
    const corpo = JSON.parse(visto.corpo)
    expect(Object.keys(corpo)).toEqual(["bruto"])
    expect(corpo.bruto.emails.map(e => e.id)).toEqual(["m3", "m2", "m0"])
    expect(saida).toContain("3 e-mails, 1 enviados, 3 eventos")
    expect(saida).toContain("HTTP 200")
    expect(saida).not.toContain(CHAVE)
    expect(saida).not.toMatch(/secret|exemplo\.com|Fulano/)
  })

  it("recusa da Central sai com código diferente de zero, sem a chave nem o corpo", async () => {
    const { url } = await centralFalsa(401)
    const { codigo, saida } = await rodar([FIXTURES], { CENTRAL_URL: url, CENTRAL_PONTE_CHAVE: CHAVE })
    expect(codigo).not.toBe(0)
    expect(saida).toContain("HTTP 401")
    expect(saida).not.toContain(CHAVE)
  })

  it("Central fora do ar, variável faltando ou pasta faltando: erro sem a chave", async () => {
    const fora = await rodar([FIXTURES], { CENTRAL_URL: "http://127.0.0.1:9", CENTRAL_PONTE_CHAVE: CHAVE })
    expect(fora.codigo).not.toBe(0)
    expect(fora.saida).not.toContain(CHAVE)
    expect((await rodar([FIXTURES], { CENTRAL_PONTE_CHAVE: CHAVE })).codigo).not.toBe(0)
    const semChave = await rodar([FIXTURES], { CENTRAL_URL: "http://127.0.0.1:9" })
    expect(semChave.codigo).not.toBe(0)
    expect(semChave.saida).toMatch(/CENTRAL_PONTE_CHAVE/)
    expect((await rodar([], { CENTRAL_URL: "http://127.0.0.1:9", CENTRAL_PONTE_CHAVE: CHAVE })).codigo).not.toBe(0)
    expect((await rodar([path.join(FIXTURES, "nao-existe")], { CENTRAL_URL: "http://127.0.0.1:9", CENTRAL_PONTE_CHAVE: CHAVE })).codigo).not.toBe(0)
  })
})
