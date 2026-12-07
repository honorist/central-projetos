// Slide de 1 página da programação semanal dos alocados da contratada, no layout que o usuário
// já apresenta (gen_pptx_v4.cjs, 02/10/2026): faixa verde, contagem, Realizado e
// Esta semana em cima; Backlog e Pendências lado a lado embaixo. Recebe as linhas
// prontas da tela (a ordem e o conteúdo já vêm decididos) e grava em
// <pasta da contratada>/Relatorios/Comunicacao_Semanal (a pasta tem o nome da contratada, ao lado de Apps).

import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { createRequire } from "node:module"
import { obterConfig } from "./config.mjs"

const PASTA = process.env.CENTRAL_PROGRAMACAO_DIR ?? path.resolve(import.meta.dirname, "..", "..", "..", obterConfig().contratada.nome, "Relatorios", "Comunicacao_Semanal")
// o pptxgenjs do próprio app (o do MCP do GreenDocs só existe no PC; na nuvem o slide não saía)
const PPTX = process.env.PPTXGEN_DIR ?? "pptxgenjs"
const contratada = () => obterConfig().contratada.nome

const V = "16874A", V2 = "41AB34", LIMA = "94C11F", TX = "33373E", MUT = "6B6F75", ZEB = "F3F6F1", LN = "DDE3DA", AMB = "B7791F"
const H = "Nunito", B = "Lato"
const ddmm = s => (s ? `${s.slice(8, 10)}/${s.slice(5, 7)}` : "")

