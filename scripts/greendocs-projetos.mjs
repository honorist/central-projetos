// Coletor único do GreenDocs, direto (sem o Claude). Só leitura; usa o login do
// MCP do GreenDocs (.env dele, pasta mcps.greendocs da configuração). Numa rodada só:
//  A  tudo o que está em "Minhas Pendências";
//  B  termos (TAP, TEP, TRP, TRD, SM) em andamento criados pelo usuário;
//  C  documentos em andamento dos projetos da Central, com toda a equipe. O projeto
//     é achado pelo PEP no nome ("504 - E.99.9.00001.381 - ..."), então projeto novo
//     entra sozinho; mais os termos de abertura/recebimento/encerramento de cada um.
// Saída pronta para o gravar-snapshot.
// Uso: node scripts/greendocs-projetos.mjs <saida.json>

import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { separarProjetos } from "../server/projetos-ativos.mjs"
import { DIAS_MANTIDO, alertaSumidos, conferirSumidos, hojeLocal, listarSumidos, prazoDosMantidos, resumoSumidos, semMarcaDeMantido } from "./sumidos.mjs"
import { escaparRegex, obterConfig, primeiroNome, semAcento } from "../server/config.mjs"
import { etapaEncerrada, termoAprovado } from "../src/regras/documentos.ts"
import { medicao } from "./medir.mjs"
import { umaVezPorChave } from "./paralelo.mjs"

const AQUI = path.dirname(fileURLToPath(import.meta.url))
const RAIZ = path.resolve(AQUI, "..")
const DADOS = process.env.CENTRAL_DADOS ?? path.join(RAIZ, "dados")
// .env do MCP do GreenDocs e endereço do sistema: da configuração (GD_ENV troca o .env)
const envMcp = () => process.env.GD_ENV ?? path.join(obterConfig().mcps.greendocs, ".env")
const base = () => obterConfig().sistemas.greendocs
const PROJETO_GD = 2 // Multi Projetos
const VISAO = 33 // Docs - Proj. Engenharia

/** "504-E.99.9.00001" e "504 - E.99.9.00001.381 - Projeto" viram "504e.99.9.00001...". */
export const normPep = s => String(s ?? "").toLowerCase().replace(/[\s-]/g, "")

/** PEP pai e filhos que não estão debaixo de outro PEP cadastrado (um filho do pai já é achado pelo pai). */
export function pepsRaiz(p) {
  const todos = [...new Set([p?.pep, ...(p?.pepsFilhos ?? [])].filter(Boolean).map(s => String(s).trim()))]
  return todos.filter(a => !todos.some(b => b !== a && normPep(a).startsWith(normPep(b))))
}

/** Nome do projeto do GreenDocs para comparar: sem diferença de maiúsculas e de espaços. */
export const nomeGdChave = s => String(s ?? "").toLowerCase().replace(/\s+/g, " ").trim()

/** Projetos do GreenDocs cujo nome contém o PEP de algum projeto ativo da Central. */
export function casarProjetos(nomesGd, projetos) {
  // sem os pontos também: o GreenDocs escreve "0504 - E.9999.9.9.999.01" para o PEP "0504-E9999.9.9.999.01" do SAP
  const semPonto = s => normPep(s).replace(/\./g, "")
  const peps = projetos.flatMap(p => [p.pep, ...(p.pepsFilhos ?? [])]).filter(Boolean).map(semPonto).filter(x => x.length >= 8)
  // 29/11/2026: projeto do GreenDocs sem PEP no nome, ligado pelo usuário na página do projeto (greendocsProjetos)
  const ligados = new Set(projetos.flatMap(p => p.greendocsProjetos ?? []).map(nomeGdChave))
  return nomesGd.filter(n => ligados.has(nomeGdChave(n)) || peps.some(pep => semPonto(n).includes(pep)))
}

/** Com quem está, pela etapa: fornecedor nas etapas dele, a empresa (empresa.sigla) nas de comentário/aprovação. */
export function empresaDaEtapa(etapa, fornecedor) {
  if (/fornecedor|emiss/i.test(etapa ?? "")) return fornecedor || "Fornecedor"
  return obterConfig().empresa.sigla
}

/**
 * Um documento é UMA linha (pedido do usuário: nada dividido): etapas abertas em
 * paralelo e pessoas ficam juntas, desde a etapa aberta mais antiga.
 */
export function juntarPorEtapa(itens) {
  const m = new Map()
  const juntar = (a, b, sep) => [...new Set([...String(a ?? "").split(sep), ...String(b ?? "").split(sep)].map(s => s.trim()).filter(n => n && n !== "?"))]
  for (const i of itens) {
    const k = `${i.item}|${i.rev ?? ""}`
    const j = m.get(k)
    if (!j) { m.set(k, { ...i }); continue }
    j.comQuem = juntar(j.comQuem, i.comQuem, /,\s*/).join(", ") || "?"
    j.etapa = juntar(j.etapa, i.etapa, / \+ /).join(" + ")
    if (i.desde && (!j.desde || i.desde < j.desde)) j.desde = i.desde
  }
  return [...m.values()]
}

// ---------- cliente mínimo do GreenDocs (mesmo protocolo do MCP) ----------
const BROWSER = { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36", "Accept-Language": "pt-BR,pt;q=0.9" }
// uma requisição que não responde (fila do servidor, rede) não pode prender a coleta para sempre
const TEMPO_MAX_MS = Number(process.env.GD_TIMEOUT_MS ?? 60000)
const prazo = () => AbortSignal.timeout(TEMPO_MAX_MS)
// O GreenDocs atende uma requisição por vez POR USUÁRIO, não por sessão: medido em
// 23/10/2026, 1, 4 ou 8 logins dão a mesma vazão (0,6 histórico/s), e duas coletas ao
// mesmo tempo (Central e app Status) dividem essa fila. Um login só; GD_SESSOES para testar.
const SESSOES = Number(process.env.GD_SESSOES ?? 1)
const sessoes = [] // { jar: Map, ocupadas: n }
const cookies = jar => [...jar].map(([k, v]) => `${k}=${v}`).join("; ")
function guardar(res, jar) {
  for (const c of res.headers.getSetCookie?.() ?? []) {
    const [kv] = c.split(";")
    const i = kv.indexOf("=")
    const k = kv.slice(0, i).trim(), v = kv.slice(i + 1).trim()
    if (v) jar.set(k, v); else jar.delete(k)
  }
}
function credenciais() {
  // pelo ambiente (a Central injeta a do cofre do Windows) ou o .env do MCP
  if (process.env.GD_EMAIL && process.env.GD_PASSWORD) return { GD_EMAIL: process.env.GD_EMAIL, GD_PASSWORD: process.env.GD_PASSWORD }
  const env = {}
  for (const l of fs.readFileSync(envMcp(), "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/.exec(l)
    if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, "")
  }
  if (!env.GD_EMAIL || !env.GD_PASSWORD) throw new Error(`Sem GD_EMAIL/GD_PASSWORD em ${envMcp()}`)
  return env
}
async function umLogin(cred) {
  const jar = new Map()
  // credencial por parâmetro (app Status Engenharia, com a senha da própria pessoa) ou o .env do MCP (Central)
  const { GD_EMAIL, GD_PASSWORD } = cred ? { GD_EMAIL: cred.email, GD_PASSWORD: cred.senha } : credenciais()
  const r1 = await fetch(`${base()}/Account/LogOn?ReturnUrl=%2F`, { redirect: "manual", headers: { ...BROWSER, Accept: "text/html" }, signal: prazo() })
  guardar(r1, jar)
  const token = /name="__RequestVerificationToken"[^>]*value="([^"]+)"/.exec(await r1.text())?.[1]
  if (!token) throw new Error("GreenDocs: página de login mudou (sem token)")
  const corpo = new URLSearchParams({
    __RequestVerificationToken: token, hdnIPAddress: "", email: GD_EMAIL,
    password: Buffer.from(GD_PASSWORD, "utf8").toString("base64"), returnUrl: "%2F", encodedPassword: "", rememberMe: "false",
  })
  const r2 = await fetch(`${base()}/Account/LogOn?ReturnUrl=%2F`, {
    method: "POST", redirect: "manual", body: corpo, signal: prazo(),
    headers: { ...BROWSER, Accept: "text/html", "Content-Type": "application/x-www-form-urlencoded", Cookie: cookies(jar) },
  })
  guardar(r2, jar)
  if (!(r2.status >= 300 && r2.status < 400) || /LogOn/i.test(r2.headers.get("location") ?? "")) throw new Error(`GreenDocs: login recusado (HTTP ${r2.status})`)
  jar.set("Greendocs_ProjectID", String(PROJETO_GD))
  return { jar, ocupadas: 0 }
}

