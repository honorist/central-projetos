// Entrega do Outlook lido pela tarefa na nuvem: roda no sandbox da tarefa, depois que o modelo chamou as buscas do
// conector Microsoft 365 e salvou cada resposta, como veio, num arquivo da pasta:
//   conta.json        quem é a conta (texto, { mail } ou { userPrincipalName })
//   emails-<n>.json   uma página da Entrada (da mais nova para a mais velha)
//   enviados-<n>.json uma página dos Itens Enviados (últimos 90 dias)
//   agenda-<n>.json   uma janela da agenda (do mês atual ao 6º à frente, janelas que caibam em 300 eventos)
// Cada arquivo é a resposta crua da ferramenta (lista, blocos de texto com o JSON dentro) ou um objeto com a lista
// em `value` ou `results`. Aqui só se juntam as páginas, saem os repetidos (por id), ficam os não lidos da Entrada
// e entram os tetos do coletor do PC (200 e-mails, 200 enviados, 300 eventos por chamada). Os campos continuam os
// do conector: a Central converte e seleciona com a configuração dela (scripts/outlook-nuvem.mjs).
//
// Uso: CENTRAL_URL=https://... CENTRAL_PONTE_CHAVE=... node scripts/outlook-nuvem-entregar.mjs <pasta>
// Imprime só contagens e o HTTP; nunca a chave nem conteúdo de e-mail. Sai com código diferente de zero na falha.

import fs from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"

export const TETO_EMAILS = 200
export const TETO_ENVIADOS = 200
export const TETO_AGENDA_POR_CHAMADA = 300
const PRAZO_MS = 60000

const objeto = v => v && typeof v === "object" && !Array.isArray(v)
const blocoDeTexto = v => objeto(v) && v.type === "text" && typeof v.text === "string"

/**
 * Os itens de uma resposta do conector: lista crua, { value } ou { results }, blocos de texto da ferramenta
 * ({ type: "text", text } soltos, em lista ou em { content }) e texto JSON. Formato desconhecido é erro que cita só
 * o arquivo (nunca o conteúdo).
 */
export function itensDe(v, arquivo = "resposta") {
  const desconhecido = () => new Error(`${arquivo}: formato que não é resposta do conector`)
  if (typeof v === "string") {
    let j
    try { j = JSON.parse(v) } catch { throw desconhecido() }
    return itensDe(j, arquivo)
  }
  if (Array.isArray(v)) {
    if (v.length && v.every(blocoDeTexto)) return v.flatMap(b => itensDe(b.text, arquivo))
    return v.filter(objeto)
  }
  if (blocoDeTexto(v)) return itensDe(v.text, arquivo)
  if (objeto(v)) {
    if (Array.isArray(v.content)) return itensDe(v.content, arquivo)
    if (Array.isArray(v.value)) return itensDe(v.value, arquivo)
    if (Array.isArray(v.results)) return itensDe(v.results, arquivo)
  }
  throw desconhecido()
}

/** O endereço da conta: texto, { mail }, { email }, { userPrincipalName } ou blocos de texto com um desses. */
export function contaDe(v) {
  if (typeof v === "string") {
    try { return contaDe(JSON.parse(v)) } catch { return v.trim() }
  }
  if (Array.isArray(v)) {
    for (const x of v) { const c = contaDe(blocoDeTexto(x) ? x.text : x); if (c) return c }
    return ""
  }
  if (!objeto(v)) return ""
  if (blocoDeTexto(v)) return contaDe(v.text)
  if (Array.isArray(v.content)) return contaDe(v.content)
  const c = v.mail ?? v.email ?? v.userPrincipalName ?? v.emailAddress?.address ?? v.address
  return typeof c === "string" ? c.trim() : ""
}

const semRepetir = itens => {
  const vistos = new Set()
  return itens.filter(i => {
    const id = typeof i.id === "string" || typeof i.id === "number" ? String(i.id) : ""
    if (!id) return true
    if (vistos.has(id)) return false
    vistos.add(id)
    return true
  })
}
const quando = (...campos) => i => { for (const c of campos) { const t = Date.parse(i[c] ?? ""); if (!Number.isNaN(t)) return t } return 0 }
const maisNovoPrimeiro = chave => (a, b) => chave(b) - chave(a)
const lido = i => i.isRead === true || /^(true|sim|yes|1)$/i.test(String(i.isRead ?? "").trim())

