// Cronograma do MS Project (.mpp) de um projeto: o avanço físico, o término e os marcos para o
// report mensal. Lê SÓ o arquivo ligado ao projeto (na pasta da carteira há cronogramas de
// colegas: deles a Central só lista o nome). O MPXJ (Java portátil, scripts/instalar-mpxj.mjs)
// converte o .mpp em JSON numa pasta temporária; daqui sai só o resumo, guardado por data de
// modificação do arquivo em %LOCALAPPDATA%\CentralProjetos\cronogramas.
//
// No modelo de cronograma da Engenharia a linha principal traz colunas próprias: "% Prev. Fís.-EAP",
// "% Concl. Fís.-EAP" e "Dt Status" (achadas pelo nome, não pela posição). A curva prevista mês a
// mês sai da linha de base com o peso de cada tarefa, ajustada para bater com o "% Prev." na data.

import crypto from "node:crypto"
import { execFile } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { obterConfig } from "../server/config.mjs"

const LOCAL = path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local"), "CentralProjetos")
export const DIR_MPXJ = process.env.CENTRAL_MPXJ ?? path.join(LOCAL, "deps", "mpxj")
const DIR_CACHE = path.join(LOCAL, "cronogramas")
/** sobe quando o resumo ganha campo novo: o guardado de antes é refeito */
const VERSAO_RESUMO = 5
/** Pasta da carteira: empresa.pastaCronogramas da configuração; CENTRAL_CRONOGRAMAS muda. Sem nenhuma, vazio (a leitura avisa). */
function pastaDaConfig() {
  try { return obterConfig().empresa.pastaCronogramas ?? "" } catch { return "" }
}
export const PASTA_CRONOGRAMAS = process.env.CENTRAL_CRONOGRAMAS ?? pastaDaConfig()

const dia = s => (s ? String(s).slice(0, 10) : undefined)
const num = v => (typeof v === "number" && Number.isFinite(v) ? v : undefined)

/** Os nomes dos .mpp da pasta (sem abrir nenhum). Subpastas (ENCERRADOS, OBSOLETOS) ficam com o caminho. */
export function listarCronogramas(pasta = PASTA_CRONOGRAMAS) {
  const out = []
  const andar = (dir, rel) => {
    for (const n of fs.readdirSync(dir, { withFileTypes: true })) {
      if (n.isDirectory()) { if (!rel && !n.name.startsWith(".")) andar(path.join(dir, n.name), n.name); continue }
      if (/\.mpp$/i.test(n.name) && !n.name.startsWith("~$")) out.push(rel ? `${rel}\\${n.name}` : n.name)
    }
  }
  andar(pasta, "")
  return out.sort((a, b) => a.localeCompare(b, "pt-BR"))
}

/** Caminho do cronograma dentro da pasta da carteira; recusa sair dela. Exportado para teste. */
export function caminhoCronograma(relativo, pasta = PASTA_CRONOGRAMAS) {
  const base = path.resolve(pasta)
  const p = path.resolve(base, String(relativo ?? ""))
  if (!/\.mpp$/i.test(p) || !(p.toLowerCase().startsWith(base.toLowerCase() + path.sep))) throw new Error("Cronograma fora da pasta da carteira")
  return p
}

/** Valor de uma coluna personalizada da tarefa pelo nome (alias) que o modelo dá a ela. */
function campo(json, tarefa, re) {
  const def = (json.custom_fields ?? []).find(c => c.field_type_class === "task" && re.test(c.field_alias ?? ""))
  return def ? tarefa[def.field_type] : undefined
}

/**
 * O que o report usa do cronograma (JSON do MPXJ). Exportado para teste.
 * previsto/realizado: as colunas "% Prev. Fís." e "% Concl. Fís." da linha principal (sem elas,
 * o valor agregado pelos pesos); dataStatus: "Dt Status" (ou a data de status do projeto).
 */
