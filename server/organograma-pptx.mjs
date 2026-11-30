// Slide do organograma da equipe do projeto (16:9), desenhado com formas a partir do layout em
// pixels que a tela calcula (src/lib/organograma.ts): o mesmo desenho do PNG.

import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { createRequire } from "node:module"

const PPTX = process.env.PPTXGEN_DIR ?? "pptxgenjs"
const W = 13.33, H = 7.5, M = 0.4, TOPO = 0.95
const hex = c => String(c ?? "").replace(/^#/, "").slice(0, 6) || "6B7280"
const nomeSeguro = s => String(s).replace(/[<>:"/\\|?*]+/g, "-").replace(/\s+/g, " ").trim().slice(0, 120)

/** Gera o .pptx numa pasta temporária e devolve o caminho. layout = layoutOrganograma(...) da tela. */
export async function gerarSlideEquipe({ titulo, layout }, { pasta = path.join(os.tmpdir(), "central-organograma") } = {}) {
  if (!layout?.colunas?.length) throw new Error("Organograma vazio.")
  const pptxgen = createRequire(import.meta.url)(PPTX)
  const pres = new pptxgen()
  pres.layout = "LAYOUT_WIDE"
  const s = pres.addSlide()
  s.background = { color: "FFFFFF" }
  s.addText(titulo || "Equipe do projeto", { x: M, y: 0.25, w: W - 2 * M, h: 0.5, fontFace: "Calibri", fontSize: 22, bold: true, color: "00B050", margin: 0, isTextBox: true, fit: "shrink" })
  // escala (polegadas por pixel): o layout inteiro cabe na área útil do slide
  const k = Math.min((W - 2 * M) / layout.largura, (H - TOPO - M) / Math.max(1, layout.altura))
  const X = px => M + px * k, Y = px => TOPO + px * k, D = px => px * k
  const fonte = px => Math.max(6, Math.round(px * k * 72 * 10) / 10)
  for (const c of layout.colunas) {
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: X(c.x), y: Y(0), w: D(c.w), h: D(36), fill: { color: "F2F2F2" }, line: { color: "F2F2F2" }, rectRadius: 0.05 })
    s.addText(String(c.area).toUpperCase(), { x: X(c.x) + 0.08, y: Y(0), w: D(c.w) - 0.16, h: D(36), fontFace: "Calibri", fontSize: fonte(14), bold: true, color: "404040", align: "center", valign: "middle", margin: 0, isTextBox: true })
  }
  for (const l of layout.linhas ?? []) {
    s.addShape(pres.shapes.LINE, { x: X(Math.min(l.x1, l.x2)), y: Y(Math.min(l.y1, l.y2)), w: D(Math.abs(l.x2 - l.x1)), h: D(Math.abs(l.y2 - l.y1)), line: { color: "9CA3AF", width: 1 } })
  }
  for (const c of layout.caixas ?? []) {
    const forte = hex(c.cor?.forte), suave = hex(c.cor?.suave)
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: X(c.x), y: Y(c.y), w: D(c.w), h: D(c.h), fill: { color: "FFFFFF" }, line: { color: "D9D9D9", width: 0.75 }, rectRadius: 0.04 })
    s.addShape(pres.shapes.RECTANGLE, { x: X(c.x), y: Y(c.y), w: D(5), h: D(c.h), fill: { color: forte }, line: { color: forte } })
    s.addShape(pres.shapes.RECTANGLE, { x: X(c.x + 5), y: Y(c.y), w: D(c.w - 5), h: D(22), fill: { color: suave }, line: { color: suave } })
    s.addText(c.funcao ?? "", { x: X(c.x + 12), y: Y(c.y), w: D(c.w - 18), h: D(22), fontFace: "Calibri", fontSize: fonte(12), bold: true, color: forte, valign: "middle", margin: 0, isTextBox: true, fit: "shrink" })
    s.addText([{ text: c.nome ?? "", options: { bold: true, fontSize: fonte(14), color: "1F1F1F", breakLine: true } }, { text: c.empresa ?? "", options: { fontSize: fonte(11), color: "6B7280" } }],
      { x: X(c.x + 12), y: Y(c.y + 24), w: D(c.w - 18), h: D(c.h - 26), fontFace: "Calibri", valign: "middle", margin: 0, isTextBox: true, fit: "shrink" })
  }
  fs.mkdirSync(pasta, { recursive: true })
  const arquivo = path.join(pasta, `${nomeSeguro(titulo || "Equipe do projeto")}.pptx`)
  await pres.writeFile({ fileName: arquivo })
  return arquivo
}
