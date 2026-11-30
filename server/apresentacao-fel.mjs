// Apresentação do projeto de um estudo FEL (botão "Apresentação" da Gestão FEL, pedido de 10/11/2026;
// refeita no mesmo dia: "sem inovação e sem vida"). Visual do Business Case do estudo (cores, fotos e
// renders do modelo, faixa de 5 cores), com fotos grandes, números em destaque, fluxo do processo e
// cartões. Roteiro: capa, por que, contexto, situação atual, premissas, alternativa, investimento,
// organograma, plano, próximos passos e encerramento. Textos chegam prontos da tela (editáveis, base
// no Business Case); escopo do fornecedor, organograma e plano saem do app. Aqui só desenha.

import fs from "node:fs"
import path from "node:path"
import { arquivoMarca } from "./config.mjs"
import { classificacao, linhaDoTempoFel, mesCurto, tamanhoImagem, usdMi } from "./report-mensal.mjs"

// números fixos (A3 de 26,65 x 15 pol.): este módulo e o report-mensal se importam um ao outro, e as
// constantes de lá ainda não existem quando este arquivo é lido
const W = 26.65, H = 15, X0 = 0.9, LARG = W - 2 * X0
// fotos e arte da marca: em config/marca (marca.arquivos), fora do repositório; foto faltando dá a
// mensagem clara (só a apresentação falha), não o erro cru de quem desenha
// nomes e legendas das fotos: o fotos.json da mesma pasta (capa, porQue, configuracao, alternativa, etapas, encerramento)
let FOTOS = null
function lerFotos() {
  const pasta = arquivoMarca("apresentacao")
  const arq = path.join(pasta, "fotos.json")
  if (!fs.existsSync(arq)) throw new Error(`Falta o arquivo da marca "fotos.json" (nomes e legendas das fotos da apresentação, marca.arquivos.apresentacao) em ${pasta}`)
  try { return JSON.parse(fs.readFileSync(arq, "utf8").replace(/^\uFEFF/, "")) } catch (e) { throw new Error(`O fotos.json da apresentação em ${pasta} não é um JSON válido: ${e.message}`) }
}
const IMG = nome => {
  const pasta = arquivoMarca("apresentacao")
  const arq = path.join(pasta, nome)
  if (!fs.existsSync(arq)) throw new Error(`Falta o arquivo da marca "${nome}" (fotos da apresentação, marca.arquivos.apresentacao) em ${pasta}`)
  return arq
}

// Design system da empresa (Manual de Marca): verde predomina; acentos dos pilares só para categorias
const C = {
  verde: "41AB34", profundo: "16874A", escuro: "1E3B26", lima: "94C11F", limaDig: "EAF963",
  slate: "33373E", carvao: "545353", cinza: "888B8D", claro: "F2F6F1", linha: "DADDD8",
  roxo: "7E4E9B", laranja: "C76A2A", vermelho: "C0392B", ambar: "E08A2B",
}
const FAIXA = ["7AB648", "C8834F", "E8B54A", "7B5AA6", "D9625F"]
const F = { txt: "Segoe UI", semi: "Segoe UI Semibold", forte: "Segoe UI Black" }
// função: o pptxgenjs altera o objeto da sombra ao gravar, e o mesmo objeto em duas formas corrompia o arquivo
const sombra = () => ({ type: "outer", blur: 6, offset: 2, angle: 90, color: "000000", opacity: 0.12 })

const limpos = l => (l ?? []).map(t => String(t ?? "").trim()).filter(Boolean)
const marcadores = (itens, { cor = C.slate, pt = 17 } = {}) =>
  itens.map((t, i) => ({ text: t, options: { bullet: { indent: 22 }, color: cor, fontSize: pt, breakLine: i < itens.length - 1, paraSpaceAfter: 8 } }))

/** Imagem cobrindo a caixa inteira (corta o que sobra, centralizado). */
function cobrir(s, arq, x, y, w, h, fy = 0.5) {
  const t = tamanhoImagem(arq)
  if (!t) return
  const k = Math.max(w / t.w, h / t.h), iw = t.w * k, ih = t.h * k
  s.addImage({ path: arq, x, y, w: iw, h: ih, sizing: { type: "crop", x: (iw - w) / 2, y: (ih - h) * fy, w, h } })
}
/** Imagem inteira dentro da caixa. */
function conter(s, arq, x, y, w, h, esquerda = false) {
  const t = tamanhoImagem(arq)
  if (!t) return
  const k = Math.min(w / t.w, h / t.h), iw = t.w * k, ih = t.h * k
  s.addImage({ path: arq, x: esquerda ? x : x + (w - iw) / 2, y: y + (h - ih) / 2, w: iw, h: ih })
}

const faixaCores = (pres, s, x, y, w, h = 0.09) =>
  FAIXA.forEach((c, i) => s.addShape(pres.shapes.RECTANGLE, { x: x + (i * w) / 5, y, w: w / 5, h, fill: { color: c }, line: { color: c } }))