/** dados: { inicio, fim, contagem, realizado, semana, backlog, pendencias } -> caminho do pptx */
export async function gerarSlideProgramacao(dados) {
  const pptxgen = createRequire(import.meta.url)(PPTX)
  const { inicio, fim, contagem: c, realizado = [], semana = [], backlog = [], pendencias = [] } = dados
  if (!/^\d{4}-\d{2}-\d{2}$/.test(inicio ?? "")) throw new Error("Semana inválida")
  const pres = new pptxgen()
  pres.layout = "LAYOUT_WIDE"
  pres.theme = { headFontFace: H, bodyFontFace: B }
  pres.title = `Programação Semanal Alocados ${contratada()} ${ddmm(inicio)} a ${ddmm(fim)}`
  const s = pres.addSlide()
  s.background = { color: "FFFFFF" }
  s.addShape(pres.shapes.RECTANGLE, { x: 0, y: 0, w: 13.333, h: 0.8, fill: { color: V }, line: { color: V } })
  s.addShape(pres.shapes.RECTANGLE, { x: 0, y: 0.8, w: 13.333, h: 0.05, fill: { color: LIMA }, line: { color: LIMA } })
  s.addText(`Programação Semanal: Projetos Alocados / ${contratada()} · ${ddmm(inicio)} a ${ddmm(fim)}`, { x: 0.45, y: 0.12, w: 12.4, h: 0.56, fontFace: H, fontSize: 22, bold: true, color: "FFFFFF", margin: 0, isTextBox: true, valign: "middle" })

  const cnt = [[c.concluidos, " concluídos", V2], [c.parciais, " parciais", AMB], [c.semana, " esta semana", V], [c.backlog, " no backlog", MUT], [c.pendencias, " com pendência", "C0392B"]]
  s.addText(cnt.flatMap(([n, t, cor], i) => [{ text: String(n), options: { bold: true, color: cor } }, { text: t + (i < cnt.length - 1 ? "      " : ""), options: { color: TX } }]),
    { x: 0.5, y: 0.95, w: 12, h: 0.32, fontFace: B, fontSize: 13, margin: 0, isTextBox: true, valign: "middle" })

  // altura das linhas: tudo numa página só
  const nCima = realizado.length + semana.length + (realizado.length ? 1 : 0) + (semana.length ? 1 : 0)
  const nBaixo = backlog.length || pendencias.length ? Math.max(backlog.length, pendencias.length) + 1 : 0
  const titulos = [realizado, semana].filter(l => l.length).length + (nBaixo ? 1 : 0)
  const rowH = Math.max(0.17, Math.min(0.27, (7.25 - 1.35 - titulos * 0.46) / Math.max(1, nCima + nBaixo)))
  const fonte = rowH < 0.21 ? 8 : rowH < 0.25 ? 9 : 10
  const th = t => ({ text: t, options: { bold: true, color: "FFFFFF", fill: { color: V }, fontFace: H } })
  const cel = (t, i, extra = {}) => ({ text: String(t ?? ""), options: { color: TX, fill: { color: i % 2 ? ZEB : "FFFFFF" }, ...extra } })
  const prio = (p, i) => (p ? { text: "Prioridade", options: { bold: true, color: TX, fill: { color: LIMA }, align: "center" } } : cel("", i))
  const opt = (x, y, w, colW) => ({ x, y, w, colW, fontFace: B, fontSize: fonte, rowH, border: { type: "solid", color: LN, pt: 0.5 }, margin: [0.01, 0.06, 0.01, 0.06], valign: "middle" })
  const titulo = (t, x, y, w = 8) => s.addText(t, { x, y, w, h: 0.3, fontFace: H, fontSize: 12, bold: true, color: V2, margin: 0, isTextBox: true })
  const situacao = l => [l.situacao, l.feito && `Feito: ${l.feito}`, l.falta && `Falta: ${l.falta}`].filter(Boolean).join(". ")

  let y = 1.35
  if (realizado.length) {
    titulo("REALIZADO", 0.5, y)
    s.addTable([["ID", "Projeto", "Solicitante", "Projetista", "Prioridade", "Situação"].map(th), ...realizado.map((l, i) => [
      cel(l.os, i, { bold: true }), cel(l.nome, i), cel(l.consultor, i), cel(l.projetista, i), prio(l.prioridade, i),
      cel(situacao(l), i, { bold: true, color: l.parcial ? AMB : V2 }),
    ])], opt(0.45, y + 0.32, 12.45, [0.55, 4.1, 1.2, 1.15, 1.05, 4.4]))
    y += 0.34 + rowH * (realizado.length + 1) + 0.12
  }
  if (semana.length) {
    titulo(`ESTA SEMANA · ${ddmm(inicio)} a ${ddmm(fim)}`, 0.5, y)
    s.addTable([["ID", "Projeto", "Solicitante", "Projetista", "Prioridade", "Meta", "Data"].map(th), ...semana.map((l, i) => [
      cel(l.os, i, { bold: true }), cel(l.nome, i), cel(l.consultor, i), cel(l.projetista, i), prio(l.prioridade, i), cel(l.meta, i),
      cel(l.data ? ddmm(l.data) : "A definir", i, { align: "center" }),
    ])], opt(0.45, y + 0.32, 12.45, [0.55, 4.1, 1.2, 1.15, 1.05, 3.3, 1.1]))
    y += 0.34 + rowH * (semana.length + 1) + 0.12
  }
  if (backlog.length) {
    titulo(`BACKLOG (${backlog.length})`, 0.5, y, 5)
    s.addTable([["ID", "Projeto", "Solicitante", "Projetista"].map(th), ...backlog.map((l, i) => [
      cel(l.os, i, { bold: true, ...(l.prioridade ? { fill: { color: LIMA } } : {}) }), cel(l.nome, i), cel(l.consultor, i), cel(l.projetista, i),
    ])], opt(0.45, y + 0.32, 5.6, [0.5, 2.9, 1.1, 1.1]))
  }
  if (pendencias.length) {
    titulo(`PENDÊNCIAS (${pendencias.length})`, 6.35, y, 6)
    s.addTable([["ID", "Projeto", "Solicitante", "Projetista", "Situação"].map(th), ...pendencias.map((l, i) => [
      cel(l.os, i, { bold: true }), cel(l.nome, i), cel(l.consultor, i), cel(l.projetista, i), cel(situacao(l), i, { color: "C0392B" }),
    ])], opt(6.3, y + 0.32, 6.6, [0.5, 2.2, 1.0, 1.0, 1.9]))
  }

  // na nuvem a pasta da contratada não existe (e pode não dar para criar): grava na pasta temporária,
  // o arquivo vai para o navegador do mesmo jeito
  let pasta = PASTA
  try { fs.mkdirSync(pasta, { recursive: true }) } catch {
    pasta = path.join(os.tmpdir(), "central-programacao")
    fs.mkdirSync(pasta, { recursive: true })
  }
  let arquivo = path.join(pasta, `Slide_Programacao_${inicio}.pptx`)
  // aberto no PowerPoint (travado): grava outro com a hora no nome
  try { if (fs.existsSync(arquivo)) fs.closeSync(fs.openSync(arquivo, "r+")) } catch {
    arquivo = path.join(pasta, `Slide_Programacao_${inicio}_${new Date().toTimeString().slice(0, 5).replace(":", "h")}.pptx`)
  }
  await pres.writeFile({ fileName: arquivo })
  return arquivo
}
