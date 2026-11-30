// Front compilado lido do disco (CENTRAL_DIST_MEMORIA=0, servidor cobrado por memória): só o index.html
// fica em memória; os assets saem do disco a cada pedido, com os mesmos cabeçalhos de cache.
import { spawn } from "node:child_process"
import fs from "node:fs"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { afterAll, beforeAll, describe, expect, it } from "vitest"

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "central-dist-disco-"))
const dist = path.join(tmp, "dist")
fs.mkdirSync(path.join(dist, "assets"), { recursive: true })
fs.writeFileSync(path.join(dist, "index.html"), '<!doctype html><html><head><script type="module" src="/assets/index-abc123.js"></script></head><body>central de teste</body></html>')
fs.writeFileSync(path.join(dist, "assets", "index-abc123.js"), "console.log('indice')")
fs.writeFileSync(path.join(dist, "assets", "Aba-def456.js"), "console.log('aba')")
let filho, porta, saida = ""
const esperar = (cond, ms = 20000) => new Promise((ok, falha) => {
  const fim = Date.now() + ms
  const t = setInterval(() => { if (cond()) { clearInterval(t); ok() } else if (Date.now() > fim) { clearInterval(t); falha(new Error(`tempo esgotado. saída: ${saida}`)) } }, 50)
})

beforeAll(async () => {
  filho = spawn(process.execPath, [path.resolve(import.meta.dirname, "server.mjs")], {
    env: { ...process.env, PORT: "0", CENTRAL_DADOS: path.join(tmp, "dados"), CENTRAL_COFRE: path.join(tmp, "cred.json"), CENTRAL_LOGS: path.join(tmp, "logs"), CENTRAL_DIST: dist, CENTRAL_LOCAL: path.join(tmp, "local"), CENTRAL_OUTLOOK_AUTO_MIN: "0", CENTRAL_DIST_MEMORIA: "0", CENTRAL_HOSTS: "central.exemplo.app, a b", TEMP: tmp, TMP: tmp },
    windowsHide: true,
  })
  filho.stdout.on("data", d => { saida += d })
  filho.stderr.on("data", d => { saida += d })
  await esperar(() => /127\.0\.0\.1:(\d+)/.test(saida))
  porta = Number(/127\.0\.0\.1:(\d+)/.exec(saida)[1])
}, 30000)
afterAll(() => { filho?.kill() })

const pedir = rota => fetch(`http://127.0.0.1:${porta}${rota}`)
/** Requisição crua (o fetch não deixa trocar o Host). */
const cru = texto => new Promise((ok, falha) => {
  let r = ""
  const s = net.connect(porta, "127.0.0.1", () => s.write(texto))
  s.on("data", d => { r += d })
  s.on("end", () => ok(r))
  s.on("error", falha)
  s.setTimeout(5000, () => { s.destroy(); ok(r) })
})

describe("domínio público em CENTRAL_HOSTS", () => {
  /** Pedido cru com os cabeçalhos dados (linhas "Nome: valor"). */
  const pedidoCru = (inicio, cabecalhos, corpo = "") => cru([inicio, ...cabecalhos, "Connection: close", "", corpo].join("\r\n"))
  it("aceita o Host e o Origin do domínio; o resto continua 403", async () => {
    expect(await pedidoCru("GET /api/versoes HTTP/1.1", ["Host: central.exemplo.app"])).toMatch(/^HTTP\/1\.1 401/)
    expect(await pedidoCru("GET /api/versoes HTTP/1.1", ["Host: central.exemplo.app", "Origin: https://central.exemplo.app"])).toMatch(/^HTTP\/1\.1 401/)
    expect(await pedidoCru("GET /api/versoes HTTP/1.1", ["Host: site-de-fora.exemplo"])).toMatch(/^HTTP\/1\.1 403/)
    expect(await pedidoCru("GET /api/versoes HTTP/1.1", ["Host: central.exemplo.app", "Origin: https://site-de-fora.exemplo"])).toMatch(/^HTTP\/1\.1 403/)
  })
  it("criar o master continua só do próprio PC: vindo pelo proxy (X-Forwarded-For) é recusado", async () => {
    const corpo = JSON.stringify({ email: "master@teste.com", nome: "Master", senha: "senha-do-master-1" })
    const r = await pedidoCru("POST /api/acesso/criar-master HTTP/1.1", ["Host: central.exemplo.app", "Content-Type: application/json", "X-Central: 1", "X-Forwarded-For: 203.0.113.9", `Content-Length: ${Buffer.byteLength(corpo)}`], corpo)
    expect(r).toMatch(/^HTTP\/1\.1 403/)
  })
})

describe("front lido do disco (CENTRAL_DIST_MEMORIA=0)", () => {
  it("asset sai do disco a cada pedido, com cache imutável e tamanho", async () => {
    const r1 = await pedir("/assets/Aba-def456.js")
    expect(r1.status).toBe(200)
    expect(r1.headers.get("cache-control")).toBe("public, max-age=31536000, immutable")
    expect(r1.headers.get("content-type")).toMatch(/javascript/)
    expect(await r1.text()).toBe("console.log('aba')")
    // com o dist em memória o servidor devolveria a cópia antiga; do disco, vem o arquivo como está agora
    fs.writeFileSync(path.join(dist, "assets", "Aba-def456.js"), "console.log('aba nova')")
    const r2 = await pedir("/assets/Aba-def456.js")
    expect(r2.headers.get("content-length")).toBe(String("console.log('aba nova')".length))
    expect(await r2.text()).toBe("console.log('aba nova')")
  })
  it("index.html sem cache; rota do front cai no index; asset que não existe dá 404", async () => {
    const r = await pedir("/")
    expect(r.status).toBe(200)
    expect(r.headers.get("cache-control")).toBe("no-cache")
    expect(await r.text()).toContain("central de teste")
    expect(await (await pedir("/projetos/qualquer")).text()).toContain("central de teste")
    expect((await pedir("/assets/sumiu-000.js")).status).toBe(404)
  })
  it("não lê o dist inteiro para a memória na subida", async () => {
    await esperar(() => /dist/.test(fs.readdirSync(path.join(tmp, "logs")).map(n => fs.readFileSync(path.join(tmp, "logs", n), "utf8")).join("")), 10000).catch(() => {})
    const log = fs.readdirSync(path.join(tmp, "logs")).map(n => fs.readFileSync(path.join(tmp, "logs", n), "utf8")).join("")
    expect(log).not.toMatch(/dist em memória/)
  })
})

describe("pedidos estranhos", () => {
  /** Linhas de log do servidor de teste. */
  const logs = () => fs.readdirSync(path.join(tmp, "logs")).map(n => fs.readFileSync(path.join(tmp, "logs", n), "utf8")).join("")
  it("escape % malformado vira 400, sem linha de erro no log", async () => {
    for (const rota of ["/api/projetos/%E0%A4%A", "/assets/%E0%A4%A.js", "/fel-anexos/%E0%A4%A/x.pdf", "/api/%ZZ"]) {
      const r = await pedir(rota)
      expect(r.status, rota).toBe(400)
    }
    expect(logs()).not.toMatch(/URI malformed/)
    expect(logs()).not.toMatch(/"nivel":"erro"/)
  })
  it("CENTRAL_HOSTS malformado: um aviso só, na subida, com a entrada", () => {
    const avisos = logs().split(/\r?\n/).filter(l => /CENTRAL_HOSTS/.test(l))
    expect(avisos.length).toBe(1)
    expect(avisos[0]).toMatch(/"nivel":"aviso"/)
    expect(avisos[0]).toContain("a b")
  })
})