/** Cabeçalho dos slides de conteúdo: índice em verde, manchete grande, logo, faixa de cores e número da página. */
function cabecalho(pres, s, n, rotulo, manchete, { escuro = false, sub } = {}) {
  s.background = { color: escuro ? C.escuro : "FFFFFF" }
  s.addText([{ text: String(n).padStart(2, "0"), options: { color: escuro ? C.limaDig : C.verde, bold: true } }, { text: `   ${rotulo.toUpperCase()}`, options: { color: escuro ? "FFFFFF" : C.cinza } }],
    { x: X0, y: 0.45, w: 16, h: 0.4, fontFace: F.semi, fontSize: 14, charSpacing: 3, margin: 0, isTextBox: true })
  s.addText(manchete, { x: X0, y: 0.9, w: 21.3, h: 1.35, fontFace: F.semi, fontSize: 34, color: escuro ? "FFFFFF" : C.slate, margin: 0, valign: "top", isTextBox: true, fit: "shrink" })
  if (sub) s.addText(sub, { x: X0, y: 2.3, w: 22.5, h: 0.8, fontFace: F.txt, fontSize: 17, color: escuro ? "D5E4D2" : C.carvao, margin: 0, valign: "top", isTextBox: true, fit: "shrink" })
  s.addImage(escuro ? { path: arquivoMarca("logoBranco"), x: 23.6, y: 0.55, w: 2.25, h: 0.93 } : { path: arquivoMarca("reportLogo"), x: 23.6, y: 0.5, w: 2.25, h: 0.9 })
  // rodapé de classificação: o mesmo texto e formato do rodapé do modelo do report (decisão de 11/11/2026)
  classificacao(s)
  faixaCores(pres, s, 0, H - 0.12, 9, 0.12)
  s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: W - 1.3, y: H - 0.75, w: 1.6, h: 0.5, fill: { color: C.verde }, line: { color: C.verde }, rectRadius: 0.25 })
  s.addText(String(n + 1), { x: W - 1.2, y: H - 0.75, w: 0.8, h: 0.5, fontFace: F.semi, fontSize: 13, color: "FFFFFF", align: "center", valign: "middle", margin: 0, isTextBox: true })
}

function faixaEscura(pres, s, rotulo, texto, y, h) {
  s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: X0, y, w: LARG, h, fill: { color: C.escuro }, line: { color: C.escuro }, rectRadius: 0.15 })
  s.addText([...(rotulo ? [{ text: `${rotulo}   `, options: { color: C.limaDig, fontFace: F.semi, fontSize: 15, charSpacing: 3 } }] : []), { text: texto.trim(), options: { color: "FFFFFF", fontFace: F.semi, fontSize: 20 } }],
    { x: X0 + 0.6, y, w: LARG - 1.2, h, valign: "middle", margin: 0, isTextBox: true, fit: "shrink" })
}

// 1. Capa: foto da folha do Business Case à direita, título grande, faixa de cores
function capa(pres, ap, mes) {
  const s = pres.addSlide()
  s.background = { color: "FFFFFF" }
  s.addImage({ path: arquivoMarca("reportFolhaEscura"), x: -1.14, y: 10.28, w: 4.58, h: 6.69 })
  conter(s, IMG(FOTOS.capa), 14.6, 0.15, 11.6, 14.7, true)
  s.addImage({ path: arquivoMarca("reportSelo"), x: 0.9, y: 0.7, w: 1.9, h: 1.41 })
  s.addText("APRESENTAÇÃO DO PROJETO", { x: 2.2, y: 4.1, w: 12, h: 0.5, fontFace: F.semi, fontSize: 18, color: C.verde, charSpacing: 6, margin: 0, isTextBox: true })
  s.addText(ap.titulo || "Projeto", { x: 2.2, y: 4.65, w: 12.6, h: 1.9, fontFace: F.forte, fontSize: 76, color: C.slate, margin: 0, valign: "middle", isTextBox: true, fit: "shrink" })
  if (ap.subtitulo) s.addText(ap.subtitulo, { x: 2.2, y: 6.55, w: 12.4, h: 0.9, fontFace: F.txt, fontSize: 34, color: C.profundo, margin: 0, isTextBox: true, fit: "shrink" })
  faixaCores(pres, s, 2.2, 7.75, 8.2, 0.11)
  const [a, m] = (mes ?? "").split("-")
  const MESES = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"]
  s.addText(`Engenharia  ·  ${m ? `${MESES[Number(m) - 1]} ${a}` : ""}`, { x: 2.2, y: 8.05, w: 10, h: 0.6, fontFace: F.txt, fontSize: 22, color: C.carvao, margin: 0, isTextBox: true })
  s.addImage({ path: arquivoMarca("reportLogo"), x: 3.9, y: 13.1, w: 2.6, h: 1.04 })
}

