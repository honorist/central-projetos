// Cliente do motor SAP do MCP do SAP (sap.js, pasta mcps.sap da configuração; SAP GUI Scripting via cscript 32-bit),
// para a Central coletar sem o Claude. Só leitura: só transações de consulta e só
// age na sessão (janela) que este processo abriu. Várias sessões em paralelo: cada
// trabalhador tem a sua; as aberturas são feitas uma de cada vez (o /o do SAP não
// diz qual sessão nova é de quem se duas abrem juntas).

import { execFile, execFileSync, spawn } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { obterConfig } from "../server/config.mjs"
import { usuarioPediuSapDesde } from "./sap-usuario.mjs"

export const MCP_SAP = process.env.SAP_MCP_DIR ?? obterConfig().mcps.sap
const CSCRIPT = path.join(process.env.WINDIR || path.join(process.env.SystemDrive ?? "C:", path.sep, "Windows"), "SysWOW64", "cscript.exe")
/** Só consulta (ME33K = exibir contrato, para o Val.fixado do cabeçalho; MK03 = nome do fornecedor pelo código, só a 1ª tela). */
export const TCODES = ["S_ALR_87013558", "ME5A", "ME53N", "ME2N", "ME23N", "ME33K", "MK03"]

// .env do usuário (fora do OneDrive, com a senha) e o do MCP; o cscript herda o ambiente
for (const arq of [process.env.SAP_ENV_FILE, path.join(os.homedir(), ".sap-mcp.env"), path.join(MCP_SAP, ".env")].filter(Boolean)) {
  try {
    for (const l of fs.readFileSync(arq, "utf8").split(/\r?\n/)) {
      const m = /^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/.exec(l)
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "")
    }
  } catch { /* sem arquivo */ }
}

/**
 * Caminho do saplogon.exe neste PC, ou "" se o SAP GUI não estiver instalado. Não dá para supor a pasta:
 * 06/11/2026 o outro PC tinha SAP e a Central dizia "SAP GUI não está instalado" (só olhava
 * Program Files\SAP\FrontEnd\SAPgui). Procura, em ordem: SAP_LOGON_EXE, a pasta que o instalador grava no
 * registro ("SAP Shared" > SAPsysdir), o atalho dos arquivos .sap e as pastas padrão (32 e 64 bits).
 */
let sapLogonAchado
export function acharSapLogon(env = process.env) {
  if (sapLogonAchado !== undefined && env === process.env) return sapLogonAchado
  const existe = f => { try { return !!f && fs.statSync(f).isFile() } catch { return false } }
  const reg = (chave, valor) => {
    try {
      const out = execFileSync("reg", ["query", chave, ...(valor ? ["/v", valor] : ["/ve"])], { encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "ignore"] })
      return /REG_(?:EXPAND_)?SZ\s+(.+)$/m.exec(out)?.[1]?.trim() ?? ""
    } catch { return "" }
  }
  const cands = [env.SAP_LOGON_EXE]
  for (const raiz of ["HKLM\\SOFTWARE\\WOW6432Node", "HKLM\\SOFTWARE", "HKCU\\SOFTWARE"]) {
    const dir = reg(`${raiz}\\SAP\\SAP Shared`, "SAPsysdir")
    if (dir) cands.push(path.join(dir, "saplogon.exe"))
  }
  const atalho = /"([^"]+\\)sapgui\.exe"/i.exec(reg("HKCR\\sapgui.shortcut.file\\shell\\open\\command"))?.[1]
  if (atalho) cands.push(path.join(atalho, "saplogon.exe"))
  for (const base of [env["ProgramFiles(x86)"], env.ProgramFiles, env.ProgramW6432].filter(Boolean)) cands.push(path.join(base, "SAP", "FrontEnd", "SAPgui", "saplogon.exe"))
  const achado = cands.find(existe) ?? ""
  if (env === process.env) sapLogonAchado = achado
  return achado
}

