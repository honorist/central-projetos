// Tags e materiais (04/12/2026): os pedidos ao técnico de materiais (criação de TAG, cadastro de código de material
// no SAP, pesquisa e reserva) saem da Central já na planilha padrão dele. Os modelos são os arquivos que ele mandou,
// guardados em dados/materiais/modelos (fora do repositório: têm nomes de pessoas e projetos); a Central lê o
// cabeçalho de cada aba (linha 7, a partir da coluna C) e escreve os itens da linha 8 em diante. Assim a tela segue
// o modelo: se ele mudar uma coluna, basta trocar o arquivo. Nada é enviado: a planilha é baixada ou vira rascunho.

import ExcelJS from "exceljs"
import JSZip from "jszip"
import fs from "node:fs/promises"
import path from "node:path"

export const TIPOS = Object.freeze({
  tag: "Solicitação de criação de TAG",
  codigo: "Solicitação de código de material",
  reserva: "Solicitação de pesquisa ou reserva de material",
})
const LINHA_TITULOS = 7, LINHA_ITENS = 8, COLUNA_INICIAL = 3
const LIMITE_MODELO = 5 * 1024 * 1024
const CAMPOS_CONFIG = ["solicitante", "consultor", "para", "cc"]

const chave = s => String(s ?? "").normalize("NFD").replace(/[^A-Za-z0-9]+/g, " ").trim().toUpperCase()
/** Colunas que a Central preenche sozinha, pela chave do título. */
const AUTO = { "SOLICITANTE": "solicitante", "CONSULTOR": "consultor", "NOME DO PROJETO": "projeto", "TAG PAI": "tagPai", "NUMERO CARACT": "formula" }
const texto = v => (v == null ? "" : typeof v === "object" ? (v.richText ? v.richText.map(x => x.text).join("") : v.result != null ? String(v.result) : v.text ?? "") : String(v)).trim()
const ehFormula = v => !!v && typeof v === "object" && ("formula" in v || "sharedFormula" in v)
const dataBR = iso => iso.slice(0, 10).split("-").reverse().join("/")

function colunasDa(ws) {
  const cols = []
  for (let c = COLUNA_INICIAL; c <= ws.columnCount; c++) {
    const titulo = texto(ws.getCell(LINHA_TITULOS, c).value)
    if (!titulo) { if (cols.length) break; continue }
    const ex = ws.getCell(LINHA_ITENS, c).value
    const auto = AUTO[chave(titulo)] ?? (ehFormula(ex) ? "formula" : undefined)
    cols.push({ coluna: c, titulo, exemplo: ehFormula(ex) ? "" : texto(ex), ...(auto ? { auto } : {}) })
  }
  return cols
}
const abasDe = wb => wb.worksheets.filter(ws => ws.state === "visible" && colunasDa(ws).length)

/** Quantos itens a aba comporta: até a linha antes das observações do rodapé (a última, amarela, fica livre). */
function capacidade(ws) {
  for (let l = LINHA_ITENS + 1; l <= ws.rowCount; l++) {
    for (let c = 1; c <= COLUNA_INICIAL + 1; c++) if (/^OBS/i.test(texto(ws.getCell(l, c).value))) return Math.max(1, l - LINHA_ITENS - 1)
  }
  return 900
}

// ---------------------------------------------------------------- escrita direta no XML da planilha

const letra = n => { let s = ""; for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s }
const numeroDa = l => [...l].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0)
const escXml = v => String(v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, "")
const desXml = v => String(v).replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&")

/** Nome da aba -> caminho do XML dela dentro do arquivo. */
async function caminhosDasAbas(zip) {
  const wb = await zip.file("xl/workbook.xml").async("string")
  const rels = await zip.file("xl/_rels/workbook.xml.rels").async("string")
  const alvo = {}
  for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = /\bId="([^"]+)"/.exec(m[0])?.[1], t = /\bTarget="([^"]+)"/.exec(m[0])?.[1]
    if (id && t) alvo[id] = t.startsWith("/") ? t.slice(1) : `xl/${t}`
  }
  const out = {}
  for (const m of wb.matchAll(/<sheet\b[^>]*>/g)) {
    const nome = /\bname="([^"]*)"/.exec(m[0])?.[1], id = /\br:id="([^"]+)"/.exec(m[0])?.[1]
    if (nome != null && id) out[desXml(nome)] = alvo[id]
  }
  return out
}

