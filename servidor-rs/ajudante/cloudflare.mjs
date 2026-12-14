// Ajudante da renovação da Cloudflare Access do sistema de demandas na nuvem (14/12/2026). Diferente dos outros, vive
// entre dois pedidos da tarefa do Outlook na nuvem (o mesmo navegador precisa receber o código), e fala por linhas:
//   stdin  1: { dirMcp, email, local }  -> stdout: { passo: "aguardando" } (o campo do código apareceu) ou { ok: false, erro }
//   stdin  2: { codigo }                -> stdout: { ok: true, sessaoAte } ou { ok: false, erro }
// A sessão nova vai para o arquivo de sessão do cliente do MCP (o mesmo que o coletor lê), mesclada com a antiga, e a
// marca <local>/demandas-nuvem.json fica com a validade. O código nunca é impresso nem gravado. Prazo total: 10 min.

import fs from "node:fs"
import path from "node:path"
import readline from "node:readline"
import { pathToFileURL } from "node:url"
import { concluirCodigo, marcarRenovada, mesclarSessao, pedirCodigo, sessaoAteDe } from "../../server/demandas-sessao-nuvem.mjs"

// o stdout é só das respostas
console.log = console.info = console.debug = (...a) => console.error(...a)

const PRAZO_MS = 10 * 60000
const responder = obj => new Promise(ok => process.stdout.write(`${JSON.stringify(obj)}\n`, ok))
let navegador = null
const sair = async (codigo = 0) => {
  try { await navegador?.close() } catch { /* já fechado */ }
  process.exit(codigo)
}
setTimeout(async () => { await responder({ ok: false, erro: "A renovação passou de 10 minutos sem o código" }); await sair(0) }, PRAZO_MS).unref()

const linhas = readline.createInterface({ input: process.stdin })[Symbol.asyncIterator]()
const proxima = async () => {
  const { value, done } = await linhas.next()
  if (done) throw new Error("o servidor fechou o pedido")
  return JSON.parse(value)
}

try {
  const pedido = await proxima()
  const cliente = await import(pathToFileURL(path.join(pedido.dirMcp, "cliente.mjs")).href)
  const host = new URL(cliente.BASE).hostname
  const { chromium } = await import("playwright")
  navegador = await chromium.launch({
    headless: true,
    ...(process.env.CENTRAL_CHROMIUM ? { executablePath: process.env.CENTRAL_CHROMIUM } : {}),
    // o contêiner roda como root: o Chromium recusa a sandbox dele
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  })
  const contexto = await navegador.newContext({ locale: "pt-BR" })
  const p = await contexto.newPage()
  // o login da Cloudflare Access: e-mail, depois o código de 6 dígitos
  const pagina = {
    abrir: () => p.goto(cliente.BASE, { waitUntil: "domcontentloaded", timeout: 60000 }),
    preencherEmail: async e => {
      await p.fill("input[name=email]", e)
      await Promise.all([p.waitForLoadState("domcontentloaded"), p.click("button[type=submit]")])
      await p.waitForSelector("input[name=code]", { timeout: 30000 })
    },
    enviarCodigo: async c => {
      await p.fill("input[name=code]", c)
      await p.click("button[type=submit]")
      await p.waitForURL(u => u.hostname === host, { timeout: 30000 }).catch(() => {})
    },
    noSistema: async () => new URL(p.url()).hostname === host,
  }
  await pedirCodigo({ pagina, email: pedido.email })
  await responder({ passo: "aguardando" })

  const { codigo } = await proxima()
  const r = await concluirCodigo({
    pagina, codigo,
    salvar: async () => {
      const arq = cliente.ARQUIVO_SESSAO
      let antigo = null
      try { antigo = JSON.parse(fs.readFileSync(arq, "utf8")) } catch { /* sem sessão antiga */ }
      const estado = mesclarSessao(antigo, await contexto.storageState())
      fs.mkdirSync(path.dirname(arq), { recursive: true })
      fs.writeFileSync(`${arq}.tmp`, JSON.stringify(estado))
      fs.renameSync(`${arq}.tmp`, arq)
      const ate = sessaoAteDe(estado, host)
      marcarRenovada(pedido.local, ate)
      return ate
    },
  })
  await responder(r)
} catch (e) {
  // a mensagem do Playwright pode repetir o que foi digitado: nenhum número de 6 dígitos sai daqui
  await responder({ ok: false, erro: String(e?.message ?? e).split("\n")[0].replace(/\d{6}/g, "******").slice(0, 300) })
}
await sair(0)