// ---------------------------------------------------------------- cronômetro das chamadas
// Cada chamada ao motor é um cscript novo. Aqui só se mede (transação, ação, duração, deu certo ou não),
// para saber onde o tempo da coleta vai antes de mexer em qualquer leitura. Não muda o que é lido.
const CHAMADAS = []
const TCODE_DA_SESSAO = new Map()

/**
 * Transação em que a chamada roda: a pedida agora ou a última aberta naquela janela. O rótulo troca o nome
 * no cronômetro quando a transação aberta é só o caminho para outra (a ME53N é aberta pela ME5A). Exportado para teste.
 */
export function tcodeDaChamada(entrada, minha, resposta, mapa = TCODE_DA_SESSAO, rotulo) {
  const sessao = entrada.sessao ?? minha ?? resposta?.sessao?.id
  if (entrada.tcode) { const nome = rotulo ?? entrada.tcode; if (sessao) mapa.set(sessao, nome); return nome }
  return (sessao && mapa.get(sessao)) || ""
}

/** Chamadas somadas por transação e ação, da mais cara para a mais barata. Exportado para teste. */
export function resumoChamadas(lista = CHAMADAS) {
  const grupos = new Map()
  for (const c of lista) {
    const k = `${c.tcode}\t${c.acao}`
    const g = grupos.get(k) ?? { tcode: c.tcode, acao: c.acao, n: 0, ms: 0, max: 0, falhas: 0, tela: 0, fora: 0 }
    g.n++; g.ms += c.ms; g.max = Math.max(g.max, c.ms); if (!c.ok) g.falhas++
    // tela: lendo a tela no fim da ação; fora: subir o cscript e ligar no SAP (o que o script não vê)
    if (c.dentro !== undefined) { g.tela += c.tela ?? 0; g.fora += Math.max(0, c.ms - c.dentro) }
    grupos.set(k, g)
  }
  return [...grupos.values()].sort((a, b) => b.ms - a.ms)
}

/**
 * Escreve o resumo das chamadas no log da coleta e guarda a lista inteira em
 * <pasta>\sap-chamadas-<mês>.jsonl (uma linha por coleta). Falhar aqui nunca derruba a coleta.
 */
export function gravarChamadas(pasta, { inicio, rotulo = "", lista = CHAMADAS } = {}) {
  try {
    if (!lista.length) return
    const resumo = resumoChamadas(lista)
    const total = lista.reduce((s, c) => s + c.ms, 0)
    console.log(`SAP: ${lista.length} chamadas ao motor, ${Math.round(total / 1000)} s somados (as janelas rodam em paralelo)`)
    const tela = resumo.reduce((s, g) => s + g.tela, 0), fora = resumo.reduce((s, g) => s + g.fora, 0)
    if (tela || fora) console.log(`SAP: desses, ${Math.round(tela / 1000)} s lendo a tela no fim de cada ação e ${Math.round(fora / 1000)} s subindo o motor a cada chamada`)
    for (const g of resumo.slice(0, 12)) console.log(`  ${(g.tcode || "(sem transação)").padEnd(16)} ${g.acao.padEnd(14)} ${String(g.n).padStart(4)}x ${String(Math.round(g.ms / 100) / 10).padStart(7)} s  maior ${Math.round(g.max / 100) / 10} s${g.falhas ? `  ${g.falhas} falha(s)` : ""}`)
    const fim = new Date()
    fs.mkdirSync(pasta, { recursive: true })
    fs.appendFileSync(path.join(pasta, `sap-chamadas-${fim.toISOString().slice(0, 7)}.jsonl`),
      JSON.stringify({ pc: os.hostname(), rotulo, inicio: inicio ? new Date(inicio).toISOString() : undefined, fim: fim.toISOString(), chamadas: lista.length, somaMs: total, resumo, lista }) + "\n", "utf8")
  } catch (e) { console.log(`  cronômetro das chamadas não foi gravado (${e.message})`) }
}

/**
 * Janelas presas: deram "Tempo esgotado" uma vez e não recebem mais nada nesta coleta. Em 02/12/2026 as duas
 * janelas congelaram juntas e a coleta seguiu mandando comando para elas: 12 x 4 min parados (20 min) até o SAP
 * cair e nada ser gravado. Agora a chamada para uma janela presa falha na hora, a fila segue nas outras e, sem
 * nenhuma, a coleta acaba logo (e a Central tenta de novo em 10 min).
 */