// 2. Por que: foto grande à esquerda com a visão, números em destaque e o objetivo à direita
function porQue(pres, ap, n) {
  const s = pres.addSlide()
  s.background = { color: "FFFFFF" }
  const wf = 10.2
  cobrir(s, IMG(FOTOS.porQue), 0, 0, wf, H)
  // rodapé de classificação do lado direito: a foto ocupa o canto esquerdo de alto a baixo
  classificacao(s, { direita: true })
  s.addShape(pres.shapes.RECTANGLE, { x: 0, y: H - 6.2, w: wf, h: 6.2, fill: { color: C.escuro, transparency: 12 }, line: { color: C.escuro, transparency: 12 } })
  s.addText("VISÃO ESTRATÉGICA", { x: 0.8, y: H - 5.7, w: wf - 1.6, h: 0.45, fontFace: F.semi, fontSize: 15, color: C.limaDig, charSpacing: 4, margin: 0, isTextBox: true })
  s.addText(ap.visao || "", { x: 0.8, y: H - 5.1, w: wf - 1.6, h: 4.5, fontFace: F.txt, fontSize: 22, color: "FFFFFF", valign: "top", margin: 0, isTextBox: true, fit: "shrink" })
  faixaCores(pres, s, 0, H - 0.12, wf, 0.12)
  const x = wf + 0.9, w = W - x - 0.9
  s.addText([{ text: String(n).padStart(2, "0"), options: { color: C.verde, bold: true } }, { text: "   DO QUE SE TRATA", options: { color: C.cinza } }],
    { x, y: 0.45, w: 10, h: 0.4, fontFace: F.semi, fontSize: 14, charSpacing: 3, margin: 0, isTextBox: true })
  s.addImage({ path: arquivoMarca("reportLogo"), x: 23.6, y: 0.5, w: 2.25, h: 0.9 })
  s.addText(ap.manchete || "", { x, y: 0.95, w: w - 2.8, h: 2.2, fontFace: F.semi, fontSize: 30, color: C.slate, valign: "top", margin: 0, isTextBox: true, fit: "shrink" })
  // números em destaque (2 x 2)
  const nums = (ap.numeros ?? []).filter(k => k.valor?.trim()).slice(0, 4)
  const cores = [C.verde, C.lima, C.profundo, C.laranja]
  const g = 0.35, wk = (w - g) / 2, hk = 2.45, yk = 3.45
  nums.forEach((k, i) => {
    const kx = x + (i % 2) * (wk + g), ky = yk + Math.floor(i / 2) * (hk + g)
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: kx, y: ky, w: wk, h: hk, fill: { color: C.claro }, line: { color: C.claro }, rectRadius: 0.15 })
    s.addShape(pres.shapes.RECTANGLE, { x: kx, y: ky + 0.35, w: 0.12, h: hk - 0.7, fill: { color: cores[i] }, line: { color: cores[i] } })
    s.addText(k.valor.trim(), { x: kx + 0.45, y: ky + 0.25, w: wk - 0.7, h: 1.2, fontFace: F.forte, fontSize: 44, color: C.profundo, margin: 0, valign: "middle", isTextBox: true, fit: "shrink" })
    s.addText(k.rotulo?.trim() || "", { x: kx + 0.45, y: ky + 1.4, w: wk - 0.7, h: 0.9, fontFace: F.txt, fontSize: 15, color: C.carvao, margin: 0, valign: "top", isTextBox: true, fit: "shrink" })
  })
  const yo = yk + Math.ceil(nums.length / 2) * (hk + g) + 0.15, ho = H - 0.7 - yo
  s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y: yo, w, h: ho, fill: { color: C.profundo }, line: { color: C.profundo }, rectRadius: 0.15, shadow: sombra() })
  s.addText("OBJETIVO", { x: x + 0.5, y: yo + 0.3, w: w - 1, h: 0.4, fontFace: F.semi, fontSize: 15, color: C.limaDig, charSpacing: 4, margin: 0, isTextBox: true })
  s.addText(ap.objetivo || "", { x: x + 0.5, y: yo + 0.8, w: w - 1, h: ho - 1.0, fontFace: F.txt, fontSize: 26, color: "FFFFFF", valign: "top", margin: 0, isTextBox: true, fit: "shrink" })
}

// 3. Contexto, oportunidades e desafios: três cartões altos com faixa de cor e a implicação no pé
function contexto(pres, ap, n) {
  const s = pres.addSlide()
  cabecalho(pres, s, n, "Contexto", ap.mancheteContexto || "Contexto, oportunidades e desafios")
  const cols = [["CONTEXTO", ap.contexto, C.profundo], ["OPORTUNIDADES", ap.oportunidades, C.verde], ["DESAFIOS", ap.desafios, C.laranja]]
  const g = 0.5, wc = (LARG - 2 * g) / 3, y = 2.7, yFim = ap.implicacao?.trim() ? H - 2.55 : H - 0.9, hc = yFim - y
  cols.forEach(([rot, itens, cor], i) => {
    const x = X0 + i * (wc + g)
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y, w: wc, h: hc, fill: { color: "FFFFFF" }, line: { color: C.linha, width: 1 }, rectRadius: 0.18, shadow: sombra() })
    s.addShape(pres.shapes.RECTANGLE, { x: x + 0.2, y, w: wc - 0.4, h: 0.14, fill: { color: cor }, line: { color: cor } })
    s.addShape(pres.shapes.OVAL, { x: x + 0.5, y: y + 0.55, w: 1.0, h: 1.0, fill: { color: cor, transparency: 85 }, line: { color: cor, transparency: 85 } })
    s.addText(String(i + 1).padStart(2, "0"), { x: x + 0.5, y: y + 0.55, w: 1.0, h: 1.0, fontFace: F.forte, fontSize: 22, color: cor, align: "center", valign: "middle", margin: 0, isTextBox: true })
    s.addText(rot, { x: x + 1.75, y: y + 0.55, w: wc - 2.2, h: 1.0, fontFace: F.forte, fontSize: 22, color: cor, valign: "middle", charSpacing: 2, margin: 0, isTextBox: true })
    const l = limpos(itens)
    if (l.length) s.addText(marcadores(l, { pt: 21 }), { x: x + 0.5, y: y + 1.9, w: wc - 1.0, h: hc - 2.2, fontFace: F.txt, valign: "top", margin: 0, isTextBox: true, fit: "shrink" })
  })
  if (ap.implicacao?.trim()) faixaEscura(pres, s, "IMPLICAÇÃO ESTRATÉGICA", ap.implicacao, H - 2.15, 1.45)
}

