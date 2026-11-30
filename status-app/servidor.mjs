// App "Status Engenharia" (para outra pessoa, leiga): servidor local que roda só no PC
// dela, porta 4320. A pessoa entra com o usuário e a senha dela do GreenDocs (a senha
// fica guardada pelo Windows) e clica em Atualizar. Usa o mesmo cálculo e a mesma tela
// da aba Status Engenharia da Central de Projetos. Só leitura no GreenDocs.
// Dados dela: %APPDATA%\StatusEngenharia (senha protegida, lista de nomes, cache, último
// resultado e o slide).

import http from "node:http"
import fs from "node:fs/promises"
import fss from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import PptxGenJS from "pptxgenjs"
import { login, novaRodada } from "../scripts/greendocs-projetos.mjs"
import { coletarStatus } from "../scripts/greendocs-status.mjs"
import { gravarEquipeArquivo, lerEquipeArquivo } from "../server/equipe-status.mjs"
import { criarCredencial } from "./credencial.mjs"
import { arquivoMarca, definirConfig, obterConfig } from "../server/config.mjs"

const AQUI = path.dirname(fileURLToPath(import.meta.url))
// empacotado: a configuração reduzida que o empacotador põe ao lado do app (endereço do GreenDocs e os nomes
// que o cálculo usa); rodando de dentro da Central, vale a config/central.json de sempre
const CONFIG_APP = path.join(AQUI, "config-status.json")
const configApp = fss.existsSync(CONFIG_APP) ? JSON.parse(fss.readFileSync(CONFIG_APP, "utf8")) : null
if (configApp) definirConfig(configApp)

/**
 * O cálculo do Status Engenharia (status_engenharia.mjs do MCP do GreenDocs): STATUS_MOTOR; no pacote, o arquivo
 * que o empacotador põe ao lado do app (configApp.motor); rodando da Central, o da pasta mcps.greendocs.
 */
let motorCarregado = null
async function motorStatus() {
  const arq = process.env.STATUS_MOTOR
    ?? (configApp?.motor ? path.join(AQUI, configApp.motor) : path.join(obterConfig().mcps.greendocs, "status_engenharia.mjs"))
  motorCarregado ??= (await import(pathToFileURL(arq).href)).statusEngenharia
  return motorCarregado
}
/**
 * Logo do slide: no pacote, o arquivo que o empacotador põe ao lado do app (configApp.logo); rodando da Central,
 * o da marca (marca.arquivos.logo, em config/marca). Faltando, só o slide sai sem o logo (o cálculo olha se existe).
 */
function logoSlide() {
  if (configApp) return configApp.logo ? path.join(AQUI, configApp.logo) : undefined
  try { return arquivoMarca("logo") } catch { return undefined }
}
const PORTA = Number(process.env.STATUS_PORTA ?? 4320)
const PASTA = path.join(process.env.APPDATA ?? os.homedir(), "StatusEngenharia")
const WEB = process.env.STATUS_WEB ?? path.join(AQUI, "web")
const ARQ = { equipe: path.join(PASTA, "equipe.json"), status: path.join(PASTA, "status.json") }
const cred = criarCredencial(PASTA)

// coleta em andamento (uma por vez)
const coleta = { estado: "parado", progresso: null, mensagem: "", inicio: null, fim: null }

const responder = (res, codigo, corpo) => { res.writeHead(codigo, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }); res.end(JSON.stringify(corpo)) }
async function lerCorpo(req) { const p = []; for await (const c of req) p.push(c); const t = Buffer.concat(p).toString("utf8"); return t ? JSON.parse(t) : {} }
const ehSenhaErrada = e => /login recusado|HTTP 30[12]|401/i.test(String(e?.message))

/** Primeira vez: a lista de nomes vem com a que o usuário mandou junto (equipe-padrao.json), e ela edita. */
async function equipe() {
  const l = await lerEquipeArquivo(ARQ.equipe)
  if (l.length) return l
  try { return JSON.parse(await fs.readFile(path.join(AQUI, "equipe-padrao.json"), "utf8")) } catch { return [] }
}