const TRAVADAS = new Set()
export const MSG_TRAVADA = "janela do SAP travada (não respondeu e não recebe mais comandos nesta coleta)"
export const sessaoTravada = id => TRAVADAS.has(id)
export const haJanelaTravada = () => TRAVADAS.size > 0
/** Só para teste. */
export const _marcarTravada = (id, sim = true) => { if (sim) TRAVADAS.add(id); else TRAVADAS.delete(id) }

/**
 * Tempo máximo de uma chamada. Abrir transação, status e fechar levam segundos (o maior visto: 14 s); 4 min só
 * para o que roda relatório (agir, ler, exportar) e para o login, que pode subir o SAP Logon. Exportado para teste.
 */
export const limiteDaChamada = entrada => (["abrir", "status", "fechar", "fechar_conexao"].includes(entrada.acao) ? 90000 : 240000)

/** Uma chamada ao motor, cronometrada. */
export async function motor(entrada, minha, rotulo) {
  const t0 = Date.now()
  let resposta
  const janela = entrada.sessao ?? (entrada.acao === "fechar_conexao" ? null : minha)
  if (janela && TRAVADAS.has(janela)) throw new Error(`${MSG_TRAVADA}: ${janela}`)
  try { return (resposta = await chamarMotor(entrada, minha)) }
  catch (e) {
    if (janela && /Tempo esgotado/.test(e.message)) TRAVADAS.add(janela)
    throw e
  }
  finally {
    CHAMADAS.push({ t: t0 - INICIO_PROCESSO, acao: entrada.acao, tcode: tcodeDaChamada(entrada, minha, resposta, undefined, rotulo), sessao: entrada.sessao ?? minha ?? resposta?.sessao?.id ?? "", ms: Date.now() - t0, ok: resposta !== undefined, ...(resposta?.__ms ? { dentro: resposta.__ms.total, tela: resposta.__ms.tela } : {}) })
  }
}
const INICIO_PROCESSO = Date.now()

/** Resposta do sap.js ({ ok, r, erro, ms }) virando o valor devolvido ou o erro. Exportado para teste. */
export function respostaDoMotor(txt) {
  let j
  try { j = JSON.parse(String(txt).replace(/^\uFEFF/, "")) } catch { throw new Error("Saída inválida do sap.js: " + String(txt).slice(0, 300)) }
  if (!j.ok) throw new Error(j.erro)
  const r = j.r ?? j
  // tempo que o sap.js mediu por dentro (total e leitura de tela): vai escondido na resposta para o cronômetro
  if (j.ms && r && typeof r === "object") Object.defineProperty(r, "__ms", { value: j.ms, enumerable: false })
  return r
}

const arquivoDeEntrada = (entrada, minha) => {
  const arq = path.join(os.tmpdir(), `central-sap-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.json`)
  fs.writeFileSync(arq, JSON.stringify({ ...entrada, whitelist: TCODES, sessaoMinha: minha ?? null }), "utf8")
  return arq
}

/**
 * Ações que podem ir pelo motor vivo: as de uma janela que este processo abriu. Abrir janela nova,
 * status, login e fechar ficam no modo de uma chamada por processo. Exportado para teste.
 */
export function vaiPeloVivo(entrada, { ligado = MOTOR_VIVO.ligado } = {}) {
  return ligado && !!entrada.sessao && ["abrir", "agir", "ler_tela", "ler_alv", "ler_alv_campos", "ler_tabela", "exportar", "celulas"].includes(entrada.acao)
}

/**
 * Motor vivo: um cscript por janela do SAP, que fica de pé durante a coleta e atende uma chamada por vez
 * (linha no stdin com os arquivos de entrada e de saída; "FIM" no stdout quando a resposta está gravada).
 * Subir o cscript e ligar no SAP a cada chamada custava ~0,4 s: 50 s somados numa coleta de 130 chamadas
 * (medido em 11/11/2026). Se o processo vivo falhar (fecha sozinho, resposta ilegível), a coleta segue no
 * modo antigo até o fim. SAP_MOTOR_VIVO=0 desliga.
 */