// 4. Situação atual: o caminho do cavaco em setas e, embaixo de cada etapa, a limitação e o que ela causa
// linhas que entram no slide: só as que têm o processo preenchido (até 7)
const etapasSituacao = ap => (ap.situacao?.linhas ?? []).filter(l => l.processo?.trim()).slice(0, 7)
function situacao(pres, ap, n) {
  const st = ap.situacao ?? {}
  const s = pres.addSlide()
  cabecalho(pres, s, n, "Situação atual", st.resumo || "Situação atual")
  const etapas = etapasSituacao(ap)
  const g = 0.12, wc = (LARG - (etapas.length - 1) * g) / etapas.length, y = 2.75, hs = 1.25
  const yc = y + hs + 0.55, hc = (st.conclusao?.trim() ? H - 2.75 : H - 0.95) - yc
  etapas.forEach((l, i) => {
    const x = X0 + i * (wc + g), cor = i % 2 ? C.profundo : C.verde
    s.addShape(i ? pres.shapes.CHEVRON : pres.shapes.PENTAGON, { x, y, w: wc + 0.3, h: hs, fill: { color: cor }, line: { color: "FFFFFF", width: 2 } })
    s.addText(l.processo.trim(), { x: x + (i ? 0.55 : 0.25), y, w: wc - 0.65, h: hs, fontFace: F.semi, fontSize: 17, color: "FFFFFF", align: "center", valign: "middle", margin: 0, isTextBox: true, fit: "shrink" })
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: x + 0.05, y: yc, w: wc - 0.1, h: hc, fill: { color: C.claro }, line: { color: C.claro }, rectRadius: 0.15 })
    s.addShape(pres.shapes.OVAL, { x: x + wc / 2 - 0.38, y: yc - 0.38, w: 0.76, h: 0.76, fill: { color: C.vermelho }, line: { color: "FFFFFF", width: 2.5 } })
    s.addText("!", { x: x + wc / 2 - 0.38, y: yc - 0.38, w: 0.76, h: 0.76, fontFace: F.forte, fontSize: 22, color: "FFFFFF", align: "center", valign: "middle", margin: 0, isTextBox: true })
    const meio = yc + 0.55 + (hc - 0.55) * 0.5
    s.addText([{ text: "LIMITAÇÃO", options: { fontFace: F.semi, fontSize: 12, color: C.vermelho, charSpacing: 2, breakLine: true } }, { text: l.limitacao?.trim() || "-", options: { fontFace: F.txt, fontSize: 20, color: C.slate } }],
      { x: x + 0.3, y: yc + 0.55, w: wc - 0.6, h: meio - yc - 0.75, valign: "top", margin: 0, isTextBox: true, fit: "shrink" })
    s.addShape(pres.shapes.LINE, { x: x + 0.3, y: meio - 0.1, w: wc - 0.6, h: 0, line: { color: C.linha, width: 1 } })
    s.addText([{ text: "CONSEQUÊNCIA", options: { fontFace: F.semi, fontSize: 12, color: C.cinza, charSpacing: 2, breakLine: true } }, { text: l.consequencia?.trim() || "-", options: { fontFace: F.txt, fontSize: 18, color: C.carvao } }],
      { x: x + 0.3, y: meio + 0.1, w: wc - 0.6, h: yc + hc - meio - 0.3, valign: "top", margin: 0, isTextBox: true, fit: "shrink" })
  })
  if (st.conclusao?.trim()) faixaEscura(pres, s, "", st.conclusao, H - 2.35, 1.5)
}

// 5. Premissas: fundo verde escuro, cartões translúcidos com número em lima
function premissas(pres, ap, n) {
  const s = pres.addSlide()
  cabecalho(pres, s, n, "Premissas", "As premissas que orientam a solução", { escuro: true })
  const ps = (ap.premissas ?? []).filter(p => p.titulo?.trim() || p.texto?.trim())
  const porLinha = ps.length <= 6 ? 3 : 4, nl = Math.max(1, Math.ceil(ps.length / porLinha)), g = 0.4
  const y0 = 2.75, wc = (LARG - (porLinha - 1) * g) / porLinha, hc = (H - 1.0 - y0 - (nl - 1) * g) / nl
  // número ao lado do título; o texto usa a maior letra (até 21 pt) em que o texto mais longo cabe no cartão,
  // a mesma em todos (o "fit: shrink" do PowerPoint não age ao abrir o arquivo; texto longo vazava do cartão)
  const wt = wc - 0.7, ht = hc - 1.3
  const cabe = pt => ps.every(p => {
    const porLinha = Math.max(1, Math.floor((wt * 72) / (pt * 0.5)))
    return Math.ceil((p.texto?.trim() ?? "").length / porLinha) * pt * 1.25 / 72 <= ht
  })
  let pt = 21
  while (pt > 12 && !cabe(pt)) pt -= 0.5
  ps.forEach((p, i) => {
    const x = X0 + (i % porLinha) * (wc + g), y = y0 + Math.floor(i / porLinha) * (hc + g)
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y, w: wc, h: hc, fill: { color: "FFFFFF", transparency: 90 }, line: { color: C.lima, transparency: 55, width: 1 }, rectRadius: 0.18 })
    s.addText(String(i + 1).padStart(2, "0"), { x: x + 0.35, y: y + 0.25, w: 1.1, h: 0.8, fontFace: F.forte, fontSize: 36, color: C.limaDig, valign: "middle", margin: 0, isTextBox: true })
    s.addText(p.titulo?.trim() || "", { x: x + 1.45, y: y + 0.25, w: wc - 1.7, h: 0.8, fontFace: F.semi, fontSize: 22, color: "FFFFFF", valign: "middle", margin: 0, isTextBox: true, fit: "shrink" })
    s.addText(p.texto?.trim() || "", { x: x + 0.35, y: y + 1.15, w: wt, h: ht, fontFace: F.txt, fontSize: pt, color: "D5E4D2", valign: "top", margin: 0, isTextBox: true })
  })
}

