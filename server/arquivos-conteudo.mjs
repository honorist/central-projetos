// Busca no conteúdo dos arquivos da pasta do projeto (PDF, Word, Excel, PowerPoint e texto).
// O texto de cada arquivo é extraído uma vez e guardado num índice por projeto, fora do OneDrive
// (%LOCALAPPDATA%\CentralProjetos\indice), e só é relido quando o arquivo muda (data ou tamanho).
// O índice é montado aos poucos, em segundo plano: a busca responde com o que já foi lido e com o andamento.
// Arquivo que está só na nuvem não é lido (ler baixaria o arquivo inteiro do SharePoint).

import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import crypto from "node:crypto"
import JSZip from "jszip"
import { PASTA_PROJETOS, caminhoPasta } from "./ata-implantacao.mjs"
import { listarArquivosProjeto } from "./arquivos-projeto.mjs"
import { soNaNuvem } from "./onedrive-status.mjs"

const PASTA_INDICE = process.env.CENTRAL_INDICE_DIR ?? path.join(process.env.LOCALAPPDATA ?? os.tmpdir(), "CentralProjetos", "indice")
const LIMITE_BYTES = 60 * 1024 * 1024
const LIMITE_TEXTO = 400_000
const LIDOS = new Set([".pdf", ".docx", ".docm", ".xlsx", ".xlsm", ".pptx", ".txt", ".csv", ".md"])

const xmlTexto = (xml, tag) => [...xml.matchAll(new RegExp(`<${tag}(?:\\s[^>]*)?>([^<]*)</${tag}>`, "g"))].map(m => m[1]).join(" ")
const desescapar = s => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&amp;/g, "&")

/** Texto de um arquivo (exportado para teste). Formato não lido = "". */
export async function extrairTexto(caminho) {
  const ext = path.extname(caminho).toLowerCase()
  if (ext === ".txt" || ext === ".csv" || ext === ".md") return (await fs.readFile(caminho, "utf8")).slice(0, LIMITE_TEXTO)
  const dados = await fs.readFile(caminho)
  if (ext === ".pdf") return pdfTexto(dados)
  const zip = await JSZip.loadAsync(dados)
  const ler = async padrao => {
    const nomes = Object.keys(zip.files).filter(n => padrao.test(n)).sort((a, b) => a.localeCompare(b, "en", { numeric: true }))
    return Promise.all(nomes.map(n => zip.file(n).async("string")))
  }
  let texto = ""
  if (ext === ".docx" || ext === ".docm") texto = (await ler(/^word\/(document|header\d*|footer\d*)\.xml$/)).map(x => xmlTexto(x, "w:t")).join("\n")
  if (ext === ".pptx") texto = (await ler(/^ppt\/(slides\/slide\d+|notesSlides\/notesSlide\d+)\.xml$/)).map(x => xmlTexto(x, "a:t")).join("\n")
  if (ext === ".xlsx" || ext === ".xlsm") texto = [...await ler(/^xl\/sharedStrings\.xml$/), ...await ler(/^xl\/worksheets\/sheet\d+\.xml$/)].map(x => `${xmlTexto(x, "t")} ${xmlTexto(x, "v")}`).join("\n")
  return desescapar(texto).slice(0, LIMITE_TEXTO)
}

let pdfjs
async function pdfTexto(dados) {
  pdfjs ??= await import("pdfjs-dist/legacy/build/pdf.mjs")
  const doc = await pdfjs.getDocument({ data: new Uint8Array(dados), isEvalSupported: false, disableFontFace: true, useSystemFonts: false, verbosity: 0 }).promise
  const partes = []
  let total = 0
  try {
    for (let i = 1; i <= Math.min(doc.numPages, 300) && total < LIMITE_TEXTO; i++) {
      const pagina = await doc.getPage(i)
      const t = (await pagina.getTextContent()).items.map(it => it.str ?? "").join(" ")
      partes.push(t)
      total += t.length
      pagina.cleanup()
    }
  } finally {
    await doc.destroy()
  }
  return partes.join("\n").slice(0, LIMITE_TEXTO)
}

const sem = s => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
const arquivoIndice = pasta => path.join(PASTA_INDICE, `${crypto.createHash("sha1").update(pasta).digest("hex").slice(0, 16)}.json`)

// um índice por pasta de projeto, em memória enquanto o servidor roda; gravado no disco a cada lote
const indices = new Map()