/**
 * Abre os logins da coleta (padrão 4, GD_SESSOES). O primeiro precisa dar certo; os outros,
 * se falharem, ficam de fora. cred = { email, senha } (sem ele, o .env do MCP).
 */
let ultimaCred
/** Entra de novo com a mesma credencial (sessão vencida no meio de uma varredura longa). */
export const relogin = () => login(SESSOES, ultimaCred)

export async function login(n = SESSOES, cred) {
  ultimaCred = cred
  sessoes.length = 0
  sessoes.push(await umLogin(cred))
  const extras = await Promise.allSettled(Array.from({ length: Math.max(0, n - 1) }, () => umLogin(cred)))
  for (const r of extras) if (r.status === "fulfilled") sessoes.push(r.value)
  return sessoes.length
}
const livre = () => sessoes.reduce((a, b) => (b.ocupadas < a.ocupadas ? b : a))
// a espera antes de tentar de novo entra na medição da coleta (scripts/medir.mjs); o tempo é o mesmo
const espera = ms => medicao().dormir("gd_nova_tentativa", ms)
/** Texto do erro do GreenDocs (JSON com Message ou texto puro), em uma linha curta; "" se não vier nada. */
export function motivoDoErro(corpo) {
  let m = String(corpo ?? "").trim()
  try { const j = JSON.parse(m); m = String(j?.Message ?? j?.message ?? j?.Mensagem ?? (typeof j === "string" ? j : "")) } catch { /* texto puro */ }
  m = m.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 160)
  return m ? `: ${m}` : ""
}

export async function api(metodo, rota, params, dados) {
  const qs = params ? "?" + new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)])) : ""
  // com muitas leituras em paralelo o GreenDocs às vezes devolve 429/5xx: espera e tenta de novo
  if (!sessoes.length) throw new Error("GreenDocs: faça o login() antes")
  for (let tentativa = 0; ; tentativa++) {
    const s = livre()
    s.ocupadas++
    const res = await fetch(`${base()}/backend/api/${rota}${qs}`, {
      method: metodo, redirect: "manual", signal: prazo(),
      headers: { ...BROWSER, Cookie: cookies(s.jar), Accept: "application/json", "Accepted-Language": "pt", ...(dados !== undefined ? { "Content-Type": "application/json" } : {}) },
      body: dados !== undefined ? JSON.stringify(dados) : undefined,
    }).catch(e => ({ ok: false, status: 0, erro: e })).finally(() => { s.ocupadas-- })
    if (res.headers) guardar(res, s.jar)
    if ((res.status === 429 || res.status >= 500 || res.status === 0) && tentativa < 3) { await espera(1500 * 2 ** tentativa); continue }
    const t = res.text ? await res.text() : ""
    // o motivo que o GreenDocs devolve (ex.: "Documento não encontrado.") vai junto, curto (11/12/2026)
    if (!res.ok) throw new Error(`GreenDocs ${rota}: HTTP ${res.status}${res.erro ? ` (${res.erro.message})` : ""}${motivoDoErro(t)}`)
    return t ? JSON.parse(t) : null
  }
}

/**
 * Todos os arquivos de um documento (a revisão atual, ou a revisionId pedida). Precisa do login() antes.
 * O GetDocumentDetails quase sempre vem com File nulo (no fim do fluxo, liberado ou migrado): os arquivos
 * da revisão vêm de DocumentRevision/GetRevisionFiles, a mesma rota da tela do GreenDocs, e podem ser vários.
 */
export async function baixarArquivos(docId, revisionId) {
  const det = await api("GET", "document/GetDocumentDetails", revisionId ? { documentId: docId, revisionId } : { documentId: docId })
  if (!det) throw new Error("Documento não encontrado no GreenDocs.")
  const s = sessoes[0]
  // as rotas valem para o ambiente (projeto) do documento, escolhido pelo cookie
  s.jar.set("Greendocs_ProjectID", String(det.ID_Projeto))
  let lista = []
  try {
    const r = await api("GET", "DocumentRevision/GetRevisionFiles", { revisionId: det.ID_Revisao, instanceId: det.ID_Instancia })
    lista = (r?.Files ?? []).filter(f => f.FileId).map(f => ({ FileId: f.FileId, InstanceId: f.InstanceId ?? det.ID_Instancia, nome: `${f.FileName ?? det.Name}${f.Ext ?? ""}` }))
  } catch { /* cai no File do detalhe */ }
  if (!lista.length && det.File?.FileId) lista = [{ FileId: det.File.FileId, InstanceId: det.ID_Instancia, nome: `${det.Name}${det.Extension ?? ""}` }]
  if (!lista.length) throw new Error("Este documento não tem arquivo no GreenDocs.")
  const out = []
  for (const f of lista) {
    s.jar.set("Greendocs_ProjectID", String(det.ID_Projeto))
    const res = await fetch(`${base()}/backend/api/file/download`, {
      method: "POST", redirect: "manual", signal: prazo(),
      headers: { ...BROWSER, Cookie: cookies(s.jar), Accept: "*/*", "Content-Type": "application/json" },
      body: JSON.stringify({ FileId: f.FileId, RevisionId: det.ID_Revisao, InstanceId: f.InstanceId }),
    })
    guardar(res, s.jar)
    if (!res.ok) throw new Error(`GreenDocs: download recusado (HTTP ${res.status})`)
    const cd = res.headers.get("content-disposition") ?? ""
    const nome = decodeURIComponent(/filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(cd)?.[1] ?? f.nome)
    out.push({ nome, tipo: res.headers.get("content-type") ?? "application/octet-stream", corpo: Buffer.from(await res.arrayBuffer()) })
  }
  s.jar.set("Greendocs_ProjectID", String(PROJETO_GD))
  return out
}

/** O primeiro arquivo do documento (quem só precisa de um, como a prévia do anexo). */
export async function baixarArquivo(docId, revisionId) {
  return (await baixarArquivos(docId, revisionId))[0]
}
export const logado = () => sessoes.length > 0

/**
 * Histórico bruto de um documento, lido uma vez só por rodada: os blocos A, B, C e o
 * Status Engenharia pedem os mesmos documentos e compartilham a mesma leitura.
 *
 * Entre rodadas há um cache em disco (fora do OneDrive), por documento. A listagem é o detector
 * de mudança (06/11/2026): o histórico só é relido quando a instância atual do fluxo
 * (ID_BPMInstanciaAtual, que muda a cada etapa concluída) ou o responsável da listagem mudou.
 * Sem mudança, a etapa aberta e o "desde" são os mesmos, então o cache não vence por hora (antes
 * valia 6 h e a coleta diária relia tudo: 10 a 19 min). Etapa "Múltipla" (vários revisores) não
 * usa o cache: a instância não muda quando um revisor conclui. O servidor do GreenDocs atende
 * uma requisição por vez por usuário: cada leitura poupada encurta a rodada.
 */
const DIR_LOCAL = path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local"), "CentralProjetos")
const ARQ_CACHE_HIST = process.env.GD_CACHE_HIST ?? path.join(DIR_LOCAL, "greendocs-historico.json")
// quem criou cada termo (não muda): termo de outra pessoa não precisa do histórico para o bloco B
const ARQ_CRIADORES = process.env.GD_CRIADORES ?? path.join(path.dirname(ARQ_CACHE_HIST), "greendocs-criadores.json")
let cacheHist = null, criadores = null
const lerCriadores = () => { if (!criadores) { try { criadores = JSON.parse(fs.readFileSync(ARQ_CRIADORES, "utf8")) } catch { criadores = {} } } return criadores }
const lerCacheHist = () => { if (!cacheHist) { try { cacheHist = JSON.parse(fs.readFileSync(ARQ_CACHE_HIST, "utf8")) } catch { cacheHist = {} } } return cacheHist }
/** Só o que lerHistorico e o Status Engenharia usam de cada instância (o bruto é grande). */
const enxugar = h => ({ CompleteHistory: { Instances: (h?.CompleteHistory?.Instances ?? []).map(i => ({
  Revision: i.Revision ?? null, Activity: i.Activity, Start: i.Start, End: i.End ?? null, Action: i.Action ?? "",
  Responsibles: (i.Responsibles ?? []).map(p => ({ Name: p.Name })), Details: (i.Details ?? []).map(d => ({ User: d.User })),
})) } })
const multipla = h => { const ab = (h?.CompleteHistory?.Instances ?? []).filter(i => !i.End); return ab.length > 1 || ab.some(i => /M[uú]ltipla/i.test(i.Activity ?? "")) }

