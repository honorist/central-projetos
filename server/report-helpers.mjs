// Constantes visuais, cálculos de indicadores, formatação e medição de imagens/texto
// compartilhados pelo gerador de report mensal PPTX (report-mensal.mjs).

import fs from "node:fs"
import path from "node:path"
import { PASTA_REPORTS } from "./email.mjs"

export const VERDE = "00B050", VERDE_CAPA = "3B7D23", VERDE_ESC = "2E7D32", LIMA = "94C11F", TINTA = "F3F9F4"
export const TX = "262626", MUT = "7F7F7F", LN = "D9D9D9", VERMELHO = "C00000", AMARELO = "F2B705"
export const FAROL = { verde: VERDE, amarelo: AMARELO, vermelho: VERMELHO }
export const LEGENDA = { verde: "no plano", amarelo: "atenção", vermelho: "crítico" }
export const MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"]
export const MESES_LONGOS = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"]
export const TIT = "Arial", CORPO = "Verdana"
export const W = 26.65, H = 15 // polegadas (A3 do modelo)

export const rotulo = mes => `${MESES_LONGOS[Number(mes.slice(5, 7)) - 1]}/${mes.slice(0, 4)}`
// sempre explícito: a carteira do SAP é em dólar e as RCs em real ("$" sozinho confundia)
export const moedaSimb = moeda => (moeda === "BRL" ? "R$" : "US$")
export const valor = (n, moeda) => (n === undefined || n === null ? "-" : `${moedaSimb(moeda)} ${Number(n).toLocaleString("pt-BR", { maximumFractionDigits: 0 })}`)
export const curto = (n, moeda) => {
  if (n === undefined || n === null) return "-"
  const a = Math.abs(n)
  return `${moedaSimb(moeda)} ${a >= 1e6 ? `${(n / 1e6).toLocaleString("pt-BR", { maximumFractionDigits: 2 })} mi` : a >= 1e3 ? `${Math.round(n / 1e3).toLocaleString("pt-BR")} mil` : Math.round(n)}`
}
export const pct = n => (n === undefined || n === null ? "-" : `${Math.round(n)}%`)
export const dataCurta = iso => (iso ? `${iso.slice(8, 10)}/${MESES[Number(iso.slice(5, 7)) - 1]}/${iso.slice(2, 4)}` : "-")
export const dias = (de, ate) => Math.round((Date.parse(ate) - Date.parse(de)) / 86400000)
export const nomeArquivo = s => String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\w-]+/g, "_").replace(/^_|_$/g, "")

/** Pasta e nome do PPTX: Report Mensal\2026\10 - out\Energia_out2026.pptx. Exportado para teste. */
export function caminhoReport(cliente, mes, raiz = PASTA_REPORTS) {
  const m = Number(mes.slice(5, 7))
  return path.join(raiz, mes.slice(0, 4), `${String(m).padStart(2, "0")} - ${MESES[m - 1]}`, `${nomeArquivo(cliente)}_${MESES[m - 1]}${mes.slice(0, 4)}.pptx`)
}

/** Números que os cartões e a visão geral mostram (desvios já calculados). Exportado para teste. */
export function indicadores(it) {
  const o = it.orcamento ?? {}
  const prev = it.fisico?.previsto, real = it.fisico?.realizado
  const desvioFisico = prev !== undefined && real !== undefined ? real - prev : undefined
  const baseline = it.prazo?.baseline ?? it.fim, tendencia = it.prazo?.tendencia ?? baseline
  const desvioDias = baseline && tendencia ? dias(baseline, tendencia) : undefined
  const cfe = it.cfe ?? o.budget
  const overRun = o.budget && cfe ? cfe / o.budget - 1 : undefined
  const consumo = o.budget ? ((o.real ?? 0) + (o.compromisso ?? 0)) / o.budget : undefined
  return { prev, real, desvioFisico, baseline, tendencia, desvioDias, cfe, overRun, consumo, moeda: o.moeda }
}
export const corDesvio = (d, limite) => (d === undefined ? MUT : d >= 0 ? VERDE_ESC : d >= -limite ? "B7791F" : VERMELHO)

/**
 * Fonte que faz o texto caber na caixa (w x h em polegadas), de maior até menor pt; se nem no menor
 * couber, corta no fim de uma palavra com "…".
 */
export function caber(texto, w, h, maior = 15, menor = 10, { manterBrancas = false } = {}) {
  texto = String(texto).replace(/\r/g, "")
  texto = (manterBrancas ? texto : texto.replace(/\n\s*\n+/g, "\n")).trim()
  const linhasDe = (t, pt) => {
    const porLinha = Math.max(1, Math.floor((w * 72) / (pt * 0.47)))
    return t.split("\n").reduce((n, par) => n + Math.max(1, Math.ceil(par.length / porLinha)), 0)
  }
  const cabem = pt => Math.max(1, Math.floor((h * 72) / (pt * 1.2)))
  for (let pt = maior; pt >= menor; pt -= 0.5) if (linhasDe(texto, pt) <= cabem(pt)) return { texto, fontSize: pt }
  let t = texto
  while (t.length > 1 && linhasDe(t + "…", menor) > cabem(menor)) t = t.slice(0, t.lastIndexOf(" ", t.length - 2) > 0 ? t.lastIndexOf(" ", t.length - 2) : t.length - 1)
  return { texto: t.trimEnd() + "…", fontSize: menor }
}

/**
 * Largura x altura em pixels de um JPG ou PNG, lidas do cabeçalho (sem biblioteca).
 * No JPG, a orientação do EXIF de 5 a 8 (foto de celular deitada) troca os lados.
 */
export function tamanhoImagem(arq) {
  let b
  try { b = fs.readFileSync(arq) } catch { return null }
  if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47) return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) }
  if (b[0] !== 0xff || b[1] !== 0xd8) return null
  let orient = 1
  for (let i = 2; i + 9 < b.length;) {
    if (b[i] !== 0xff) { i++; continue }
    const m = b[i + 1], len = b.readUInt16BE(i + 2)
    if (m === 0xe1 && b.toString("latin1", i + 4, i + 8) === "Exif") orient = orientacaoExif(b, i + 10) ?? orient
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      const h = b.readUInt16BE(i + 5), w = b.readUInt16BE(i + 7)
      return orient >= 5 ? { w: h, h: w } : { w, h }
    }
    i += 2 + len
  }
  return null
}

function orientacaoExif(b, t) {
  const le = b.toString("latin1", t, t + 2) === "II"
  const u16 = o => (le ? b.readUInt16LE(o) : b.readUInt16BE(o)), u32 = o => (le ? b.readUInt32LE(o) : b.readUInt32BE(o))
  try {
    const ifd = t + u32(t + 4)
    for (let k = 0, n = u16(ifd); k < n; k++) if (u16(ifd + 2 + k * 12) === 0x0112) return u16(ifd + 2 + k * 12 + 8)
  } catch { /* EXIF truncado */ }
  return undefined
}

/** Posição da imagem com a proporção dela dentro da caixa (x, y, w, h), centralizada. */
export function encaixar(tam, x, y, w, h) {
  if (!tam?.w || !tam?.h) return { x, y, w, h, sizing: { type: "contain", w, h } }
  const f = Math.min(w / tam.w, h / tam.h), iw = tam.w * f, ih = tam.h * f
  return { x: x + (w - iw) / 2, y: y + (h - ih) / 2, w: iw, h: ih }
}
