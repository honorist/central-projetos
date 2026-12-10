// Armazém em arquivos JSON, um arquivo por registro, pensado para viver dentro
// do OneDrive. Nada de SQLite aqui: banco com WAL dentro do OneDrive já
// saturou o disco uma vez.
//
// dados/<colecao>/<id>.json      registros editáveis
// dados/_lixeira/<colecao>/...   removidos (dá para recuperar à mão)
// dados/integracoes/<fonte>/     snapshots diários (só leitura para o app)
//
// As coleções ficam em memória depois da primeira leitura. Em 24/10/2026 cada stat/open de arquivo
// dentro do OneDrive levava 6 a 17 ms (processo do OneDrive com um núcleo saturado) e GET /api/descartes,
// com 84 arquivos, chegou a 87 s. Mudança no disco é detectada sem stat por arquivo: mtime da pasta
// (muda a cada criar/renomear/apagar, 1 ms), lista de nomes e, para edição no lugar, o fs.watch da raiz
// (também pega o que o outro PC grava pelo OneDrive).

import fs from "node:fs/promises"
import { copiaVencida, deveGuardarCopia } from "./versoes-horario.mjs"
import { watch } from "node:fs"
import path from "node:path"
import crypto from "node:crypto"
import zlib from "node:zlib"
import { logar } from "./log.mjs"

// clientes (quem recebe o report mensal) e reports (o texto de cada projeto em cada mês);
// gestaofel: o app Gestão FEL (/fel/) de cada estudo, um registro por FAST (fel_f<numero>)
// cobrancas: registro de cada e-mail de cobrança montado na Central (29/11/2026); "enviada" é calculado na tela pelos Enviados
// apps: as APPs (Análise de Problemas Potenciais, P-PC-0291) de cada projeto, uma por registro (app_...)
// orientacoes: as páginas públicas de crachá e de visita (ori_cracha, ori_visita) e os padrões do Zeev (ori_zeev);
// visitas: os pedidos de visita do formulário público (07/12/2026)
export const COLECOES = ["projetos", "tarefas", "notas", "pessoas", "visoes", "descartes", "semanas", "fixados", "clientes", "reports", "gestaofel", "apps", "cobrancas", "orientacoes", "visitas"]
export const FONTES = ["sap", "zeev", "greendocs", "alocados", "engv10", "outlook", "rainbow", "demandas", "cronogramas", "arquivos"]

const PREFIXO = { projetos: "p", tarefas: "t", notas: "n", pessoas: "u", visoes: "v", descartes: "d", semanas: "s", fixados: "f", clientes: "c", reports: "r", gestaofel: "fel", apps: "app", cobrancas: "cob", orientacoes: "ori", visitas: "vis" }
const RE_ID = /^[a-z]+_[a-z0-9]+$/
// nome de uma cópia em _versoes (o atualizadoEm com hifens, ou "sem-data"): nunca barra, ponto ou ".."
const RE_VERSAO = /^[A-Za-z0-9-]{1,64}$/
const RE_DATA = /^\d{4}-\d{2}-\d{2}$/

export class ErroConflito extends Error {
  constructor(atual) {
    super("O registro foi alterado em outro lugar (outro PC ou outra aba).")
    this.atual = atual
  }
}

export class ErroValidacao extends Error {}

export function novoId(colecao) {
  const p = PREFIXO[colecao] ?? "x"
  return `${p}_${Date.now().toString(36)}${crypto.randomBytes(3).toString("hex")}`
}

function checarColecao(colecao) {
  if (!COLECOES.includes(colecao)) throw new ErroValidacao(`Coleção desconhecida: ${colecao}`)
}

function checarId(id) {
  if (!RE_ID.test(id)) throw new ErroValidacao(`Id inválido: ${id}`)
}

function checarFonte(fonte) {
  if (!FONTES.includes(fonte)) throw new ErroValidacao(`Fonte desconhecida: ${fonte}`)
}

/** Lê um JSON (ou .json.gz, o formato dos snapshots com mais de 7 dias); null se não existir. */
async function lerJson(arquivo) {
  try {
    const bruto = await fs.readFile(arquivo)
    const texto = (arquivo.endsWith(".gz") ? zlib.gunzipSync(bruto) : bruto).toString("utf8")
    return JSON.parse(texto.replace(/^﻿/, ""))
  } catch (e) {
    if (e.code === "ENOENT") return null
    throw e
  }
}

const espera = ms => new Promise(r => setTimeout(r, ms))
/**
 * Toda leitura que já tem cópia em memória passa por aqui: se o disco (OneDrive ocupado) não responder em
 * 50 ms, vai a cópia e a leitura termina em segundo plano, atualizando a memória para o pedido seguinte.
 * Um stat em disco saudável leva menos de 5 ms; 50 ms mantém a resposta fresca quando o disco está bem.
 * Em 25/10/2026 a tela ficava em "Carregando" esperando o primeiro stat frio de cada rota; com o teto em
 * 0,4 s, 16 pedidos em 3 ondas de 6 conexões ainda somavam mais de 1 s. Cada queda na reserva fica
 * registrada (discoLento): aparece em status() e na tela, e no log no máximo a cada 5 min.
 */