const MOTOR_VIVO = { ligado: process.env.SAP_MOTOR_VIVO !== "0", porSessao: new Map() }

function processoVivo(sessao) {
  let m = MOTOR_VIVO.porSessao.get(sessao)
  if (m && m.filho.exitCode === null && !m.filho.killed) return m
  const filho = spawn(CSCRIPT, ["//nologo", "//U", "//E:JScript", path.join(MCP_SAP, "sap.js"), "--vivo"], { windowsHide: true, stdio: ["pipe", "pipe", "ignore"] })
  filho.on("error", () => {}) // a chamada em curso percebe pelo "exit"
  // não segura o processo da coleta aberto se ninguém chamar encerrarMotores
  filho.unref(); filho.stdin.unref?.(); filho.stdout.unref?.()
  m = { filho, fila: Promise.resolve() }
  MOTOR_VIVO.porSessao.set(sessao, m)
  return m
}

/** Fecha os processos vivos (fim da coleta, ou antes de fechar a janela). */
export function encerrarMotores(sessao) {
  for (const [id, m] of MOTOR_VIVO.porSessao) {
    if (sessao && id !== sessao) continue
    try { m.filho.stdin.end() } catch { /* já fechado */ }
    try { m.filho.kill() } catch { /* já morto */ }
    MOTOR_VIVO.porSessao.delete(id)
  }
}
process.on("exit", () => encerrarMotores())

/** Antes de recomeçar a coleta depois que o SAP caiu (08/12/2026): fecha os motores e esquece as janelas presas da tentativa anterior. */
export function recomecarMotor() {
  encerrarMotores()
  TRAVADAS.clear()
  // as chamadas da 1ª tentativa já foram gravadas no fim dela (gravarChamadas): a 2ª grava só as suas
  CHAMADAS.length = 0
}

function desligarVivo(motivo) {
  if (!MOTOR_VIVO.ligado) return
  MOTOR_VIVO.ligado = false
  encerrarMotores()
  console.log(`  motor vivo desligado nesta coleta (${motivo}); segue uma chamada por processo`)
}

function chamarVivo(entrada, minha) {
  const m = processoVivo(entrada.sessao)
  // uma chamada por vez em cada janela
  const vez = m.fila.then(() => new Promise((ok, falha) => {
    const arq = arquivoDeEntrada(entrada, minha), saida = arq.replace(/\.json$/, ".out.json")
    let buf = Buffer.alloc(0), tempo
    const largar = () => { clearTimeout(tempo); m.filho.stdout.off("data", aoDado); m.filho.off("exit", aoSair); fs.rm(arq, () => {}) }
    const aoDado = d => {
      buf = Buffer.concat([buf, d])
      if (!buf.toString("utf16le").includes("FIM")) return
      largar()
      let txt
      try { txt = fs.readFileSync(saida, "utf8") } catch (e) { desligarVivo(`resposta não gravada: ${e.message}`); return falha(new Error("o motor do SAP não devolveu a resposta")) }
      fs.rm(saida, () => {})
      try { ok(respostaDoMotor(txt)) } catch (e) { falha(e) }
    }
    const aoSair = () => { largar(); desligarVivo("o processo fechou no meio de uma chamada"); falha(new Error("o motor do SAP fechou no meio da chamada")) }
    tempo = setTimeout(() => { largar(); encerrarMotores(entrada.sessao); falha(new Error("Tempo esgotado no SAP (popup esperando clique?)")) }, limiteDaChamada(entrada))
    m.filho.stdout.on("data", aoDado)
    m.filho.once("exit", aoSair)
    try { m.filho.stdin.write(Buffer.from(`${arq}|${saida}\r\n`, "utf16le")) } catch (e) { largar(); desligarVivo(`não aceitou a chamada: ${e.message}`); falha(new Error("o motor do SAP não aceitou a chamada")) }
  }))
  m.fila = vez.catch(() => {})
  return vez
}