export function resumoCronograma(json) {
  const tarefas = json.tasks ?? []
  const topo = tarefas.find(t => t.outline_level === 0) ?? tarefas[0]
  if (!topo) throw new Error("Cronograma sem tarefas")
  const props = json.property_values ?? {}
  const dataStatus = dia(campo(json, topo, /^Dt\.?\s*Status$/i) ?? props.status_date ?? props.current_date)
  // peso de cada tarefa-folha: o custo/peso de linha de base (no modelo, os pesos das fases somam 100%)
  const folhas = tarefas.filter(t => !t.summary && t.outline_level !== 0)
  const peso = t => num(t.baseline_cost) ?? num(t.cost) ?? 0
  const total = folhas.reduce((s, t) => s + peso(t), 0)
  const fracao = (t, quando) => {
    const a = Date.parse(t.baseline_start ?? t.start), b = Date.parse(t.baseline_finish ?? t.finish)
    if (!a || !b) return 0
    return quando >= b ? 1 : quando <= a ? 0 : (quando - a) / (b - a)
  }
  const previstoEm = quando => (total ? (folhas.reduce((s, t) => s + peso(t) * fracao(t, quando), 0) / total) * 100 : undefined)
  const agregado = total ? (folhas.reduce((s, t) => s + peso(t) * (num(t.percent_complete) ?? 0) / 100, 0) / total) * 100 : undefined
  const prevColuna = num(campo(json, topo, /^%\s*Prev\.?\s*F[ií]s/i))
  const realColuna = num(campo(json, topo, /^%\s*Concl\.?\s*F[ií]s/i))
  const tStatus = dataStatus ? Date.parse(`${dataStatus}T23:59:59`) : Date.now()
  const prevCalc = previstoEm(tStatus)
  const previsto = prevColuna ?? prevCalc
  const realizado = realColuna ?? agregado ?? num(topo.percent_complete)

  // curva prevista: fim de cada mês da linha de base, na escala do "% Prev." da data de status
  const ini = topo.baseline_start ?? topo.start, fim = topo.baseline_finish ?? topo.finish
  const escala = prevColuna !== undefined && prevCalc ? prevColuna / prevCalc : 1
  const curvaPrevista = []
  if (ini && fim && total) {
    let [a, m] = dia(ini).split("-").map(Number)
    const [af, mf] = dia(fim).split("-").map(Number)
    while (a < af || (a === af && m <= mf)) {
      const fimMes = Date.UTC(a, m, 0, 23, 59, 59)
      curvaPrevista.push({ mes: `${a}-${String(m).padStart(2, "0")}`, previsto: Math.round(Math.min(100, previstoEm(fimMes) * escala) * 10) / 10 })
      if (++m > 12) { m = 1; a++ }
    }
  }
  // curva realizada: cada tarefa vai ganhando o seu peso × % entre o início real e o fim real (ou a
  // data de status, se ainda não acabou); na escala do "% Concl." da data de status
  const realizadoEm = quando => {
    if (!total) return undefined
    let s = 0
    for (const t of folhas) {
      const a = Date.parse(t.actual_start), pc = (num(t.percent_complete) ?? 0) / 100
      if (!a || !pc) continue
      const b = Date.parse(t.actual_finish) || tStatus
      s += peso(t) * pc * (quando >= b ? 1 : quando <= a ? 0 : (quando - a) / Math.max(1, b - a))
    }
    return (s / total) * 100
  }
  const realCalc = realizadoEm(tStatus)
  const escalaReal = realColuna !== undefined && realCalc ? realColuna / realCalc : 1
  const curvaRealizada = []
  const iniReal = topo.actual_start ?? topo.start
  if (iniReal && dataStatus && total) {
    let [a, m] = dia(iniReal).split("-").map(Number)
    const [as, ms] = dataStatus.split("-").map(Number)
    while (a < as || (a === as && m <= ms)) {
      const fimMes = Math.min(Date.UTC(a, m, 0, 23, 59, 59), tStatus)
      curvaRealizada.push({ mes: `${a}-${String(m).padStart(2, "0")}`, realizado: Math.round(Math.min(100, realizadoEm(fimMes) * escalaReal) * 10) / 10 })
      if (++m > 12) { m = 1; a++ }
    }
  }
  const marcos = tarefas.filter(t => t.milestone && t.outline_level !== 0).map(t => ({ nome: String(t.name ?? "").trim(), data: dia(t.finish ?? t.start), concluido: (num(t.percent_complete) ?? 0) >= 100 }))
    .filter(m => m.nome && m.data)
  const r1 = v => (v === undefined ? undefined : Math.round(v * 10) / 10)
  // EAP: os pacotes são as tarefas de nível 1 e 2 (sem os marcos); o % é o do modelo ou, sem ele, o do Project
  // (no modelo da Engenharia o nível 1 é uma linha só, o próprio projeto: aí os pacotes começam no nível de baixo)
  const ehPacote = t => t.outline_level >= 1 && !t.milestone && String(t.name ?? "").trim()
  const niveis = [...new Set(tarefas.filter(ehPacote).map(t => t.outline_level))].sort((a, b) => a - b)
  const base = niveis.find(n => tarefas.filter(t => ehPacote(t) && t.outline_level === n).length > 1) ?? niveis[0] ?? 1
  const pacotes = tarefas.filter(t => ehPacote(t) && (t.outline_level === base || t.outline_level === base + 1))
    .map(t => ({ nome: String(t.name).trim(), nivel: t.outline_level - base + 1, realizado: r1(num(campo(json, t, /^%\s*Concl\.?\s*F[ií]s/i)) ?? num(t.percent_complete) ?? 0), termino: dia(t.finish), baseline: dia(t.baseline_finish) }))
  return {
    nome: String(topo.name ?? "").trim(), dataStatus,
    previsto: r1(previsto), realizado: r1(realizado), desvio: r1(previsto !== undefined && realizado !== undefined ? realizado - previsto : undefined),
    fonte: prevColuna !== undefined && realColuna !== undefined ? "colunas do modelo (% Prev./% Concl. Fís.)" : "pesos das tarefas",
    baseline: dia(topo.baseline_finish), tendencia: dia(topo.finish), inicio: dia(topo.start), inicioBaseline: dia(topo.baseline_start),
    curvaPrevista, curvaRealizada, marcos, pacotes,
  }
}

