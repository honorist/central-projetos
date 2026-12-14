// Sessão do sistema de demandas na Central da nuvem (14/12/2026). O cliente do MCP de demandas fica no volume
// (DEMANDAS_MCP_DIR, nunca no git) e a sessão da Cloudflare Access é renovada pela tarefa do Outlook na nuvem: ela
// chama a Central para pedir o código (o Chromium da imagem abre o login e digita o e-mail), lê o código no e-mail e
// manda de volta. A marca <CENTRAL_LOCAL>/demandas-nuvem.json diz se a nuvem pode atender sozinha; sem ela (ou com a
// sessão vencida) as demandas vão ao PC pela ponte, como antes. O código nunca é gravado nem impresso.
//   marca: { renovadaEm, sessaoAte, vencidaEm? } (só o Node escreve; o servidor em Rust só lê)

import fs from "node:fs"
import path from "node:path"

export const ARQ_MARCA = "demandas-nuvem.json"
/** A sessão precisa durar ao menos isto à frente para a nuvem atender (uma coleta ou uma demanda no meio). */
export const MARGEM_MS = 5 * 60000
/** Sem o cookie da Cloudflare Access com validade, a sessão vale isto (ela dura cerca de 24 h). */
const PADRAO_MS = 20 * 3600000
const COOKIE_ACESSO = /^CF_Authorization/

const iso = ms => new Date(ms).toISOString()

/** A marca da pasta local, ou null (ausente ou ilegível). */
export function lerMarca(local) {
  try {
    const m = JSON.parse(fs.readFileSync(path.join(local, ARQ_MARCA), "utf8"))
    return m && typeof m === "object" && !Array.isArray(m) ? m : null
  } catch { return null }
}

function gravar(local, marca) {
  fs.mkdirSync(local, { recursive: true })
  const arq = path.join(local, ARQ_MARCA)
  fs.writeFileSync(`${arq}.tmp`, JSON.stringify(marca))
  fs.renameSync(`${arq}.tmp`, arq)
}

/** Renovação feita agora, com a sessão valendo até sessaoAte (tira a marca de vencida). */
export function marcarRenovada(local, sessaoAte, agora = Date.now()) {
  gravar(local, { renovadaEm: iso(agora), sessaoAte })
}

/** A nuvem levou "sessão vencida" agora: até a próxima renovação as demandas voltam ao PC. */
export function marcarVencida(local, agora = Date.now()) {
  gravar(local, { ...(lerMarca(local) ?? {}), vencidaEm: iso(agora) })
}

/** A nuvem atende sozinha? Cliente no volume, sessão com folga e sem "vencida" depois da renovação. */
export function pronta(marca, clientePresente, agora = Date.now()) {
  if (!clientePresente || !marca) return false
  const ate = Date.parse(marca.sessaoAte)
  if (!(ate - MARGEM_MS > agora)) return false
  const vencida = Date.parse(marca.vencidaEm)
  return !(vencida >= Date.parse(marca.renovadaEm))
}

const doHost = (dominio, host) => {
  const d = String(dominio ?? "").replace(/^\./, "")
  return host === d || host.endsWith(`.${d}`)
}

/** Até quando a sessão vale: o fim do cookie da Cloudflare Access do host (o menor), senão 20 h a partir de agora. */
export function sessaoAteDe(estado, host, agora = Date.now()) {
  const fins = (estado?.cookies ?? [])
    .filter(c => COOKIE_ACESSO.test(c.name ?? "") && doHost(c.domain, host) && Number(c.expires) > 0)
    .map(c => Number(c.expires) * 1000)
  return iso(fins.length ? Math.min(...fins) : agora + PADRAO_MS)
}

/** Sessão nova da Cloudflare mais os cookies da antiga que a nova não tem (o do próprio sistema). */
export function mesclarSessao(antigo, novo) {
  if (!antigo?.cookies?.length) return novo
  const chave = c => `${c.name}|${String(c.domain).replace(/^\./, "")}`
  const tem = new Set(novo.cookies.map(chave))
  return { ...novo, cookies: [...novo.cookies, ...antigo.cookies.filter(c => !tem.has(chave(c)))] }
}

/** O código que chega no e-mail: 6 dígitos. */
export function validarCodigo(codigo) {
  const c = typeof codigo === "string" ? codigo.trim() : ""
  if (!/^\d{6}$/.test(c)) throw new Error("O código da Cloudflare tem 6 dígitos")
  return c
}

/** Primeira metade: abre o login da Cloudflare e digita o e-mail; volta quando o campo do código apareceu. */
export async function pedirCodigo({ pagina, email }) {
  if (!email) throw new Error("Sem o e-mail da Cloudflare: defina DEMANDAS_EMAIL ou deixe o Outlook chegar à Central")
  await pagina.abrir()
  await pagina.preencherEmail(email)
}

/** Segunda metade: digita o código, confere que entrou no sistema e salva a sessão; devolve até quando ela vale. */
export async function concluirCodigo({ pagina, codigo, salvar }) {
  await pagina.enviarCodigo(validarCodigo(codigo))
  if (!(await pagina.noSistema())) throw new Error("A Cloudflare recusou o código (vencido ou de outro pedido)")
  return { ok: true, sessaoAte: await salvar() }
}