function chamarMotor(entrada, minha) {
  // o sap.js abre o SAP Logon por SAP_LOGON_EXE (sem ele, só a pasta padrão de 32 bits)
  if (!process.env.SAP_LOGON_EXE) { const exe = acharSapLogon(); if (exe) process.env.SAP_LOGON_EXE = exe }
  if (vaiPeloVivo(entrada)) return chamarVivo(entrada, minha)
  // a janela vai ser fechada (ou a conexão inteira): o processo vivo dela sai antes
  if (entrada.acao === "fechar" && entrada.sessao) encerrarMotores(entrada.sessao)
  if (entrada.acao === "fechar_conexao") encerrarMotores()
  const arq = arquivoDeEntrada(entrada, minha)
  return new Promise((ok, falha) => {
    execFile(CSCRIPT, ["//nologo", "//U", "//E:JScript", path.join(MCP_SAP, "sap.js"), arq],
      { encoding: "buffer", timeout: limiteDaChamada(entrada), windowsHide: true, maxBuffer: 64 << 20 },
      (err, out) => {
        fs.rm(arq, () => {})
        const txt = out?.length ? out.toString("utf16le").replace(/^\uFEFF/, "") : ""
        if (!txt) return falha(new Error(err?.killed ? "Tempo esgotado no SAP (popup esperando clique?)" : `cscript falhou: ${err?.message ?? "sem saída"}`))
        try { ok(respostaDoMotor(txt)) } catch (e) { falha(e) }
      })
  })
}

/**
 * ALV exportado em "texto com tabuladores" -> { colunas, linhas, total } (o formato de ler_alv).
 * As colunas vêm da grade (nome técnico), na ordem da tela, e casam com o arquivo pela posição: os
 * títulos do arquivo vêm abreviados de outro jeito. O arquivo começa com colunas de marca (vazias no
 * cabeçalho); linha com marca preenchida ("*") é total/subtotal e sai, como na leitura da grade.
 */
export function alvDoTexto(texto, colunas) {
  const ls = texto.replace(/^﻿/, "").split(/\r?\n/)
  const iCab = ls.findIndex(l => l.includes("\t") && l.split("\t").some(c => c.trim()))
  if (iCab < 0) return { colunas, linhas: [], total: 0 }
  const cab = ls[iCab].split("\t")
  const marcas = cab.findIndex(c => c.trim())
  if (cab.length - marcas !== colunas.length) throw new Error(`exportação com ${cab.length - marcas} colunas e a grade com ${colunas.length}`)
  const linhas = ls.slice(iCab + 1).filter(l => l.includes("\t")).map(l => l.split("\t"))
    .filter(cs => !cs.slice(0, marcas).some(c => c.trim()))
    // negativo: o arquivo traz "-292,12", a grade mostra "292,12-" (o formato que todos os leitores esperam)
    .map(cs => colunas.map((_, i) => (cs[marcas + i] ?? "").trim().replace(/^-(\d[\d.]*(?:,\d+)?)$/, "$1-")))
  return { colunas, linhas, total: linhas.length }
}

/**
 * Lista clássica exportada "não convertida" -> [col, lin, texto] (o formato de celulas). A linha do
 * arquivo (base 0) e a posição do caractere são as do lbl[col,lin]; campos separados por "|"; dentro de
 * um campo de texto, rótulos separados por 2+ espaços. Número fica com o recuo (como o rótulo do SAP).
 */
export function celulasDoTexto(texto) {
  const out = []
  texto.replace(/^﻿/, "").split(/\r?\n/).forEach((linha, lin) => {
    for (const m of linha.matchAll(/[^|]+/g)) {
      const seg = m[0]
      if (!seg.trim() || /^[\s-]+$/.test(seg)) continue
      if (/^[\s\d.,-]+$/.test(seg)) { out.push([m.index, lin, seg]); continue }
      for (const t of seg.matchAll(/\S+(?: \S+)*/g)) if (!/^-+$/.test(t[0])) out.push([m.index + t.index, lin, t[0]])
    }
  })
  return out
}

