// PPTX do report mensal de um cliente, no estilo do "Relatório Mensal" que era feito à mão
// (Report Mensal\2025\07 - jul\jul_Projetos.pptx): slide A3 (67,7 × 38,1 cm), títulos
// em verde, blocos com moldura fina e o nome "cortando" a borda, status com números grandes,
// curva física em barras + acumulado, fotos grandes, logo da empresa. Para bater o olho e ver tudo:
// capa (a mesma arte), visão geral do cliente (uma linha por projeto) e, em cada projeto, uma
// faixa de indicadores no topo.
// Recebe os dados prontos da tela e grava na mesma pasta dos reports antigos.

import fs from "node:fs"
import path from "node:path"
import { createRequire } from "node:module"
import { PASTA_REPORTS } from "./email.mjs"
import { arquivoMarca } from "./config.mjs"
import { apresentacaoFel } from "./apresentacao-fel.mjs"
import { layoutTextosFel } from "./layout-fel.mjs"
import { limparMd, runsMd } from "./markdown-texto.mjs"
import {
  VERDE, VERDE_CAPA, VERDE_ESC, LIMA, TINTA, TX, MUT, LN, VERMELHO, AMARELO,
  FAROL, LEGENDA, MESES, TIT, CORPO, W, H,
  rotulo, moedaSimb, curto, pct, dataCurta, dias, caminhoReport, indicadores, corDesvio, caber, tamanhoImagem, encaixar,
} from "./report-helpers.mjs"

export { VERDE, VERDE_CAPA, VERDE_ESC, LIMA, TINTA, TX, MUT, LN, VERMELHO, AMARELO, TIT, CORPO, W, H, rotulo, caminhoReport, indicadores, caber, tamanhoImagem, encaixar }

const PPTX = process.env.PPTXGEN_DIR ?? "pptxgenjs"
// arte da marca (logo, capa, folhas, selo): em config/marca (marca.arquivos), fora do repositório

/** Rodapé de classificação da informação (texto e formato do modelo). Exportado: a Apresentação do projeto usa o mesmo.
 *  `direita`: no canto inferior direito, alinhado à direita, para os slides em que o canto esquerdo é de foto
 *  (página do estudo em FEL e "Do que se trata" da Apresentação; decisão de 11/11/2026: "muda de lado"). */
export function classificacao(s, { direita = false } = {}) {
  s.addText([{ text: "Classificação da informação: Restrita", options: { breakLine: true } }, { text: "Grupo de Acesso: Destinatários deste e-mail" }],
    { x: direita ? W - 0.2 - 6 : 0.2, y: 14.42, w: 6, h: 0.45, fontFace: TIT, fontSize: 8, color: MUT, margin: 0, isTextBox: true, ...(direita ? { align: "right" } : {}) })
}
function rodape(pres, s) {
  classificacao(s)
  s.addImage({ path: arquivoMarca("reportLogo"), x: 24.1, y: 14.0, w: 2.35, h: 0.94 })
}

function titulo(s, texto, cliente) {
  s.addText(texto, { x: 0.25, y: 0.22, w: cliente ? 20.2 : 25.5, h: 0.95, fontFace: TIT, fontSize: 34, color: VERDE, margin: 0, valign: "middle", isTextBox: true, fit: "shrink" })
  if (cliente) s.addText(cliente, { x: 20.6, y: 0.18, w: 5.8, h: 0.95, fontFace: TIT, fontSize: 30, color: VERDE, align: "right", margin: 0, valign: "middle", isTextBox: true })
}

/** Bloco do modelo: moldura fina e o nome em verde "cortando" a borda de cima. */
function bloco(pres, s, nome, x, y, w, h) {
  s.addShape(pres.shapes.RECTANGLE, { x, y, w, h, fill: { color: "FFFFFF" }, line: { color: LN, width: 1 } })
  s.addText(nome, { x: x + 0.3, y: y - 0.28, w: 0.2 * nome.length + 0.5, h: 0.5, fontFace: CORPO, fontSize: 20, color: VERDE, fill: { color: "FFFFFF" }, margin: [0, 0.12, 0, 0.12], valign: "middle", isTextBox: true })
}
const dentro = (s, texto, x, y, w, h, opc = {}) => {
  // sem fonte fixa: a maior (até 15 pt) em que o texto cabe no quadro
  const ajuste = opc.fontSize ? { texto: texto || "-", fontSize: opc.fontSize } : caber(texto || "-", w - 0.6, h - 0.5)
  s.addText(ajuste.texto, { x: x + 0.3, y: y + 0.35, w: w - 0.6, h: h - 0.5, fontFace: CORPO, color: TX, valign: "top", margin: 0, isTextBox: true, ...opc, fontSize: ajuste.fontSize })
}
/**
 * Texto com markdown (07/12/2026) já medido pelo `caber` sem as marcações: trechos formatados; se o caber
 * precisou cortar com "…", vai o texto limpo cortado (nunca um ** aberto).
 */
const mdMedido = (original, ajuste) => {
  const cortou = ajuste.texto.endsWith("…") && !limparMd(original).trimEnd().endsWith("…")
  return cortou ? [{ text: ajuste.texto, options: {} }] : runsMd(String(original).trim(), { fontSize: ajuste.fontSize })
}
const lista = (itens, vazio = "-") => (itens?.length
  ? itens.map((t, i) => ({ text: t, options: { bullet: { indent: 16 }, breakLine: i < itens.length - 1, paraSpaceAfter: 4 } }))
  : [{ text: vazio, options: { color: MUT, italic: true } }])

function bolinha(pres, s, farol, x, y, d = 0.36) {
  s.addShape(pres.shapes.OVAL, { x, y, w: d, h: d, fill: { color: farol ? FAROL[farol] : "D9D9D9" }, line: { color: "FFFFFF", width: 1.5 } })
}

/** Cartão da faixa de indicadores: fundo verde bem claro, rótulo em cima, número grande. */
function cartao(pres, s, x, y, w, h, rotuloTxt, farol, legenda = LEGENDA[farol]) {
  s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y, w, h, fill: { color: TINTA }, line: { color: TINTA }, rectRadius: 0.12 })
  s.addText(rotuloTxt.toUpperCase(), { x: x + 0.3, y: y + 0.18, w: w - 1.2, h: 0.35, fontFace: CORPO, fontSize: 11, bold: true, color: MUT, charSpacing: 1, margin: 0, isTextBox: true })
  if (farol !== undefined) {
    bolinha(pres, s, farol, x + w - 0.62, y + 0.17, 0.4)
    if (farol) s.addText(legenda, { x: x + w - 2.6, y: y + 0.62, w: 2.3, h: 0.32, fontFace: CORPO, fontSize: 12, bold: true, color: FAROL[farol] === AMARELO ? "B7791F" : FAROL[farol], align: "right", margin: 0, isTextBox: true })
  }
}

/** Segurança e meio ambiente: vazio ou "não houve/sem ocorrência" = sem ocorrência; outro texto é o relato. */
const semOcorrencia = it => !it.seguranca?.trim() || /n[ãa]o houve|sem ocorr|nenhum/i.test(it.seguranca)

/** A faixa do topo de cada projeto: físico, prazo, custo e segurança e meio ambiente. */
function faixaIndicadores(pres, s, it) {
  const k = indicadores(it), st = it.status ?? {}
  const y = 1.3, h = 2.0, gap = 0.3, w = (W - 0.5 - 3 * gap) / 4
  const xs = [0, 1, 2, 3].map(i => 0.25 + i * (w + gap))

  // 1) avanço físico: rosca do realizado + número grande + previsto e desvio
  cartao(pres, s, xs[0], y, w, h, "Avanço físico")
  if (k.real !== undefined) {
    s.addChart(pres.ChartType.doughnut, [{ name: "Físico", labels: ["Realizado", "Falta"], values: [k.real, Math.max(0, 100 - k.real)] }], {
      x: xs[0] + 0.15, y: y + 0.45, w: 1.55, h: 1.5, holeSize: 68, chartColors: [VERDE, "DDE8DF"], showLegend: false, showValue: false, showPercent: false, showLabel: false, dataBorder: { pt: 0, color: "FFFFFF" },
    })
  }
  s.addText([
    { text: pct(k.real), options: { fontSize: 40, bold: true, color: VERDE_ESC, breakLine: true } },
    { text: `previsto ${pct(k.prev)}`, options: { fontSize: 13, color: TX, breakLine: true } },
    { text: k.desvioFisico === undefined ? "sem avanço informado" : `desvio ${k.desvioFisico >= 0 ? "+" : ""}${k.desvioFisico.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} p.p.`, options: { fontSize: 13, bold: true, color: corDesvio(k.desvioFisico, 5) } },
  ], { x: xs[0] + 1.85, y: y + 0.5, w: w - 2.0, h: 1.4, fontFace: CORPO, margin: 0, valign: "middle", isTextBox: true })

  // 2) prazo: tendência do término contra a linha de base
  cartao(pres, s, xs[1], y, w, h, "Prazo · término", st.prazo)
  s.addText([
    { text: dataCurta(k.tendencia), options: { fontSize: 34, bold: true, color: TX, breakLine: true } },
    { text: `base line ${dataCurta(k.baseline)}`, options: { fontSize: 13, color: TX, breakLine: true } },
    { text: k.desvioDias === undefined ? "sem data de término" : k.desvioDias === 0 ? "sem desvio" : `desvio ${k.desvioDias > 0 ? "+" : ""}${k.desvioDias} dias`, options: { fontSize: 13, bold: true, color: k.desvioDias === undefined ? MUT : k.desvioDias <= 0 ? VERDE_ESC : k.desvioDias <= 30 ? "B7791F" : VERMELHO } },
  ], { x: xs[1] + 0.3, y: y + 0.55, w: w - 0.6, h: 1.35, fontFace: CORPO, margin: 0, valign: "middle", isTextBox: true })

  // 3) custo: CFE grande, orçamento e over run, barra do consumo (real + compromisso)
  cartao(pres, s, xs[2], y, w, h, "Custo · CFE", st.custo)
  s.addText([
    { text: curto(k.cfe, k.moeda), options: { fontSize: 32, bold: true, color: TX, breakLine: true } },
    { text: `orçamento ${curto(it.orcamento?.budget, k.moeda)} · over run ${k.overRun === undefined ? "-" : `${(k.overRun * 100).toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`}`, options: { fontSize: 12, color: TX } },
  ], { x: xs[2] + 0.3, y: y + 0.5, w: w - 0.6, h: 1.0, fontFace: CORPO, margin: 0, valign: "middle", isTextBox: true })
  if (k.consumo !== undefined) {
    const bx = xs[2] + 0.3, bw = w - 0.6, by = y + 1.58
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: bx, y: by, w: bw, h: 0.16, fill: { color: "DDE8DF" }, line: { color: "DDE8DF" }, rectRadius: 0.08 })
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: bx, y: by, w: Math.max(0.16, Math.min(1, k.consumo) * bw), h: 0.16, fill: { color: k.consumo > 1 ? VERMELHO : VERDE }, line: { color: k.consumo > 1 ? VERMELHO : VERDE }, rectRadius: 0.08 })
    s.addText(`${Math.round(k.consumo * 100)}% do orçamento em real + compromisso`, { x: bx, y: by + 0.18, w: bw, h: 0.24, fontFace: CORPO, fontSize: 9, color: MUT, margin: 0, isTextBox: true })
  }

  // 4) segurança e meio ambiente: verde sem ocorrência; o relato, em vermelho
  const ok = semOcorrencia(it)
  cartao(pres, s, xs[3], y, w, h, "Segurança e meio ambiente", ok ? "verde" : "vermelho", ok ? "ok" : "ocorrência")
  s.addText(ok ? "Sem ocorrência" : it.seguranca, { x: xs[3] + 0.3, y: y + 0.55, w: w - 0.6, h: 1.35, fontFace: CORPO, fontSize: ok ? 24 : 14, bold: ok, color: ok ? VERDE_ESC : VERMELHO, margin: 0, valign: "middle", isTextBox: true, fit: "shrink" })
}