function converter(arquivo) {
  const java = path.join(DIR_MPXJ, "jre", "bin", "java.exe")
  if (!fs.existsSync(java)) throw new Error("Leitor de cronogramas não instalado neste PC: rode node scripts/instalar-mpxj.mjs")
  const saida = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "central-crono-")), "cronograma.json")
  return new Promise((ok, falha) => execFile(java, ["-cp", path.join(DIR_MPXJ, "lib", "*"), "org.mpxj.sample.MpxjConvert", arquivo, saida], { windowsHide: true, timeout: 120000 }, err => {
    if (err) return falha(new Error(`O cronograma não abriu (${err.message.split(/\r?\n/)[0]})`))
    try { ok(JSON.parse(fs.readFileSync(saida, "utf8"))) } catch (e) { falha(e) } finally { fs.rmSync(path.dirname(saida), { recursive: true, force: true }) }
  }))
}

/** Resumo do cronograma ligado a um projeto (relativo à pasta da carteira); usa o guardado se o arquivo não mudou. */
export async function lerCronograma(relativo, { pasta = PASTA_CRONOGRAMAS } = {}) {
  const arquivo = caminhoCronograma(relativo, pasta)
  const mtime = fs.statSync(arquivo).mtimeMs
  const cache = path.join(DIR_CACHE, `${crypto.createHash("sha1").update(arquivo.toLowerCase()).digest("hex").slice(0, 16)}.json`)
  try {
    const c = JSON.parse(fs.readFileSync(cache, "utf8"))
    if (c.versao === VERSAO_RESUMO && c.mtime === mtime && c.arquivo === arquivo) return c.resumo
  } catch { /* sem cache */ }
  const resumo = { ...resumoCronograma(await converter(arquivo)), arquivo: relativo, modificadoEm: new Date(mtime).toISOString() }
  fs.mkdirSync(DIR_CACHE, { recursive: true })
  fs.writeFileSync(cache, JSON.stringify({ versao: VERSAO_RESUMO, arquivo, mtime, resumo }))
  return resumo
}