async function lerJson(arq) {
  const nome = path.basename(arq)
  const texto = await fs.readFile(arq, "utf8")
  try { return JSON.parse(texto.charCodeAt(0) === 0xfeff ? texto.slice(1) : texto) } catch { throw new Error(`${nome}: não é JSON válido`) }
}

/** Lê a pasta da tarefa e monta o bruto (campos do conector) com as contagens. */
export async function lerPasta(pasta) {
  const nomes = (await fs.readdir(pasta)).sort((a, b) => a.localeCompare(b, "en", { numeric: true }))
  const doTipo = tipo => nomes.filter(n => new RegExp(`^${tipo}-[^/\\\\]*\\.json$`, "i").test(n))
  const juntar = async (tipo, tetoPorArquivo = Infinity) => {
    const todos = []
    for (const n of doTipo(tipo)) todos.push(...itensDe(await lerJson(path.join(pasta, n)), n).slice(0, tetoPorArquivo))
    return semRepetir(todos)
  }
  const emails = (await juntar("emails"))
    .filter(e => !lido(e))
    .sort(maisNovoPrimeiro(quando("receivedDateTime")))
    .slice(0, TETO_EMAILS)
  const enviados = (await juntar("enviados"))
    .sort(maisNovoPrimeiro(quando("sentDateTime", "receivedDateTime")))
    .slice(0, TETO_ENVIADOS)
  const agenda = await juntar("agenda", TETO_AGENDA_POR_CHAMADA)
  const conta = nomes.includes("conta.json") ? contaDe(await lerJson(path.join(pasta, "conta.json"))) : ""
  return {
    bruto: { conta, emails, enviados, agenda },
    contagem: { emails: emails.length, enviados: enviados.length, agenda: agenda.length },
  }
}

/** Roda a entrega; devolve o código de saída. `escrever` recebe cada linha (só contagens, HTTP e erros fixos). */
export async function principal(args, env = process.env, escrever = l => console.log(l)) {
  const pasta = args[0]
  if (!pasta) { escrever("Uso: node scripts/outlook-nuvem-entregar.mjs <pasta>"); return 2 }
  const base = String(env.CENTRAL_URL ?? "").trim().replace(/\/+$/, "")
  const chave = String(env.CENTRAL_PONTE_CHAVE ?? "").trim()
  if (!/^https?:\/\/[^/\s]+/i.test(base)) { escrever("Falta CENTRAL_URL (http:// ou https://)"); return 2 }
  if (!chave) { escrever("Falta CENTRAL_PONTE_CHAVE"); return 2 }
  let lida
  try {
    lida = await lerPasta(pasta)
  } catch (e) {
    // as mensagens de lerPasta só citam o nome do arquivo; o erro do sistema traz só o caminho da pasta
    escrever(`Não deu para ler a pasta da tarefa: ${e?.code === "ENOENT" ? "pasta ou arquivo não encontrado" : e.message}`)
    return 1
  }
  const { contagem, bruto } = lida
  escrever(`Outlook bruto: ${contagem.emails} e-mails, ${contagem.enviados} enviados, ${contagem.agenda} eventos`)
  let r
  try {
    r = await fetch(`${base}/api/ponte/snapshot/outlook?de=nuvem`, {
      method: "POST",
      headers: { Authorization: `Bearer ${chave}`, "Content-Type": "application/json" },
      body: JSON.stringify({ bruto }),
      signal: AbortSignal.timeout(PRAZO_MS),
    })
  } catch {
    escrever("A Central não respondeu (rede ou prazo)")
    return 1
  }
  // o corpo da resposta não é impresso: só o código
  await r.body?.cancel().catch(() => {})
  escrever(`HTTP ${r.status}`)
  return r.ok ? 0 : 1
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await principal(process.argv.slice(2))
}