/** Curva física como no modelo: barras do avanço de cada mês + linhas do acumulado, e o desvio em destaque. */
function curvaFisica(pres, s, curva, k, x, y, w, h) {
  if (!curva?.length) return dentro(s, "Sem cronograma ou avanço físico informado.", x, y, w, h, { color: MUT, italic: true })
  const labels = curva.map(p => MESES[Number(p.mes.slice(5, 7)) - 1] + "/" + p.mes.slice(2, 4))
  const mensal = campo => curva.map((p, i) => (p[campo] === undefined || p[campo] === null ? null : Math.max(0, p[campo] - (i ? curva[i - 1][campo] ?? 0 : 0))))
  // cores bem distintas: barras do mês claras; previsto acumulado cinza-escuro tracejado; real acumulado verde forte
  s.addChart([
    { type: pres.ChartType.bar, data: [{ name: "Previsto no mês", labels, values: mensal("previsto") }, { name: "Real no mês", labels, values: mensal("realizado") }], options: { barGrouping: "clustered", chartColors: ["CFD5DC", "B9E4A4"], barGapWidthPct: 50 } },
    { type: pres.ChartType.line, data: [{ name: "Previsto acumulado", labels, values: curva.map(p => p.previsto ?? null) }], options: { chartColors: ["4D4D4D"], lineSize: 2.5, lineDash: "dash", lineDataSymbol: "none" } },
    { type: pres.ChartType.line, data: [{ name: "Real acumulado", labels, values: curva.map(p => p.realizado ?? null) }], options: { chartColors: [VERDE], lineSize: 4.5, lineDataSymbol: "circle", lineDataSymbolSize: 7 } },
  ], {
    x: x + 0.15, y: y + 0.4, w: w - 0.3, h: h - 0.5, displayBlanksAs: "gap", valAxisMaxVal: 100, valAxisMinVal: 0, valAxisLabelFormatCode: "0\"%\"",
    showLegend: true, legendPos: "b", legendFontSize: 11, legendFontFace: CORPO, catAxisLabelFontSize: 10, valAxisLabelFontSize: 10, catAxisLabelFontFace: CORPO, valAxisLabelFontFace: CORPO,
    catAxisLabelFrequency: curva.length > 14 ? 2 : 1, catAxisLabelColor: "595959", valAxisLabelColor: "595959", valGridLine: { color: "EDEDED", size: 0.75 }, catGridLine: { style: "none" },
  })
  if (k.desvioFisico !== undefined) {
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: x + 1.3, y: y + 0.55, w: 2.0, h: 0.9, fill: { color: "FFFFFF" }, line: { color: LN, width: 0.75 }, rectRadius: 0.08, shadow: { type: "outer", color: "BFBFBF", opacity: 0.4, blur: 4, offset: 1.5, angle: 90 } })
    s.addText([{ text: `${k.desvioFisico >= 0 ? "+" : ""}${k.desvioFisico.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} p.p.`, options: { fontSize: 18, bold: true, color: corDesvio(k.desvioFisico, 5), breakLine: true } }, { text: "Desvio do projeto", options: { fontSize: 10, color: MUT } }],
      { x: x + 1.3, y: y + 0.55, w: 2.0, h: 0.9, fontFace: CORPO, align: "center", valign: "middle", margin: 0, isTextBox: true })
  }
}

const COR_PONTE = { orcamento: "7F7F7F", real: VERDE_ESC, pedidos: "7CB342", rcs: "E8A33D", saldo: "1F6FB2" }

/**
 * Bridge (cascata) do custo: Orçamento → − Real → − Pedidos → − RCs → Saldo, com o valor em cada
 * degrau. O compromisso do SAP já inclui as RCs: pedidos = compromisso − RCs ainda sem pedido.
 * Desenhado com formas (o pptxgenjs não tem cascata nativa): fica limpo e com as cores do report.
 */
function ponteCusto(pres, s, it, x, y, w, h) {
  const o = it.orcamento ?? {}, moeda = o.moeda
  if (!o.temDados && !o.budget) return dentro(s, "Sem dado do SAP para este PEP.", x, y, w, h, { color: MUT, italic: true })
  const B = o.budget ?? 0, R = o.real ?? 0, comp = o.compromisso ?? 0
  const C = Math.min(o.rcsSemPedido ?? 0, comp), P = comp - C, S = B - R - comp
  const passos = [
    { rot: "Orçamento", de: 0, ate: B, cor: COR_PONTE.orcamento, txt: curto(B, moeda) },
    { rot: "Real", de: B - R, ate: B, cor: COR_PONTE.real, txt: `− ${curto(R, moeda)}` },
    { rot: "Pedidos", de: B - R - P, ate: B - R, cor: COR_PONTE.pedidos, txt: `− ${curto(P, moeda)}` },
    { rot: "RCs", de: B - R - P - C, ate: B - R - P, cor: COR_PONTE.rcs, txt: `− ${curto(C, moeda)}` },
    { rot: S < 0 ? "Estouro" : "Saldo", de: Math.min(0, S), ate: Math.max(0, S), cor: S < 0 ? VERMELHO : COR_PONTE.saldo, txt: curto(S, moeda), destaque: true },
  ]
  const max = Math.max(B, R + comp), min = Math.min(0, S)
  const top = y + 0.75, plotH = h - 1.45, base = top + plotH
  const escala = plotH / Math.max(1, max - min)
  const yDe = v => top + (max - v) * escala
  const pw = w - 0.8, slot = pw / passos.length, bw = slot * 0.6
  passos.forEach((p, i) => {
    const bx = x + 0.4 + i * slot + (slot - bw) / 2
    const y1 = yDe(Math.max(p.de, p.ate)), alt = Math.max(0.03, Math.abs(p.ate - p.de) * escala)
    s.addShape(pres.shapes.RECTANGLE, { x: bx, y: y1, w: bw, h: alt, fill: { color: p.cor }, line: { color: p.cor } })
    s.addText(p.txt, { x: bx - 0.35, y: y1 - 0.36, w: bw + 0.7, h: 0.32, fontFace: CORPO, fontSize: p.destaque ? 14 : 12, bold: true, color: p.cor === COR_PONTE.orcamento ? TX : p.cor, align: "center", margin: 0, isTextBox: true, fit: "shrink" })
    s.addText(p.rot, { x: bx - 0.3, y: base + (min < 0 ? 0.05 + (0 - min) * escala : 0.08), w: bw + 0.6, h: 0.3, fontFace: CORPO, fontSize: 11, bold: !!p.destaque, color: "595959", align: "center", margin: 0, isTextBox: true })
    // ligação tracejada até o próximo degrau, na altura em que este termina
    const prox = passos[i + 1]
    if (prox && i < passos.length - 2) {
      const nivel = yDe(p.de)
      s.addShape(pres.shapes.LINE, { x: bx + bw, y: nivel, w: slot - bw, h: 0, line: { color: "A6A6A6", width: 0.75, dashType: "dash" } })
    }
  })
  s.addShape(pres.shapes.LINE, { x: x + 0.3, y: yDe(0), w: w - 0.6, h: 0, line: { color: "BFBFBF", width: 1 } })
  const ptax = moeda !== "BRL" && it.cambio?.usdBrl ? ` Valores em US$ (carteira do SAP); RCs em R$ pela PTAX${it.cambio.data ? ` de ${it.cambio.data.slice(8, 10)}/${it.cambio.data.slice(5, 7)}` : ""} (R$ ${it.cambio.usdBrl.toLocaleString("pt-BR", { minimumFractionDigits: 4 })}).` : ""
  s.addText(`Compromisso de ${curto(comp, moeda)} = pedidos + RCs ainda sem pedido. CFE ${curto(it.cfe ?? Math.max(B, R + comp), moeda)}.${ptax}`,
    { x: x + 0.3, y: y + h - 0.33, w: w - 0.6, h: 0.26, fontFace: CORPO, fontSize: 9, italic: true, color: MUT, margin: 0, isTextBox: true, fit: "shrink" })
}