export const LIMITE_DISCO_MS = 50
// 10/12/2026: os testes de versão/cache sobem o teto (com a máquina ocupada na rodada completa o disco passava
// de 50 ms, a resposta vinha da memória e o teste via o valor velho; a publicação parava por isso)
let limiteDisco = LIMITE_DISCO_MS
export function definirLimiteDisco(ms = LIMITE_DISCO_MS) { limiteDisco = ms }
const quedasDisco = [] // instantes (ms) em que o disco não respondeu a tempo
let ultimoAvisoDisco = 0
export function discoLento(agora = Date.now()) {
  while (quedasDisco.length && quedasDisco[0] < agora - 300000) quedasDisco.shift()
  return { lentoUltimos5min: quedasDisco.length, ultimo: quedasDisco.length ? new Date(quedasDisco.at(-1)).toISOString() : null }
}
export function comLimite(p, reserva) {
  let pronto = false
  p.then(() => { pronto = true }, () => { pronto = true })
  return Promise.race([p, espera(limiteDisco).then(() => {
    if (pronto) return p
    quedasDisco.push(Date.now())
    if (Date.now() - ultimoAvisoDisco > 300000) {
      ultimoAvisoDisco = Date.now()
      logar("aviso", "armazem", `disco lento: ${discoLento().lentoUltimos5min} resposta(s) da memória nos últimos 5 min (OneDrive ocupado?)`)
    }
    return reserva
  })])
}
/** Data de hoje no fuso local (aaaa-mm-dd). */
const hojeLocal = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10) }
/** Fontes cujo snapshot anterior o painel "O que mudou" (Hoje) compara com o atual. */
export const FONTES_MUDANCA = ["zeev", "sap", "greendocs", "engv10"]

/**
 * Grava em .tmp e renomeia, para nunca deixar um JSON pela metade. No Windows o rename falha
 * com EPERM/EBUSY/EACCES quando o OneDrive ou o antivírus está com o arquivo aberto: tenta
 * até 5 vezes com espera crescente (0,1 s a 1,6 s) e, se não der, apaga o .tmp e avisa.
 */
export async function gravarAtomico(arquivo, dados) {
  await fs.mkdir(path.dirname(arquivo), { recursive: true })
  const tmp = `${arquivo}.${process.pid}.${crypto.randomBytes(3).toString("hex")}.tmp`
  await fs.writeFile(tmp, JSON.stringify(dados, null, 2) + "\n", "utf8")
  for (let tentativa = 0; ; tentativa++) {
    try {
      await fs.rename(tmp, arquivo)
      return
    } catch (e) {
      if (!["EPERM", "EBUSY", "EACCES"].includes(e.code) || tentativa >= 4) {
        await fs.rm(tmp, { force: true }).catch(() => {})
        throw e
      }
      await espera(100 * 2 ** tentativa)
    }
  }
}

/**
 * Alertas por fonte no rotina.json (revisão 29/11/2026): com os dois PCs coletando (web num, SAP no outro), cada
 * rodada troca só os alertas das fontes dela; antes a última rodada apagava os alertas da outra. Usado pelo
 * gravar-snapshot e pela ponte com o PC (snapshot que chega do PC).
 */
export async function gravarRotinaPorFonte(raiz, novos) {
  const arq = path.join(raiz, "integracoes", "rotina.json")
  let antigo = null
  try { antigo = JSON.parse((await fs.readFile(arq, "utf8")).replace(/^﻿/, "")) } catch { /* primeira vez */ }
  const porFonte = { ...(antigo?.porFonte ?? {}), ...novos }
  const ordem = [...FONTES.filter(f => f in porFonte), ...Object.keys(porFonte).filter(f => !FONTES.includes(f))]
  const alertas = ordem.flatMap(f => porFonte[f] ?? [])
  await gravarAtomico(arq, { executadaEm: new Date().toISOString(), porFonte, alertas })
  return { porFonte, alertas }
}

/**
 * `vigiar`: liga o fs.watch da raiz (edições no lugar e gravações do outro PC) e uma releitura de
 * segurança a cada 5 min em segundo plano. O servidor liga; os testes não precisam.
 */