/**
 * O histórico guardado ainda vale? Mesma instância atual e mesmo responsável na listagem (resp
 * undefined = quem chama não sabe: só a instância conta), fora da etapa "Múltipla" e lido há
 * menos de 30 dias (uma releitura por mês, por segurança). Exportado para teste.
 */
export function cacheServe(c, inst, resp, agora = Date.now()) {
  if (!c || inst == null || c.inst !== inst || multipla(c.h)) return false
  // guardado antes de 08/12/2026 não tem a revisão de cada etapa (lerHistorico precisa dela): relê uma vez
  if ((c.h?.CompleteHistory?.Instances ?? []).some(i => !("Revision" in i))) return false
  if (resp !== undefined && c.resp !== undefined && c.resp !== resp) return false
  return agora - (c.t ?? 0) < 30 * 86400000
}

/** O guardado e o lido agora dizem o mesmo (etapas abertas, desde, com quem e criador)? Exportado para teste. */
export function mesmoHistorico(guardado, real) {
  const r = h => { const x = lerHistorico(h); return JSON.stringify([x.abertas, x.criador]) }
  return r(guardado) === r(real)
}

const memoHistorico = new Map()
// conferência (06/11/2026): em toda rodada, até AMOSTRA históricos que viriam do cache são relidos no
// GreenDocs e comparados; se algum não bater, a coleta relê tudo e avisa (coletarProjetos)
const AMOSTRA = Number(process.env.GD_AMOSTRA ?? 10)
export const leituras = { cache: 0, servidor: 0, conferidos: 0, divergentes: [] }
// verificação completa de um projeto: relê todo histórico no GreenDocs (a leitura nova ainda entra no cache)
let semCache = false
export const ignorarCache = (v = true) => { semCache = v }
const lerDoServidor = (docId, inst, resp) => api("GET", "ItemHistory/History", { documentID: docId }).then(h => {
  if (inst != null) lerCacheHist()[docId] = { inst, resp, t: Date.now(), h: enxugar(h) }
  return h
})
export function historicoBruto(docId, inst, resp) {
  if (!memoHistorico.has(docId)) {
    const c = !semCache ? lerCacheHist()[docId] : null
    if (cacheServe(c, inst, resp)) {
      leituras.cache++
      if (leituras.conferidos < AMOSTRA && Math.random() < 0.2) {
        // sorteado para conferência: vale o lido agora; o guardado só serve para comparar
        leituras.conferidos++
        memoHistorico.set(docId, lerDoServidor(docId, inst, resp).then(h => {
          if (!mesmoHistorico(c.h, h)) leituras.divergentes.push(docId)
          return h
        }).catch(() => c.h))
      } else memoHistorico.set(docId, Promise.resolve(c.h))
    } else {
      leituras.servidor++
      memoHistorico.set(docId, lerDoServidor(docId, inst, resp).catch(e => { memoHistorico.delete(docId); throw e }))
    }
  }
  return memoHistorico.get(docId)
}
/** Grava o cache em disco (no fim da rodada; sem instância conhecida nada entra). Devolve quantos documentos tem. */
export function salvarCacheHistorico() {
  const c = lerCacheHist()
  const limite = Date.now() - 30 * 86400000
  for (const [k, v] of Object.entries(c)) if (!v?.t || v.t < limite) delete c[k]
  try { fs.mkdirSync(path.dirname(ARQ_CACHE_HIST), { recursive: true }); fs.writeFileSync(ARQ_CACHE_HIST, JSON.stringify(c)) } catch { /* fica sem cache */ }
  if (criadores) try { fs.writeFileSync(ARQ_CRIADORES, JSON.stringify(criadores)) } catch { /* lê de novo na próxima */ }
  return Object.keys(c).length
}
/** Esquece as leituras da rodada anterior (processo que fica aberto, como o app Status Engenharia). */
export const novaRodada = () => memoHistorico.clear()
// requisições em voo ao mesmo tempo: o servidor atende uma por vez, então mais do que isto só enfileira lá (e dá 429)
export const PARALELO = Number(process.env.GD_PARALELO ?? 6)
// documentos concluídos: leituras novas de histórico por rodada (organograma, 29/11/2026; a 0,6/s são uns 4 min)
export const CONCLUIDOS_POR_RODADA = Number(process.env.GD_CONCLUIDOS_POR_RODADA ?? 150)

/**
 * Lista paginada: a 1ª página diz o total e o tamanho da página; as demais vêm em
 * paralelo (antes eram uma por vez, e a visão 14 com 7.800 itens levava 10 min).
 * pagina(n) -> { itens, total }.
 */
