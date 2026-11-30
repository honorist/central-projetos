// Ata do KOM interno de passagem do projeto para a implantação: o modelo da Engenharia
// (marca.arquivos.modeloAtaImplantacao, em config/marca) preenchido célula por célula com o que a
// Central sabe do projeto. Só as células pedidas mudam: formatação, mesclas, logos e a aba de
// status ficam como no modelo. Grava na pasta do projeto no OneDrive (01 - Projetos\<pasta>\13 – Implantação).

import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { createRequire } from "node:module"
import { arquivoMarca, obterConfig } from "./config.mjs"

const JSZip = createRequire(import.meta.url)("jszip")
/** O modelo da ata (leva a marca: fica em config/marca, fora do repositório). */
export const modeloAta = () => arquivoMarca("modeloAtaImplantacao")
/** Pastas dos projetos no OneDrive da empresa (empresa.pastaProjetos; sincronizado: aparece também no OneDrive/SharePoint web). */
export const PASTA_PROJETOS = process.env.CENTRAL_PROJETOS_DIR ?? path.join(os.homedir(), obterConfig().empresa.pastaProjetos)

/** Nomes das pastas de projeto (só os nomes; sem Encerrado, modelos e arquivos soltos). */
export function listarPastas(raiz = PASTA_PROJETOS) {
  let itens
  try { itens = fs.readdirSync(raiz, { withFileTypes: true }) } catch { return [] }
  return itens.filter(d => d.isDirectory() && /^\d{4}\s*-/.test(d.name)).map(d => d.name).sort((a, b) => b.localeCompare(a, "pt-BR"))
}

/** Caminho da pasta do projeto, sempre dentro de PASTA_PROJETOS (nome com ".." ou barra é recusado). */
export function caminhoPasta(pasta, raiz = PASTA_PROJETOS) {
  if (!pasta || /[\\/]|\.\./.test(pasta)) throw new Error("Pasta do projeto inválida.")
  const alvo = path.resolve(raiz, pasta)
  if (path.dirname(alvo) !== path.resolve(raiz)) throw new Error("Pasta fora de 01 - Projetos.")
  if (!fs.existsSync(alvo)) throw new Error(`A pasta "${pasta}" não está mais em 01 - Projetos.`)
  return alvo
}

