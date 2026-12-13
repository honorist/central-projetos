// Status Engenharia (slide da reunião de segunda) dentro da coleta do GreenDocs.
// Usa o cálculo do MCP (status_engenharia.mjs: equipe do organograma, apelidos,
// cache de histórico, CSVs e o pptx em Relatorios/) com o cliente direto da Central.
// Só leitura no GreenDocs.
//
// Uso: node scripts/greendocs-status.mjs <saida-do-greendocs-projetos.json>
// Acrescenta "statusEquipe" no mesmo JSON; se falhar, grava um aviso e o
// gravar-snapshot mantém o status anterior.

import fs from "node:fs"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { PARALELO, api, historicoBruto, login, relogin, todasAsPaginas } from "./greendocs-projetos.mjs"
import { obterConfig } from "../server/config.mjs"
import { medicao } from "./medir.mjs"

const AQUI = path.dirname(fileURLToPath(import.meta.url))
// pasta do MCP do GreenDocs (mcps.greendocs); lida na hora: o app Status Engenharia empacotado não tem MCP
// e recebe uma configuração reduzida (ver scripts/empacotar-status.mjs)
const dirMcp = () => process.env.GD_MCP_DIR ?? obterConfig().mcps?.greendocs ?? path.join(AQUI, "mcp")
const PROJETO = 2 // Multi Projetos
const FC = { BuiltInFilterFields: [], MetadataFilterFields: [] }

const strip = s => String(s ?? "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim()
const limpo = p => p && Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined && v !== null))

/** Uma chamada; sessão vencida no meio da varredura longa: entra de novo e repete uma vez. */
async function chamar(metodo, rota, params, dados) {
  try { return await api(metodo, rota, limpo(params), dados) } catch (e) {
    if (!/HTTP (30[12]|401)/.test(e.message)) throw e
    medicao().contar("relogin_status")
    await relogin()
    return api(metodo, rota, limpo(params), dados)
  }
}

/** Deixa no máximo n chamadas rodando ao mesmo tempo; as outras esperam a vez. Exportado para teste. */
export function limitador(n) {
  let ativos = 0
  const fila = []
  const proxima = () => { if (ativos < n && fila.length) { ativos++; fila.shift()() } }
  return fn => new Promise((ok, falha) => {
    fila.push(() => Promise.resolve().then(fn).then(ok, falha).finally(() => { ativos--; proxima() }))
    proxima()
  })
}

/** Mesma interface que o index.mjs do MCP entrega ao statusEngenharia. */
export function montarLib() {
  // histórico vem da leitura compartilhada com os blocos A, B e C (um documento, uma leitura)
  const GET = (rota, params) => (rota === "ItemHistory/History" ? historicoBruto(params.documentID) : chamar("GET", rota, params))
  const visoes = new Map()
  const limite = limitador(PARALELO)
  const getView = async (viewId, projectId = PROJETO) => {
    const k = `${projectId}:${viewId}`
    if (!visoes.has(k)) visoes.set(k, await GET("view/GetView", { viewId, savedListId: 0, projectId }))
    return visoes.get(k)
  }
  // páginas do grupo em paralelo (era o que deixava a varredura do status com 10 min), mas no máximo
  // PARALELO páginas no ar ao todo: 6 grupos x 8 páginas = 48 de uma vez enfileiravam no GreenDocs
  // (~5 s por página), passavam dos 60 s e a visão 14 inteira era pulada
  const listAll = async (viewId, projectId = PROJETO, groupingId, filters, max = 5000) => {
    const v = await getView(viewId, projectId)
    const items = await todasAsPaginas(async page => {
      const r = await limite(() => chamar("POST", "view/ListItems", { viewId, page, countTotal: true, groupingId },
        { orderBy: { ColumnId: v.ViewColumns[0].ViewColumnId, Orientation: 1 }, groupingFilters: filters, filterConfig: FC }))
      return { itens: r?.ListedItems ?? [], total: r?.TotalItens ?? 0 }
    }, max)
    return { items, view: v }
  }
  const leafGroups = async (viewId, groupingId, projectId = PROJETO, pais = [], nivel = 0) => {
    const nos = await chamar("POST", "view/ListGroupings", { viewId, groupingId, level: nivel, projectId },
      { groupingFilters: pais.length ? pais : null, filterConfig: FC }) ?? []
    const out = []
    for (const n of nos) {
      const cadeia = [...pais, n]
      if (n.IsLastLevel || nivel >= 3) out.push(cadeia); else out.push(...await leafGroups(viewId, groupingId, projectId, cadeia, nivel + 1))
    }
    return out
  }
  const pool = async (lista, n, fn) => {
    const out = new Array(lista.length)
    let i = 0
    await Promise.all(Array.from({ length: n }, async () => {
      while (i < lista.length) { const k = i++; try { out[k] = await fn(lista[k]) } catch (e) { out[k] = { error: String(e.message ?? e) } } }
    }))
    return out
  }
  return { GET, getView, listAll, leafGroups, pool, strip }
}

