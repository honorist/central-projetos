// Renovação da sessão da Cloudflare Access do sistema de demandas na nuvem (14/12/2026), conduzida pela tarefa do
// Outlook na nuvem com a chave da ponte. As mesmas rotas e mensagens do servidor em Rust (servidor-rs/src/ponte/
// cloudflare.rs):
//   POST /api/ponte/cloudflare/pedir  { email? }  -> { situacao: "aguardando-codigo", pedidoEm }
//   POST /api/ponte/cloudflare/codigo { codigo }  -> { ok: true, sessaoAte }
// O navegador fica no ajudante servidor-rs/ajudante/cloudflare.mjs, vivo entre os dois pedidos (protocolo de linhas).
// O código nunca vai para o log nem para a resposta.

import { spawn } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import readline from "node:readline"
import { ErroPonte } from "./ponte.mjs"

const ESPERA_PEDIR_MS = 90000
const ESPERA_CODIGO_MS = 60000
const VALIDADE_MS = 10 * 60000
const ARQUIVOS_CLIENTE = ["cliente.mjs", "demandas.mjs", "caminhos.mjs"]

export const SEM_CLIENTE = "O cliente do MCP de demandas não está nesta Central: copie cliente.mjs, demandas.mjs e caminhos.mjs para a pasta do volume (DEMANDAS_MCP_DIR)"
export const SEM_EMAIL = "Sem o e-mail da Cloudflare: mande { email }, defina DEMANDAS_EMAIL ou deixe o Outlook chegar à Central"
export const SEM_PEDIDO = "Nenhuma renovação esperando o código: chame /api/ponte/cloudflare/pedir de novo"
export const CODIGO_INVALIDO = "O código da Cloudflare tem 6 dígitos"
const SEM_RESPOSTA = "O navegador da renovação não respondeu a tempo"

/** A pasta do cliente do MCP na nuvem: DEMANDAS_MCP_DIR, senão <local>/mcp-demandas. */
export const pastaMcpNuvem = (local, env = process.env) => env.DEMANDAS_MCP_DIR || path.join(local, "mcp-demandas")

const emailBom = e => (typeof e === "string" && e.trim().includes("@") && e.trim().length <= 200 && !/\s/.test(e.trim()) ? e.trim() : null)

/** O e-mail: o do corpo, DEMANDAS_EMAIL ou a conta do snapshot do Outlook. */
export const emailDe = (corpo, outlook, env = process.env) => emailBom(corpo?.email) ?? emailBom(env.DEMANDAS_EMAIL) ?? emailBom(outlook?.conta)

/** 6 dígitos (espaços em volta saem). */
export function validarCodigo(corpo) {
  const c = typeof corpo?.codigo === "string" ? corpo.codigo.trim() : ""
  if (!/^\d{6}$/.test(c)) throw new ErroPonte(400, CODIGO_INVALIDO)
  return c
}

/**
 * local: pasta de CENTRAL_LOCAL; pastaAjudante: a de servidor-rs/ajudante; lerOutlook: o último snapshot do Outlook.
 */
export function criarRenovacaoCloudflare({ local, pastaAjudante, lerOutlook = async () => null, env = process.env, agora = Date.now }) {
  let atual = null // { filho, linhas, desde }

  const encerrar = r => { try { r?.filho.kill("SIGKILL") } catch { /* já saiu */ } }

  const proxima = (r, ms) => new Promise(ok => {
    const t = setTimeout(() => ok(null), ms)
    r.linhas.next().then(({ value, done }) => { clearTimeout(t); try { ok(done ? null : JSON.parse(value)) } catch { ok(null) } }, () => { clearTimeout(t); ok(null) })
  })

  async function trocar(r, linha, ms) {
    try { r.filho.stdin.write(`${JSON.stringify(linha)}\n`) } catch { return null }
    return proxima(r, ms)
  }

  async function pedir(corpo) {
    const dirMcp = pastaMcpNuvem(local, env)
    if (!ARQUIVOS_CLIENTE.every(a => fs.existsSync(path.join(dirMcp, a)))) throw new ErroPonte(409, SEM_CLIENTE)
    const email = emailDe(corpo, await lerOutlook().catch(() => null), env)
    if (!email) throw new ErroPonte(409, SEM_EMAIL)
    encerrar(atual)
    atual = null
    const filho = spawn(process.execPath, [path.join(pastaAjudante, "cloudflare.mjs")], { stdio: ["pipe", "pipe", "ignore"], windowsHide: true })
    filho.on("error", () => {})
    const r = { filho, linhas: readline.createInterface({ input: filho.stdout })[Symbol.asyncIterator](), desde: agora() }
    const v = await trocar(r, { dirMcp, email, local }, ESPERA_PEDIR_MS)
    if (v?.passo === "aguardando") {
      atual = r
      return { situacao: "aguardando-codigo", pedidoEm: new Date(agora()).toISOString() }
    }
    encerrar(r)
    throw new ErroPonte(502, String(v?.erro ?? SEM_RESPOSTA).slice(0, 300))
  }

  async function codigo(corpo) {
    const c = validarCodigo(corpo)
    const r = atual
    atual = null
    if (!r) throw new ErroPonte(409, SEM_PEDIDO)
    if (agora() - r.desde > VALIDADE_MS) { encerrar(r); throw new ErroPonte(409, SEM_PEDIDO) }
    const v = await trocar(r, { codigo: c }, ESPERA_CODIGO_MS)
    encerrar(r)
    if (v?.ok === true) return { ok: true, sessaoAte: v.sessaoAte ?? null }
    throw new ErroPonte(502, String(v?.erro ?? SEM_RESPOSTA).slice(0, 300))
  }

  return { pedir, codigo }
}