export async function todasAsPaginas(pagina, max = 100000) {
  const p1 = await pagina(1)
  const out = [...p1.itens]
  const porPagina = p1.itens.length
  if (!porPagina || out.length >= Math.min(p1.total ?? 0, max)) return out
  const n = Math.ceil(Math.min(p1.total, max) / porPagina)
  const resto = await emParalelo(Array.from({ length: n - 1 }, (_, i) => i + 2), 8, k => pagina(k))
  // página que falhou mesmo com as novas tentativas: erro (lista pela metade não pode passar como completa)
  for (const r of resto) { if (!r?.itens) throw new Error("uma página da listagem do GreenDocs não veio"); out.push(...r.itens) }
  return out
}
const limpar = s => String(s ?? "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim()
const FC = { BuiltInFilterFields: [], MetadataFilterFields: [] }

async function folhas(grupo, pais = [], nivel = 0, viewId = VISAO) {
  const nos = await api("POST", "view/ListGroupings", { viewId, groupingId: grupo, level: nivel, projectId: PROJETO_GD },
    { groupingFilters: pais.length ? pais : null, filterConfig: FC }) ?? []
  const out = []
  for (const n of nos) {
    const cadeia = [...pais, n]
    if (n.IsLastLevel || nivel >= 3) out.push(cadeia); else out.push(...await folhas(grupo, cadeia, nivel + 1, viewId))
  }
  return out
}
async function itensDoGrupo(visao, grupo, filtros, viewId = VISAO) {
  return todasAsPaginas(async page => {
    const r = await api("POST", "view/ListItems", { viewId, page, countTotal: true, groupingId: grupo },
      { orderBy: { ColumnId: visao.ViewColumns[0].ViewColumnId, Orientation: 1 }, groupingFilters: filtros, filterConfig: FC })
    return { itens: r?.ListedItems ?? [], total: r?.TotalItens ?? 0 }
  })
}
async function emParalelo(lista, n, fn) {
  const out = new Array(lista.length)
  let i = 0
  await Promise.all(Array.from({ length: n }, async () => {
    while (i < lista.length) { const k = i++; try { out[k] = await fn(lista[k]) } catch { out[k] = null } }
  }))
  return out
}

const FECHADO = /Liberado|Migrado|Aprovado|Cancelad|Informa/i
/**
 * Fechado na listagem (bloco C e termos): a etapa final da regra compartilhada (src/regras/documentos.ts) mais o que
 * a coleta já tratava como fechado. Antes Obsoleto, Finalizado e Concluído passavam como em andamento (08/12/2026).
 * Exportado para teste.
 */
export const fechadoNaListagem = etapa => etapaEncerrada(etapa) || FECHADO.test(etapa ?? "")

// termos do ciclo do projeto (ids de tipo de item no GreenDocs, os mesmos do MCP)
export const TIPOS_TERMO = { TAP: 113, TRP: 115, TRD: 116, TEP: 114 }
const TIPOS_TERMO_TODOS = { ...TIPOS_TERMO, SM: 117 }
const VISAO_PENDENCIAS = 12 // "Minhas Pendências"
// o usuário: CENTRAL_MEU_NOME (expressão, como sempre) ou o primeiro nome de pessoas.eu, sem acento e literal
const meuNome = () => new RegExp(process.env.CENTRAL_MEU_NOME ?? escaparRegex(semAcento(primeiroNome(obterConfig().pessoas.eu)).toLowerCase()), "i")

/**
 * Histórico do item (pelo cache só se a listagem diz que nada mudou; na etapa "Múltipla"
 * sempre na hora: a instância não muda quando um dos revisores conclui).
 * Abertas = etapas sem fim; criador = quem fez a etapa "Criação ..." (termos).
 */
export function lerHistorico(h) {
  const inst = h?.CompleteHistory?.Instances ?? []
  const nomes = i => (i.Responsibles ?? []).map(p => p.Name).filter(Boolean).join(", ")
  // notificação e etapa final não são pendência de ninguém. Etapa final pela regra compartilhada (08/12/2026:
  // "[DE] Liberado" ou "[DOC] Aprovado" aberto virava a etapa atual e o documento voltava "atual" para sempre)
  const real = i => !/^Start$|Notifica|Finaliz|Conclu/i.test(i.Activity ?? "") && !etapaEncerrada(i.Activity) && !/Notificador/i.test(nomes(i))
  // revisão atual = a da etapa que começou por último. Etapa que ficou aberta numa revisão velha (reprovada e
  // refeita) não é pendência de ninguém (08/12/2026: TEP finalizado aparecia parado com a especialista, que já
  // tinha aprovado a revisão nova). Sem revisão no histórico, vale como antes.
  // Só etapas de trabalho escolhem a revisão (aberta ou fechada): notificação ou etapa final de outra revisão que
  // começou depois escondia a etapa aberta de verdade (revisão 08/12/2026). Sem nenhuma, valem todas.
  const temRev = i => i.Revision != null && i.Revision !== "" && i.Start
  const deTrabalho = inst.filter(i => temRev(i) && real(i))
  const comRev = deTrabalho.length ? deTrabalho : inst.filter(temRev)
  const revAtual = comRev.length ? String(comRev.reduce((a, b) => (String(b.Start) > String(a.Start) ? b : a)).Revision) : null
  const daRevAtual = i => revAtual == null || i.Revision == null || i.Revision === "" || String(i.Revision) === revAtual
  const abertas = inst.filter(i => !i.End && real(i) && daRevAtual(i)).map(i => ({ etapa: i.Activity, desde: i.Start, resp: nomes(i) }))
  const etapaCriacao = inst.find(i => /^Cria[cç][aã]o/i.test(i.Activity ?? ""))
  const criacao = etapaCriacao ?? inst.filter(i => i.Activity !== "Start").at(-1)
  // criadorCerto: veio da etapa "Criação" (só esse pode ser guardado para sempre)
  return { abertas, criador: criacao ? nomes(criacao) : "", criadorCerto: !!(etapaCriacao && nomes(etapaCriacao)) }
}
/**
 * Quem já mexeu no documento (29/11/2026, para o organograma do projeto): responsáveis e quem agiu em todas as
 * instâncias, abertas e fechadas, com a empresa pela etapa (a da 1ª vez que aparece). Sem Start e notificação.
 */
export function participantesDoHistorico(h, fornecedor) {
  const m = new Map()
  for (const i of h?.CompleteHistory?.Instances ?? []) {
    if (/^Start$|Notifica/i.test(i.Activity ?? "")) continue
    const nomes = [...(i.Responsibles ?? []).map(p => p.Name), ...(i.Details ?? []).map(d => d.User)]
    for (const n of nomes.map(limpar).filter(Boolean)) {
      if (/Notificador|^Sistema$/i.test(n) || m.has(n)) continue
      m.set(n, { nome: n, empresa: empresaDaEtapa(i.Activity, fornecedor) })
    }
  }
  return [...m.values()]
}

// item da listagem (ID_Documento + ID_BPMInstanciaAtual + Responsavel) -> etapas abertas e criador
const historico = it => historicoBruto(it.ID_Documento, it.ID_BPMInstanciaAtual ?? undefined, limpar(it.Responsavel)).then(lerHistorico)

/** Termo de outra pessoa (criador já conhecido) não entra no bloco B: não precisa ler o histórico. Exportado para teste. */
export const termoDeOutro = (criador, eu = meuNome()) => typeof criador === "string" && criador !== "" && !eu.test(criador)

async function buscarTodos(params) {
  return todasAsPaginas(async page => {
    const r = await api("POST", "view/ListSearchItems", { ...params, projectId: PROJETO_GD, page }, { orderBy: {} })
    return { itens: r?.ListedItems ?? [], total: r?.TotalItens ?? 0 }
  })
}

/** Bloco A: tudo o que está na visão "Minhas Pendências". */
async function comigo() {
  const visao = await api("GET", "view/GetView", { viewId: VISAO_PENDENCIAS, savedListId: 0, projectId: PROJETO_GD })
  const g = (visao.Groupings.find(x => x.Standard) ?? visao.Groupings[0])?.ViewGroupingId ?? 0
  const lista = []
  for (const cadeia of await folhas(g, [], 0, VISAO_PENDENCIAS)) lista.push(...await itensDoGrupo(visao, g, cadeia, VISAO_PENDENCIAS))
  const unicos = [...new Map(lista.map(i => [i.ID_Documento, i])).values()]
  const hs = await emParalelo(unicos, PARALELO, i => historico(i))
  const EU = meuNome(), empresa = obterConfig().empresa.sigla
  return unicos.map((it, k) => {
    const minha = hs[k]?.abertas.find(a => EU.test(a.resp)) ?? hs[k]?.abertas[0]
    return {
      projeto: limpar(it.Projeto) || "Multi Projetos", item: limpar(it.Nome), rev: it.NumeroRevisao, titulo: limpar(it.Descricao),
      tipo: limpar(it.TipoItem), etapa: limpar(minha?.etapa ?? it.NomeAtividade), comQuem: limpar(minha?.resp ?? it.Responsavel),
      desde: minha?.desde ? String(minha.desde).slice(0, 10) : undefined, docId: it.ID_Documento, bloco: "A", empresa,
    }
  })
}

/**
 * Bloco B: termos (TAP, TEP, TRP, TRD, SM) em andamento criados pelo usuário.
 * O histórico de um termo parado cresce uma etapa de notificação por dia (há termos com
 * mais de 150) e, na fila do GreenDocs junto com o bloco C, estoura o tempo. Quem falhou
 * tenta de novo no fim, um por vez; se ainda falhar, fica o da coleta anterior com alerta
 * (antes o termo sumia da lista sem aviso).
 */
async function termosQueCriei(anteriores = [], alertas = []) {
  const out = []
  const EU = meuNome(), empresa = obterConfig().empresa.sigla
  // os 5 tipos de termo em paralelo
  await Promise.all(Object.entries(TIPOS_TERMO_TODOS).map(async ([tipo, itemTypeId]) => {
    const porDoc = new Map()
    for (const l of await buscarTodos({ searchValue: `U-${obterConfig().empresa.codigoDocumento}`, itemTypeId })) porDoc.set(l.ID_Documento, [...(porDoc.get(l.ID_Documento) ?? []), l])
    const conhecidos = lerCriadores()
    const abertos = [...porDoc.values()].filter(linhas => !situacaoTermo(linhas).concluido && !termoDeOutro(conhecidos[linhas[0].ID_Documento]))
    // uma linha por etapa aberta: a chave do cache junta as instâncias e os responsáveis de todas (ordem fixa)
    const doTermo = linhas => {
      const junta = f => [...new Set(linhas.map(f).filter(v => v != null && v !== ""))].sort().join("|")
      return historicoBruto(linhas[0].ID_Documento, junta(l => l.ID_BPMInstanciaAtual) || undefined, junta(l => limpar(l.Responsavel))).then(lerHistorico)
        .then(h => { if (h.criadorCerto) conhecidos[linhas[0].ID_Documento] = h.criador; return h })
    }
    const hs = await emParalelo(abertos, PARALELO, doTermo)
    const falhas = abertos.filter((_, k) => !hs[k])
    const segunda = await emParalelo(falhas, 1, doTermo)
    falhas.forEach((linhas, k) => { hs[abertos.indexOf(linhas)] = segunda[k] })
    abertos.forEach((linhas, k) => {
      const h = hs[k]
      if (!h) {
        // mantido o da coleta anterior, com prazo (08/12/2026): mantido há 7 dias sai em vez de seguir pendente
        const antes = doAnteriorMantido(anteriores, i => i.bloco === "B" && i.docId === linhas[0].ID_Documento)
        if (antes.itens.length) { out.push(...antes.itens); alertas.push(`GreenDocs: histórico do ${tipo} ${limpar(linhas[0].Nome)} não veio; mantido o da coleta anterior`) }
        if (antes.aviso) alertas.push(`GreenDocs: histórico do ${tipo} ${limpar(linhas[0].Nome)} não veio; ${antes.aviso}`)
        return
      }
      if (!EU.test(h.criador) || !h.abertas.length) return
      for (const a of h.abertas) {
        out.push({
          projeto: limpar(linhas[0].Projeto) || "Multi Projetos", item: limpar(linhas[0].Nome), rev: linhas[0].NumeroRevisao,
          titulo: limpar(linhas[0].Descricao) || limpar(linhas[0].TipoItem), tipo, etapa: limpar(a.etapa), comQuem: limpar(a.resp) || "?",
          desde: a.desde ? String(a.desde).slice(0, 10) : undefined, docId: linhas[0].ID_Documento, bloco: "B", empresa, criador: h.criador,
        })
      }
    })
  }))
  return juntarPorEtapa(out)
}

/** "504-M.99.9.00005" -> "M.99.9.00005": com a letra a busca não confunde E com M do mesmo número. */
export const pepParaBusca = pep => String(pep ?? "").replace(/^\s*\d+\s*-\s*/, "").replace(/\s+/g, "")

/**
 * Situação de um termo pelas etapas abertas que a busca devolve (uma linha por instância).
 * Linha de etapa final ("TAP Finalizado", "[DOC] Migrado para Meridian", Cancelado) não é etapa real: antes o termo
 * ficava em andamento com o responsável dela (08/12/2026). Cancelado/Obsoleto não é aprovado, mas não fica com ninguém.
 */
export function situacaoTermo(linhas) {
  const etapas = linhas.map(l => limpar(l.NomeAtividade)).filter(Boolean)
  const final = e => etapaEncerrada(e) || /Finaliz|Conclu/i.test(e ?? "")
  const reais = linhas.filter(l => !/Notifica/i.test(l.NomeAtividade ?? "") && !/Notificador/i.test(l.Responsavel ?? "") && !final(limpar(l.NomeAtividade)))
  if (!reais.length) {
    const fim = etapas.find(e => !/Notifica/i.test(e))
    if (!fim) return { concluido: true, etapa: etapas[0] ?? "concluído", comQuem: "" }
    if (final(fim) || /Aprovado/i.test(fim)) return { concluido: termoAprovado({ etapa: fim }), etapa: fim, comQuem: "" }
    return { concluido: false, etapa: fim, comQuem: "" }
  }
  const comQuem = [...new Set(reais.flatMap(l => String(l.Responsavel ?? "").split(/,\s*/)).filter(Boolean))].join(", ")
  return { concluido: false, etapa: limpar(reais[0]?.NomeAtividade ?? etapas[0]), comQuem }
}

/** Texto de um campo do GreenDocs (Document/Fields): os nomes/valores que ele traz, juntos. */
function textoDoCampo(v) {
  if (!v || typeof v !== "object") return typeof v === "string" ? limpar(v) : ""
  const out = []
  for (const [k, x] of Object.entries(v)) {
    if (x == null || x === "" || x === false || /^ID_|^Id/.test(k)) continue
    if (typeof x === "string") out.push(limpar(x))
    else if (Array.isArray(x)) out.push(x.map(o => (typeof o === "object" ? (o?.Value ?? o?.Texto ?? o?.Text ?? o?.Nome ?? o?.Name ?? "") : o)).filter(Boolean).join(", "))
    else if (typeof x === "object") out.push(x.Texto ?? x.Text ?? x.Nome ?? x.Name ?? "")
  }
  return out.filter(Boolean).join(" ").trim()
}

/**
 * Quem vem depois no fluxo do termo: nas aprovações de especialistas, os gerentes já escolhidos no documento
 * (campo "Notificação Gerentes"); nas de gerentes, o termo finaliza. Outras etapas: não se sabe (undefined).
 * Exportado para teste.
 */
export function proximoDoFluxo(etapa, campos = []) {
  if (/Gerente/i.test(etapa ?? "")) return { proximoFim: true }
  if (/Especialista/i.test(etapa ?? "")) {
    const c = campos.find(f => /^Notifica[cç][aã]o Gerentes$/i.test(f?.Metadado?.Nome ?? ""))
    const nomes = c ? textoDoCampo(c.Valor) : ""
    return nomes ? { proximo: nomes, proximaEtapa: "aprovação dos gerentes" } : {}
  }
  return {}
}

/**
 * Termo em andamento: etapa, com quem e desde quando vêm do histórico (só a revisão atual conta, lerHistorico),
 * não da linha da listagem, que pode ser de uma instância velha (08/12/2026: o termo aparecia com quem já tinha
 * aprovado). Histórico lido sem etapa aberta: a etapa fica, sem ninguém. Sem histórico (null): como a listagem disse.
 * Exportado para teste.
 */
export function termoPeloHistorico(t, lido) {
  if (!lido) return t
  const abertas = lido.abertas ?? []
  if (!abertas.length) { t.comQuem = ""; return t }
  t.etapa = limpar(abertas[0].etapa) || t.etapa
  t.comQuem = [...new Set(abertas.flatMap(a => String(a.resp ?? "").split(/,\s*/)).map(limpar).filter(Boolean))].join(", ")
  if (abertas[0].desde) t.desde = String(abertas[0].desde).slice(0, 10)
  return t
}

/** Completa um termo em andamento: desde quando está na etapa atual, com quem e quem vem depois. */
async function completarTermo(t, linhas) {
  try {
    termoPeloHistorico(t, await historico(linhas.find(l => !/Notifica/i.test(l.NomeAtividade ?? "")) ?? linhas[0]))
  } catch { /* sem a data, o termo entra do mesmo jeito */ }
  try {
    const det = await api("GET", "document/GetDocumentDetails", { documentId: t.docId })
    const campos = await api("GET", "Document/Fields", { idInstancia: det.ID_Instancia, revisionId: det.ID_Revisao })
    Object.assign(t, proximoDoFluxo(t.etapa, Array.isArray(campos) ? campos : []))
  } catch { /* sem o próximo */ }
}

/**
 * Itens da coleta anterior mantidos quando a leitura falha (08/12/2026): cada um com mantidoDesde; os mantidos
 * há DIAS_MANTIDO dias ou mais saem e o aviso diz quantos. Exportado para teste.
 */
export function doAnteriorMantido(anteriores, filtro, hoje = hojeLocal()) {
  const { ficam, vencidos } = prazoDosMantidos((anteriores ?? []).filter(filtro), hoje)
  return { itens: ficam, aviso: vencidos.length ? `${vencidos.length} item(ns) mantido(s) há ${DIAS_MANTIDO} dias ou mais saíram da lista` : "" }
}

/**
 * Termo ligado à mão que a coleta não leu (erro ou não achado): fica o da coleta anterior com mantidoDesde; mantido
 * há DIAS_MANTIDO dias, sai (vencido). Antes a tela mostrava para sempre a etapa e a pessoa guardadas na hora de
 * ligar (08/12/2026). Exportado para teste.
 */
export function ligadoNaoLido(l, pep, anterioresTermos, hoje = hojeLocal()) {
  const antes = (anterioresTermos ?? []).find(t => t.docId === l.docId)
  if (!antes) return { termo: null, vencido: false }
  const { ficam } = prazoDosMantidos([antes], hoje)
  return ficam.length ? { termo: { ...ficam[0], pep, tipo: l.tipo }, vencido: false } : { termo: null, vencido: true }
}

/**
 * Termos do projeto: pelo PEP pai e pelos filhos que não estão debaixo dele (cada um é uma busca), mais os ligados à mão.
 * anteriores: termos da coleta anterior (o ligado que não foi lido fica o de lá, com prazo).
 */
async function termosDoProjeto(p, { anteriores = [], alertas = [], uma = (chave, fn) => fn() } = {}) {
  const out = []
  // uma: memória da rodada (umaVezPorChave): projetos com o mesmo PEP ou o mesmo termo ligado não repetem a busca
  for (const pep of pepsRaiz(p)) out.push(...await uma(`pep ${pep}`, () => termosDoPep(pep)))
  const pepDoProjeto = pepsRaiz(p)[0] ?? p.pep ?? ""
  for (const l of p.termosLigados ?? []) {
    if (out.some(t => t.docId === l.docId)) continue
    let achado
    try { achado = (await uma(`numero ${l.item}`, () => documentosPorNumero(l.item))).find(d => d.docId === l.docId) } catch { /* não lido: fica o da coleta anterior */ }
    if (achado) { out.push({ ...achado, pep: pepDoProjeto, tipo: l.tipo }); continue }
    const r = ligadoNaoLido(l, pepDoProjeto, anteriores)
    if (r.termo) { out.push(r.termo); alertas.push(`GreenDocs: ${l.tipo} ${l.item} ligado ao projeto não foi lido; mantido o da coleta anterior`) }
    if (r.vencido) alertas.push(`GreenDocs: ${l.tipo} ${l.item} ligado ao projeto sem leitura há ${DIAS_MANTIDO} dias ou mais; saiu da lista`)
  }
  return out
}

/** Documentos do GreenDocs com este número (qualquer tipo de item), com a situação e desde quando está na etapa. Exportado para o servidor. */
export async function documentosPorNumero(texto) {
  const r = await api("POST", "view/ListSearchItems", { searchValue: String(texto).trim(), projectId: PROJETO_GD, page: 1 }, { orderBy: {} })
  const porDoc = new Map()
  for (const l of r?.ListedItems ?? []) porDoc.set(l.ID_Documento, [...(porDoc.get(l.ID_Documento) ?? []), l])
  const out = []
  for (const [docId, linhas] of [...porDoc].slice(0, 10)) {
    const d = { docId, item: limpar(linhas[0].Nome).replace(/.pdf$/i, ""), rev: linhas[0].NumeroRevisao, ...situacaoTermo(linhas) }
    if (!d.concluido && !fechadoNaListagem(d.etapa)) await completarTermo(d, linhas)
    out.push(d)
  }
  return out
}

/**
 * Campos preenchidos de um formulário do GreenDocs (SM, 29/11/2026: o controle de mudanças é o formulário
 * de Solicitação de Mudança que já existe). Valor: texto, itens de lista, data ou número; HTML vira texto;
 * vazios e campos de notificação ficam de fora. Exportado para teste.
 */
export function camposDoFormulario(fields) {
  const out = {}
  for (const x of fields ?? []) {
    const nome = x?.Metadado?.Nome
    if (!nome || /Notifica|Usuarios/i.test(nome)) continue
    const v = x.Valor ?? {}
    const bruto = v.String ?? (Array.isArray(v.ValoresListas) && v.ValoresListas.length ? v.ValoresListas.map(i => i.Value).join(", ") : undefined) ?? v.Data ?? (v.Float ?? v.Inteiro ?? v.Decimal)
    const texto = limpar(String(bruto ?? ""))
    if (texto) out[nome] = texto
  }
  return out
}

/**
 * A SM precisa ser relida? Sem campos ainda, revisão/etapa diferentes da coleta anterior, ou campos mantidos de uma
 * leitura que falhou (08/12/2026: com rev/etapa já iguais, os campos velhos ficavam para sempre). Exportado para teste.
 */
export const precisaRelerSm = (velho, novo) => !velho?.campos || !!velho.camposMantidosDesde || velho.rev !== novo.rev || velho.etapa !== novo.etapa

/** Lê os campos de uma SM: a instância da etapa de preenchimento (histórico) e os campos dela. */
export async function lerCamposSm(docId) {
  const det = await api("GET", "document/GetDocumentDetails", { documentId: docId })
  const h = await api("GET", "ItemHistory/History", { documentID: docId })
  const p = (h?.CompleteHistory?.Instances ?? []).find(i => /Preenchimento/i.test(i.Activity ?? ""))
  const fields = await api("GET", "Document/Fields", { idInstancia: p?.ID_BPMInstancia ?? det?.ID_Instancia, revisionId: p?.ID_Revision ?? det?.ID_Revisao })
  return camposDoFormulario(fields)
}

/**
 * Campos das SMs (só as que mudaram desde a coleta anterior); falha mantém os campos anteriores e avisa. Mantidos
 * levam camposMantidosDesde; há DIAS_MANTIDO dias ou mais, saem (08/12/2026).
 */
async function completarSms(termos, anteriores, alertas, hoje = hojeLocal()) {
  const antes = new Map((anteriores ?? []).filter(t => t.tipo === "SM").map(t => [t.docId, t]))
  const sms = termos.filter(t => t.tipo === "SM" && t.docId != null)
  await emParalelo(sms, PARALELO, async t => {
    const velho = antes.get(t.docId)
    if (!precisaRelerSm(velho, t)) { t.campos = velho.campos; t.camposLidosEm = velho.camposLidosEm; return }
    try {
      t.campos = await lerCamposSm(t.docId)
      t.camposLidosEm = new Date().toISOString()
    } catch (e) {
      if (velho?.campos) {
        const { ficam } = prazoDosMantidos([{ mantidoDesde: velho.camposMantidosDesde }], hoje)
        if (ficam.length) { t.campos = velho.campos; t.camposLidosEm = velho.camposLidosEm; t.camposMantidosDesde = ficam[0].mantidoDesde }
        else alertas.push(`GreenDocs SM ${t.item}: campos sem leitura há ${DIAS_MANTIDO} dias ou mais saíram`)
      }
      alertas.push(`GreenDocs SM ${t.item} sem os campos (${e.message})`)
    }
  })
}

async function termosDoPep(pep) {
  const chave = pepParaBusca(pep)
  if (chave.length < 8) return []
  const out = []
  // os 4 do ciclo e as solicitações de mudança (SM, podem ser várias). Uma busca por vez de propósito: com as 5 ao
  // mesmo tempo (limite 3) a rodada não encurtou, medido em 14/12/2026; a fila do GreenDocs já está cheia com o bloco C
  for (const [tipo, itemTypeId] of Object.entries(TIPOS_TERMO_TODOS)) {
    const r = await api("POST", "view/ListSearchItems", { searchValue: chave, projectId: PROJETO_GD, page: 1, itemTypeId }, { orderBy: {} })
    const porDoc = new Map()
    for (const l of r?.ListedItems ?? []) porDoc.set(l.ID_Documento, [...(porDoc.get(l.ID_Documento) ?? []), l])
    for (const [docId, linhas] of porDoc) {
      const t = { pep, tipo, item: limpar(linhas[0].Nome), rev: linhas[0].NumeroRevisao, docId, ...situacaoTermo(linhas) }
      // em andamento: desde quando, com quem e quem vem depois
      if (!t.concluido && !fechadoNaListagem(t.etapa)) await completarTermo(t, linhas)
      out.push(t)
    }
  }
  return out
}

/** Bloco C: documentos em andamento dos projetos da Central (achados pelo PEP), com toda a equipe. */
async function documentosDosProjetos(projetos) {
  const visao = await api("GET", "view/GetView", { viewId: VISAO, savedListId: 0, projectId: PROJETO_GD })
  const grupo = visao.Groupings.find(g => /^Projeto$/i.test(g.Name))?.ViewGroupingId
  if (!grupo) throw new Error("GreenDocs: visão sem agrupamento Projeto")
  const col = re => visao.ViewColumns.find(c => re.test(c.DisplayName ?? ""))?.Key
  const kTit = col(/^T[ií]tulo$/i), kDisc = col(/^Disciplina/i), kForn = col(/Fornecedor Prim/i)

  const m = medicao()
  const todas = await m.etapa("C_folhas", () => folhas(grupo))
  const meus = new Set(casarProjetos(todas.map(c => limpar(c.at(-1).Text)), projetos))
  const alvo = todas.filter(c => meus.has(limpar(c.at(-1).Text)))

  const itens = []
  const participantesConcluidos = {}
  // concluídos (29/11/2026, organograma): o histórico deles é lido aos poucos, até CONCLUIDOS_POR_RODADA leituras
  // novas no servidor por rodada; os já lidos vêm do cache (instância de documento concluído não muda)
  let verba = CONCLUIDOS_POR_RODADA
  // projetos em paralelo; dentro de cada um, as leituras de histórico também
  await Promise.all(alvo.map(async (cadeia, k) => {
    // medição: tempo de cada projeto (pela ordem, sem o nome) e das partes, somadas entre os projetos
    const fimProjeto = m.inicio(`C_projeto_${k + 1}`)
    const nomeGd = limpar(cadeia.at(-1).Text)
    const todosDoGd = await m.etapa("C_listar_itens", () => itensDoGrupo(visao, grupo, cadeia))
    m.contar("C_itens_listados", todosDoGd.length)
    const pend = todosDoGd.filter(it => !fechadoNaListagem(it.NomeAtividade))
    // etapa aberta, desde quando e com quem: histórico do item, lido na hora; dele também sai quem já mexeu
    const brutos = await m.etapa("C_historicos_pendentes", () => emParalelo(pend, PARALELO, it => historicoBruto(it.ID_Documento, it.ID_BPMInstanciaAtual ?? undefined, limpar(it.Responsavel)).catch(() => null)))
    pend.forEach((it, i) => {
      const fornecedor = limpar(it[kForn])
      const lido = brutos[i] ? lerHistorico(brutos[i]) : null
      const participantes = participantesDoHistorico(brutos[i], fornecedor)
      const etapas = lido?.abertas?.length ? lido.abertas : [{ etapa: it.NomeAtividade, desde: undefined, resp: it.Responsavel }]
      for (const s of etapas) {
        itens.push({
          projeto: nomeGd, agrupamento: nomeGd, item: it.Nome, rev: it.NumeroRevisao, titulo: limpar(it[kTit]),
          disciplina: limpar(it[kDisc]), fornecedor, etapa: limpar(s.etapa), comQuem: limpar(s.resp) || "?",
          empresa: empresaDaEtapa(s.etapa, fornecedor), desde: s.desde ? String(s.desde).slice(0, 10) : undefined,
          docId: it.ID_Documento, bloco: "C", ...(participantes.length ? { participantes } : {}),
        })
      }
    })
    const fech = todosDoGd.filter(it => fechadoNaListagem(it.NomeAtividade))
    const cache = lerCacheHist()
    const lerEste = fech.filter(it => {
      if (cacheServe(cache[it.ID_Documento], it.ID_BPMInstanciaAtual ?? undefined, undefined)) return true
      if (verba <= 0) return false
      verba--
      return true
    })
    const hs = await m.etapa("C_historicos_concluidos", () => emParalelo(lerEste, PARALELO, it => historicoBruto(it.ID_Documento, it.ID_BPMInstanciaAtual ?? undefined, undefined).catch(() => null)))
    const vistos = new Map()
    lerEste.forEach((it, i) => { for (const p of participantesDoHistorico(hs[i], limpar(it[kForn]))) if (!vistos.has(p.nome)) vistos.set(p.nome, p) })
    if (vistos.size) participantesConcluidos[nomeGd] = [...vistos.values()]
    fimProjeto()
  }))
  // catálogo dos projetos do GreenDocs (nome e itens), para a Central sugerir os que não têm o PEP no nome
  const catalogoGd = todas.map(c => ({ nome: limpar(c.at(-1).Text), itens: Number(c.at(-1).Total) || 0 })).filter(x => x.nome)
  return { itens: juntarPorEtapa(itens), projetosGd: [...meus], catalogoGd, participantesConcluidos }
}

/**
 * Itens na versão final (Liberado ou Migrado para Meridian) dos projetos do GreenDocs de um projeto da
 * Central (achados pelo PEP no nome, como o bloco C): desenhos [DE] e documentos [DOC], com a disciplina.
 * Uma linha por documento, na revisão atual. Precisa do login() antes.
 */
/** Etapa final do documento: liberado ou já migrado para o Meridian. Exportado para teste. */
export const etapaFinal = etapa => /Liberado|Migrado para Meridian/i.test(etapa ?? "")
/** Fora sempre (nem a última revisão serve): cancelado, obsoleto, excluído. */
const ETAPA_FORA = /Cancelad|Obsolet|Exclu[ií]d/i

/**
 * Desenhos e documentos dos projetos do GreenDocs ligados ao projeto. Padrão: só os finais (liberados ou no
 * Meridian), como a conferência da pasta cobra. todasEtapas (botão "Trazer do GreenDocs", pedido do usuário em
 * 02/12/2026): a revisão atual de cada um, mesmo com o fluxo em andamento.
 */
export async function liberadosDoProjeto(projeto, { todasEtapas = false } = {}) {
  const visao = await api("GET", "view/GetView", { viewId: VISAO, savedListId: 0, projectId: PROJETO_GD })
  const grupo = visao.Groupings.find(g => /^Projeto$/i.test(g.Name))?.ViewGroupingId
  if (!grupo) throw new Error("GreenDocs: visão sem agrupamento Projeto")
  const col = re => visao.ViewColumns.find(c => re.test(c.DisplayName ?? ""))?.Key
  const kTit = col(/^T[ií]tulo$/i), kDisc = col(/^Disciplina/i)
  const todas = await folhas(grupo)
  const meus = new Set(casarProjetos(todas.map(c => limpar(c.at(-1).Text)), [projeto]))
  const out = []
  for (const cadeia of todas.filter(c => meus.has(limpar(c.at(-1).Text)))) {
    for (const it of await itensDoGrupo(visao, grupo, cadeia)) {
      const etapa = limpar(it.NomeAtividade)
      // versão final do item: liberado ou já migrado para o Meridian (os dois juntos, pedido do usuário 26/11/2026)
      const final = etapaFinal(etapa)
      if (todasEtapas ? ETAPA_FORA.test(etapa) : !final) continue
      out.push({
        projetoGd: limpar(cadeia.at(-1).Text), item: limpar(it.Nome), rev: String(it.NumeroRevisao ?? ""), titulo: limpar(it[kTit]),
        disciplina: limpar(it[kDisc]), etapa, final, tipo: /^\[DOC\]/i.test(etapa) ? "DOC" : "DE", docId: it.ID_Documento, revisionId: it.ID_RevisaoAtual ?? undefined,
      })
    }
  }
  return out
}

/**
 * Verificação de um projeto: na coleta anterior, troca os documentos (bloco C) dos projetos do GreenDocs
 * achados agora e os termos dos PEPs dele; o resto (A, B, outros projetos) fica. Exportado para teste.
 */
export function juntarDoProjeto(anterior, { itens, termos, projetosGd, peps }) {
  const gd = new Set(projetosGd), ps = peps.map(normPep)
  return {
    itens: [...(anterior?.itens ?? []).filter(i => !(i.bloco === "C" && gd.has(i.projeto))), ...itens],
    termos: [...(anterior?.termos ?? []).filter(t => !ps.includes(normPep(t.pep))), ...termos],
  }
}

/**
 * Conferência de um documento que sumiu do bloco C (29/11/2026): pelo histórico, lido na hora.
 * Com etapa aberta volta atualizado (etapa, com quem, desde); sem etapa aberta fechou e sai;
 * 404 sai; outro erro sobe (o documento fica como estava). lerHist(docId) -> histórico bruto. Exportado para teste.
 */
export function conferidorDeDocSumido(lerHist, lerDoc = null) {
  return async velho => {
    let h
    try { h = await lerHist(velho.docId) } catch (e) {
      if (/\b404\b/.test(e.message)) return { estado: "inexistente" }
      throw e
    }
    // histórico vazio ou sem instâncias não prova que fechou: o documento fica (revisão 29/11/2026)
    if (!h?.CompleteHistory?.Instances?.length) throw new Error(`histórico do documento ${velho.docId} veio vazio`)
    const aberta = lerHistorico(h).abertas[0]
    // sem etapa aberta = terminou (liberado, aprovado, migrado): prova positiva, sai sem contar na trava (10/12/2026)
    if (!aberta) return { estado: "fechado" }
    // documento apagado no GreenDocs guarda o fluxo aberto no histórico (11/12/2026: 62 documentos de um projeto
    // ficavam "em Emissão" na Central). Só a resposta "não encontrado" tira; outro erro sobe e o documento fica.
    if (lerDoc) {
      try { await lerDoc(velho.docId) } catch (e) {
        if (/n[ãa]o encontrad/i.test(e.message)) return { estado: "excluido" }
        throw e
      }
    }
    return {
      estado: "atual",
      item: { ...velho, etapa: limpar(aberta.etapa), comQuem: limpar(aberta.resp) || "?", empresa: empresaDaEtapa(aberta.etapa, velho.fornecedor), desde: aberta.desde ? String(aberta.desde).slice(0, 10) : velho.desde },
    }
  }
}

/**
 * Projeto concluído/cancelado não vai à coleta (29/11/2026): da coleta anterior ficam os documentos (bloco C)
 * dos projetos do GreenDocs dele (que nenhum ativo usa) e os termos dos PEPs dele. Exportado para teste.
 */
export function doAnteriorDosFechados(anterior, ativos, fechados) {
  if (!anterior || !fechados.length) return { itens: [], termos: [] }
  const doFechado = nome => casarProjetos([nome], fechados).length > 0 && casarProjetos([nome], ativos).length === 0
  const pepsFechados = fechados.flatMap(pepsRaiz).map(normPep)
  const pepsAtivos = ativos.flatMap(pepsRaiz).map(normPep)
  const deFechado = pep => { const n = normPep(pep); return pepsFechados.some(f => n.startsWith(f)) && !pepsAtivos.some(a => n.startsWith(a)) }
  // ficam de vez: sem a marca de mantido (revisão 08/12/2026: a marca velha fazia sair na primeira falha do bloco C)
  return {
    itens: (anterior.itens ?? []).filter(i => i.bloco === "C" && doFechado(i.projeto ?? "")).map(semMarcaDeMantido),
    termos: (anterior.termos ?? []).filter(t => deFechado(t.pep)),
  }
}

/**
 * Comigo (A), termos que criei (B), documentos dos meus projetos (C) e os termos de
 * cada projeto, tudo em paralelo. Precisa do login() feito antes. Se A ou B falhar,
 * fica o da coleta anterior e vai um alerta.
 */
export async function coletarProjetos({ projetoId } = {}) {
  const projetos = fs.readdirSync(path.join(DADOS, "projetos")).filter(f => f.endsWith(".json"))
    .map(f => JSON.parse(fs.readFileSync(path.join(DADOS, "projetos", f), "utf8"))).filter(p => !p.arquivado)
  // concluído/cancelado fora da rodada (29/11/2026); a verificação de um projeto (clique do usuário) ainda vale para todos
  const { ativos, fechados } = separarProjetos(projetos)
  let ultimo = null
  try { ultimo = JSON.parse(fs.readFileSync(path.join(DADOS, "integracoes", "greendocs", "ultimo.json"), "utf8")) } catch { /* sem coleta */ }
  const anteriores = ultimo?.itens ?? []
  const alertas = []
  if (projetoId) {
    // verificação completa de um projeto: só os documentos e termos dele, com o histórico relido (sem o cache)
    const p = projetos.find(x => x.id === projetoId)
    if (!p) throw new Error(`projeto ${projetoId} não encontrado ou arquivado`)
    if (!ultimo) throw new Error("ainda não há coleta do GreenDocs: rode a coleta completa primeiro")
    ignorarCache(true)
    const [c, termos] = await Promise.all([documentosDosProjetos([p]), termosDoProjeto(p, { anteriores: ultimo.termos, alertas })])
    const r = juntarDoProjeto(ultimo, { ...c, termos, peps: pepsRaiz(p) })
    const resumo = `verificação completa de ${p.nome}: ${c.itens.length} documento(s) em andamento em ${c.projetosGd.length} projeto(s) do GreenDocs (${c.projetosGd.join("; ") || "nenhum achado pelo PEP"}); termos: ${termos.map(t => `${t.tipo} ${t.item}`).join(", ") || "nenhum"}`
    return { ...r, alertas, resumo }
  }
  const parte = async (nome, bloco, fn) => {
    try { return await fn() } catch (e) {
      // mantido com prazo (08/12/2026): há 7 dias sem leitura, sai em vez de seguir pendente com alguém
      const r = doAnteriorMantido(anteriores, i => i.bloco === bloco)
      alertas.push(`GreenDocs ${nome} não verificado (${e.message}); mantido o da coleta anterior${r.aviso ? `; ${r.aviso}` : ""}`)
      return r.itens
    }
  }
  // tempo de cada parte no log (para achar o que demora)
  const t0 = Date.now()
  // e na medição (scripts/medir.mjs): as quatro partes rodam juntas, cada uma conta do começo da rodada até acabar
  const cronometro = (nome, p) => p.then(r => { const ms = Date.now() - t0; console.log(`  ${nome}: ${Math.round(ms / 1000)} s`); medicao().marcar(`bloco_${nome.replace(/\s+/g, "_")}`, ms); return r })
  const rodada = (uma = umaVezPorChave()) => Promise.all([
    cronometro("comigo", parte("comigo", "A", comigo)), cronometro("termos que criei", parte("termos que criei", "B", () => termosQueCriei(anteriores, alertas))),
    cronometro("documentos dos projetos", lerBlocoC(() => documentosDosProjetos(ativos), alertas)),
    cronometro("termos dos projetos", Promise.all(ativos.filter(p => pepsRaiz(p).length).map(p => termosDoProjeto(p, { anteriores: ultimo?.termos, alertas, uma }))).then(t => t.flat())),
  ])
  let [a, b, c, termos] = await rodada()
  console.log(`  conferência do cache: ${leituras.conferidos} relido(s) no GreenDocs, ${leituras.divergentes.length} diferente(s)`)
  if (leituras.divergentes.length) {
    // o guardado não bateu com o GreenDocs: nada do cache vale nesta rodada (o lido agora o substitui).
    // Os avisos da 1ª passada saem: a 2ª passada gera os dela.
    const aviso = `GreenDocs: o histórico guardado de ${leituras.divergentes.length} documento(s) não bateu com o GreenDocs (ID ${leituras.divergentes.join(", ")}); tudo relido nesta coleta`
    console.log(`ALERTA: ${aviso}`)
    alertas.length = 0
    ignorarCache(true); memoHistorico.clear()
    ;[a, b, c, termos] = await rodada()
    ignorarCache(false)
    alertas.unshift(aviso)
  }
  const resumo = `${a.length} comigo, ${b.length} termos que criei em andamento, ${c.itens.length} documentos em andamento em ${c.projetosGd.length} projeto(s) achados pelo PEP (${c.projetosGd.join("; ") || "nenhum"}); termos dos projetos: ${termos.map(t => `${t.tipo} ${t.item}`).join(", ") || "nenhum"}`
  // documento de projeto ativo que estava em andamento e não veio agora: conferido pelo histórico antes de sair (29/11/2026).
  // Bloco C não lido: nada sumiu (os da anterior ficam pelo gravar-snapshot, com a marca)
  const sumidos = c.naoColetado ? [] : listarSumidos(anteriores, c.itens, i => String(i.docId), i => i.bloco === "C" && i.docId != null && casarProjetos([i.projeto ?? ""], ativos).length > 0)
  if (sumidos.length) {
    const fimSumidos = medicao().inicio("conferir_sumidos")
    const r = await conferirSumidos(sumidos, conferidorDeDocSumido(docId => api("GET", "ItemHistory/History", { documentID: docId }), docId => api("GET", "document/GetDocumentDetails", { documentId: docId })), { pararNaTrava: false })
    fimSumidos()
    c.itens.push(...r.atualizados, ...r.mantidos)
    console.log(`  ${resumoSumidos("documentos", r)}`)
    const a = alertaSumidos("GreenDocs documentos", r)
    if (a) { alertas.push(a); console.log(`ALERTA: ${a}`) }
  }
  // campos das SMs (controle de mudanças, 29/11/2026): só as que mudaram
  await medicao().etapa("campos_das_sms", () => completarSms(termos, ultimo?.termos, alertas))
  const dosFechados = doAnteriorDosFechados(ultimo, ativos, fechados)
  if (fechados.length) console.log(`  ${fechados.length} projeto(s) concluído(s)/cancelado(s) fora da coleta: ${dosFechados.itens.length} documento(s) e ${dosFechados.termos.length} termo(s) ficam da coleta anterior`)
  return {
    itens: [...a, ...b, ...c.itens, ...dosFechados.itens], termos: [...termos, ...dosFechados.termos], alertas, resumo, catalogoGd: c.catalogoGd, participantesConcluidos: c.participantesConcluidos,
    ...(c.naoColetado ? { blocoCNaoColetado: true } : {}),
  }
}

/**
 * Bloco C (documentos dos projetos) sem derrubar a coleta (08/12/2026): erro, queda de sessão ou tempo esgotado em
 * qualquer projeto vira C vazio com naoColetado e alerta; comigo e termos seguem. O gravar-snapshot, vendo a marca
 * blocoCNaoColetado, mantém os C da coleta anterior (com prazo de 7 dias). C lido e vazio (todos fecharam) vai sem
 * marca e esvazia de verdade. Não há leitura parcial: um projeto que falha marca o bloco inteiro. Exportado para teste.
 */
export async function lerBlocoC(ler, alertas) {
  try { return await ler() } catch (e) {
    alertas.push(`GreenDocs documentos dos projetos não verificados (${e.message}); mantidos os da coleta anterior`)
    return { itens: [], projetosGd: [], naoColetado: true }
  }
}

/** O que a coleta grava para o gravar-snapshot: usado aqui e no greendocs-coletar.mjs (os dois passavam só itens e termos). */
export function camposDaColeta(r) {
  return {
    itens: r.itens, termos: r.termos,
    ...(r.catalogoGd ? { catalogoGd: r.catalogoGd } : {}),
    ...(r.participantesConcluidos ? { participantesConcluidos: r.participantesConcluidos } : {}),
    // bloco C não lido: o gravar-snapshot mantém os da anterior (08/12/2026)
    ...(r.blocoCNaoColetado ? { blocoCNaoColetado: true } : {}),
  }
}

async function main(saida) {
  await login()
  const r = await coletarProjetos()
  fs.writeFileSync(saida, JSON.stringify({ ...camposDaColeta(r), alertas: r.alertas }, null, 1), "utf8")
  console.log(`GreenDocs: ${r.resumo}${r.alertas.length ? `\nAVISOS: ${r.alertas.join(" | ")}` : ""}`)
}

// pelo nome do script: dentro do app empacotado (um arquivo só) isto não pode disparar
if (process.argv[1] && path.basename(process.argv[1]) === "greendocs-projetos.mjs" && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv[2]).catch(e => { console.error(e.message); process.exit(1) })
}