/** Lista de nomes do status na Central (dados/equipe-status.json); sem ela, o organograma. */
export const ARQ_EQUIPE = path.join(process.env.CENTRAL_DADOS ?? path.join(AQUI, "..", "dados"), "equipe-status.json")
export function lerEquipeStatus(arq = ARQ_EQUIPE) {
  try { const l = JSON.parse(fs.readFileSync(arq, "utf8")); return Array.isArray(l) && l.length ? l : undefined } catch { return undefined }
}

/**
 * Status Engenharia em dados (e o pptx). Precisa do login() feito antes.
 * opcoes (app Status Engenharia): motor (statusEngenharia já importado), equipe, reportDir, cacheDir, logo, pptxgen.
 */
export async function coletarStatus(log = m => console.log(`  status: ${m}`), opcoes = {}) {
  const MCP = dirMcp()
  const motor = opcoes.motor ?? (await medicao().etapa("status_carregar_mcp", () => import(pathToFileURL(path.join(MCP, "status_engenharia.mjs")).href))).statusEngenharia
  // o cálculo do MCP (fora do repositório) é medido por fora: os pedidos dele passam pelo fetch medido
  return medicao().etapa("status_calculo_mcp", () => motor(montarLib(), {
    dias: 7, projectId: PROJETO, retorno: "dados", gerarSlide: true, paralelo: PARALELO,
    reportDir: opcoes.reportDir ?? path.resolve(MCP, "..", "Relatorios"), cacheDir: opcoes.cacheDir ?? path.join(MCP, ".cache"), mcpDir: MCP,
    equipe: opcoes.equipe ?? lerEquipeStatus(), logo: opcoes.logo, pptxgen: opcoes.pptxgen, log,
  }))
}

async function main(arquivo) {
  const entrada = JSON.parse(fs.readFileSync(arquivo, "utf8"))
  const inicio = Date.now()
  try {
    await login()
    const dados = await coletarStatus()
    entrada.statusEquipe = dados
    console.log(`Status Engenharia: ${dados.pessoasTotal} pessoas, ${dados.pessoasComPendencia} com pendência, ${dados.pessoasZeradas} zeradas com entregas, ${dados.totalItens} itens lidos em ${Math.round((Date.now() - inicio) / 1000)} s. Slide: ${dados.arquivos.slide ?? "não gerado"}`)
  } catch (e) {
    entrada.alertas = [...(entrada.alertas ?? []), `Status Engenharia não atualizado (${e.message}); mantido o anterior`]
    console.error(`Status Engenharia falhou: ${e.message}`)
  }
  fs.writeFileSync(arquivo, JSON.stringify(entrada, null, 1), "utf8")
}

// pelo nome do script: dentro do app empacotado (um arquivo só) isto não pode disparar
if (process.argv[1] && path.basename(process.argv[1]) === "greendocs-status.mjs" && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv[2])
}
