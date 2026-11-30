// APP (Análise de Problemas Potenciais, P-PC-0291): o Excel que sai do botão Imprimir.
// Dois modelos, escolhidos na hora (pedido do usuário, 27/11/2026):
//   "oficial" = FR-PC-0309 (marca.arquivos.modeloAppOficial, em config/marca), abas APP e PREVENÇÃO;
//   "pasta"   = o que ele usa na pasta App do OneDrive (marca.arquivos.modeloAppPasta, cópia da APP do compressor 135),
//               abas "Análise " e "Prevenção", com Duração, Risco de não executar e assinaturas.
// O arquivo do modelo é copiado e só as linhas de dados são reescritas, com os estilos (s="n") que o
// próprio modelo usa: logo, larguras, bordas, cores e escala de impressão ficam como no original.

import fs from "node:fs"
import { createRequire } from "node:module"
import { arquivoMarca } from "./config.mjs"

const JSZip = createRequire(import.meta.url)("jszip")
// os modelos levam a marca: ficam em config/marca, fora do repositório (chave em marca.arquivos)
const MODELOS = { oficial: "modeloAppOficial", pasta: "modeloAppPasta" }
export const FORMATOS_APP = { oficial: "FR-PC-0309", pasta: "Modelo pasta App" }
/** O modelo oficial tem 82 linhas prontas (8 a 89). */
export const MAX_LINHAS_OFICIAL = 82