/**
 * Grava um texto (ou limpa, com "") numa célula do XML da aba, mantendo o estilo que ela já tem. Texto sempre como
 * texto (inlineStr): nada digitado vira fórmula. Exportado para teste.
 */
export function definirCelula(xml, linha, coluna, valor) {
  const ref = `${letra(coluna)}${linha}`
  const corpo = estilo => (valor === "" || valor == null ? `<c r="${ref}"${estilo}/>` : `<c r="${ref}"${estilo} t="inlineStr"><is><t xml:space="preserve">${escXml(valor)}</t></is></c>`)
  const reLinha = new RegExp(`<row\\b[^>]*\\br="${linha}"[^>]*?(/>|>([\\s\\S]*?)</row>)`)
  const m = reLinha.exec(xml)
  if (!m) {
    if (valor === "" || valor == null) return xml
    // linha que ainda não existe: entra antes da primeira linha de número maior
    const nova = `<row r="${linha}">${corpo("")}</row>`
    for (const r of xml.matchAll(/<row\b[^>]*\br="(\d+)"/g)) if (Number(r[1]) > linha) return xml.slice(0, r.index) + nova + xml.slice(r.index)
    return xml.replace("</sheetData>", nova + "</sheetData>").replace(/<sheetData\s*\/>/, `<sheetData>${nova}</sheetData>`)
  }
  const abre = m[0].slice(0, m[0].indexOf(">") + 1)
  const fechada = m[1] === "/>"
  const dentro = fechada ? "" : m[2]
  const reCel = new RegExp(`<c\\b[^>]*\\br="${ref}"[^>]*?(/>|>[\\s\\S]*?</c>)`)
  const c = reCel.exec(dentro)
  let novoDentro
  if (c) {
    const estilo = /\bs="\d+"/.exec(c[0].slice(0, c[0].indexOf(">")))?.[0]
    novoDentro = dentro.slice(0, c.index) + corpo(estilo ? " " + estilo : "") + dentro.slice(c.index + c[0].length)
  } else {
    if (valor === "" || valor == null) return xml
    let pos = dentro.length
    for (const o of dentro.matchAll(/<c\b[^>]*\br="([A-Z]+)\d+"/g)) if (numeroDa(o[1]) > coluna) { pos = o.index; break }
    novoDentro = dentro.slice(0, pos) + corpo("") + dentro.slice(pos)
  }
  const novaLinha = (fechada ? abre.replace(/\/>$/, ">") : abre) + novoDentro + "</row>"
  return xml.slice(0, m.index) + novaLinha + xml.slice(m.index + m[0].length)
}