const nomeSeguro = s => String(s).replace(/[<>:"/\\|?*]+/g, "-").replace(/\s+/g, " ").trim()

/** Onde a ata fica: a subpasta "13 – Implantação" do projeto (ou a raiz da pasta, se ela não existir). */
export function caminhoAta(pasta, { pep, nome }, hoje, raiz = PASTA_PROJETOS) {
  const base = caminhoPasta(pasta, raiz)
  const sub = fs.readdirSync(base, { withFileTypes: true }).find(d => d.isDirectory() && /^13\s*[–-]/.test(d.name))
  return path.join(sub ? path.join(base, sub.name) : base, `${nomeSeguro(`Ata KOM interno - ${pep || nome} - ${hoje}`)}.xlsx`)
}

const escXml = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

const desXml = s => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&")
const textoDosT = xml => desXml([...xml.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map(m => m[1]).join(""))

/**
 * As linhas do modelo têm altura fixa: texto com mais linhas que o original sumiria. Aumenta a altura
 * da linha (nunca diminui) para caber o texto: ~13 pt por linha, contando a quebra das linhas longas.
 */
function alturaParaTexto(xml, linha, texto) {
  const linhas = texto.split("\n").reduce((n, l) => n + Math.max(1, Math.ceil(l.length / 70)), 0)
  const precisa = Math.round(linhas * 13 + 4)
  return xml.replace(new RegExp(`<row r="${linha}"([^>]*)>`), (tag, attrs) => {
    const ht = Number(/\sht="([\d.]+)"/.exec(attrs)?.[1] ?? 15)
    if (precisa <= ht) return tag
    const sem = attrs.replace(/\sht="[\d.]+"/, "").replace(/\scustomHeight="\d"/, "")
    return `<row r="${linha}"${sem} ht="${precisa}" customHeight="1">`
  })
}

/**
 * Troca um trecho do texto do modelo. "de" terminado em ": *" ("Planejamento: *") troca a linha inteira
 * que começa com o rótulo, seja qual for o nome que o modelo traz depois dele; senão, o trecho literal.
 * "para" vazio deixa o texto como está. Exportado para teste.
 */
export function trocarTrecho(texto, de, para) {
  if (!para) return texto
  if (!de.endsWith(": *")) return texto.split(de).join(para)
  const rotulo = de.slice(0, -1).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  return texto.replace(new RegExp(`^${rotulo}.*$`, "m"), () => para)
}

/**
 * Preenche o modelo: celulas = { "<nome da aba>": { A1: "texto" | { trocar: [[de, para], ...] } } }.
 * Com "trocar", o texto do próprio modelo é mantido e só os trechos (ex.: "Consultor (...): xxxxx")
 * mudam; "para" vazio deixa o trecho do modelo. Cada célula vira texto inline com o mesmo estilo;
 * a célula precisa existir no modelo. Devolve o .xlsx em Buffer. Exportado para teste.
 */
export async function preencherModelo(modelo, celulas) {
  const zip = await JSZip.loadAsync(modelo)
  const ss = (await zip.file("xl/sharedStrings.xml")?.async("string")) ?? ""
  const textos = ss.split(/<si>/).slice(1).map(textoDosT)
  const wb = await zip.file("xl/workbook.xml").async("string")
  const rels = await zip.file("xl/_rels/workbook.xml.rels").async("string")
  for (const [aba, valores] of Object.entries(celulas)) {
    const sheet = [...wb.matchAll(/<sheet\b[^>]*>/g)].map(m => m[0]).find(t => t.includes(`name="${escXml(aba)}"`))
    const rid = sheet && /r:id="([^"]+)"/.exec(sheet)?.[1]
    const alvo = rid && new RegExp(`<Relationship[^>]*Id="${rid}"[^>]*Target="([^"]+)"`).exec(rels)?.[1]
    if (!alvo) throw new Error(`Aba "${aba}" não está no modelo.`)
    const arq = `xl/${alvo.replace(/^\/?xl\//, "")}`
    let xml = await zip.file(arq).async("string")
    for (const [ref, texto] of Object.entries(valores)) {
      if (texto === undefined || texto === null) continue
      const re = new RegExp(`<c r="${ref}"([^>]*?)(?:/>|>[\\s\\S]*?</c>)`)
      const m = re.exec(xml)
      if (!m) throw new Error(`Célula ${aba}!${ref} não está no modelo.`)
      const estilo = /\ss="(\d+)"/.exec(m[1])?.[1]
      let final = texto
      if (typeof texto === "object") {
        // o texto que a célula tem no modelo (compartilhado ou inline), com os trechos trocados
        const idx = /t="s"/.test(m[1]) ? Number(/<v>(\d+)<\/v>/.exec(m[0])?.[1]) : NaN
        final = Number.isFinite(idx) ? textos[idx] ?? "" : textoDosT(m[0])
        for (const [de, para] of texto.trocar ?? []) final = trocarTrecho(final, de, para)
      }
      const t = escXml(final).replace(/\r?\n/g, "\n")
      xml = xml.replace(re, `<c r="${ref}"${estilo ? ` s="${estilo}"` : ""} t="inlineStr"><is><t xml:space="preserve">${t}</t></is></c>`)
      xml = alturaParaTexto(xml, ref.replace(/^[A-Z]+/, ""), String(final))
    }
    zip.file(arq, xml)
  }
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" })
}

/** Gera a ata e grava na pasta do projeto; arquivo aberto no Excel = grava com " (2)". Devolve o caminho. */
export async function gerarAta({ pasta, projeto, hoje, celulas }, { raiz = PASTA_PROJETOS, modelo = modeloAta() } = {}) {
  const buf = await preencherModelo(fs.readFileSync(modelo), celulas)
  let destino = caminhoAta(pasta, projeto, hoje, raiz)
  try { fs.writeFileSync(destino, buf) } catch (e) {
    if (e.code !== "EBUSY" && e.code !== "EPERM") throw e
    destino = destino.replace(/\.xlsx$/, " (2).xlsx")
    fs.writeFileSync(destino, buf)
  }
  return destino
}