export function criarArmazem(raiz, { vigiar = false } = {}) {
  const dirColecao = c => path.join(raiz, c)
  const arqRegistro = (c, id) => path.join(raiz, c, `${id}.json`)

  // ---- coleções em memória ----
  // memoria: colecao -> { arquivos: Map<nome, { texto, registro?, conflito? }>, mtimeDir, versao }
  // sujos:   colecao -> Set<nome> (reler só esses) ou true (reler todos)
  const memoria = new Map()
  const sujos = new Map()
  const sincronizando = new Map()

  function marcarSujo(colecao, nome) {
    const atual = sujos.get(colecao)
    if (atual === true) return
    if (!nome) sujos.set(colecao, true)
    else (atual ?? sujos.set(colecao, new Set()).get(colecao)).add(nome)
  }

  /** Gravação feita por este processo: a coleção é relida na próxima leitura e versoes() recalcula. */
  function esquecer(colecao) {
    marcarSujo(colecao)
    esquecerVersoes()
  }

  function interpretar(colecao, nome, texto) {
    const base = nome.slice(0, -5)
    // Cópia de conflito do OneDrive, ex.: p_abc-NOTEBOOK.json
    if (!RE_ID.test(base)) return { texto, conflito: { colecao, arquivo: nome } }
    try {
      return { texto, registro: JSON.parse(texto.replace(/^\uFEFF/, "")) }
    } catch {
      return { texto, conflito: { colecao, arquivo: nome, erro: "JSON inválido" } }
    }
  }

  /** Deixa a cópia em memória igual ao disco lendo só o que mudou; devolve a entrada da memória. */
  function sincronizar(colecao) {
    // já há cópia em memória e este processo não gravou nada nela: se o disco demorar, vai a cópia
    const atual = memoria.get(colecao)
    const limpa = !sujos.has(colecao)
    let p = sincronizando.get(colecao)
    if (!p) {
      p = sincronizarAgora(colecao).finally(() => sincronizando.delete(colecao))
      sincronizando.set(colecao, p)
    }
    return atual && limpa ? comLimite(p, atual) : p
  }
  async function sincronizarAgora(colecao) {
    const dir = dirColecao(colecao)
    const atual = memoria.get(colecao)
    const sujo = sujos.get(colecao)
    sujos.delete(colecao)
    const mtimeDir = Math.round((await fs.stat(dir).catch(() => null))?.mtimeMs ?? 0)
    if (atual && !sujo && atual.mtimeDir === mtimeDir) return atual
    let nomes = []
    try {
      nomes = (await fs.readdir(dir)).filter(n => n.endsWith(".json")).sort()
    } catch (e) {
      if (e.code !== "ENOENT") throw e
    }
    const arquivos = new Map()
    let mudou = !atual || nomes.length !== atual.arquivos.size
    for (const nome of nomes) {
      const antigo = atual?.arquivos.get(nome)
      if (antigo && sujo !== true && !sujo?.has(nome)) {
        arquivos.set(nome, antigo)
        continue
      }
      const texto = await fs.readFile(path.join(dir, nome), "utf8").catch(() => null)
      if (texto === null) { mudou = true; continue } // sumiu entre o readdir e a leitura
      if (antigo && antigo.texto === texto) {
        arquivos.set(nome, antigo)
        continue
      }
      mudou = true
      arquivos.set(nome, interpretar(colecao, nome, texto))
    }
    if (mudou && atual) esquecerVersoes() // mudança vinda de fora (outro PC via OneDrive): versoes() recalcula já
    const novo = { arquivos, mtimeDir, versao: mudou ? Date.now() : atual.versao }
    memoria.set(colecao, novo)
    return novo
  }

  async function listar(colecao) {
    checarColecao(colecao)
    const { arquivos } = await sincronizar(colecao)
    const registros = []
    const conflitos = []
    for (const a of arquivos.values()) {
      if (a.registro) registros.push(a.registro)
      else conflitos.push(a.conflito)
    }
    return { registros, conflitos }
  }

  /**
   * Lê coleções, snapshots "ultimo", a situação das fontes e o snapshot anterior das fontes que o painel
   * "O que mudou" compara (o servidor chama ao subir, um arquivo por vez). Devolve { ms, anteriores }.
   */
  async function aquecer() {
    const t0 = Date.now()
    for (const c of COLECOES) await sincronizar(c).catch(() => {})
    for (const f of FONTES) await snapshot(f).catch(() => {})
    await status().catch(() => {})
    let anteriores = 0
    for (const f of FONTES_MUDANCA) {
      const atual = (await snapshot(f).catch(() => null))?.data
      const anterior = atual ? (await historico(f).catch(() => [])).filter(d => d < atual).at(-1) : null
      if (anterior && await snapshot(f, anterior).catch(() => null)) anteriores++
    }
    return { ms: Date.now() - t0, anteriores }
  }

  // ---- vigia da pasta (edição no lugar e gravações do outro PC) ----
  let vigia = null
  let releitura = null
  if (vigiar) {
    try {
      vigia = watch(raiz, { recursive: true }, (_evento, nome) => {
        const partes = String(nome ?? "").split(/[\\/]/)
        if (!nome) for (const c of COLECOES) marcarSujo(c)
        else if (COLECOES.includes(partes[0])) marcarSujo(partes[0], partes[1])
        else if (partes[0] === "integracoes") esquecerVersoes()
      })
      vigia.on("error", () => { vigia?.close(); vigia = null })
      vigia.unref()
    } catch {
      vigia = null
    }
    // rede de segurança para evento perdido: relê tudo a cada 5 min, fora do caminho das requisições
    releitura = setInterval(() => {
      for (const c of COLECOES) { marcarSujo(c); sincronizar(c).catch(() => {}) }
    }, 300000)
    releitura.unref()
  }

  function fechar() {
    vigia?.close()
    vigia = null
    if (releitura) clearInterval(releitura)
    releitura = null
  }

  async function obter(colecao, id) {
    checarColecao(colecao)
    checarId(id)
    return lerJson(arqRegistro(colecao, id))
  }

  /**
   * Cria ou atualiza. `versao` é o atualizadoEm que o cliente leu; se o arquivo
   * no disco tiver outro valor, alguém mexeu depois e devolvemos conflito.
   */
  async function salvar(colecao, dados, versao) {
    checarColecao(colecao)
    const agora = new Date().toISOString()
    const id = dados.id ?? novoId(colecao)
    checarId(id)
    const atual = await obter(colecao, id)
    if (atual && versao !== undefined && atual.atualizadoEm !== versao) {
      throw new ErroConflito(atual)
    }
    const registro = {
      ...atual,
      ...dados,
      id,
      criadoEm: atual?.criadoEm ?? dados.criadoEm ?? agora,
      atualizadoEm: agora,
    }
    // null apaga o campo: JSON não transmite undefined, então o cliente manda null para o que tirou do registro
    for (const k of Object.keys(registro)) if (registro[k] === null) delete registro[k]
    // histórico é extra: falhar não impede a gravação, mas fica no log (antes sumia em silêncio)
    if (atual) await guardarVersao(colecao, id, atual).catch(e => logar("aviso", "armazem", `não guardou a versão anterior de ${colecao}/${id}: ${e.message}`))
    await gravarAtomico(arqRegistro(colecao, id), registro)
    esquecer(colecao)
    return registro
  }

  /**
   * Cópia do registro como estava antes da gravação, em dados/_versoes/<colecao>/<id>/<atualizadoEm>.json.
   * Coleções comuns: uma cópia por gravação, as 20 últimas. Estudo da Gestão FEL (o app grava sozinho a cada
   * poucos segundos): uma cópia às 11h e outra às 16h, por 2 meses (server/versoes-horario.mjs).
   */
  async function guardarVersao(colecao, id, atual) {
    const dir = path.join(raiz, "_versoes", colecao, id)
    const destino = path.join(dir, `${String(atual.atualizadoEm ?? "sem-data").replace(/[:.]/g, "-")}.json`)
    if (colecao === "gestaofel") {
      const copias = []
      for (const n of (await fs.readdir(dir).catch(() => [])).filter(n => n.endsWith(".json"))) {
        const st = await fs.stat(path.join(dir, n)).catch(() => null)
        if (st) copias.push({ n, feitaEm: st.mtime })
      }
      const agora = new Date()
      const ultima = copias.reduce((m, c) => (!m || c.feitaEm > m ? c.feitaEm : m), null)
      if (!deveGuardarCopia(ultima, agora)) return
      await gravarAtomico(destino, atual)
      for (const c of copias) if (copiaVencida(c.feitaEm, agora)) await fs.rm(path.join(dir, c.n), { force: true }).catch(() => {})
      return
    }
    await gravarAtomico(destino, atual)
    const nomes = (await fs.readdir(dir)).filter(n => n.endsWith(".json")).sort()
    for (const n of nomes.slice(0, Math.max(0, nomes.length - VERSOES_GUARDADAS))) await fs.rm(path.join(dir, n), { force: true }).catch(() => {})
  }

  /**
   * Versões anteriores de um registro, da mais nova para a mais antiga: [{ versao, tamanho }], sem os registros.
   * Ler todas as cópias de uma vez custava +87 MB de pico com 20 cópias de um estudo da Gestão FEL; cada
   * registro vem sob pedido em versaoDe.
   */
  async function versoesDe(colecao, id) {
    checarColecao(colecao)
    checarId(id)
    const dir = path.join(raiz, "_versoes", colecao, id)
    const nomes = (await fs.readdir(dir).catch(() => [])).filter(n => n.endsWith(".json")).sort().reverse()
    const out = []
    for (const n of nomes) {
      const st = await fs.stat(path.join(dir, n)).catch(() => null)
      if (st) out.push({ versao: n.slice(0, -5), tamanho: st.size })
    }
    return out
  }

  /** Uma versão anterior do registro (o nome vem de versoesDe); null se a cópia não existe mais. */
  async function versaoDe(colecao, id, versao) {
    checarColecao(colecao)
    checarId(id)
    if (!RE_VERSAO.test(String(versao))) throw new ErroValidacao(`Versão inválida: ${versao}`)
    return lerJson(path.join(raiz, "_versoes", colecao, id, `${versao}.json`))
  }

  async function remover(colecao, id) {
    checarColecao(colecao)
    checarId(id)
    // com a data no nome, excluir o mesmo id duas vezes não apaga a cópia anterior da lixeira
    const destino = path.join(raiz, "_lixeira", colecao, `${id}.${new Date().toISOString().replace(/[:.]/g, "-")}.json`)
    await fs.mkdir(path.dirname(destino), { recursive: true })
    try {
      await fs.rename(arqRegistro(colecao, id), destino)
    } catch (e) {
      if (e.code !== "ENOENT") throw e
    }
    esquecer(colecao)
  }

  /** Quanto leva a leitura de cada pasta que versoes() varre (diagnóstico de lentidão). */
  async function tempoDasVersoes() {
    const out = {}
    for (const c of [...COLECOES, "integracoes"]) { const t0 = Date.now(); await maiorMtime(dirColecao(c)); out[c] = Date.now() - t0 }
    return out
  }

  /** Volta da lixeira a cópia mais nova do registro (o "Desfazer" da exclusão). null se não houver ou se o id já existir de novo. */
  async function restaurar(colecao, id) {
    checarColecao(colecao)
    checarId(id)
    if (await obter(colecao, id)) return null
    const dir = path.join(raiz, "_lixeira", colecao)
    const nomes = (await fs.readdir(dir).catch(() => [])).filter(n => n === `${id}.json` || (n.startsWith(`${id}.`) && n.endsWith(".json"))).sort()
    const ultimo = nomes.at(-1)
    if (!ultimo) return null
    await fs.rename(path.join(dir, ultimo), arqRegistro(colecao, id))
    esquecer(colecao)
    return obter(colecao, id)
  }

  /** O que está na lixeira da coleção, do excluído mais recente para o mais antigo: [{ id, excluidoEm, registro, arquivo }]. */
  async function lixeira(colecao) {
    checarColecao(colecao)
    const dir = path.join(raiz, "_lixeira", colecao)
    const out = []
    for (const n of (await fs.readdir(dir).catch(() => [])).filter(n => n.endsWith(".json"))) {
      // <id>.json (lixeira antiga) ou <id>.<ISO com hifens>.json
      const m = /^([a-z]+_[a-z0-9]+)(?:\.(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z)?\.json$/.exec(n)
      if (!m) continue
      const registro = await lerJson(path.join(dir, n)).catch(() => null)
      if (!registro) continue
      const excluidoEm = m[2] ? `${m[2]}T${m[3]}:${m[4]}:${m[5]}.${m[6]}Z` : new Date((await fs.stat(path.join(dir, n))).mtimeMs).toISOString()
      out.push({ id: m[1], excluidoEm, registro, arquivo: n })
    }
    return out.sort((a, b) => b.excluidoEm.localeCompare(a.excluidoEm))
  }

  /** Apaga da lixeira das coleções o que foi excluído há mais de `dias` (padrão 90). Devolve quantos arquivos saíram. */
  async function limparLixeira(dias = DIAS_LIXEIRA_COLECOES, agora = Date.now()) {
    let n = 0
    for (const c of COLECOES) {
      for (const item of await lixeira(c)) {
        if (agora - Date.parse(item.excluidoEm) <= dias * 86400000) continue
        await fs.rm(path.join(raiz, "_lixeira", c, item.arquivo), { force: true }).catch(() => {})
        n++
      }
    }
    return n
  }

  /** Versão por coleção (instante da última mudança vista em memória), para o front saber quando recarregar. */
  // É a rota mais chamada (cada aba aberta pergunta a cada 10 s). O resultado vale por 2 s e qualquer
  // gravação feita por este servidor zera o cache; o que o outro PC grava chega pelo OneDrive e é visto
  // pelo mtime da pasta ou pelo fs.watch. Até 23/10/2026 isto era um stat em cada arquivo (chegou a
  // levar 10 a 500 s dentro do servidor com o OneDrive ocupado); agora custa um stat por pasta.
  // Quando o cálculo demora mais de 0,4 s e já existe um valor anterior, a rota devolve o anterior na
  // hora e o novo entra no cache quando chegar (a chamada seguinte, 10 s depois, já o vê). Chamadas
  // simultâneas dividem o mesmo cálculo.
  let versoesCache = { t: 0, valor: null }
  let versoesEmCurso = null
  const esquecerVersoes = () => { versoesCache = { t: 0, valor: versoesCache.valor } }
  function versoes() {
    if (versoesCache.valor && Date.now() - versoesCache.t < 2000) return Promise.resolve(versoesCache.valor)
    if (!versoesEmCurso) {
      versoesEmCurso = calcularVersoes()
        .then(out => { versoesCache = { t: Date.now(), valor: out }; return out })
        .finally(() => { versoesEmCurso = null })
    }
    const antigo = versoesCache.valor
    return antigo ? comLimite(versoesEmCurso, antigo) : versoesEmCurso
  }
  async function calcularVersoes() {
    const out = {}
    for (const c of COLECOES) out[c] = (await sincronizar(c)).versao
    // uma versão por fonte: a tela recarrega só o snapshot que mudou (o Outlook sozinho mexia na
    // pasta a cada 5 min e as seis fontes eram baixadas de novo). A versão geral de integracoes é a
    // maior delas (toda gravação passa pelo ultimo.json): não precisa varrer os snapshots datados.
    const mtime = async arq => Math.round((await fs.stat(arq).catch(() => null))?.mtimeMs ?? 0)
    let maior = await mtime(path.join(raiz, "integracoes", "rotina.json"))
    for (const f of FONTES) { const ms = await mtime(path.join(raiz, "integracoes", f, "ultimo.json")); out[`integracoes:${f}`] = ms; maior = Math.max(maior, ms) }
    out.integracoes = maior
    return out
  }

  /**
   * Arquivo JSON que fica em memória e só é relido quando mtime ou tamanho mudam (o "ultimo" de cada
   * fonte, até 1,5 MB, e rotina.json). Com cópia em memória, o stat frio do OneDrive não segura a resposta.
   */
  const emMemoria = new Map() // caminho -> { mtimeMs, size, valor }
  function arquivoEmMemoria(caminho) {
    const m = emMemoria.get(caminho)
    const conferir = fs.stat(caminho).catch(() => null).then(async st => {
      if (!st) { emMemoria.delete(caminho); return null }
      if (m && m.mtimeMs === st.mtimeMs && m.size === st.size) return m.valor
      const valor = await lerJson(caminho)
      if (valor) emMemoria.set(caminho, { mtimeMs: st.mtimeMs, size: st.size, valor })
      return valor
    })
    return m ? comLimite(conferir, m.valor) : conferir
  }

  /**
   * Snapshot do dia (ou "ultimo"); os datados com mais de 7 dias estão em .json.gz, lidos do mesmo jeito.
   * Snapshot de data passada nunca muda: os últimos 12 lidos ficam em memória (o painel "O que mudou"
   * pede o anterior de cada fonte ao abrir a Central; eram 4 leituras frias de até 700 KB no OneDrive).
   */
  const datados = new Map() // "fonte/data" -> valor
  async function snapshot(fonte, data = "ultimo") {
    checarFonte(fonte)
    if (data !== "ultimo" && !RE_DATA.test(data)) throw new ErroValidacao(`Data inválida: ${data}`)
    const base = path.join(raiz, "integracoes", fonte, `${data}.json`)
    if (data === "ultimo") return arquivoEmMemoria(base)
    const chave = `${fonte}/${data}`
    if (datados.has(chave)) return datados.get(chave)
    const valor = (await lerJson(base)) ?? (await lerJson(`${base}.gz`))
    if (valor && data < hojeLocal()) {
      datados.set(chave, valor)
      if (datados.size > 12) datados.delete(datados.keys().next().value)
    }
    return valor
  }

  /**
   * Nomes dos arquivos da pasta de uma fonte, relidos só quando o mtime da pasta muda (criar, renomear
   * e apagar mudam o mtime; é o que status() e historico() precisam). Com a lista em memória, o readdir
   * frio do OneDrive não segura a resposta.
   */
  const nomesPorFonte = new Map() // fonte -> { mtimeDir, nomes }
  function nomesDaFonte(fonte) {
    const dir = path.join(raiz, "integracoes", fonte)
    const m = nomesPorFonte.get(fonte)
    const conferir = fs.stat(dir).catch(() => null).then(async st => {
      // sem arredondar: duas gravações no mesmo milissegundo (a coleta grava e logo depois uma cópia chega) não podem parecer iguais
      const mtimeDir = st?.mtimeMs ?? 0
      if (!st) { nomesPorFonte.delete(fonte); return [] }
      if (m && m.mtimeDir === mtimeDir) return m.nomes
      const nomes = await fs.readdir(dir).catch(() => [])
      nomesPorFonte.set(fonte, { mtimeDir, nomes })
      return nomes
    })
    return m ? comLimite(conferir, m.nomes) : conferir
  }

  async function historico(fonte) {
    checarFonte(fonte)
    const nomes = await nomesDaFonte(fonte)
    return [...new Set(nomes.map(n => n.replace(/\.json(\.gz)?$/, "")).filter(n => RE_DATA.test(n)))].sort()
  }

  // campos que mudam a cada coleta mesmo sem dado novo: ficam fora da comparação
  const VOLATEIS = new Set(["coletadoEm", "tentativaEm"])
  const assinatura = s => JSON.stringify(s, (k, v) => (VOLATEIS.has(k) ? undefined : v))

  /**
   * Grava o snapshot do dia e o "ultimo". Devolve { gravado }. Mesmo conteúdo (fora a hora da coleta)
   * gravado há menos de 1 h não é regravado: o Outlook roda a cada 5 min e cada gravação subia
   * ~1,5 MB para o OneDrive sem nada ter mudado.
   */
  /**
   * Falha da última coleta, à parte do snapshot (29/11/2026): antes o --erro regravava o ultimo.json inteiro
   * a partir da cópia local e podia apagar um dado mais novo que o outro PC acabara de gravar.
   */
  const arqFalha = fonte => path.join(raiz, "integracoes", fonte, "falha.json")
  async function gravarFalha(fonte, { erro, pc }) {
    checarFonte(fonte)
    await gravarAtomico(arqFalha(fonte), { erro: String(erro ?? "falha"), pc, tentativaEm: new Date().toISOString() })
  }
  async function limparFalha(fonte) {
    checarFonte(fonte)
    await fs.rm(arqFalha(fonte), { force: true })
  }

  async function gravarSnapshot(fonte, data, conteudo) {
    checarFonte(fonte)
    if (!RE_DATA.test(data)) throw new ErroValidacao(`Data inválida: ${data}`)
    // coleta boa (mesmo sem mudança no conteúdo) encerra a falha anterior
    await limparFalha(fonte).catch(() => {})
    const dir = path.join(raiz, "integracoes", fonte)
    const ultimo = path.join(dir, "ultimo.json")
    const st = await fs.stat(ultimo).catch(() => null)
    if (st && Date.now() - st.mtimeMs < 3600000) {
      const atual = await lerJson(ultimo).catch(() => null)
      if (atual && atual.data === data && assinatura(atual) === assinatura(conteudo)) {
        // sem mudança: não regrava o snapshot, mas registra que a coleta conferiu agora (revisão 29/11/2026:
        // sem isto o "Dado velho" acusava a fonte depois de uma rodada boa sem novidade)
        await gravarAtomico(path.join(dir, "conferido.json"), { em: conteudo.coletadoEm ?? new Date().toISOString() }).catch(() => {})
        return { gravado: false, motivo: "sem mudança" }
      }
    }
    await gravarAtomico(path.join(dir, `${data}.json`), conteudo)
    await gravarAtomico(ultimo, conteudo)
    // 10/12/2026: a lista de arquivos da fonte é relida; pelo mtime da pasta não dá (no Windows ele anda de ~15 ms
    // em ~15 ms e duas gravações seguidas pareciam "sem mudança": o histórico ficava sem o dia novo)
    nomesPorFonte.delete(fonte)
    esquecerVersoes()
    // a poda conta os dias pela data deste servidor, nunca pela de quem grava (o PC pela ponte, o --data do script)
    await podarSnapshots(fonte, hojeLocal()).catch(() => {}) // limpeza é extra: falhar não perde a gravação
    nomesPorFonte.delete(fonte)
    return { gravado: true }
  }

  /**
   * Retenção: todo dia dos últimos 90; antes disso, o último de cada mês; o resto vai para a lixeira.
   * Snapshots com mais de 7 dias ficam compactados (.json.gz, uns 10x menores) e a lixeira de
   * integrações perde o que tem mais de 1 ano (antes nunca era limpa).
   */
  async function podarSnapshots(fonte, hoje) {
    const dir = path.join(raiz, "integracoes", fonte)
    const datas = await historico(fonte)
    const sair = snapshotsParaPodar(datas, hoje)
    const destino = path.join(raiz, "_lixeira", "integracoes", fonte)
    const arquivoDe = async d => { for (const ext of [".json", ".json.gz"]) { const p = path.join(dir, `${d}${ext}`); if (await fs.stat(p).catch(() => null)) return p } return null }
    if (sair.length) await fs.mkdir(destino, { recursive: true })
    for (const d of sair) { const p = await arquivoDe(d); if (p) await fs.rename(p, path.join(destino, path.basename(p))).catch(() => {}) }
    const limiteGz = new Date(Date.parse(hoje) - DIAS_SEM_COMPACTAR * 86400000).toISOString().slice(0, 10)
    for (const d of datas) {
      if (d >= limiteGz || sair.includes(d)) continue
      const p = path.join(dir, `${d}.json`)
      const bruto = await fs.readFile(p).catch(() => null)
      if (!bruto) continue
      await fs.writeFile(`${p}.gz.tmp`, zlib.gzipSync(bruto))
      await fs.rename(`${p}.gz.tmp`, `${p}.gz`)
      await fs.rm(p, { force: true })
    }
    const limiteLixo = new Date(Date.parse(hoje) - DIAS_LIXEIRA * 86400000).toISOString().slice(0, 10)
    for (const n of await fs.readdir(destino).catch(() => [])) {
      const d = /^(\d{4}-\d{2}-\d{2})\.json(\.gz)?$/.exec(n)?.[1]
      if (d && d < limiteLixo) await fs.rm(path.join(destino, n), { force: true }).catch(() => {})
    }
    return sair
  }

  /**
   * Situação de cada fonte (data do último dado bom, erro da última coleta), rotina e cópias de conflito.
   * A tela espera por esta rota ao abrir: tudo vem da memória (snapshots em paralelo, rotina.json e as
   * listas de nomes com o mesmo teto de disco) e o resultado inteiro fica guardado para a próxima vez
   * que o disco demorar. Em 25/10/2026 ela levava 8,6 s (6 snapshots em sequência + 6 readdir frios).
   */
  let statusCache = null
  async function calcularStatus() {
    const [lidos, falhas, conferidos] = await Promise.all([
      Promise.all(FONTES.map(f => snapshot(f).catch(() => null))),
      Promise.all(FONTES.map(f => arquivoEmMemoria(arqFalha(f)).catch(() => null))),
      Promise.all(FONTES.map(f => arquivoEmMemoria(path.join(raiz, "integracoes", f, "conferido.json")).catch(() => null))),
    ])
    const fontes = {}
    FONTES.forEach((f, i) => {
      const s = lidos[i]
      // a última coleta boa: a gravação ou a conferência sem mudança, a mais nova das duas
      const conf = conferidos[i]?.em
      const coletadoEm = s && conf && (!s.coletadoEm || conf > s.coletadoEm) ? conf : s?.coletadoEm
      fontes[f] = s
        ? { data: s.data, coletadoEm, ok: s.ok !== false, erro: s.erro ?? null, semDadoBom: !!s.semDadoBom }
        : null
      // a falha só vale se veio depois da última coleta boa (o outro PC pode ter coletado bem depois dela)
      const fa = falhas[i]
      const boaEm = Date.parse(coletadoEm ?? s?.data ?? "") || 0
      if (fa && (Date.parse(fa.tentativaEm) || 0) > boaEm) {
        fontes[f] = { ...(fontes[f] ?? { data: null, coletadoEm: null, semDadoBom: true }), ok: false, erro: fa.erro, falhaEm: fa.tentativaEm, falhaPc: fa.pc }
      }
    })
    const rotina = await arquivoEmMemoria(path.join(raiz, "integracoes", "rotina.json")).catch(() => null)
    // cópia de conflito do OneDrive nos snapshots (ex.: ultimo-NOTEBOOK.json): dois PCs coletaram juntos
    const conflitos = []
    for (const f of FONTES) {
      for (const n of await nomesDaFonte(f).catch(() => [])) {
        if (!/^(\d{4}-\d{2}-\d{2}\.json(\.gz)?|ultimo\.json|falha\.json|conferido\.json)$/.test(n) && !/\.tmp$/.test(n)) conflitos.push({ fonte: f, arquivo: n })
      }
    }
    // raiz de integracoes (29/11/2026): rotina-<PC>-N.json, greendocs-pastas-<PC>.json... = <nome>-<PC>[-N].json com o <nome>.json ao lado
    const raizInt = await fs.readdir(path.join(raiz, "integracoes"), { withFileTypes: true }).catch(() => [])
    const nomesRaiz = new Set(raizInt.filter(d => d.isFile()).map(d => d.name))
    for (const n of nomesRaiz) {
      const m = /^(.+?)-[A-Za-z0-9_]+(?:-\d+)?\.json$/.exec(n)
      if (m && nomesRaiz.has(`${m[1]}.json`)) conflitos.push({ fonte: "integracoes", arquivo: n })
    }
    statusCache = { fontes, rotina, conflitos }
    return statusCache
  }
  async function status() {
    const p = calcularStatus()
    const s = await (statusCache ? comLimite(p, statusCache) : p)
    return { ...s, disco: discoLento() }
  }

  return { raiz, listar, obter, salvar, versoesDe, versaoDe, remover, restaurar, lixeira, limparLixeira, versoes, tempoDasVersoes, snapshot, historico, gravarSnapshot, gravarFalha, limparFalha, podarSnapshots, status, aquecer, fechar }
}

export const DIAS_DIARIOS = 90
const DIAS_LIXEIRA_COLECOES = 90
const DIAS_SEM_COMPACTAR = 7
const DIAS_LIXEIRA = 365
const VERSOES_GUARDADAS = 20

/** Datas (aaaa-mm-dd) que saem: mais de 90 dias e não são o último snapshot do mês delas. */
export function snapshotsParaPodar(datas, hoje) {
  const limite = new Date(Date.parse(hoje) - DIAS_DIARIOS * 86400000).toISOString().slice(0, 10)
  const ultimoDoMes = new Map()
  for (const d of datas) if (d < limite && (ultimoDoMes.get(d.slice(0, 7)) ?? "") < d) ultimoDoMes.set(d.slice(0, 7), d)
  const fica = new Set(ultimoDoMes.values())
  return datas.filter(d => d < limite && !fica.has(d))
}

async function maiorMtime(dir) {
  let maior = 0
  let itens = []
  try {
    itens = await fs.readdir(dir, { withFileTypes: true })
  } catch {
    return 0
  }
  for (const d of itens) {
    const p = path.join(dir, d.name)
    if (d.isDirectory()) maior = Math.max(maior, await maiorMtime(p))
    else if (d.name.endsWith(".json")) {
      const st = await fs.stat(p).catch(() => null)
      if (st) maior = Math.max(maior, st.mtimeMs)
    }
  }
  return Math.round(maior)
}