const PASTA_EXPORT = path.join(os.tmpdir(), "central-sap-export")
let nExport = 0

/** Uma janela do SAP aberta por este processo. */
export class Sessao {
  constructor(id) { this.id = id }
  /**
   * rotulo: nome no cronômetro quando esta transação é só o caminho para outra (ex.: "ME53N (pela ME5A)").
   * leve: quem chama não usa os campos da tela devolvida; o motor devolve só título e barra de status de cada
   * janela (ler todos os campos no fim de cada ação custava 90 s somados por coleta, medido em 11/11/2026).
   * No agir, o mesmo com { leve: true } junto da ação.
   */
  abrir(tcode, rotulo, leve = false) { return motor({ acao: "abrir", tcode, sessao: this.id, ...(leve ? { leve: true } : {}) }, this.id, rotulo) }
  agir(a) { return motor({ acao: "agir", sessao: this.id, ...a }, this.id) }
  tela() { return motor({ acao: "ler_tela", sessao: this.id }, this.id) }
  /**
   * ALV da tela. Grade pequena: célula a célula (~3 ms cada). Grade grande (linhas x colunas acima de
   * SAP_EXPORTAR_ACIMA, padrão 3000): o motor exporta para arquivo (~4 s fixos, medido em 05/11/2026)
   * e a leitura é do arquivo. Linhas de total/subtotal não vêm na exportação (ninguém as usa). Se a
   * exportação falhar, lê célula a célula como antes. SAP_EXPORTAR=0 desliga.
   */
  async alv(a = {}) {
    const acima = Number(process.env.SAP_EXPORTAR_ACIMA ?? 3000)
    // comTotais: quem usa as linhas de total (a exportação as tira) lê sempre célula a célula
    const { comTotais, ...pedido } = a
    if (process.env.SAP_EXPORTAR !== "0" && !comTotais && !a.colunas?.length) {
      const arquivo = this.#nomeExport()
      try {
        const r = await motor({ acao: "ler_alv", sessao: this.id, ...pedido, exportarAcima: acima, pasta: PASTA_EXPORT, arquivo }, this.id)
        if (!r.exportado) return r
        const t = alvDoTexto(this.#lerExport(arquivo), r.colunas ?? [])
        const ini = a.inicio ?? 0
        return { id: r.id, total: t.total, inicio: ini, colunas: t.colunas, linhas: t.linhas.slice(ini, ini + (a.max ?? 200)) }
      } catch (e) { console.log(`  exportação do ALV falhou (${e.message}); lendo célula a célula`) }
    }
    return motor({ acao: "ler_alv", sessao: this.id, ...pedido }, this.id)
  }
  /**
   * Lista clássica (relatório da carteira): exporta "não convertida", sempre. Ler os lbl[col,lin] da
   * tela custava ~0,1 s por rótulo (14 s num relatório de 2 PEPs); o arquivo sai em ~1 s.
   * Se falhar, lê da tela como antes. SAP_EXPORTAR=0 desliga.
   */
  async celulas() {
    if (process.env.SAP_EXPORTAR !== "0") {
      const arquivo = this.#nomeExport()
      try {
        await motor({ acao: "exportar", sessao: this.id, lista: true, pasta: PASTA_EXPORT, arquivo }, this.id)
        return celulasDoTexto(this.#lerExport(arquivo))
      } catch (e) { console.log(`  exportação da lista falhou (${e.message}); lendo da tela`) }
    }
    return motor({ acao: "celulas", sessao: this.id }, this.id)
  }
  /** Lista clássica exportada "não convertida", o texto como veio (para quem lê linha a linha, ex.: ME2N ALLES). */
  async listaTexto() {
    const arquivo = this.#nomeExport()
    await motor({ acao: "exportar", sessao: this.id, lista: true, pasta: PASTA_EXPORT, arquivo }, this.id)
    return this.#lerExport(arquivo)
  }
  #nomeExport() { fs.mkdirSync(PASTA_EXPORT, { recursive: true }); return `s${process.pid}-${Date.now()}-${++nExport}.txt` }
  #lerExport(arquivo) {
    const cam = path.join(PASTA_EXPORT, arquivo)
    try { return fs.readFileSync(cam, "utf8") } finally { fs.rm(cam, { force: true }, () => {}) }
  }
  /** colunas pelo nome técnico, inclusive escondidas (ex.: LOEKZ) */
  alvCampos(id, campos, max, modo) { return motor({ acao: "ler_alv_campos", sessao: this.id, id, campos, max, modo }, this.id) }
  tabela(a = {}) { return motor({ acao: "ler_tabela", sessao: this.id, ...a }, this.id) }
  // janela presa: fechar também ficaria esperando; o SAP aberto pela coleta é fechado inteiro no encerrar
  fechar() { return TRAVADAS.has(this.id) ? Promise.resolve(null) : motor({ acao: "fechar", sessao: this.id }, this.id).catch(() => null) }
}

const logonRodando = () => new Promise(ok => execFile("tasklist", ["/FI", "IMAGENAME eq saplogon.exe", "/NH"], { windowsHide: true },
  (err, out) => ok(!err && /saplogon\.exe/i.test(String(out)))))

/**
 * Garante uma sessão logada (faz login pelo .env só se não houver nenhuma).
 * Devolve o que foi aberto aqui, para encerrar() fechar só isso no fim.
 */
export async function garantirLogado() {
  const desde = new Date().toISOString()
  const logonAntes = await logonRodando()
  const st = await motor({ acao: "status" }).catch(() => ({ sessoes: [] }))
  if (st.sessoes.some(s => s.usuario)) return { sessoes: st.sessoes, abertoAqui: null }
  const r = await motor({ acao: "logar" })
  const conexao = /^\/app\/con\[\d+\]/.exec(r.sessao.id)?.[0]
  return { sessoes: (await motor({ acao: "status" })).sessoes, abertoAqui: { conexao, sessao: r.sessao.id, logon: !logonAntes, desde } }
}

/** Fecha o que a coleta abriu: a conexão do login e, se foi ela que abriu, o SAP Logon. A sessão do usuário nunca. */
export async function encerrar(aberto) {
  // 09/12/2026: o usuário pediu "Abrir SAP" no meio da coleta e está usando esse SAP: não fecha nada
  if (aberto?.conexao && usuarioPediuSapDesde(aberto.desde)) return "o SAP ficou aberto porque você pediu para abrir durante a coleta"
  if (TRAVADAS.size) {
    // SAP travado: falar com ele (fechar a conexão, status) ficaria esperando de novo. O SAP Logon que a coleta
    // abriu é fechado à força, para a nova tentativa começar limpa; o SAP do usuário nunca é tocado.
    if (aberto?.logon) {
      await new Promise(ok => execFile("taskkill", ["/F", "/IM", "saplogon.exe"], { windowsHide: true }, () => ok()))
      return "o SAP travou: o SAP Logon aberto pela coleta foi fechado à força (a próxima tentativa abre de novo)"
    }
    return aberto?.conexao
      ? "o SAP travou: a conexão aberta pela coleta ficou aberta no seu SAP Logon; feche essa janela do SAP"
      : "o SAP travou nas janelas da coleta; o seu SAP ficou como estava (feche as janelas presas, se ficarem)"
  }
  if (!aberto?.conexao) return "SAP já estava aberto por você: mantido"
  await motor({ acao: "fechar_conexao", conexao: aberto.conexao }, aberto.sessao).catch(() => null)
  if (aberto.logon) {
    const st = await motor({ acao: "status" }).catch(() => ({ sessoes: [] }))
    // SAP Logon sem nenhuma sessão (ninguém mais usando): fecha o programa também
    if (!st.sessoes.length) {
      const taskkill = args => new Promise(ok => execFile("taskkill", args, { windowsHide: true }, () => ok()))
      await taskkill(["/IM", "saplogon.exe"])
      // o SAP Logon ignora o pedido normal de fechar (05/11/2026 ficou aberto sem sessão): confere de novo
      // e, ainda sem nenhuma sessão de ninguém, fecha à força
      await new Promise(r => setTimeout(r, 3000))
      if (await logonRodando()) {
        const st2 = await motor({ acao: "status" }).catch(() => null)
        if (st2 && !st2.sessoes.length) await taskkill(["/F", "/IM", "saplogon.exe"])
        else return "login da coleta fechado; SAP Logon mantido (alguém abriu uma sessão)"
      }
    } else return "login da coleta fechado; SAP Logon mantido (há outras sessões)"
  }
  return "login e SAP Logon abertos pela coleta foram fechados"
}

/** Janelas que o SAP deixa ter por login (a 4ª dava "Número máximo de modos SAP GUI alcançado", 05/11/2026). */
export const LIMITE_JANELAS_SAP = Number(process.env.SAP_LIMITE_JANELAS ?? 3)

/**
 * Quantas janelas a coleta pode abrir (pedido do usuário, 05/11/2026: antes de abrir, olhar se o SAP
 * já está aberto e com quantas janelas, para não atrapalhar nem corromper o trabalho dele):
 * SAP aberto por ele com 2 janelas ou mais, nenhuma; nunca passa do limite do SAP. Exportado para teste.
 */
export function janelasParaAbrir({ pedidas, existentes, doUsuario, limite = LIMITE_JANELAS_SAP }) {
  if (doUsuario && existentes >= 2) return 0
  return Math.max(0, Math.min(pedidas, limite - existentes))
}

/**
 * Abre até n sessões novas, uma de cada vez, sem passar do que cabe (janelasParaAbrir). doUsuario:
 * o SAP já estava aberto por ele (a coleta não fez o login). Devolve as que conseguiu.
 */
export async function abrirSessoes(n, tcode = "ME5A", { doUsuario = false } = {}) {
  const existentes = (await motor({ acao: "status" }).catch(() => ({ sessoes: [] }))).sessoes.length
  const cabem = janelasParaAbrir({ pedidas: n, existentes, doUsuario })
  if (!cabem) {
    throw new Error(doUsuario
      ? `o SAP já está aberto com ${existentes} janelas suas: a coleta não abre outra para não atrapalhar o seu trabalho. Feche uma janela do SAP ou rode a coleta depois`
      : `o SAP já tem ${existentes} janelas (o limite é ${LIMITE_JANELAS_SAP}): feche uma janela do SAP que não esteja usando`)
  }
  if (cabem < n) console.log(`  SAP com ${existentes} janela(s) aberta(s): a coleta abre só ${cabem}`)
  n = cabem
  const out = []
  for (let i = 0; i < n; i++) {
    // logo depois de um /o a janela principal ainda fica ocupada: espera e tenta de novo
    for (let tentativa = 0; tentativa < 3; tentativa++) {
      try {
        const r = await motor({ acao: "abrir", tcode })
        out.push(new Sessao(r.sessao.id))
        break
      } catch (e) {
        // limite de janelas do SAP: tentar de novo só empilha o aviso "Número máximo de modos" (eram 3 por janela)
        if (/^LIMITE_JANELAS/.test(e.message)) {
          if (!out.length) throw new Error(`o SAP não deixa abrir mais janelas: feche uma janela do SAP que não esteja usando (${e.message.replace(/^LIMITE_JANELAS:\s*/, "")})`)
          console.log(`  janela ${i + 1} não abriu (limite de janelas do SAP); seguindo com ${out.length}`)
          return out
        }
        if (tentativa === 2) {
          if (!out.length) throw e
          console.log(`  janela ${i + 1} não abriu (${e.message}); seguindo com ${out.length}`)
          return out
        }
        await new Promise(r => setTimeout(r, 2000))
      }
    }
  }
  return out
}

/** Número do SAP: "2.800.000", "60.755-", "1.234,56". */
export const numSap = v => { v = String(v ?? "").trim(); const neg = v.endsWith("-"); v = v.replace(/-$/, "").replace(/\./g, "").replace(",", "."); return (neg ? -1 : 1) * (+v || 0) }