async function carregar(pasta) {
  if (indices.has(pasta)) return indices.get(pasta)
  let arquivos = {}
  try { arquivos = JSON.parse(await fs.readFile(arquivoIndice(pasta), "utf8")).arquivos ?? {} } catch { /* primeira vez */ }
  const ix = { pasta, arquivos, montando: null, feitos: 0, total: 0, pulados: 0 }
  indices.set(pasta, ix)
  return ix
}

async function gravar(ix) {
  await fs.mkdir(PASTA_INDICE, { recursive: true })
  const tmp = `${arquivoIndice(ix.pasta)}.tmp`
  await fs.writeFile(tmp, JSON.stringify({ pasta: ix.pasta, arquivos: ix.arquivos }))
  await fs.rename(tmp, arquivoIndice(ix.pasta))
}

/** Atualiza o índice da pasta (só o que mudou). Uma montagem por pasta de cada vez; chamadas juntas esperam a mesma. */
export function atualizarIndice(pasta, { raiz = PASTA_PROJETOS, nuvem } = {}) {
  return carregar(pasta).then(ix => montar(ix, { raiz, nuvem }))
}

// marca a montagem na hora (síncrono): quem perguntar logo depois já vê "montando"
function montar(ix, { raiz, nuvem }) {
  const pasta = ix.pasta
  if (!ix.montando) {
    ix.montando = (async () => {
      // espera um tique: um erro logo no início (pasta sumiu) não pode limpar a marca antes de ela ser posta
      await null
      try {
        const base = caminhoPasta(pasta, raiz)
        const { arquivos } = await listarArquivosProjeto(pasta, { raiz })
        const longe = nuvem ?? (await soNaNuvem(base).catch(() => new Set()))
        const vivos = new Set(arquivos.map(a => a.rel))
        for (const rel of Object.keys(ix.arquivos)) if (!vivos.has(rel)) delete ix.arquivos[rel]
        const fila = arquivos.filter(a => LIDOS.has(path.extname(a.nome).toLowerCase()))
          .filter(a => { const i = ix.arquivos[a.rel]; return !i || i.m !== a.modificado || i.t !== a.tamanho })
        ix.total = fila.length
        ix.feitos = 0
        ix.pulados = 0
        let desdeGravar = 0
        for (const a of fila) {
          const caminho = path.join(base, a.rel)
          let texto = ""
          if (a.tamanho > LIMITE_BYTES || longe.has(caminho.toLowerCase())) ix.pulados++
          else texto = await extrairTexto(caminho).catch(() => "")
          // só na nuvem fica sem data: entra de novo quando baixar
          ix.arquivos[a.rel] = { m: longe.has(caminho.toLowerCase()) ? null : a.modificado, t: a.tamanho, x: texto }
          ix.feitos++
          if (++desdeGravar >= 20) { desdeGravar = 0; await gravar(ix) }
        }
        await gravar(ix)
      } finally {
        ix.montando = null
        ix.terminouEm = Date.now()
      }
    })()
    return ix.montando
  }
}

/** Trecho do texto em volta da primeira palavra achada. */
function trecho(texto, termos) {
  const base = sem(texto)
  const i = Math.max(0, ...termos.map(t => base.indexOf(t)).filter(i => i >= 0).slice(0, 1))
  const ini = Math.max(0, i - 70)
  return `${ini > 0 ? "..." : ""}${texto.slice(ini, i + 130).replace(/\s+/g, " ").trim()}...`
}

/**
 * Arquivos cujo conteúdo tem todas as palavras da busca (sem acento, sem maiúscula). Dispara a atualização do
 * índice se ela não estiver rodando, e responde na hora com o que já foi lido e com o andamento.
 */
export async function buscarConteudo(pasta, q, { raiz = PASTA_PROJETOS } = {}) {
  const ix = await carregar(pasta)
  // relê o que mudou no máximo a cada 30 s (cada letra digitada é uma busca; sem isso a releitura nunca para)
  if (!ix.montando && Date.now() - (ix.terminouEm ?? 0) > 30_000) montar(ix, { raiz }).catch(() => {})
  const termos = sem(String(q ?? "")).split(/\s+/).filter(t => t.length >= 2)
  const achados = []
  if (termos.length) {
    for (const [rel, a] of Object.entries(ix.arquivos)) {
      if (!a.x) continue
      const base = sem(a.x)
      if (termos.every(t => base.includes(t))) achados.push({ rel, trecho: trecho(a.x, termos) })
      if (achados.length >= 200) break
    }
  }
  return { achados, montando: !!ix.montando, feitos: ix.feitos, total: ix.total, pulados: ix.pulados }
}