const esc = s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
const limpo = s => String(s ?? "").replace(/\r\n?/g, "\n").trim()
const nomeSeguro = s => String(s).replace(/[<>:"/\\|?*\n\r]+/g, "-").replace(/\s+/g, " ").trim()

// --- células ---------------------------------------------------------------
/** Texto (vazio = célula só com o estilo, para a borda continuar). */
const ct = (ref, s, texto) => {
  const t = limpo(texto)
  return t ? `<c r="${ref}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${esc(t)}</t></is></c>` : `<c r="${ref}" s="${s}"/>`
}
const cn = (ref, s, n) => (typeof n === "number" && Number.isFinite(n) ? `<c r="${ref}" s="${s}"><v>${n}</v></c>` : `<c r="${ref}" s="${s}"/>`)
const cf = (ref, s, formula, valor) => `<c r="${ref}" s="${s}"><f>${formula}</f><v>${valor}</v></c>`
/** ID: número inteiro vai como número (como no modelo); "1.10" tem de ficar texto. */
const cid = (ref, s, id) => (/^\d+$/.test(limpo(id)) ? cn(ref, s, Number(limpo(id))) : ct(ref, s, id))

const nota = v => (typeof v === "number" && v >= 1 && v <= 10 ? v : undefined)
export const pxg = l => (nota(l.p) ?? 0) * (nota(l.g) ?? 0)

// --- planilha --------------------------------------------------------------
function abrir(xml) {
  const m = /<sheetData>([\s\S]*?)<\/sheetData>/.exec(xml)
  if (!m) throw new Error("Modelo sem sheetData.")
  const linhas = new Map()
  for (const r of m[1].matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) linhas.set(Number(/\sr="(\d+)"/.exec(r[1])[1]), r[0])
  return { antes: xml.slice(0, m.index), depois: xml.slice(m.index + m[0].length), linhas }
}
const fechar = ({ antes, depois, linhas }) => `${antes}<sheetData>${[...linhas].sort((a, b) => a[0] - b[0]).map(x => x[1]).join("")}</sheetData>${depois}`

/** Troca o texto de uma célula que já existe no modelo, mantendo o estilo dela. */
function definir(folha, ref, texto) {
  const n = Number(ref.replace(/^[A-Z]+/, ""))
  const linha = folha.linhas.get(n)
  const re = new RegExp(`<c r="${ref}"([^>]*?)(?:/>|>[\\s\\S]*?</c>)`)
  const m = linha && re.exec(linha)
  if (!m) throw new Error(`Célula ${ref} não está no modelo.`)
  const s = /\ss="(\d+)"/.exec(m[1])?.[1] ?? "0"
  folha.linhas.set(n, linha.replace(re, ct(ref, s, texto)))
}

/** A mesma linha do modelo em outro número (células renumeradas; só para linhas sem fórmula). */
const mover = (xml, de, para) => xml.replace(new RegExp(`(<row\\b[^>]*?\\sr=")${de}"`), `$1${para}"`).replace(new RegExp(`(<c r="[A-Z]+)${de}"`, "g"), `$1${para}"`)

/** Tira o calcChain (as fórmulas mudaram de lugar) e manda o Excel recalcular ao abrir. */
async function semCalcChain(zip) {
  zip.remove("xl/calcChain.xml")
  const rels = "xl/_rels/workbook.xml.rels"
  zip.file(rels, (await zip.file(rels).async("string")).replace(/<Relationship\b[^>]*calcChain[^>]*\/>/, ""))
  const tipos = "[Content_Types].xml"
  zip.file(tipos, (await zip.file(tipos).async("string")).replace(/<Override\b[^>]*calcChain[^>]*\/>/, ""))
}

/**
 * Cópia de estilos do modelo com quebra de linha ligada (a célula da etapa do FR-PC-0309 não quebra e o
 * texto comprido saía cortado na impressão). Devolve { <estilo original>: <estilo novo> }; o resto do estilo
 * (fonte, borda, cor, alinhamento) fica igual.
 */
async function comQuebra(zip, ids) {
  const arq = "xl/styles.xml"
  const xml = await zip.file(arq).async("string")
  const m = /<cellXfs count="(\d+)">([\s\S]*?)<\/cellXfs>/.exec(xml)
  if (!m) throw new Error("Modelo sem cellXfs.")
  const xfs = [...m[2].matchAll(/<xf\b(?:[^>]*\/>|[^>]*>[\s\S]*?<\/xf>)/g)].map(x => x[0])
  const novos = {}
  const extras = ids.map((id, i) => {
    novos[id] = xfs.length + i
    const xf = xfs[id]
    if (/<alignment\b/.test(xf)) return xf.replace(/<alignment\b/, '<alignment wrapText="1"')
    return `${xf.replace(/\/>$/, "").replace(/<xf\b/, '<xf applyAlignment="1"')}><alignment wrapText="1"/></xf>`
  })
  zip.file(arq, xml.replace(m[0], `<cellXfs count="${xfs.length + extras.length}">${m[2]}${extras.join("")}</cellXfs>`))
  return novos
}

/** Prazo gravado como data (AAAA-MM-DD) sai dd/mm/aaaa; texto antigo sai como está. */
const dataBr = s => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(limpo(s)); return m ? `${m[3]}/${m[2]}/${m[1]}` : limpo(s) }
/** Evidência: o que foi descrito e, embaixo, os nomes dos arquivos anexados na Central. */
const evidencia = l => [limpo(l.evidencia), ...(l.anexos ?? []).map(n => `Anexo: ${n}`)].filter(Boolean).join("\n")

const comPrevencao = app => (app.linhas ?? []).filter(l => l.prevencao)
const assinatura = a => [limpo(a.nome), limpo(a.cargo)].filter(Boolean).join(" - ")
/** Altura (pt) para um texto que quebra em `largura` caracteres por linha: célula mesclada não se ajusta sozinha. */
const alturaTexto = (texto, largura, porLinha = 13) => limpo(texto).split("\n").reduce((n, l) => n + Math.max(1, Math.ceil(l.length / largura)), 0) * porLinha

// --- FR-PC-0309 ------------------------------------------------------------
async function oficial(app, zip) {
  const linhas = app.linhas ?? []
  if (linhas.length > MAX_LINHAS_OFICIAL) throw new Error(`O FR-PC-0309 tem ${MAX_LINHAS_OFICIAL} linhas; esta APP tem ${linhas.length}.`)
  const arq = "xl/worksheets/sheet1.xml"
  const f = abrir(await zip.file(arq).async("string"))
  // etapa (15), área (46) e prazo/status/evidência (50) do modelo não quebram linha: usam a cópia que quebra
  const q = await comQuebra(zip, [15, 46, 50])
  definir(f, "B1", `Número: ${limpo(app.numero)}`)
  definir(f, "B2", `Responsável: ${limpo(app.responsavel)}`)
  definir(f, "F2", `Data: ${limpo(app.data)}`)
  definir(f, "B3", `Depto: ${limpo(app.depto)}`)
  definir(f, "B5", app.servico)
  definir(f, "B6", app.local)
  definir(f, "C6", `QUANDO: ${limpo(app.quando)}`)
  // linhas 8 a 89: as usadas ficam à vista; as que sobram, recolhidas (como as 31 a 89 do modelo)
  for (let i = 0; i < MAX_LINHAS_OFICIAL; i++) {
    const r = 8 + i
    const l = linhas[i]
    const id = limpo(l?.idTexto)
    const cels = l
      ? [
          // etapa sem ponto no ID ("1") numera a coluna A; o ID vai na coluna D quando a linha tem problema
          id && !id.includes(".") ? cid(`A${r}`, 14, id) : `<c r="A${r}" s="14"/>`,
          ct(`B${r}`, q[15], l.etapa), ct(`C${r}`, 14, l.fase),
          limpo(l.problema) ? ct(`D${r}`, 16, id) : `<c r="D${r}" s="16"/>`,
          ct(`E${r}`, 17, l.problema), cn(`F${r}`, 18, nota(l.p)), cn(`G${r}`, 18, nota(l.g)),
        ]
      : [`<c r="A${r}" s="14"/>`, `<c r="B${r}" s="15"/>`, `<c r="C${r}" s="14"/>`, `<c r="D${r}" s="16"/>`, `<c r="E${r}" s="17"/>`, `<c r="F${r}" s="18"/>`, `<c r="G${r}" s="18"/>`]
    cels.push(cf(`H${r}`, 16, `F${r}*G${r}`, l ? pxg(l) : 0))
    f.linhas.set(r, `<row r="${r}" spans="1:9"${l ? "" : ' hidden="1" outlineLevel="1"'}>${cels.join("")}</row>`)
  }
  // participantes: um por linha abaixo do título do modelo (E109), com espaço para assinar
  ;(app.assinaturas ?? []).map(assinatura).filter(Boolean).forEach((txt, i) => {
    const r = 110 + i
    f.linhas.set(r, `<row r="${r}" ht="30" customHeight="1"><c r="A${r}" s="38"/>${ct(`E${r}`, 1, txt)}</row>`)
  })
  zip.file(arq, fechar(f))

  // PREVENÇÃO: uma linha por problema marcado; no mínimo as 6 linhas em branco do modelo
  const arq2 = "xl/worksheets/sheet2.xml"
  const p = abrir(await zip.file(arq2).async("string"))
  for (const n of [...p.linhas.keys()]) if (n > 1) p.linhas.delete(n)
  const prev = comPrevencao(app)
  const total = Math.max(prev.length, 6)
  for (let i = 0; i < total; i++) {
    const r = 2 + i
    const l = prev[i] ?? {}
    p.linhas.set(r, `<row r="${r}" spans="1:11" s="45" customFormat="1">${[
      ct(`A${r}`, q[46], prev[i] ? app.area || app.local : ""), ct(`B${r}`, q[46], prev[i] ? app.numero : ""), ct(`C${r}`, 47, l.idTexto),
      ct(`D${r}`, 48, l.problema), ct(`E${r}`, 49, l.causa), ct(`F${r}`, 52, l.acao), ct(`G${r}`, 55, l.fase),
      ct(`H${r}`, 55, l.responsavel), ct(`I${r}`, q[50], dataBr(l.prazo)), ct(`J${r}`, q[50], l.status), ct(`K${r}`, q[50], evidencia(l)),
    ].join("")}</row>`)
  }
  p.depois = p.depois.replace(/<autoFilter ref="A1:K\d+"/, `<autoFilter ref="A1:K${total + 1}"`)
  zip.file(arq2, fechar(p))
  const wb = "xl/workbook.xml"
  zip.file(wb, (await zip.file(wb).async("string"))
    .replace(/(PREVENÇÃO!\$A\$1:\$K\$)\d+/, `$1${total + 1}`)
    .replace(/<calcPr /, '<calcPr fullCalcOnLoad="1" '))
}

// --- modelo da pasta App ---------------------------------------------------
async function pasta(app, zip) {
  const arq = "xl/worksheets/sheet1.xml"
  const f = abrir(await zip.file(arq).async("string"))
  const modelo = n => f.linhas.get(n)
  definir(f, "E2", `Número: ${limpo(app.numero)}`)
  definir(f, "E3", `Resp.: ${limpo(app.responsavel)}`)
  definir(f, "H3", `Data: ${limpo(app.data)}`)
  definir(f, "F4", app.depto)
  definir(f, "C6", app.servico)
  definir(f, "C7", app.local)
  definir(f, "F7", app.quando)
  definir(f, "C9", "")
  definir(f, "D9", "")
  // o que vem depois dos dados no modelo (linhas 19 a 25): legenda de P e G e o bloco do risco de não executar
  const legenda = [19, 20, 21, 22, 23, 24, 25].map(modelo)
  for (const n of [...f.linhas.keys()]) if (n >= 10) f.linhas.delete(n)

  const linhas = (app.linhas ?? []).length ? app.linhas : [{}]
  linhas.forEach((l, i) => {
    const r = 10 + i
    const temNota = nota(l.p) !== undefined || nota(l.g) !== undefined
    f.linhas.set(r, `<row r="${r}" spans="2:10">${[
      cid(`B${r}`, 74, l.idTexto), ct(`C${r}`, 75, l.etapa), ct(`D${r}`, 76, l.duracao), ct(`E${r}`, 71, l.critica ? "x" : ""),
      `<c r="F${r}" s="76"/>`, ct(`G${r}`, 77, l.problema), cn(`H${r}`, 20, nota(l.p)), cn(`I${r}`, 20, nota(l.g)),
      temNota ? cf(`J${r}`, 63, `H${r}*I${r}`, pxg(l)) : `<c r="J${r}" s="63"/>`,
    ].join("")}</row>`)
  })
  const T = 10 + linhas.length // linha do total
  const soma = linhas.reduce((n, l) => n + pxg(l), 0)
  f.linhas.set(T, `<row r="${T}" spans="2:10" ht="15"><c r="B${T}" s="72"/><c r="C${T}" s="69"/><c r="D${T}" s="69"/><c r="E${T}" s="71"/><c r="F${T}" s="69"/><c r="G${T}" s="77"/><c r="H${T}" s="20"/><c r="I${T}" s="20"/>${cf(`J${T}`, 63, `SUM(J10:J${T - 1})`, soma)}</row>`)
  legenda.forEach((xml, i) => f.linhas.set(T + 1 + i, mover(xml, 19 + i, T + 1 + i)))
  // texto do risco de não executar: bloco mesclado de 3 linhas; a do meio cresce com o texto
  definir(f, `B${T + 5}`, app.riscoNaoExecutar)
  const alta = Math.max(15, alturaTexto(app.riscoNaoExecutar, 150) - 12)
  f.linhas.set(T + 6, f.linhas.get(T + 6).replace(/\sht="[\d.]+"/, ` ht="${alta}"`))
  // assinaturas: duas por linha (esquerda na coluna C, direita na G), traço em cima e nome com cargo embaixo
  const nomes = (app.assinaturas ?? []).map(assinatura).filter(Boolean)
  for (let k = 0; k * 2 < nomes.length; k++) {
    const r = T + 11 + k * 5
    const dir = nomes[k * 2 + 1]
    f.linhas.set(r, `<row r="${r}" spans="2:10"><c r="C${r}" s="65"/>${dir ? `<c r="G${r}" s="65"/>` : ""}</row>`)
    f.linhas.set(r + 1, `<row r="${r + 1}" spans="2:10">${ct(`C${r + 1}`, 86, nomes[k * 2])}${dir ? ct(`G${r + 1}`, 86, dir) : ""}</row>`)
  }
  f.depois = f.depois
    .replace(/<autoFilter ref="B8:J\d+"/, `<autoFilter ref="B8:J${T}"`)
    .replace(/<mergeCell ref="B23:J25"\/>/, `<mergeCell ref="B${T + 5}:J${T + 7}"/>`)
    .replace(/<conditionalFormatting sqref="J9:J\d+"/, `<conditionalFormatting sqref="J9:J${T}"`)
  zip.file(arq, fechar(f))

  // Prevenção: uma linha por problema marcado; no mínimo 4 linhas
  const arq2 = "xl/worksheets/sheet2.xml"
  const p = abrir(await zip.file(arq2).async("string"))
  for (const n of [...p.linhas.keys()]) if (n > 1) p.linhas.delete(n)
  const prev = comPrevencao(app)
  for (let i = 0; i < Math.max(prev.length, 4); i++) {
    const r = 2 + i
    const l = prev[i] ?? {}
    p.linhas.set(r, `<row r="${r}" spans="1:7"${prev[i] ? "" : ' ht="51.95" customHeight="1"'}>${[
      ct(`A${r}`, 19, l.idTexto), ct(`B${r}`, 41, l.problema), ct(`C${r}`, 41, l.causa), ct(`D${r}`, 42, l.acao),
      ct(`E${r}`, 15, l.responsavel), ct(`F${r}`, 87, dataBr(l.prazo)), ct(`G${r}`, 12, l.status),
    ].join("")}</row>`)
  }
  zip.file(arq2, fechar(p))
  const wb = "xl/workbook.xml"
  zip.file(wb, (await zip.file(wb).async("string"))
    .replace(/(\$B\$8:\$J\$)\d+/, `$1${T}`)
    .replace(/<calcPr /, '<calcPr fullCalcOnLoad="1" '))
}

/** Gera o Excel da APP no formato pedido. Devolve { buffer, nome }. */
export async function gerarAppXlsx(app, formato) {
  if (!MODELOS[formato]) throw new Error(`Formato desconhecido: ${formato} (use oficial ou pasta).`)
  const zip = await JSZip.loadAsync(fs.readFileSync(arquivoMarca(MODELOS[formato])))
  await (formato === "oficial" ? oficial : pasta)(app, zip)
  await semCalcChain(zip)
  const buffer = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" })
  const titulo = nomeSeguro([limpo(app.numero) && `APP ${limpo(app.numero)}`, limpo(app.servico).slice(0, 80)].filter(Boolean).join(" - ") || "APP")
  return { buffer, nome: `${/^APP\b/i.test(titulo) ? titulo : `APP - ${titulo}`} (${FORMATOS_APP[formato]}).xlsx` }
}