export function criarMateriais({ dados }) {
  const pasta = path.join(dados, "materiais")
  const arquivoModelo = tipo => path.join(pasta, "modelos", `${tipo}.xlsx`)
  const abrir = async tipo => {
    const wb = new ExcelJS.Workbook()
    try { await wb.xlsx.readFile(arquivoModelo(tipo)) } catch { return null }
    return wb
  }

  /** Para cada tipo: as abas do modelo com as colunas (título, exemplo, se a Central preenche); null se falta o arquivo. */
  async function modelos() {
    const out = {}
    for (const tipo of Object.keys(TIPOS)) {
      const wb = await abrir(tipo)
      out[tipo] = wb ? { abas: abasDe(wb).map(ws => ({ nome: ws.name, colunas: colunasDa(ws).map(({ titulo, exemplo, auto }) => ({ titulo, exemplo, ...(auto ? { auto: true } : {}) })) })) } : null
    }
    return out
  }

  async function gravarModelo(tipo, base64) {
    if (!TIPOS[tipo]) throw new Error("Modelo desconhecido")
    const buf = Buffer.from(String(base64 ?? ""), "base64")
    if (!buf.length || buf.length > LIMITE_MODELO) throw new Error("O modelo precisa ser uma planilha de até 5 MB")
    const wb = new ExcelJS.Workbook()
    try { await wb.xlsx.load(buf) } catch { throw new Error("Não consegui abrir como planilha (.xlsx)") }
    if (!abasDe(wb).length) throw new Error("A planilha não tem o cabeçalho do modelo (linha 7, a partir da coluna C)")
    await fs.mkdir(path.dirname(arquivoModelo(tipo)), { recursive: true })
    await fs.writeFile(arquivoModelo(tipo), buf)
  }

  async function config() {
    let c = {}
    try { c = JSON.parse(await fs.readFile(path.join(pasta, "config.json"), "utf8")) } catch { /* ainda não gravado */ }
    return Object.fromEntries(CAMPOS_CONFIG.map(k => [k, String(c[k] ?? "").trim()]))
  }
  async function gravarConfig(c) {
    const limpo = Object.fromEntries(CAMPOS_CONFIG.map(k => [k, String(c?.[k] ?? "").trim().slice(0, 300)]))
    await fs.mkdir(pasta, { recursive: true })
    await fs.writeFile(path.join(pasta, "config.json"), JSON.stringify(limpo, null, 2))
    return limpo
  }

  /** A planilha do pedido: { nome, buffer }. itens = [{ aba, tagPai, campos: { "<título da coluna>": valor } }]. */
  async function gerarPlanilha({ tipo, projeto, itens, hoje }) {
    if (!TIPOS[tipo]) throw new Error("Tipo de pedido desconhecido")
    if (!itens?.length) throw new Error("Escolha ao menos um item")
    if (itens.some(i => !String(i.tagPai ?? "").trim())) throw new Error("Todo item precisa do TAG-PAI: é dele que sai a taxonomia do projeto")
    const wb = await abrir(tipo)
    if (!wb) throw new Error("Falta o modelo da planilha deste pedido: envie o arquivo em Modelos e destinatário")
    const cfg = await config()
    const porAba = new Map()
    for (const i of itens) porAba.set(i.aba, [...(porAba.get(i.aba) ?? []), i])
    for (const [aba, lista] of porAba) {
      const ws = wb.getWorksheet(aba)
      if (!ws || !colunasDa(ws).length) throw new Error(`O modelo não tem a aba ${aba}`)
      const cabe = capacidade(ws)
      if (lista.length > cabe) throw new Error(`A aba ${aba} do modelo comporta ${cabe} itens por pedido; divida em mais de um pedido`)
    }
    // O arquivo do modelo é alterado por dentro, só nas células dos itens: abrir e regravar pela biblioteca perdia os
    // comentários e as listas das colunas, e o Excel recusava o arquivo.
    const zip = await JSZip.loadAsync(await fs.readFile(arquivoModelo(tipo)))
    const caminhos = await caminhosDasAbas(zip)
    for (const ws of abasDe(wb)) {
      const cols = colunasDa(ws), lista = porAba.get(ws.name) ?? []
      let xml = await zip.file(caminhos[ws.name]).async("string")
      lista.forEach((item, n) => {
        const linha = LINHA_ITENS + n
        const campos = Object.fromEntries(Object.entries(item.campos ?? {}).map(([k, v]) => [chave(k), v]))
        for (const col of cols) {
          if (col.auto === "formula") continue // a conta de caracteres do modelo fica como está
          const v = col.auto === "solicitante" ? cfg.solicitante : col.auto === "consultor" ? cfg.consultor
            : col.auto === "projeto" ? String(projeto?.nome ?? "").toUpperCase() : col.auto === "tagPai" ? String(item.tagPai).trim()
            : String(campos[chave(col.titulo)] ?? "").trim()
          xml = definirCelula(xml, linha, col.coluna, v)
        }
      })
      // as linhas de exemplo do modelo que sobraram abaixo dos itens ficam em branco
      for (let l = LINHA_ITENS + lista.length; l <= LINHA_ITENS + 30 && l <= ws.rowCount; l++) {
        for (const col of cols) if (col.auto !== "formula" && !ehFormula(ws.getCell(l, col.coluna).value) && texto(ws.getCell(l, col.coluna).value) && !/^OBS/i.test(texto(ws.getCell(l, COLUNA_INICIAL).value))) xml = definirCelula(xml, l, col.coluna, "")
        if (/^OBS/i.test(texto(ws.getCell(l, COLUNA_INICIAL).value))) break
      }
      // a data do pedido, ao lado de "Data:" no cabeçalho
      if (lista.length) for (let l = 1; l < LINHA_TITULOS; l++) ws.getRow(l).eachCell((c, n) => { if (/^Data:?\s*$/i.test(texto(c.value))) xml = definirCelula(xml, l, n + 1, dataBR(hoje)) })
      zip.file(caminhos[ws.name], xml)
    }
    const buffer = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" })
    return { nome: `${TIPOS[tipo]} - ${String(projeto?.nome ?? "projeto").replace(/[<>:"/\\|?*]+/g, " ").trim()} - ${hoje.slice(0, 10)}.xlsx`, buffer }
  }

  return { modelos, gravarModelo, config, gravarConfig, gerarPlanilha }
}