/** As compras do projeto (RCs e pedidos), mais recentes primeiro; as criadas no mês do report em destaque. */
function blocoCompras(pres, s, it, x, y, w, h) {
  const compras = it.compras ?? []
  if (!compras.length) return dentro(s, "Nenhuma RC ou pedido neste PEP.", x, y, w, h, { color: MUT, italic: true })
  const moeda = it.orcamento?.moeda
  const linhas = Math.max(1, Math.floor((h - 0.75) / 0.3))
  const mostra = compras.slice(0, linhas)
  const th = t => ({ text: t, options: { bold: true, color: "595959", fill: { color: "F2F2F2" } } })
  const cel = (c, t, extra = {}) => ({ text: t, options: { color: TX, bold: c.noMes, ...extra } })
  const dt = d => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(2, 4)}` : "")
  s.addTable([
    ["Data", "Nº", "Item", `Valor (${moedaSimb(moeda)})`, "Situação"].map(th),
    ...mostra.map(c => [
      cel(c, dt(c.data)), cel(c, `${c.numero}${c.noMes ? "  ● novo" : ""}`, c.noMes ? { color: VERDE_ESC } : {}),
      cel(c, [c.descricao, c.fornecedor].filter(Boolean).join(" · ")), // RC em R$: o valor convertido e, embaixo, o original
      c.original ? { text: [{ text: curto(c.valor, moeda), options: { bold: c.noMes, color: TX, breakLine: true } }, { text: curto(c.original.valor, c.original.moeda), options: { fontSize: 8, color: MUT } }], options: { align: "right" } }
        : cel(c, curto(c.valor, moeda), { align: "right" }),
      cel(c, c.situacao, { color: /libera[çc][ãa]o/.test(c.situacao) ? "B7791F" : MUT }),
    ]),
  ], { x: x + 0.2, y: y + 0.35, w: w - 0.4, colW: [1.05, 1.75, w - 0.4 - 1.05 - 1.75 - 1.25 - 2.3, 1.25, 2.3], fontFace: CORPO, fontSize: 9.5, rowH: 0.3,
    border: { type: "solid", color: "E6E6E6", pt: 0.5 }, margin: [0.02, 0.06, 0.02, 0.06], valign: "middle" })
  if (compras.length > mostra.length) s.addText(`+ ${compras.length - mostra.length} compra(s) mais antiga(s)`, { x: x + 0.3, y: y + h - 0.32, w: w - 0.6, h: 0.25, fontFace: CORPO, fontSize: 9, italic: true, color: MUT, margin: 0, isTextBox: true })
}

/** Uma página A3 por projeto. */
function paginaProjeto(pres, it, cliente, fotos) {
  const s = pres.addSlide()
  s.background = { color: "FFFFFF" }
  titulo(s, `${it.pep ? `${it.pep} – ` : ""}${it.nome}`, cliente)
  faixaIndicadores(pres, s, it)
  const k = indicadores(it)

  // esquerda: objetivos, entregas | próximos passos (tabela verde do modelo), riscos
  const xe = 0.25, we = 16.5
  bloco(pres, s, "Objetivos", xe, 3.65, we, 1.85)
  dentro(s, it.objetivos, xe, 3.65, we, 1.85)
  const th = t => ({ text: t, options: { bold: true, color: "FFFFFF", fill: { color: VERDE }, align: "center", fontSize: 16 } })
  s.addTable([[th("Entregas"), th("Próximos Passos")], [{ text: lista(it.entregas, "Sem entregas no mês") }, { text: lista(it.proximos, "A definir") }]], {
    x: xe, y: 5.75, w: we, colW: [we / 2, we / 2], fontFace: CORPO, fontSize: (it.entregas?.length ?? 0) > 6 || (it.proximos?.length ?? 0) > 6 ? 12 : 14, color: TX, valign: "top",
    border: { type: "solid", color: LN, pt: 1 }, rowH: [0.45, 2.1], margin: [0.1, 0.15, 0.1, 0.15],
  })
  bloco(pres, s, ["Riscos / Ponto de atenção", it.apoio?.length && "Precisamos de vocês", it.comentarios && "Comentários"].filter(Boolean).join(" · "), xe, 8.6, we, 1.3)
  // os comentários do mês saem junto dos riscos (o bloco à direita virou "Compras do projeto");
  // o que o cliente precisa fazer vem logo depois dos riscos
  const textoRiscos = [it.riscos, it.apoio?.length ? `Precisamos de vocês: ${it.apoio.join("; ")}` : "", it.comentarios ? `Comentários: ${it.comentarios}` : ""].filter(Boolean).join("\n")
  dentro(s, textoRiscos || "Sem pontos de atenção no mês.", xe, 8.6, we, 1.3, textoRiscos ? {} : { color: MUT, italic: true })

  // direita: líder, comentários, curva financeira
  const xd = 17.1, wd = W - 0.25 - xd
  bloco(pres, s, "Líder do Projeto", xd, 3.65, wd, 0.95)
  dentro(s, it.lider, xd, 3.65, wd, 0.95, { fontSize: 17 })
  bloco(pres, s, "Custo do projeto (SAP)", xd, 4.95, wd, 2.75)
  ponteCusto(pres, s, it, xd, 4.95, wd, 2.75)
  bloco(pres, s, "Compras do projeto", xd, 8.0, wd, 1.9)
  blocoCompras(pres, s, it, xd, 8.0, wd, 1.9)

  // embaixo: curva de avanço físico e fotos, como no modelo
  bloco(pres, s, "Curva de avanço físico", 0.25, 10.25, 12.6, 3.6)
  curvaFisica(pres, s, it.curvaFisica, k, 0.25, 10.25, 12.6, 3.6)
  const xf = 13.15, wf = W - 0.25 - xf
  bloco(pres, s, "Fotos", xf, 10.25, wf, 3.6)
  if (fotos.length) {
    const n = Math.min(3, fotos.length), lw = (wf - 0.6 - (n - 1) * 0.25) / n
    // cada foto com a proporção dela, centralizada no seu espaço (nunca esticada)
    fotos.slice(0, 3).forEach((arq, i) => s.addImage({ path: arq, ...encaixar(tamanhoImagem(arq), xf + 0.3 + i * (lw + 0.25), 10.65, lw, 3.0) }))
  } else dentro(s, "Sem fotos neste mês.", xf, 10.25, wf, 3.6, { color: MUT, italic: true })
  rodape(pres, s)
}

/** Visão geral do cliente: uma linha por projeto com tudo o que importa, para bater o olho. */
function visaoGeral(pres, itens, cliente, mes) {
  const s = pres.addSlide()
  s.background = { color: "FFFFFF" }
  titulo(s, `Visão geral · ${rotulo(mes)}`, cliente)

  // resumo do cliente: quantos projetos e como estão, avanço médio, orçamento e o que pede atenção
  const ks = itens.map(indicadores)
  const faroisDe = it => Object.values(it.status ?? {}).filter(Boolean)
  const criticos = itens.filter(it => faroisDe(it).includes("vermelho")).length
  const atencao = itens.filter(it => !faroisDe(it).includes("vermelho") && faroisDe(it).includes("amarelo")).length
  const comFisico = ks.filter(k => k.real !== undefined)
  const media = l => (l.length ? l.reduce((a, b) => a + b, 0) / l.length : undefined)
  const budgetTotal = itens.reduce((a, it) => a + (it.orcamento?.budget ?? 0), 0)
  const gastoTotal = itens.reduce((a, it) => a + (it.orcamento?.real ?? 0) + (it.orcamento?.compromisso ?? 0), 0)
  const moeda = itens.find(it => it.orcamento?.moeda)?.orcamento?.moeda
  const yR = 1.3, hR = 1.75, gR = 0.3, wR = (W - 0.5 - 3 * gR) / 4
  const resumo = [
    { r: "Projetos", v: String(itens.length), d: `${itens.length - criticos - atencao} no plano · ${atencao} em atenção · ${criticos} crítico${criticos === 1 ? "" : "s"}`, cor: TX },
    { r: "Avanço físico médio", v: pct(media(comFisico.map(k => k.real))), d: `previsto ${pct(media(comFisico.map(k => k.prev).filter(v => v !== undefined)))}`, cor: VERDE_ESC },
    { r: "Orçamento dos projetos", v: curto(budgetTotal, moeda), d: budgetTotal ? `${Math.round((gastoTotal / budgetTotal) * 100)}% em real + compromisso` : "sem SAP", cor: TX },
    { r: "Pedem atenção", v: String(criticos + atencao), d: criticos + atencao ? itens.filter(it => faroisDe(it).some(f => f !== "verde")).map(it => it.nome).join(" · ") : "todos no plano", cor: criticos ? VERMELHO : atencao ? "B7791F" : VERDE_ESC },
  ]
  resumo.forEach((c, i) => {
    const x = 0.25 + i * (wR + gR)
    cartao(pres, s, x, yR, wR, hR, c.r)
    s.addText([{ text: c.v, options: { fontSize: 36, bold: true, color: c.cor, breakLine: true } }, { text: c.d, options: { fontSize: 12, color: TX } }],
      { x: x + 0.3, y: yR + 0.5, w: wR - 0.6, h: hR - 0.6, fontFace: CORPO, margin: 0, valign: "middle", isTextBox: true, fit: "shrink" })
  })

  const cols = [
    { t: "Projeto", w: 5.4 }, { t: "Destaque do mês", w: 3.2 }, { t: "Prazo", w: 1.4 }, { t: "Custo", w: 1.4 }, { t: "SMS", w: 1.4 },
    { t: "Avanço físico (realizado × previsto)", w: 6.2 }, { t: "Término (tendência)", w: 3.1 }, { t: "Orçamento · consumo", w: 3.6 },
  ]
  const x0 = 0.25, y0 = 3.35
  let x = x0
  for (const c of cols) {
    s.addText(c.t, { x: x + 0.1, y: y0, w: c.w - 0.2, h: 0.45, fontFace: CORPO, fontSize: 12, bold: true, color: MUT, margin: 0, valign: "bottom", align: c.t === "Projeto" || c.t === "Destaque do mês" ? "left" : "center", isTextBox: true })
    x += c.w
  }
  // "Precisamos de vocês" embaixo da tabela, só quando algum projeto pede algo ao cliente
  const pedidos = itens.flatMap(it => (it.apoio ?? []).map(a => ({ nome: it.nome, a })))
  const hApoio = pedidos.length ? Math.min(3.4, 0.75 + 0.36 * pedidos.length) : 0
  const linhaH = Math.min(2.0, (13.6 - (y0 + 0.6) - (hApoio ? hApoio + 0.25 : 0)) / Math.max(1, itens.length))
  itens.forEach((it, i) => {
    const y = y0 + 0.6 + i * linhaH, k = indicadores(it), st = it.status ?? {}
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: x0, y: y + 0.06, w: W - 0.5, h: linhaH - 0.12, fill: { color: i % 2 ? "FFFFFF" : TINTA }, line: { color: i % 2 ? LN : TINTA, width: 0.75 }, rectRadius: 0.1 })
    let cx = x0
    s.addText([{ text: it.nome, options: { bold: true, fontSize: 19, color: TX, breakLine: true } }, { text: it.pep ?? "", options: { fontSize: 13, color: MUT } }],
      { x: cx + 0.25, y: y + 0.1, w: cols[0].w - 0.4, h: linhaH - 0.2, fontFace: CORPO, margin: 0, valign: "middle", isTextBox: true, fit: "shrink" })
    cx += cols[0].w
    // o destaque do mês (o escrito ou a 1ª entrega), na maior fonte que cabe
    const dq = caber(it.destaque || "-", cols[1].w - 0.3, linhaH - 0.3, 14, 9)
    s.addText(dq.texto, { x: cx + 0.1, y: y + 0.15, w: cols[1].w - 0.3, h: linhaH - 0.3, fontFace: CORPO, fontSize: dq.fontSize, color: it.destaque ? TX : MUT, italic: !it.destaque, margin: 0, valign: "middle", isTextBox: true })
    cx += cols[1].w
    for (const f of [st.prazo, st.custo, semOcorrencia(it) ? "verde" : "vermelho"]) { bolinha(pres, s, f, cx + 0.7 - 0.22, y + linhaH / 2 - 0.22, 0.44); cx += 1.4 }
    // barra do físico: trilho, previsto (marca) e realizado
    const bw = cols[5].w - 1.6, bx = cx + 0.2, by = y + linhaH / 2 - 0.13
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: bx, y: by, w: bw, h: 0.26, fill: { color: "DDE8DF" }, line: { color: "DDE8DF" }, rectRadius: 0.13 })
    if (k.real !== undefined) s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: bx, y: by, w: Math.max(0.26, (k.real / 100) * bw), h: 0.26, fill: { color: VERDE }, line: { color: VERDE }, rectRadius: 0.13 })
    if (k.prev !== undefined) s.addShape(pres.shapes.RECTANGLE, { x: bx + (k.prev / 100) * bw - 0.025, y: by - 0.12, w: 0.05, h: 0.5, fill: { color: TX }, line: { color: TX } })
    s.addText([{ text: pct(k.real), options: { bold: true, fontSize: 19, color: VERDE_ESC, breakLine: true } }, { text: `prev. ${pct(k.prev)}`, options: { fontSize: 12, color: MUT } }],
      { x: bx + bw + 0.1, y: y + 0.1, w: 1.3, h: linhaH - 0.2, fontFace: CORPO, margin: 0, valign: "middle", isTextBox: true })
    cx += cols[5].w
    s.addText([{ text: dataCurta(k.tendencia), options: { bold: true, fontSize: 19, color: TX, breakLine: true } },
      { text: k.desvioDias ? `${k.desvioDias > 0 ? "+" : ""}${k.desvioDias} dias` : "no prazo", options: { fontSize: 12, bold: true, color: !k.desvioDias || k.desvioDias <= 0 ? VERDE_ESC : k.desvioDias <= 30 ? "B7791F" : VERMELHO } }],
    { x: cx, y: y + 0.1, w: cols[6].w, h: linhaH - 0.2, fontFace: CORPO, margin: 0, valign: "middle", align: "center", isTextBox: true })
    cx += cols[6].w
    s.addText([{ text: curto(it.orcamento?.budget, k.moeda), options: { bold: true, fontSize: 19, color: TX, breakLine: true } },
      { text: k.consumo === undefined ? "sem SAP" : `${Math.round(k.consumo * 100)}% consumido`, options: { fontSize: 12, color: k.consumo > 1 ? VERMELHO : MUT } }],
    { x: cx, y: y + 0.1, w: cols[7].w, h: linhaH - 0.2, fontFace: CORPO, margin: 0, valign: "middle", align: "center", isTextBox: true })
  })
  if (pedidos.length) {
    const ya = y0 + 0.6 + itens.length * linhaH + 0.25
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: x0, y: ya, w: W - 0.5, h: hApoio, fill: { color: "FFF8E1" }, line: { color: AMARELO, width: 1.5 }, rectRadius: 0.12 })
    s.addText("PRECISAMOS DE VOCÊS", { x: x0 + 0.3, y: ya + 0.15, w: 10, h: 0.35, fontFace: CORPO, fontSize: 12, bold: true, color: "B7791F", charSpacing: 1, margin: 0, isTextBox: true })
    const aj = caber(pedidos.map(p => `${p.nome}: ${p.a}`).join("\n"), W - 1.4, hApoio - 0.7, 15, 10)
    const linhas = aj.texto.split("\n")
    s.addText(linhas.flatMap((l, i) => { const [n, ...resto] = l.split(": "); return [{ text: `${n}: `, options: { bold: true, bullet: { indent: 14 } } }, { text: resto.join(": "), options: { breakLine: i < linhas.length - 1 } }] }),
      { x: x0 + 0.3, y: ya + 0.55, w: W - 1.1, h: hApoio - 0.7, fontFace: CORPO, fontSize: aj.fontSize, color: TX, margin: 0, valign: "top", isTextBox: true })
  }
  s.addText([{ text: "● ", options: { color: VERDE } }, { text: "no plano    ", options: { color: MUT } }, { text: "● ", options: { color: AMARELO } }, { text: "atenção    ", options: { color: MUT } }, { text: "● ", options: { color: VERMELHO } }, { text: "crítico    ", options: { color: MUT } }, { text: "▌", options: { color: TX } }, { text: " previsto no mês", options: { color: MUT } }],
    { x: 0.25, y: 13.75, w: 14, h: 0.4, fontFace: CORPO, fontSize: 12, margin: 0, isTextBox: true })
  rodape(pres, s)
}

// ================================================================ modelo novo (executivo)
// Desenhado com o usuário em 05/11/2026 (esboços v1 a v31): carteira simples (status + projeto com o
// destaque + prazo/custo/SMS) e página do projeto com o nome em destaque, faixa de indicadores, texto à
// esquerda (entregas, próximos passos, plano de recuperação só se atrasado, riscos, fotos) e gráficos à
// direita (a bridge do custo, aprovada, e a curva S). O modelo de cima fica de backup (modelo: "anterior").

/** Status da carteira: atrasado (prazo vermelho ou mais de 30 dias de desvio), atenção (amarelo) ou no prazo. Exportado para teste. */
export function situacaoPrazo(it) {
  const k = indicadores(it), p = it.status?.prazo
  if (p === "vermelho" || (k.desvioDias ?? 0) > 30) return "atrasado"
  if (p === "amarelo") return "atencao"
  return "no prazo"
}
const ETIQUETA = { atrasado: { t: "ATRASADO", c: VERMELHO }, atencao: { t: "ATENÇÃO", c: "B7791F" }, "no prazo": { t: "NO PRAZO", c: VERDE_ESC } }

/** Cabeçalho do modelo novo: linha pequena, título grande em verde, logo à direita, filete verde. */
export function cabecalhoNovo(pres, s, sobre, tituloTxt, direita) {
  s.addText(sobre.toUpperCase(), { x: 0.6, y: 0.35, w: 17, h: 0.35, fontFace: TIT, fontSize: 13, color: MUT, charSpacing: 2, margin: 0, isTextBox: true })
  s.addText(tituloTxt, { x: 0.6, y: 0.72, w: 17.5, h: 1.05, fontFace: TIT, fontSize: 40, bold: true, color: VERDE_ESC, margin: 0, valign: "middle", isTextBox: true, fit: "shrink" })
  direita?.()
  s.addImage({ path: arquivoMarca("reportLogo"), x: 23.7, y: 0.6, w: 2.35, h: 0.94 })
  s.addShape(pres.shapes.RECTANGLE, { x: 0, y: 1.95, w: W, h: 0.07, fill: { color: VERDE_ESC }, line: { color: VERDE_ESC } })
}

/** Título de seção: maiúsculas em negrito, com um filete embaixo. */
export function secaoNova(pres, s, texto, x, y, w, cor = VERDE_ESC) {
  s.addText(texto, { x, y, w, h: 0.4, fontFace: TIT, fontSize: 15, bold: true, color: cor, margin: 0, valign: "bottom", isTextBox: true })
  s.addShape(pres.shapes.LINE, { x, y: y + 0.45, w, h: 0, line: { color: TX, width: 1 } })
}

const legendaNova = (s, y) => s.addText([{ text: "● ", options: { color: VERDE } }, { text: "dentro da tolerância    ", options: { color: MUT } }, { text: "● ", options: { color: AMARELO } }, { text: "atenção    ", options: { color: MUT } }, { text: "● ", options: { color: VERMELHO } }, { text: "fora", options: { color: MUT } }],
  { x: 0.6, y, w: 14, h: 0.35, fontFace: TIT, fontSize: 11, margin: 0, isTextBox: true })

/** Carteira: uma linha por projeto com o status em palavra, o nome com o destaque do mês e prazo, custo e SMS. */
function carteiraNova(pres, itens, mes) {
  const s = pres.addSlide()
  s.background = { color: "FFFFFF" }
  cabecalhoNovo(pres, s, `Engenharia de projetos · ${rotulo(mes)}`, "Carteira de projetos")
  const x0 = 0.6, xr = W - 0.6, colB = 2.1, xs = [xr - 4.9, xr - 3.2, xr - 1.5]
  const y0 = 2.35
  s.addText("Status", { x: x0, y: y0, w: 3, h: 0.4, fontFace: TIT, fontSize: 13, color: MUT, margin: 0, valign: "bottom", isTextBox: true })
  s.addText("Projeto e destaque do mês", { x: x0 + colB + 0.6, y: y0, w: 12, h: 0.4, fontFace: TIT, fontSize: 13, color: MUT, margin: 0, valign: "bottom", isTextBox: true })
  ;["Prazo", "Custo", "SMS"].forEach((t, i) => s.addText(t, { x: xs[i] - 0.8, y: y0, w: 1.6, h: 0.4, fontFace: TIT, fontSize: 13, color: MUT, align: "center", margin: 0, valign: "bottom", isTextBox: true }))
  s.addShape(pres.shapes.LINE, { x: x0, y: y0 + 0.5, w: xr - x0, h: 0, line: { color: TX, width: 1.5 } })
  const linhaH = Math.min(1.75, (13.9 - (y0 + 0.6)) / Math.max(1, itens.length))
  itens.forEach((it, i) => {
    const y = y0 + 0.6 + i * linhaH, meio = y + linhaH / 2
    const et = ETIQUETA[situacaoPrazo(it)]
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: x0, y: meio - 0.3, w: colB, h: 0.6, fill: { color: et.c }, line: { color: et.c }, rectRadius: 0.06 })
    s.addText(et.t, { x: x0, y: meio - 0.3, w: colB, h: 0.6, fontFace: TIT, fontSize: 14, bold: true, color: "FFFFFF", align: "center", valign: "middle", margin: 0, isTextBox: true })
    const xt = x0 + colB + 0.6, wt = xs[0] - 1.2 - xt
    const dq = caber(limparMd(it.destaque || "-"), wt, Math.max(0.4, linhaH - 1.05), 16, 11)
    const dqRuns = it.destaque ? mdMedido(it.destaque, dq).map(r => ({ text: r.text, options: { fontSize: dq.fontSize, color: "4A4A4A", ...r.options } })) : []
    if (dqRuns.length) dqRuns[dqRuns.length - 1].options.breakLine = true
    s.addText([
      { text: it.nome, options: { fontSize: 22, bold: true, color: TX, breakLine: true } },
      // sem destaque escrito no mês: só o nome e o PEP (o "-" solto ficava estranho); com markdown formatado
      ...dqRuns,
      { text: it.pep ?? "", options: { fontSize: 11, color: MUT } },
    ], { x: xt, y: y + 0.08, w: wt, h: linhaH - 0.16, fontFace: TIT, margin: 0, valign: "middle", isTextBox: true, fit: "shrink" })
    const st = it.status ?? {}
    ;[st.prazo, st.custo, semOcorrencia(it) ? "verde" : "vermelho"].forEach((f, j) => bolinha(pres, s, f, xs[j] - 0.23, meio - 0.23, 0.46))
    s.addShape(pres.shapes.LINE, { x: x0, y: y + linhaH, w: xr - x0, h: 0, line: { color: LN, width: 0.75 } })
  })
  legendaNova(s, 14.45)
}

/** Curva S: avanço físico acumulado, previsto (tracejado) x realizado (verde). */
function curvaS(pres, s, curva, x, y, w, h) {
  if (!curva?.length) return dentro(s, "Sem cronograma ou avanço físico informado.", x - 0.3, y - 0.35, w + 0.6, h, { color: MUT, italic: true })
  const labels = curva.map(p => MESES[Number(p.mes.slice(5, 7)) - 1] + "/" + p.mes.slice(2, 4))
  s.addChart([
    { type: pres.ChartType.line, data: [{ name: "Previsto (linha de base)", labels, values: curva.map(p => p.previsto ?? null) }], options: { chartColors: ["7F7F7F"], lineSize: 2.5, lineDash: "dash", lineDataSymbol: "none" } },
    { type: pres.ChartType.line, data: [{ name: "Realizado", labels, values: curva.map(p => p.realizado ?? null) }], options: { chartColors: [VERDE_ESC], lineSize: 4.5, lineDataSymbol: "circle", lineDataSymbolSize: 7 } },
  ], {
    x, y, w, h, displayBlanksAs: "gap", valAxisMaxVal: 100, valAxisMinVal: 0, valAxisLabelFormatCode: "0\"%\"",
    showLegend: true, legendPos: "b", legendFontSize: 11, legendFontFace: TIT, catAxisLabelFontSize: 10, valAxisLabelFontSize: 10, catAxisLabelFontFace: TIT, valAxisLabelFontFace: TIT,
    catAxisLabelFrequency: curva.length > 14 ? 2 : 1, catAxisLabelColor: "595959", valAxisLabelColor: "595959", valGridLine: { color: "EDEDED", size: 0.75 }, catGridLine: { style: "none" },
  })
}

/** Página do projeto no modelo novo. */
function paginaProjetoNova(pres, it, mes, fotos) {
  const s = pres.addSlide()
  s.background = { color: "FFFFFF" }
  const k = indicadores(it), st = it.status ?? {}, sit = situacaoPrazo(it)
  cabecalhoNovo(pres, s, [it.pep && `PEP ${it.pep}`, it.fase && `fase ${it.fase}`, rotulo(mes)].filter(Boolean).join(" · "), it.nome, () => {
    // semáforos à esquerda do logo
    ;[["Prazo", st.prazo], ["Custo", st.custo], ["SMS", semOcorrencia(it) ? "verde" : "vermelho"]].forEach(([t, f], j) => {
      const x = 17.6 + j * 1.95
      s.addText(t, { x, y: 0.95, w: 1.2, h: 0.4, fontFace: TIT, fontSize: 15, color: TX, align: "right", margin: 0, valign: "middle", isTextBox: true })
      bolinha(pres, s, f, x + 1.3, 1.0, 0.3)
    })
  })

  // faixa de indicadores
  const yk = 2.15, hk = 1.45, wk = (W - 1.2) / 4
  const cel = (i, rot, v, cor, sub, corSub = MUT) => {
    const x = 0.6 + i * wk
    if (i) s.addShape(pres.shapes.LINE, { x, y: yk + 0.1, w: 0, h: hk - 0.2, line: { color: LN, width: 0.75 } })
    s.addText([{ text: rot.toUpperCase(), options: { fontSize: 12, color: MUT, charSpacing: 1, breakLine: true } }, { text: v, options: { fontSize: 28, bold: true, color: cor, breakLine: true } }, { text: sub, options: { fontSize: 12, color: corSub } }],
      { x: x + (i ? 0.35 : 0), y: yk, w: wk - 0.5, h: hk, fontFace: TIT, margin: 0, valign: "middle", isTextBox: true, fit: "shrink" })
  }
  cel(0, "Avanço físico", k.real === undefined ? "-" : `${pct(k.real)}  / ${pct(k.prev)} prev.`, TX,
    k.desvioFisico === undefined ? "sem avanço informado" : `desvio ${k.desvioFisico >= 0 ? "+" : ""}${k.desvioFisico.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} p.p.`, corDesvio(k.desvioFisico, 5))
  cel(1, "Término (tendência)", dataCurta(k.tendencia), sit === "atrasado" ? VERMELHO : TX,
    k.desvioDias === undefined ? "sem data de término" : k.desvioDias > 0 ? `+${k.desvioDias} d sobre a linha de base` : "no prazo da linha de base", k.desvioDias > 30 ? VERMELHO : MUT)
  cel(2, "Custo final estimado", curto(k.cfe, k.moeda), TX, `over run ${k.overRun === undefined ? "-" : `${(k.overRun * 100).toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`}`)
  const ok = semOcorrencia(it)
  cel(3, "SMS", ok ? "0" : "1", ok ? TX : VERMELHO, ok ? "ocorrências no mês" : caber(it.seguranca, wk - 0.5, 0.4, 12, 9).texto, ok ? MUT : VERMELHO)
  s.addShape(pres.shapes.LINE, { x: 0.6, y: yk + hk + 0.05, w: W - 1.2, h: 0, line: { color: LN, width: 0.75 } })

  // colunas: texto (~60%) e gráficos (~40%)
  const y0 = yk + hk + 0.35, yFim = 14.35
  const xl = 0.6, wl = (W - 1.2) * 0.6 - 0.4, xr = xl + wl + 0.8, wr = W - 0.6 - xr
  let y = y0
  const wm = (wl - 0.6) / 2
  secaoNova(pres, s, "ENTREGAS DO MÊS", xl, y, wm)
  secaoNova(pres, s, "PRÓXIMOS PASSOS", xl + wm + 0.6, y, wm)
  const listaTxt = (itens, vazio) => (itens?.length ? itens.map(t => `• ${t}`).join("\n") : vazio)
  const hEP = 2.0
  // markdown (07/12/2026): mede sem as marcações e escreve formatado, as duas colunas na mesma fonte
  const tEnt = listaTxt(it.entregas, "Sem entregas no mês"), tProx = listaTxt(it.proximos, "A definir")
  const ent = caber(limparMd(tEnt), wm, hEP, 14, 10), prox = caber(limparMd(tProx), wm, hEP, 14, 10)
  const fEP = Math.min(ent.fontSize, prox.fontSize)
  s.addText(mdMedido(tEnt, { ...ent, fontSize: fEP }), { x: xl, y: y + 0.55, w: wm, h: hEP, fontFace: TIT, fontSize: fEP, color: it.entregas?.length ? TX : MUT, valign: "top", margin: 0, isTextBox: true })
  s.addText(mdMedido(tProx, { ...prox, fontSize: fEP }), { x: xl + wm + 0.6, y: y + 0.55, w: wm, h: hEP, fontFace: TIT, fontSize: fEP, color: it.proximos?.length ? TX : MUT, valign: "top", margin: 0, isTextBox: true })
  y += 0.55 + hEP + 0.25

  // plano de recuperação: só quando o prazo está fora (e há algo escrito)
  const rec = it.recuperacao ?? {}
  const acoes = (rec.acoes ?? []).filter(a => a?.acao?.trim()).slice(0, 4)
  if (sit === "atrasado" && (rec.causa?.trim() || acoes.length)) {
    const hR = 1.15 + (acoes.length ? 0.42 + acoes.length * 0.38 : 0)
    s.addShape(pres.shapes.RECTANGLE, { x: xl, y, w: wl, h: hR, fill: { color: "FDF6F6" }, line: { color: VERMELHO, width: 1 } })
    s.addShape(pres.shapes.RECTANGLE, { x: xl, y, w: 0.1, h: hR, fill: { color: VERMELHO }, line: { color: VERMELHO } })
    s.addText(`PLANO DE RECUPERAÇÃO${k.desvioDias > 0 ? ` · prazo +${k.desvioDias} d` : ""}`, { x: xl + 0.35, y: y + 0.12, w: wl * 0.55, h: 0.4, fontFace: TIT, fontSize: 15, bold: true, color: VERMELHO, margin: 0, valign: "middle", isTextBox: true })
    if (rec.novaData) {
      const ganho = k.tendencia ? dias(rec.novaData, k.tendencia) : undefined
      s.addText([{ text: "nova data comprometida: ", options: { color: TX } }, { text: dataCurta(rec.novaData), options: { bold: true, color: TX } }, ...(ganho > 0 ? [{ text: ` (−${ganho} d)`, options: { color: MUT } }] : [])],
        { x: xl + wl * 0.5, y: y + 0.12, w: wl * 0.5 - 0.3, h: 0.4, fontFace: TIT, fontSize: 13, align: "right", margin: 0, valign: "middle", isTextBox: true })
    }
    if (rec.causa?.trim()) s.addText([{ text: "Causa: ", options: { bold: true } }, { text: rec.causa.trim() }], { x: xl + 0.35, y: y + 0.55, w: wl - 0.7, h: 0.45, fontFace: TIT, fontSize: 12.5, color: "4A4A4A", margin: 0, valign: "middle", isTextBox: true, fit: "shrink" })
    if (acoes.length) {
      const th = t => ({ text: t, options: { bold: true, color: MUT } })
      s.addTable([
        [th("Ação"), th("Responsável"), th("Até"), { text: "Recupera", options: { bold: true, color: MUT, align: "right" } }],
        ...acoes.map(a => [a.acao, a.responsavel ?? "", a.ate ? dataCurta(a.ate) : "", { text: a.dias ? `${a.dias} d` : "", options: { align: "right", bold: true } }]),
      ], { x: xl + 0.3, y: y + 1.05, w: wl - 0.6, colW: [wl - 0.6 - 2.4 - 1.3 - 1.2, 2.4, 1.3, 1.2], fontFace: TIT, fontSize: 12, color: TX, rowH: 0.38,
        border: [{ type: "none" }, { type: "none" }, { type: "solid", color: "F0DCDC", pt: 0.5 }, { type: "none" }], margin: [0.02, 0.05, 0.02, 0.05], valign: "middle" })
    }
    y += hR + 0.3
  }

  // riscos
  secaoNova(pres, s, "RISCOS", xl, y, wl, VERMELHO)
  const tRs = it.riscos?.trim() || "Sem pontos de atenção no mês."
  const rs = caber(limparMd(tRs), wl, 0.95, 13, 10)
  s.addText(mdMedido(tRs, rs), { x: xl, y: y + 0.55, w: wl, h: 0.95, fontFace: TIT, fontSize: rs.fontSize, color: it.riscos?.trim() ? TX : MUT, italic: !it.riscos?.trim(), valign: "top", margin: 0, isTextBox: true })
  y += 0.55 + 0.95 + 0.25

  // registro fotográfico: até 3, cada uma na proporção dela (nunca esticada), no espaço que sobrou
  secaoNova(pres, s, "REGISTRO FOTOGRÁFICO DO MÊS", xl, y, wl)
  const hF = Math.max(1.2, yFim - (y + 0.6)), wF = Math.min((wl - 0.6) / 3, hF * 4 / 3)
  if (fotos.length) fotos.slice(0, 3).forEach((arq, i) => s.addImage({ path: arq, ...encaixar(tamanhoImagem(arq), xl + i * (wF + 0.3), y + 0.6, wF, hF) }))
  else s.addText("Sem fotos neste mês.", { x: xl, y: y + 0.6, w: wl, h: 0.4, fontFace: TIT, fontSize: 12, italic: true, color: MUT, margin: 0, isTextBox: true })

  // direita: custo do projeto (a bridge aprovada) e, embaixo, a curva S
  secaoNova(pres, s, "CUSTO DO PROJETO (SAP)", xr, y0, wr)
  ponteCusto(pres, s, it, xr - 0.2, y0 + 0.3, wr + 0.4, 4.9)
  const yC = y0 + 5.5
  secaoNova(pres, s, "CURVA S · AVANÇO FÍSICO ACUMULADO", xr, yC, wr)
  curvaS(pres, s, it.curvaFisica, xr, yC + 0.6, wr, yFim - (yC + 0.6))
}

// ---------------------------------------------------------------------------
// Página de um estudo em FEL (Gestão FEL), no mesmo visual do modelo novo.
// Os números chegam prontos do app da Gestão FEL (já em US$); aqui só desenha.
const GATE = { pendente: { t: "pendente", c: MUT }, aprovado: { t: "aprovado", c: VERDE_ESC }, reprovado: { t: "reprovado", c: VERMELHO } }
export const mesCurto = m => (m ? `${MESES[Number(m.slice(5, 7)) - 1]}/${m.slice(2, 4)}` : "-")
// custo de FEL fica na casa dos mil; CAPEX e escopo, dos milhões
export const usdMi = n => (!n ? "-" : Math.abs(n) >= 1e6 ? `US$ ${(n / 1e6).toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} mi` : `US$ ${Math.round(n / 1e3).toLocaleString("pt-BR")} mil`)

// escopo de implantação e investimento estimado saem em euro (pedido de 10/11/2026); sem o valor em €, US$
export const eurMi = n => (!n ? "-" : Math.abs(n) >= 1e6 ? `€ ${(n / 1e6).toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} mi` : `€ ${Math.round(n / 1e3).toLocaleString("pt-BR")} mil`)
const emEur = (eur, usd) => (eur != null ? eurMi(eur) : usdMi(usd))

/** Linha do tempo do estudo (Gantt por mês): FELs com gate (◆), implantação, aprovação e o mês do report. */
// cor da barra pela situação no mês do report: concluída (fim antes do mês), em andamento, a iniciar
// engenharia de cada FEL, escrita dentro da barra (pedido de 10/11/2026)
const TIPO_ENG_FEL = { FEL2: "Conceitual", FEL3: "Básica" }
// faixa de precisão do investimento estimado: " · -30% / +50%" (vazio sem faixa)
const variacao = p => {
  if (!p || (!p.inferior && !p.superior)) return ""
  const pc = v => `${v > 0 ? "+" : ""}${Math.round(v * 100)}%`
  return ` · ${pc(p.inferior)} / ${pc(p.superior)}`
}
const COR_SITUACAO = { concluida: VERDE_ESC, andamento: LIMA, futura: "BFBFBF" }
const situacaoNoMes = (ini, fim, mes) => (!mes ? "futura" : fim < mes ? "concluida" : ini <= mes ? "andamento" : "futura")
const idxMes = m => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1
export function linhaDoTempoFel(pres, s, cr, x, y, w, h) {
  const corDe = (ini, fim) => COR_SITUACAO[situacaoNoMes(ini, fim, cr?.mesReport)]
  // fonte das barras e datas (9 pt no report; a Apresentação usa maior, com linhas mais altas)
  const fz = cr?.fonte ?? 9
  const linhas = [
    ...(cr?.fases ?? []).map(f => ({ rot: f.id.replace("FEL", "FEL "), ini: f.inicio, fim: f.fim, cor: corDe(f.inicio, f.fim), sub: TIPO_ENG_FEL[f.id], gate: f.gate, gateOk: f.gateStatus === "aprovado" })),
    // Execução quebrada nas etapas do fornecedor (quando há), senão uma barra só
    ...(cr?.implantacao?.etapas?.length
      ? cr.implantacao.etapas.map(e => ({ rot: "Execução", rot2: `Etapa ${e.ordem}`, ini: e.inicio, fim: e.fim, cor: corDe(e.inicio, e.fim), sub: `${e.meses} meses · ${e.nome}` }))
      : cr?.implantacao ? [{ rot: "Execução", ini: cr.implantacao.inicio, fim: cr.implantacao.fim, cor: corDe(cr.implantacao.inicio, cr.implantacao.fim), sub: `${cr.implantacao.meses} meses` }] : []),
  ]
  if (!linhas.length) return dentro(s, "Defina as datas das fases para ver a linha do tempo.", x - 0.3, y - 0.35, w + 0.6, h, { color: MUT, italic: true })
  const m0 = Math.min(...linhas.map(l => idxMes(l.ini))), m1 = Math.max(...linhas.map(l => idxMes(l.fim)), cr.aprovacao ? idxMes(cr.aprovacao) : 0)
  const n = m1 - m0 + 1
  const xl = x + 1.6, wg = w - 1.7, wm = wg / n
  const xm = (m, frac = 0) => xl + (idxMes(m) - m0 + frac) * wm
  const yEixo = y + 0.05, yl0 = y + 0.55, hl = Math.min(cr.hLinhaMax ?? 0.62, (h - 1.0) / linhas.length)
  // eixo: anos e trimestres
  for (let i = 0; i < n; i++) {
    const t = m0 + i, mm = t % 12, ano = Math.floor(t / 12)
    if (mm % 3 === 0) {
      s.addText(MESES[mm], { x: xl + i * wm - 0.3, y: yEixo + 0.22, w: 0.6, h: 0.22, fontFace: TIT, fontSize: 9, color: MUT, align: "center", margin: 0, isTextBox: true })
      s.addShape(pres.shapes.LINE, { x: xl + i * wm, y: yl0 - 0.05, w: 0, h: hl * linhas.length + 0.1, line: { color: "EDEDED", width: 0.75 } })
    }
    if (mm === 0 || i === 0) s.addText(String(ano), { x: xl + i * wm, y: yEixo - 0.05, w: 0.8, h: 0.25, fontFace: TIT, fontSize: 10, bold: true, color: TX, margin: 0, isTextBox: true })
  }
  linhas.forEach((l, i) => {
    const yy = yl0 + i * hl, xb = xm(l.ini), wb = Math.max(0.05, xm(l.fim, 1) - xb)
    s.addText(l.rot2 ? [{ text: l.rot, options: { breakLine: true } }, { text: l.rot2, options: { bold: false } }] : l.rot, { x, y: yy, w: 1.5, h: hl, fontFace: TIT, fontSize: fz + 3, bold: true, color: TX, margin: 0, valign: "middle", isTextBox: true })
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: xb, y: yy + hl * 0.22, w: wb, h: hl * 0.56, fill: { color: l.cor }, line: { color: l.cor }, rectRadius: 0.06 })
    // dentro da barra: meses e nome da etapa; fora, depois dela, só as datas (como nas FELs).
    // Barra curta demais para o texto: ele vai junto com as datas, fora.
    const larg = (t, pt) => (t.length * pt * 0.5) / 72 + 0.2
    const dentroCabe = l.sub && (l.sub.length * fz * 0.44) / 72 <= wb - 0.3
    if (dentroCabe) s.addText(l.sub, { x: xb + 0.15, y: yy + hl * 0.22, w: wb - 0.2, h: hl * 0.56, fontFace: TIT, fontSize: fz, bold: true, color: l.cor === COR_SITUACAO.futura ? TX : "FFFFFF", margin: 0, valign: "middle", isTextBox: true, fit: "shrink" })
    const per = `${mesCurto(l.ini)} a ${mesCurto(l.fim)}${l.sub && !dentroCabe ? ` · ${l.sub}` : ""}`
    // sem espaço até a borda depois da barra: as datas vão antes dela
    const wTxt = Math.min(4.2 * fz / 9, larg(per, fz)), xDepois = xb + wb + (l.gate ? 0.22 : 0.08)
    if (xDepois + wTxt <= x + w) s.addText(per, { x: xDepois, y: yy, w: wTxt, h: hl, fontFace: TIT, fontSize: fz, color: MUT, margin: 0, valign: "middle", isTextBox: true })
    else s.addText(per, { x: xb - 0.08 - wTxt, y: yy, w: wTxt, h: hl, fontFace: TIT, fontSize: fz, color: MUT, align: "right", margin: 0, valign: "middle", isTextBox: true })
    if (l.gate) {
      const xg = xm(l.gate.slice(0, 7), (Number(l.gate.slice(8, 10)) - 0.5) / 31)
      s.addShape(pres.shapes.DIAMOND, { x: xg - 0.13, y: yy + hl / 2 - 0.13, w: 0.26, h: 0.26, fill: { color: l.gateOk ? VERDE_ESC : MUT }, line: { color: "FFFFFF", width: 1 } })
    }
  })
  const yBase = yl0 + hl * linhas.length
  // aprovação e mês do report: linhas verticais tracejadas com rótulo embaixo
  const marca = (m, rot, cor, dx = 0) => {
    const xv = xm(m, 0.5)
    s.addShape(pres.shapes.LINE, { x: xv, y: yl0 - 0.1, w: 0, h: yBase - yl0 + 0.2, line: { color: cor, width: 1.5, dashType: "dash" } })
    s.addText(rot, { x: xv - 1.2 + dx, y: yBase + 0.12, w: 2.4, h: 0.28, fontFace: TIT, fontSize: 10, bold: true, color: cor, align: "center", margin: 0, isTextBox: true })
  }
  if (cr.mesReport && idxMes(cr.mesReport) >= m0 && idxMes(cr.mesReport) <= m1) marca(cr.mesReport, `${cr.rotuloMarca ?? "report"} ${mesCurto(cr.mesReport)}`, VERMELHO)
  if (cr.aprovacao) marca(cr.aprovacao, `aprovação ${mesCurto(cr.aprovacao)}`, VERDE_ESC)
  const leg = (cor, simb, t) => [{ text: `${simb} `, options: { color: cor } }, { text: `${t}     `, options: { color: MUT } }]
  s.addText([...leg(COR_SITUACAO.concluida, "■", "concluída"), ...leg(COR_SITUACAO.andamento, "■", "em andamento"), ...leg(COR_SITUACAO.futura, "■", "a iniciar"),
    ...leg(VERDE_ESC, "◆", "gate aprovado"), ...leg(MUT, "◆", "gate pendente")],
    { x, y: yBase + 0.5, w: w, h: 0.28, fontFace: TIT, fontSize: 9, margin: 0, isTextBox: true })
}

function paginaFel(pres, it, mes, fotos) {
  const s = pres.addSlide()
  s.background = { color: "FFFFFF" }
  // rodapé de classificação do lado direito: no esquerdo ficam as imagens do mês e as legendas
  classificacao(s, { direita: true })
  const st = it.status ?? {}, k = it.kpi ?? {}
  cabecalhoNovo(pres, s, it.sobre || rotulo(mes), it.nome, () => {
    ;[["Prazo", st.prazo], ["Custo", st.custo]].forEach(([t, f], j) => {
      const x = 19.55 + j * 1.95
      s.addText(t, { x, y: 0.95, w: 1.2, h: 0.4, fontFace: TIT, fontSize: 15, color: TX, align: "right", margin: 0, valign: "middle", isTextBox: true })
      bolinha(pres, s, f, x + 1.3, 1.0, 0.3)
    })
  })

  // faixa de indicadores: fase atual, gate e custo (entregáveis concluídos saiu a pedido, 10/11/2026)
  const yk = 2.15, hk = 1.45, wk = (W - 1.2) / 3
  const cel = (i, rot, v, cor, sub, corSub = MUT) => {
    const x = 0.6 + i * wk
    if (i) s.addShape(pres.shapes.LINE, { x, y: yk + 0.1, w: 0, h: hk - 0.2, line: { color: LN, width: 0.75 } })
    s.addText([{ text: rot.toUpperCase(), options: { fontSize: 12, color: MUT, charSpacing: 1, breakLine: true } }, { text: v, options: { fontSize: 28, bold: true, color: cor, breakLine: true } }, { text: sub, options: { fontSize: 12, color: corSub } }],
      { x: x + (i ? 0.35 : 0), y: yk, w: wk - 0.5, h: hk, fontFace: TIT, margin: 0, valign: "middle", isTextBox: true, fit: "shrink" })
  }
  cel(0, "Fase atual", k.fase || "-", VERDE_ESC, k.faseSub || "")
  // Execução não tem gate (spec 2026-11-09)
  if (k.gate) {
    const g = k.gate, gs = GATE[g.status] ?? GATE.pendente
    cel(1, `Gate ${g.fel ?? ""}`.trim(), g.data ? dataCurta(g.data) : "Data a ser definida", g.vencido ? VERMELHO : TX, g.vencido ? "data vencida, gate pendente" : `gate ${gs.t}`, g.vencido ? VERMELHO : gs.c)
  } else cel(1, "Gate", "não se aplica", MUT, "a Execução não tem gate")
  // custo da etapa atual: aprovado x orçado na etapa anterior (sem contingência, contingência à parte); sem realizado
  const c = k.custo ?? {}
  const acima = c.orcado != null && c.aprovado > 0 && c.orcado > c.aprovado
  const etapa = c.etapa ?? "etapa", doDa = /^FEL/.test(etapa) ? "do" : "da"
  cel(2, `Custo ${doDa} ${etapa}`, c.aprovado ? `${usdMi(c.aprovado)} aprovado` : c.previsto ? `${usdMi(c.previsto)} a aprovar` : `Sem verba para ${etapa}`, acima ? VERMELHO : TX,
    c.orcado != null ? `${c.rotulo}: ${usdMi(c.orcado)} + contingência ${usdMi(c.contingencia)}` : "", acima ? VERMELHO : MUT)
  s.addShape(pres.shapes.LINE, { x: 0.6, y: yk + hk + 0.05, w: W - 1.2, h: 0, line: { color: LN, width: 0.75 } })

  const y0 = yk + hk + 0.35, yFim = 14.35
  const xl = 0.6, xr = xl + (W - 1.2) * 0.58 - 0.4 + 0.8, wr = W - 0.6 - xr
  // textos do mês: a conta de linhas e alturas fica em layout-fel.mjs (a tela do Report usa a mesma para avisar
  // que o texto ficou longo). Fonte de 14 pt, sem reduzir sozinha: o quadro cresce com o texto (pedido de 10/11/2026);
  // o usuário pode escolher uma fonte menor para aquele report (it.fonte, de 10 a 14 pt, decisão de 11/11/2026)
  const temLegenda = fotos.some(f => f.legenda?.trim())
  const L = layoutTextosFel(it, temLegenda)
  const { wl, wm, fonte: FT } = L

  // destaque do mês (quando escrito)
  if (it.destaque?.trim()) {
    const y = L.yDestaque
    const dq = caber(limparMd(it.destaque.trim()), wl - 0.7, 0.75, 16, 11)
    s.addShape(pres.shapes.RECTANGLE, { x: xl, y, w: wl, h: 0.95, fill: { color: TINTA }, line: { color: TINTA } })
    s.addShape(pres.shapes.RECTANGLE, { x: xl, y, w: 0.1, h: 0.95, fill: { color: VERDE_ESC }, line: { color: VERDE_ESC } })
    s.addText(mdMedido(it.destaque, dq), { x: xl + 0.35, y: y + 0.1, w: wl - 0.7, h: 0.75, fontFace: TIT, fontSize: dq.fontSize, bold: true, color: TX, valign: "middle", margin: 0, isTextBox: true })
  }

  // entregas e próximos passos do FEL: como foram escritos (sem marcador, espaços e linhas em branco mantidos)
  secaoNova(pres, s, "ENTREGAS DO MÊS", xl, L.yEP, wm)
  secaoNova(pres, s, "PRÓXIMOS PASSOS", xl + wm + 0.6, L.yEP, wm)
  s.addText(runsMd(L.tEnt, { fontSize: FT }), { x: xl, y: L.yEP + 0.55, w: wm, h: L.hEP, fontFace: TIT, fontSize: FT, color: it.entregas?.some(t => t.trim()) ? TX : MUT, valign: "top", margin: 0, isTextBox: true })
  s.addText(runsMd(L.tProx, { fontSize: FT }), { x: xl + wm + 0.6, y: L.yEP + 0.55, w: wm, h: L.hEP, fontFace: TIT, fontSize: FT, color: it.proximos?.some(t => t.trim()) ? TX : MUT, valign: "top", margin: 0, isTextBox: true })

  // riscos e, ao lado, o que precisamos da liderança; também como foram escritos, sem marcador (pedido de 10/11/2026)
  secaoNova(pres, s, "RISCOS", xl, L.yRA, L.wRisco, VERMELHO)
  s.addText(runsMd(L.tRisco, { fontSize: FT }), { x: xl, y: L.yRA + 0.55, w: L.wRisco, h: L.hRA, fontFace: TIT, fontSize: FT, color: it.riscos?.trim() ? TX : MUT, italic: !it.riscos?.trim(), valign: "top", margin: 0, isTextBox: true })
  if (L.temApoio) {
    secaoNova(pres, s, "APOIO", xl + wm + 0.6, L.yRA, wm, "B7791F")
    s.addText(runsMd(L.tApoio, { fontSize: FT }), { x: xl + wm + 0.6, y: L.yRA + 0.55, w: wm, h: L.hRA, fontFace: TIT, fontSize: FT, color: TX, valign: "top", margin: 0, isTextBox: true })
  }

  // imagens (renders, fotos de campo): até 3, na proporção de cada uma
  secaoNova(pres, s, "IMAGENS DO MÊS", xl, L.yImagens, wl)
  // legenda embaixo de cada foto (cinza, centralizada, uma linha); com legenda a foto encolhe para caber
  // fotos maiores (pedido de 10/11/2026): descem até perto do rodapé, menos espaço entre elas, largura inteira de cada terço
  const yF = L.yFotos, gF = 0.15
  const hF = L.hFotos, wF = (wl - 2 * gF) / 3
  if (fotos.length) fotos.slice(0, 3).forEach(({ arq, legenda }, i) => {
    // fotos alinhadas pela base: as legendas ficam todas na mesma linha
    const caixa = encaixar(tamanhoImagem(arq), xl + i * (wF + gF), yF, wF, hF)
    if (temLegenda && !caixa.sizing) caixa.y = yF + hF - caixa.h
    s.addImage({ path: arq, ...caixa })
    if (legenda?.trim()) s.addText(legenda.trim(), { x: xl + i * (wF + gF), y: yF + hF + 0.04, w: wF, h: 0.32, fontFace: TIT, fontSize: 11, color: MUT, align: "center", valign: "top", margin: 0, isTextBox: true, fit: "shrink" })
  })
  else s.addText("Sem imagens neste mês.", { x: xl, y: L.yImagens + 0.6, w: wl, h: 0.4, fontFace: TIT, fontSize: 12, italic: true, color: MUT, margin: 0, isTextBox: true })

  // direita: andamento por etapa (tabela), escopo do fornecedor e linha do tempo, em US$
  let yr = y0
  secaoNova(pres, s, "ANDAMENTO POR ETAPA (US$)", xr, yr, wr)
  yr += tabelaEtapasFel(pres, s, it.fases, xr, yr, wr)

  // CAPEX por FEL e escopo do fornecedor
  const hLinha = 0.3
  secaoNova(pres, s, "ESCOPO DE IMPLANTAÇÃO (€)", xr, yr, wr)
  const linhasCap = [
    ...(it.escopo?.total ? [[{ text: "Fornecedor", options: { bold: true } }, { text: `${emEur(it.escopo.totalEur, it.escopo.total)} · ${it.escopo.fonte ?? ""}`.trim(), options: { bold: true } }]] : []),
    ...(it.escopo?.etapas ?? []).slice(0, 3).map(et => [{ text: "", options: {} }, { text: `${et.nome}: ${emEur(et.valorEur, et.valor)} · ${et.meses} meses`, options: { color: "4A4A4A" } }]),
  ]
  if (linhasCap.length) s.addTable(linhasCap.map(l => l.map(x => (typeof x === "string" ? { text: x } : x))), {
    x: xr, y: yr + 0.6, w: wr, colW: [1.7, wr - 1.7], fontFace: TIT, fontSize: 11.5, color: TX, rowH: hLinha,
    border: { type: "none" }, margin: [0.01, 0.05, 0.01, 0.05], valign: "middle",
  })
  // curva logo abaixo, no espaço que sobrou
  const yCurva = yr + 0.65 + hLinha * linhasCap.length + 0.3
  secaoNova(pres, s, "LINHA DO TEMPO", xr, yCurva, wr)
  linhaDoTempoFel(pres, s, it.cronograma, xr, yCurva + 0.6, wr, yFim - (yCurva + 0.6))
}

/** Tabela das FELs (período, gate, orçado, aprovado, investimento estimado) logo abaixo de um título
 *  de seção em y; devolve a altura usada até a próxima seção. Também usada na Apresentação do projeto. */
export function tabelaEtapasFel(pres, s, todas, xr, yr, wr) {
  const th = t => ({ text: t, options: { bold: true, color: MUT } })
  // sem a linha Execução (pedido de 10/11/2026); o investimento estimado de cada FEL (CAPEX) vira coluna
  const fases = (todas ?? []).filter(f => f.id !== "EXEC")
  s.addTable([
    [th("Etapa"), th("Período"), th("Gate"),
      { text: "Orçado (etapa anterior)", options: { bold: true, color: MUT, align: "right" } }, { text: "Aprovado", options: { bold: true, color: MUT, align: "right" } },
      { text: fases.some(f => f.investimento && f.investimento.valorEur == null) ? "Investimento estimado" : "Investimento estimado (€)", options: { bold: true, color: MUT, align: "right" } }],
    ...fases.map(f => {
      const gt = GATE[f.gate?.status] ?? GATE.pendente
      const forte = f.atual ? { bold: true, color: VERDE_ESC } : { color: TX }
      return [
        { text: f.rotulo ?? f.id.replace("FEL", "FEL "), options: forte },
        f.periodo || "-",
        f.gate ? { text: `${f.gate.data ? dataCurta(f.gate.data) : "s/ data"} · ${gt.t}`, options: { color: gt.c } } : { text: "-", options: { color: MUT } },
        { text: f.orcado ? usdMi(f.orcado.valor) : "não se aplica", options: { align: "right", color: f.orcado ? TX : MUT } },
        { text: f.aprovado ? usdMi(f.aprovado) : f.previsto ? "a aprovar" : "-", options: { align: "right", bold: !!f.aprovado, color: f.orcado && f.aprovado && f.orcado.valor > f.aprovado ? VERMELHO : TX } },
        // variação (faixa de precisão da FEL) no lugar da classe, pedido de 10/11/2026
        { text: f.investimento ? `${emEur(f.investimento.valorEur, f.investimento.valor)}${variacao(f.investimento.precisao)}` : "-", options: { align: "right", color: f.investimento ? TX : MUT } },
      ]
    }),
  ], { x: xr, y: yr + 0.6, w: wr, colW: [0.8, 1.7, wr - 0.8 - 1.7 - 2.25 - 1.1 - 2.3, 2.25, 1.1, 2.3], fontFace: TIT, fontSize: 11, color: TX, rowH: 0.42,
    border: [{ type: "none" }, { type: "none" }, { type: "solid", color: "E6E6E6", pt: 0.5 }, { type: "none" }], margin: [0.02, 0.05, 0.02, 0.05], valign: "middle" })
  const cont = fases.filter(f => f.orcado?.contingencia).map(f => `${f.rotulo} ${usdMi(f.orcado.contingencia)}`)
  const contInv = fases.filter(f => f.investimento?.contingencia).map(f => `${f.rotulo} ${emEur(f.investimento.contingenciaEur, f.investimento.contingencia)}`)
  s.addText(`Valores sem contingência${cont.length ? `; contingência do orçado: ${cont.join(" · ")}` : ""}${contInv.length ? `; contingência do investimento: ${contInv.join(" · ")}` : ""}`,
    { x: xr, y: yr + 0.62 + 0.42 * (fases.length + 1), w: wr, h: 0.28, fontFace: TIT, fontSize: 10, color: MUT, margin: 0, isTextBox: true, fit: "shrink" })
  return 0.6 + 0.42 * (fases.length + 1) + 0.65
}

/** Capa: a mesma arte do modelo (foto da fábrica, folhas, slogan e logo da empresa). */
export function capa(pres, cliente, mes, { titulo = "Relatório Mensal", linha = `Engenharia  ·  ${cliente}`, rodape = `Referência: ${rotulo(mes)}`, tituloPt = 88 } = {}) {
  const s = pres.addSlide()
  s.background = { color: "FFFFFF" }
  s.addImage({ path: arquivoMarca("reportCapa"), x: -0.67, y: 6.34, w: 28.15, h: 5.06 })
  s.addImage({ path: arquivoMarca("reportFolhaContorno"), x: 12.12, y: 0.52, w: 10.73, h: 13.69 })
  s.addImage({ path: arquivoMarca("reportFolhaEscura"), x: -1.14, y: 10.28, w: 4.58, h: 6.69 })
  s.addImage({ path: arquivoMarca("reportSelo"), x: 0.82, y: 0.52, w: 1.9, h: 1.41 })
  s.addImage({ path: arquivoMarca("reportLogo"), x: 23.36, y: 13.04, w: 2.94, h: 1.17 })
  s.addText(titulo, { x: 2.0, y: 2.35, w: 21, h: 1.5, fontFace: "Calibri", fontSize: tituloPt, bold: true, color: VERDE_CAPA, margin: 0, isTextBox: true })
  s.addText(linha, { x: 2.9, y: 3.95, w: 14, h: 0.95, fontFace: "Calibri", fontSize: 50, bold: true, color: VERDE_CAPA, margin: 0, isTextBox: true, fit: "shrink" })
  const cores = ["7AB648", "C8834F", "E8B54A", "7B5AA6", "D9625F"]
  cores.forEach((c, i) => s.addShape(pres.shapes.RECTANGLE, { x: 2.75 + i * 1.75, y: 5.78, w: 1.75, h: 0.09, fill: { color: c }, line: { color: c } }))
  s.addText(rodape, { x: 3.9, y: 14.15, w: 10, h: 0.6, fontFace: "Calibri", fontSize: 26, bold: true, color: VERDE_CAPA, margin: 0, isTextBox: true })
}

/**
 * dados: { cliente: { nome }, mes: "AAAA-MM", hoje?, itens: [...] } (montados na tela: dadosPptx)
 * fotoDe(reportId, nome) -> caminho da foto no disco. Devolve o caminho do PPTX gravado.
 */
export async function gerarReportCliente(dados, { fotoDe = () => null, raiz = PASTA_REPORTS } = {}) {
  const { cliente, mes, itens = [] } = dados ?? {}
  if (!cliente?.nome) throw new Error("Cliente sem nome")
  if (!/^\d{4}-\d{2}$/.test(mes ?? "")) throw new Error("Mês inválido (esperado AAAA-MM)")
  const pptxgen = createRequire(import.meta.url)(PPTX)
  const pres = new pptxgen()
  pres.defineLayout({ name: "A3_REPORT", width: W, height: H })
  pres.layout = "A3_REPORT"
  pres.theme = { headFontFace: TIT, bodyFontFace: CORPO }
  pres.title = `Relatório Mensal ${cliente.nome} ${rotulo(mes)}`

  // Apresentação do projeto (estudo FEL): capa própria e os slides do projeto, sem páginas de report
  if (dados.modelo === "apresentacao") {
    const ap = dados.apresentacao ?? {}
    pres.title = `Apresentação do Projeto ${ap.titulo ?? cliente.nome}`
    apresentacaoFel(pres, ap, mes)
    return gravarPptx(pres, dados, cliente, mes, raiz)
  }
  // modelo novo (executivo) por padrão; "anterior" = o modelo de antes, guardado de backup
  const novo = dados.modelo !== "anterior"
  capa(pres, cliente.nome, mes)
  // estudo em FEL (tipo "fel") tem página própria e não entra na carteira de projetos
  const projetos = itens.filter(it => it.tipo !== "fel")
  if (projetos.length) (novo ? carteiraNova(pres, projetos, mes) : visaoGeral(pres, projetos, cliente.nome, mes))
  for (const it of itens) {
    const fotos = (it.fotos ?? []).map(f => fotoDe(f.reportId, f.nome)).filter(p => p && fs.existsSync(p))
    if (it.tipo === "fel") paginaFel(pres, it, mes, (it.fotos ?? []).map(f => ({ arq: fotoDe(f.reportId, f.nome), legenda: f.legenda })).filter(f => f.arq && fs.existsSync(f.arq)))
    else if (novo) paginaProjetoNova(pres, { ...it, cambio: dados.cambio }, mes, fotos)
    else paginaProjeto(pres, { ...it, cambio: dados.cambio }, cliente.nome, fotos)
  }
  return gravarPptx(pres, dados, cliente, mes, raiz)
}

async function gravarPptx(pres, dados, cliente, mes, raiz) {
  let arquivo = caminhoReport(cliente.nome, mes, raiz)
  // nome pedido pela tela (ex.: o estudo FEL grava AAAA_MM_DD_REPORT_PROJ_<ESTUDO>), na mesma pasta do mês
  const pedido = String(dados.nomeArquivo ?? "").replace(/\.pptx$/i, "").replace(/[^A-Za-z0-9_-]/g, "")
  if (pedido) arquivo = path.join(path.dirname(arquivo), `${pedido}.pptx`)
  fs.mkdirSync(path.dirname(arquivo), { recursive: true })
  // aberto no PowerPoint (travado): grava outro com a hora no nome
  try { if (fs.existsSync(arquivo)) fs.closeSync(fs.openSync(arquivo, "r+")) } catch {
    arquivo = arquivo.replace(/\.pptx$/, `_${new Date().toTimeString().slice(0, 5).replace(":", "h")}.pptx`)
  }
  await pres.writeFile({ fileName: arquivo })
  return arquivo
}