// 6. Alternativa escolhida: diagrama e renders do Business Case, escopo, vantagens e pontos de atenção
function alternativa(pres, ap, n) {
  const e = ap.escopo ?? {}
  const s = pres.addSlide()
  cabecalho(pres, s, n, "Alternativa escolhida", e.alternativa || "Alternativa", { sub: e.descricao })
  const yi = 3.3, hi = 4.6, wDiag = 10.6
  s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: X0, y: yi, w: wDiag, h: hi, fill: { color: C.claro }, line: { color: C.claro }, rectRadius: 0.15 })
  s.addText("CONFIGURAÇÃO", { x: X0 + 0.4, y: yi + 0.2, w: 6, h: 0.4, fontFace: F.semi, fontSize: 13, color: C.profundo, charSpacing: 3, margin: 0, isTextBox: true })
  conter(s, IMG(FOTOS.configuracao), X0 + 0.3, yi + 0.7, wDiag - 0.6, hi - 0.9)
  const wr = (LARG - wDiag - 2 * 0.35) / 2
  ;(FOTOS.alternativa ?? []).forEach(([arq, leg], i) => {
    const x = X0 + wDiag + 0.35 + i * (wr + 0.35)
    cobrir(s, IMG(arq), x, yi, wr, hi)
    s.addShape(pres.shapes.RECTANGLE, { x, y: yi, w: wr, h: 0.62, fill: { color: C.profundo, transparency: 8 }, line: { color: C.profundo, transparency: 8 } })
    s.addText(leg, { x: x + 0.25, y: yi, w: wr - 0.5, h: 0.62, fontFace: F.semi, fontSize: 14, color: "FFFFFF", valign: "middle", margin: 0, isTextBox: true, fit: "shrink" })
  })
  const y = yi + hi + 0.45, hc = H - 0.95 - y, g = 0.35, wc = (LARG - 2 * g) / 3
  ;[["ESCOPO PRINCIPAL", e.principal, C.slate], ["VANTAGENS", e.vantagens, C.verde], ["PONTOS DE ATENÇÃO", e.atencao, C.ambar]].forEach(([rot, itens, cor], i) => {
    const x = X0 + i * (wc + g)
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y, w: wc, h: hc, fill: { color: "FFFFFF" }, line: { color: C.linha, width: 1 }, rectRadius: 0.15, shadow: sombra() })
    s.addShape(pres.shapes.RECTANGLE, { x, y, w: wc, h: 0.62, fill: { color: cor }, line: { color: cor } })
    s.addText(rot, { x: x + 0.35, y, w: wc - 0.7, h: 0.62, fontFace: F.semi, fontSize: 15, color: "FFFFFF", charSpacing: 3, valign: "middle", margin: 0, isTextBox: true })
    const l = limpos(itens)
    if (l.length) s.addText(marcadores(l, { pt: 17 }), { x: x + 0.35, y: y + 0.85, w: wc - 0.7, h: hc - 1.05, fontFace: F.txt, valign: "top", margin: 0, isTextBox: true, fit: "shrink" })
  })
}

// 7. Investimento: proposta do fornecedor numa barra por etapa e os itens de cada etapa
function investimento(pres, ap, n) {
  const forn = ap.escopo.fornecedor
  const s = pres.addSlide()
  cabecalho(pres, s, n, "Investimento", `Proposta indicativa de ${usdMi(forn.total)} em ${forn.etapas.length} etapas`, { sub: forn.fonte ? `${forn.fonte}. Valores em US$, sem contingência.` : "" })
  const cores = [C.lima, C.verde, C.profundo, C.escuro]
  const yb = 3.35, hb = 1.15
  let xb = X0
  forn.etapas.forEach((et, i) => {
    const w = i === forn.etapas.length - 1 ? X0 + LARG - xb : Math.max(2.6, (LARG * et.valor) / forn.total)
    s.addShape(pres.shapes.RECTANGLE, { x: xb, y: yb, w, h: hb, fill: { color: cores[i % 4] }, line: { color: "FFFFFF", width: 2 } })
    s.addText([{ text: usdMi(et.valor), options: { fontFace: F.forte, fontSize: 22, color: "FFFFFF", breakLine: true } }, { text: `${Math.round((et.valor / forn.total) * 100)}% · ${et.meses} meses`, options: { fontFace: F.txt, fontSize: 13, color: "FFFFFF" } }],
      { x: xb + 0.25, y: yb, w: w - 0.4, h: hb, valign: "middle", margin: 0, isTextBox: true, fit: "shrink" })
    xb += w
  })
  // um cartão por etapa, cada um com o render da parte que ela constrói (pedido de 10/11/2026: "3 ou 4 fotos das
  // partes do investimento"); renders do modelo 3D do Google Earth, com a altura do recorte escolhida para o equipamento
  const y = yb + hb + 0.55, hc = H - 0.95 - y, g = 0.35
  const wc = (LARG - g * (forn.etapas.length - 1)) / forn.etapas.length, hImg = 3.5
  forn.etapas.forEach((et, i) => {
    const x = X0 + i * (wc + g), cor = cores[i % 4], fotos = FOTOS.etapas?.[i] ?? []
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y, w: wc, h: hc, fill: { color: C.claro }, line: { color: C.claro }, rectRadius: 0.15 })
    const gi = 0.1, wi = (wc - gi * (fotos.length - 1)) / Math.max(1, fotos.length)
    fotos.forEach(([arq, fy, leg], j) => {
      const xf = x + j * (wi + gi)
      cobrir(s, IMG(arq), xf, y, wi, hImg, fy)
      s.addShape(pres.shapes.RECTANGLE, { x: xf, y: y + hImg - 0.45, w: wi, h: 0.45, fill: { color: C.escuro, transparency: 20 }, line: { color: C.escuro, transparency: 20 } })
      s.addText(leg, { x: xf + 0.2, y: y + hImg - 0.45, w: wi - 0.4, h: 0.45, fontFace: F.semi, fontSize: 12, color: "FFFFFF", valign: "middle", margin: 0, isTextBox: true, fit: "shrink" })
    })
    s.addShape(pres.shapes.RECTANGLE, { x, y: y + hImg, w: wc, h: 0.12, fill: { color: cor }, line: { color: cor } })
    const [ord, ...resto] = et.nome.split("·")
    const yt = y + hImg + 0.3
    s.addText([{ text: `${ord.trim().toUpperCase()}   ${usdMi(et.valor)} · ${et.meses} meses`, options: { fontFace: F.semi, fontSize: 12, color: cor === C.lima ? C.profundo : cor, charSpacing: 2, breakLine: true } }, { text: resto.join("·").trim() || et.nome, options: { fontFace: F.semi, fontSize: 20, color: C.slate } }],
      { x: x + 0.35, y: yt, w: wc - 0.7, h: 1.0, valign: "top", margin: 0, isTextBox: true, fit: "shrink" })
    const itens = limpos(et.itens)
    if (!itens.length) return
    // muitos itens: duas colunas
    const cols = itens.length > 7 ? 2 : 1, porCol = Math.ceil(itens.length / cols), wCol = (wc - 0.7 - (cols - 1) * 0.3) / cols
    for (let k = 0; k < cols; k++) {
      const parte = itens.slice(k * porCol, (k + 1) * porCol)
      s.addText(marcadores(parte, { pt: cols > 1 ? 13 : 15, cor: C.carvao }), { x: x + 0.35 + k * (wCol + 0.3), y: yt + 1.1, w: wCol, h: y + hc - yt - 1.25, fontFace: F.txt, valign: "top", margin: 0, isTextBox: true, fit: "shrink" })
    }
  })
}