async function atualizar() {
  if (coleta.estado === "rodando") return
  Object.assign(coleta, { estado: "rodando", progresso: null, mensagem: "Entrando no GreenDocs...", inicio: new Date().toISOString(), fim: null })
  try {
    const c = await cred.ler()
    if (!c) throw Object.assign(new Error("Entre com seu usuário e senha do GreenDocs."), { senha: true })
    novaRodada()
    await login(4, c).catch(e => { throw ehSenhaErrada(e) ? Object.assign(new Error("O GreenDocs não aceitou a senha. Ela pode ter mudado: digite a nova."), { senha: true }) : e })
    const lista = await equipe()
    if (!lista.length) throw new Error("A lista de nomes está vazia. Clique em Equipe (nomes) e inclua as pessoas.")
    coleta.mensagem = "Lendo o GreenDocs..."
    await fs.mkdir(path.join(PASTA, "slides"), { recursive: true })
    const log = m => {
      const p = /(\d+) de (\d+) hist[oó]ricos/.exec(m)
      if (p) coleta.progresso = { feito: Number(p[1]), total: Number(p[2]) }
      else if (/visão|itens/.test(m)) coleta.mensagem = "Lendo a lista de documentos..."
    }
    const dados = await coletarStatus(log, {
      motor: await motorStatus(), equipe: lista, pptxgen: PptxGenJS,
      reportDir: path.join(PASTA, "slides"), cacheDir: path.join(PASTA, "cache"), logo: logoSlide(),
    })
    await fs.writeFile(ARQ.status, JSON.stringify(dados), "utf8")
    Object.assign(coleta, { estado: "ok", mensagem: "Atualizado.", fim: new Date().toISOString() })
  } catch (e) {
    Object.assign(coleta, { estado: e.senha ? "senha" : "erro", mensagem: e.message, fim: new Date().toISOString() })
  }
}

async function api(req, res, rota) {
  if (rota === "estado") {
    const email = await cred.email()
    return responder(res, 200, { email, coleta, temStatus: fss.existsSync(ARQ.status) })
  }
  if (rota === "login" && req.method === "POST") {
    const { email, senha } = await lerCorpo(req)
    if (!email || !senha) return responder(res, 400, { erro: "Digite o e-mail e a senha." })
    // o teste de login troca as sessões abertas: não mexe durante uma atualização
    if (coleta.estado === "rodando") return responder(res, 409, { erro: "Espere a atualização terminar." })
    try {
      await login(1, { email: String(email).trim(), senha })
    } catch (e) {
      return responder(res, 401, { erro: ehSenhaErrada(e) ? "O GreenDocs não aceitou o e-mail ou a senha." : `Não consegui falar com o GreenDocs (${e.message}).` })
    }
    await cred.salvar(String(email).trim(), senha)
    if (coleta.estado === "senha") Object.assign(coleta, { estado: "parado", mensagem: "" })
    return responder(res, 200, { ok: true })
  }
  if (rota === "sair" && req.method === "POST") { await cred.apagar(); return responder(res, 200, { ok: true }) }
  if (rota === "atualizar" && req.method === "POST") { atualizar(); return responder(res, 202, coleta) }
  if (rota === "status") {
    try { return responder(res, 200, JSON.parse(await fs.readFile(ARQ.status, "utf8"))) } catch { return responder(res, 200, null) }
  }
  if (rota === "slide") {
    try {
      const st = JSON.parse(await fs.readFile(ARQ.status, "utf8"))
      const corpo = await fs.readFile(st.arquivos.slide)
      res.writeHead(200, { "Content-Type": "application/vnd.openxmlformats-officedocument.presentationml.presentation", "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(path.basename(st.arquivos.slide))}` })
      return res.end(corpo)
    } catch { return responder(res, 404, { erro: "Ainda não há slide. Clique em Atualizar." }) }
  }
  if (rota === "equipe") {
    if (req.method === "GET") return responder(res, 200, await equipe())
    if (req.method === "PUT") {
      await fs.mkdir(PASTA, { recursive: true })
      try { return responder(res, 200, await gravarEquipeArquivo(ARQ.equipe, await lerCorpo(req))) } catch (e) { return responder(res, 400, { erro: e.message }) }
    }
  }
  return responder(res, 404, { erro: "Rota inexistente" })
}

const TIPOS = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".png": "image/png", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".woff2": "font/woff2" }
async function estatico(res, url) {
  let rel = decodeURIComponent(url.pathname)
  // a tela é o status.html do build (vite.status.config.ts)
  if (rel === "/") rel = "/status.html"
  const arquivo = path.join(WEB, path.normalize(rel))
  if (!arquivo.startsWith(WEB)) return responder(res, 403, { erro: "Proibido" })
  let corpo
  try { corpo = await fs.readFile(arquivo) } catch { corpo = await fs.readFile(path.join(WEB, "status.html")) }
  res.writeHead(200, { "Content-Type": TIPOS[path.extname(arquivo)] ?? "text/html; charset=utf-8", "Cache-Control": "no-cache" })
  res.end(corpo)
}

const servidor = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://127.0.0.1")
  try {
    if (url.pathname.startsWith("/api/")) return await api(req, res, url.pathname.slice(5))
    return await estatico(res, url)
  } catch (e) {
    return responder(res, 500, { erro: e.message })
  }
})
servidor.on("error", e => { if (e.code === "EADDRINUSE") { console.log("Status Engenharia já está aberto."); process.exit(0) } throw e })
servidor.listen(PORTA, "127.0.0.1", () => console.log(`Status Engenharia em http://127.0.0.1:${PORTA}  (dados: ${PASTA})`))