// renders de cada etapa da proposta: FOTOS.etapas (arquivo, altura do recorte 0 = topo a 1 = base, legenda)

// 8. Organograma: árvores pelo "reporta a"; cartão com iniciais e as etapas em que cada um entra
const ETAPAS = [["FEL1", "FEL 1"], ["FEL2", "FEL 2"], ["FEL3", "FEL 3"], ["EXEC", "EXEC"]]
function arvores(pessoas) {
  const ids = new Set(pessoas.map(p => p.id))
  const filhos = id => pessoas.filter(p => p.chefe === id && p.id !== id)
    .sort((a, b) => (a.cargo ?? "").localeCompare(b.cargo ?? "", "pt-BR") || a.nome.localeCompare(b.nome, "pt-BR"))
  const raizes = pessoas.filter(p => !p.chefe || !ids.has(p.chefe))
    .sort((a, b) => (a.area ?? "").localeCompare(b.area ?? "", "pt-BR") || a.nome.localeCompare(b.nome, "pt-BR"))
  const vistos = new Set()
  const no = p => { vistos.add(p.id); return { p, filhos: filhos(p.id).filter(f => !vistos.has(f.id)).map(no) } }
  return raizes.map(no)
}
const folhas = nd => (nd.filhos.length ? nd.filhos.reduce((t, f) => t + folhas(f), 0) : 1)
const nivel = nd => 1 + Math.max(0, ...nd.filhos.map(nivel))
const iniciais = nome => {
  const p = nome.trim().split(/\s+/).filter(x => x.length > 2)
  return ((p[0]?.[0] ?? "") + (p.length > 1 ? p[p.length - 1][0] : "")).toUpperCase()
}

function desenharArvores(pres, s, raizes, x, y, w, h, estilo) {
  if (!raizes.length) return
  const nFolhas = raizes.reduce((t, r) => t + folhas(r), 0), nNiveis = Math.max(...raizes.map(nivel))
  const slot = Math.min(3.6, w / nFolhas), wc = slot - 0.2
  const hc = Math.min(1.35, (h - (nNiveis - 1) * 0.3) / nNiveis), dy = nNiveis > 1 ? Math.min(hc + 0.6, (h - hc) / (nNiveis - 1)) : 0
  let livre = x + (w - slot * nFolhas) / 2
  const cards = [], linha = { color: "B5B9B3", width: 1.25 }
  const posicionar = (nd, d) => {
    const cy = y + d * dy
    if (!nd.filhos.length) { const cx = livre + slot / 2; livre += slot; cards.push({ nd, cx, cy }); return cx }
    const xs = nd.filhos.map(f => posicionar(f, d + 1))
    const cx = (xs[0] + xs[xs.length - 1]) / 2, ym = cy + hc + (dy - hc) / 2
    s.addShape(pres.shapes.LINE, { x: cx, y: cy + hc, w: 0, h: ym - cy - hc, line: linha })
    if (xs.length > 1) s.addShape(pres.shapes.LINE, { x: xs[0], y: ym, w: xs[xs.length - 1] - xs[0], h: 0, line: linha })
    xs.forEach(xf => s.addShape(pres.shapes.LINE, { x: xf, y: ym, w: 0, h: cy + dy - ym, line: linha }))
    cards.push({ nd, cx, cy })
    return cx
  }
  raizes.forEach(r => posicionar(r, 0))
  const pt = wc < 2.6 ? 10 : 11
  for (const { nd: { p }, cx, cy } of cards) {
    const st = estilo(p), x0 = cx - wc / 2
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: x0, y: cy, w: wc, h: hc, fill: { color: "FFFFFF" }, line: { color: st.borda, width: 1.25, dashType: st.tracejado ? "dash" : "solid" }, rectRadius: 0.1, ...(st.tracejado ? {} : { shadow: sombra() }) })
    const d = Math.min(0.6, hc - 0.55)
    s.addShape(pres.shapes.OVAL, { x: x0 + 0.15, y: cy + 0.13, w: d, h: d, fill: { color: st.tracejado ? "E7E9E6" : st.avatar }, line: { color: "FFFFFF", width: 1 } })
    s.addText(st.tracejado ? "?" : iniciais(p.nome), { x: x0 + 0.15, y: cy + 0.13, w: d, h: d, fontFace: F.semi, fontSize: 11, color: st.tracejado ? C.cinza : "FFFFFF", align: "center", valign: "middle", margin: 0, isTextBox: true })
    const sub = [p.cargo, p.detalhe].filter(t => t?.trim() && t.trim() !== p.nome.trim()).map(t => t.trim())
    s.addText([{ text: p.nome.trim(), options: { fontFace: F.semi, fontSize: pt + 0.5, color: C.slate, breakLine: sub.length > 0 } },
      ...sub.map((t, i) => ({ text: t, options: { fontFace: F.txt, fontSize: pt - 1.5, color: i ? C.cinza : C.carvao, breakLine: i < sub.length - 1 } }))],
    { x: x0 + 0.25 + d, y: cy + 0.05, w: wc - d - 0.33, h: hc - 0.45, valign: "middle", margin: 0, isTextBox: true, fit: "shrink" })
    // em que etapas a pessoa entra (pedido de 10/11/2026): FEL 1, FEL 2, FEL 3 e Execução, cheias onde está alocada
    const wp = (wc - 0.3) / 4
    ETAPAS.forEach(([id, rot], j) => {
      const tem = (p.fases ?? []).includes(id), px = x0 + 0.15 + j * wp
      s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: px, y: cy + hc - 0.34, w: wp - 0.06, h: 0.25, fill: { color: tem ? st.chip : "FFFFFF" }, line: { color: tem ? st.chip : C.linha, width: 0.75 }, rectRadius: 0.12 })
      s.addText(rot, { x: px, y: cy + hc - 0.34, w: wp - 0.06, h: 0.25, fontFace: F.semi, fontSize: 7.5, color: tem ? "FFFFFF" : "B5B9B3", align: "center", valign: "middle", margin: 0, isTextBox: true, fit: "shrink" })
    })
  }
}

function organograma(pres, ap, n) {
  const o = ap.organograma ?? {}
  const s = pres.addSlide()
  cabecalho(pres, s, n, "Organograma", "Quem faz o projeto acontecer")
  const equipe = arvores((o.equipe ?? []).map(p => ({ ...p, detalhe: p.empresa })))
  const partes = arvores((o.partes ?? []).map(p => ({ ...p, detalhe: p.area })))
  const nEq = Math.max(1, ...equipe.map(nivel)), nPa = partes.length ? Math.max(...partes.map(nivel)) : 0
  const y0 = 2.55, disp = H - 1.0 - y0 - 0.55 - (nPa ? 1.0 : 0)
  const hEq = nPa ? (disp * nEq) / (nEq + nPa) : disp, hPa = disp - hEq
  const rotulo = (t, y, cor) => {
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: X0, y, w: 3.6, h: 0.42, fill: { color: cor }, line: { color: cor }, rectRadius: 0.21 })
    s.addText(t, { x: X0, y, w: 3.6, h: 0.42, fontFace: F.semi, fontSize: 12, color: "FFFFFF", align: "center", valign: "middle", charSpacing: 2, margin: 0, isTextBox: true })
  }
  rotulo("EQUIPE DO PROJETO", y0, C.verde)
  desenharArvores(pres, s, equipe, X0, y0 + 0.55, LARG, hEq, p => (/^a definir$/i.test(p.empresa?.trim() ?? "") || !p.empresa?.trim()
    ? { borda: "B5B9B3", tracejado: true, chip: C.cinza } : { borda: C.verde, avatar: C.profundo, chip: C.verde }))
  if (nPa) {
    const yP = y0 + 0.55 + hEq + 0.45
    s.addShape(pres.shapes.LINE, { x: X0, y: yP - 0.22, w: LARG, h: 0, line: { color: C.linha, width: 1, dashType: "dash" } })
    rotulo("PARTES INTERESSADAS", yP, C.ambar)
    desenharArvores(pres, s, partes, X0, yP + 0.55, LARG, hPa, () => ({ borda: C.ambar, avatar: C.laranja, chip: C.ambar }))
  }
  s.addText([{ text: "FEL 1 · FEL 2 · FEL 3 · EXEC", options: { color: C.verde, fontFace: F.semi } }, { text: "  etapas em que a pessoa entra (cheias)        ", options: { color: C.cinza } }, { text: "- - -", options: { color: "B5B9B3" } }, { text: "  vaga a definir", options: { color: C.cinza } }],
    { x: 9.6, y: H - 0.62, w: 14.5, h: 0.36, fontFace: F.txt, fontSize: 11, margin: 0, isTextBox: true })
}

// 9. Plano: marcos em destaque e a linha do tempo grande
function plano(pres, ap, n) {
  const p = ap.plano ?? {}
  const s = pres.addSlide()
  cabecalho(pres, s, n, "Plano", "Do FEL 1 à implantação")
  const cr = p.cronograma ?? {}, fel1 = (cr.fases ?? [])[0]
  const fimExec = cr.implantacao?.etapas?.length ? cr.implantacao.etapas.map(e => e.fim).sort().pop() : cr.implantacao?.fim
  const inv = [...(p.fases ?? [])].filter(f => f.investimento).pop()
  const pc = v => `${v > 0 ? "+" : ""}${Math.round(v * 100)}%`
  const marcos = [
    ["INÍCIO DO FEL 1", fel1 ? mesCurto(fel1.inicio) : "-", fel1 ? `FEL 1 até ${mesCurto(fel1.fim)}` : "", C.verde],
    ["APROVAÇÃO", cr.aprovacao ? mesCurto(cr.aprovacao) : "-", "início da Execução", C.profundo],
    ["FIM DA EXECUÇÃO", fimExec ? mesCurto(fimExec) : "-", cr.implantacao?.etapas?.length ? `${cr.implantacao.etapas.length} etapas a partir da aprovação` : "", C.escuro],
    ["INVESTIMENTO ESTIMADO", inv ? usdMi(inv.investimento.valor) : "-", inv ? `${inv.rotulo}${inv.investimento.precisao ? ` · ${pc(inv.investimento.precisao.inferior)} / ${pc(inv.investimento.precisao.superior)}` : ""}` : "", C.laranja],
  ]
  const g = 0.35, wk = (LARG - 3 * g) / 4, yk = 2.6, hk = 1.85
  marcos.forEach(([rot, v, sub, cor], i) => {
    const x = X0 + i * (wk + g)
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y: yk, w: wk, h: hk, fill: { color: cor }, line: { color: cor }, rectRadius: 0.15, shadow: sombra() })
    s.addText(rot, { x: x + 0.4, y: yk + 0.22, w: wk - 0.8, h: 0.4, fontFace: F.semi, fontSize: 13, color: i === 3 ? "FFFFFF" : C.limaDig, charSpacing: 3, margin: 0, isTextBox: true })
    s.addText(v, { x: x + 0.4, y: yk + 0.6, w: wk - 0.8, h: 0.8, fontFace: F.forte, fontSize: 34, color: "FFFFFF", valign: "middle", margin: 0, isTextBox: true, fit: "shrink" })
    s.addText(sub, { x: x + 0.4, y: yk + 1.38, w: wk - 0.8, h: 0.35, fontFace: F.txt, fontSize: 13, color: "E8F0E6", margin: 0, isTextBox: true, fit: "shrink" })
  })
  const yt = yk + hk + 0.55
  linhaDoTempoFel(pres, s, { ...cr, rotuloMarca: "hoje", hLinhaMax: 1.3, fonte: 15 }, X0, yt, LARG, H - 1.1 - yt)
}

// 10. Próximos passos: uma coluna por frente, itens numerados em círculos
function proximos(pres, ap, n) {
  const s = pres.addSlide()
  cabecalho(pres, s, n, "Próximos passos", "O que vem agora")
  const grupos = (ap.proximos ?? []).filter(g => g.grupo?.trim() || limpos(g.itens).length)
  const cores = [C.verde, C.profundo, C.roxo, C.laranja]
  const g = 0.45, wc = (LARG - (grupos.length - 1) * g) / Math.max(1, grupos.length), y = 2.6, hc = H - 0.95 - y
  let k = 0
  grupos.forEach((gr, i) => {
    const x = X0 + i * (wc + g), cor = cores[i % 4]
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y, w: wc, h: hc, fill: { color: C.claro }, line: { color: C.claro }, rectRadius: 0.18 })
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y, w: wc, h: 1.0, fill: { color: cor }, line: { color: cor }, rectRadius: 0.18 })
    s.addShape(pres.shapes.RECTANGLE, { x, y: y + 0.6, w: wc, h: 0.4, fill: { color: cor }, line: { color: cor } })
    s.addText(gr.grupo?.trim().toUpperCase() || "", { x: x + 0.4, y, w: wc - 0.8, h: 1.0, fontFace: F.semi, fontSize: 19, color: "FFFFFF", charSpacing: 3, valign: "middle", margin: 0, isTextBox: true, fit: "shrink" })
    const itens = limpos(gr.itens), passo = Math.min(2.0, (hc - 1.4) / Math.max(1, itens.length))
    itens.forEach((t, j) => {
      const yy = y + 1.35 + j * passo
      k++
      s.addShape(pres.shapes.OVAL, { x: x + 0.35, y: yy, w: 0.62, h: 0.62, fill: { color: "FFFFFF" }, line: { color: cor, width: 2 } })
      s.addText(String(k), { x: x + 0.35, y: yy, w: 0.62, h: 0.62, fontFace: F.forte, fontSize: 14, color: cor, align: "center", valign: "middle", margin: 0, isTextBox: true })
      s.addText(t, { x: x + 1.2, y: yy - 0.05, w: wc - 1.55, h: passo - 0.1, fontFace: F.txt, fontSize: 19, color: C.slate, valign: "top", margin: 0, isTextBox: true, fit: "shrink" })
    })
  })
}

// 11. Encerramento: a floresta do Business Case
function encerramento(pres) {
  cobrir(pres.addSlide(), IMG(FOTOS.encerramento), 0, 0, W, H)
}

/** Todos os slides, capa inclusive. */
export function apresentacaoFel(pres, ap, mes) {
  FOTOS = lerFotos()
  capa(pres, ap, mes)
  let n = 1
  porQue(pres, ap, n++)
  contexto(pres, ap, n++)
  // sem nenhum processo preenchido o slide saía só com o cabeçalho: fica de fora, como o Investimento sem proposta
  if (etapasSituacao(ap).length) situacao(pres, ap, n++)
  premissas(pres, ap, n++)
  alternativa(pres, ap, n++)
  if (ap.escopo?.fornecedor?.etapas?.length) investimento(pres, ap, n++)
  organograma(pres, ap, n++)
  plano(pres, ap, n++)
  proximos(pres, ap, n++)
  encerramento(pres)
}
