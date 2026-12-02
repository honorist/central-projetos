// Índice das pastas dos projetos (02/12/2026): a pasta "01 - Projetos" do OneDrive só existe no PC; na nuvem a aba
// Arquivos e a escolha da pasta davam "não achou". O PC varre a pasta inteira (só nomes, datas, tamanhos e o link
// do SharePoint de cada pasta de projeto) e manda pela ponte, como os cronogramas. Onde a pasta não existe, as
// rotas respondem por este índice e o arquivo abre no SharePoint (o navegador já está logado na conta da empresa).
// Os caminhos relativos usam "\" (o separador do Windows, o mesmo que a tela usa), em qualquer sistema.

import fs from "node:fs/promises"
import path from "node:path"

const oculto = nome => nome.startsWith(".") || nome.startsWith("~$") || /^desktop\.ini$|^thumbs\.db$/i.test(nome)
const OFFICE = new Set([".docx", ".doc", ".xlsx", ".xls", ".xlsm", ".pptx", ".ppt"])
export const MAX_POR_PROJETO = 6000
const NIVEIS = 8

/**
 * Varre uma pasta de projeto: subpastas (inclusive vazias) e arquivos como [rel, tamanho, modificado].
 * Para em MAX_POR_PROJETO arquivos (cortado = true).
 */
export async function varrerPasta(base, { max = MAX_POR_PROJETO, niveis = NIVEIS } = {}) {
  const dirs = [], arquivos = []
  let cortado = false
  const andar = async (dir, rel, nivel) => {
    const itens = (await fs.readdir(dir, { withFileTypes: true }).catch(() => [])).sort((a, b) => a.name.localeCompare(b.name))
    for (const d of itens) {
      if (oculto(d.name)) continue
      const r = rel ? `${rel}\\${d.name}` : d.name
      if (d.isDirectory()) {
        dirs.push(r)
        if (nivel < niveis) await andar(path.join(dir, d.name), r, nivel + 1)
      } else if (d.isFile()) {
        if (arquivos.length >= max) { cortado = true; continue }
        const st = await fs.stat(path.join(dir, d.name)).catch(() => null)
        arquivos.push([r, st?.size ?? 0, st ? st.mtime.toISOString() : null])
      }
    }
  }
  await andar(base, "", 1)
  return { dirs, arquivos, cortado }
}

/**
 * O índice inteiro: cada pasta de primeiro nível de raiz vira uma entrada, com o link do SharePoint dela
 * (linkDe(caminho) -> url; falhando, sem link).
 */
export async function montarIndice({ raiz, linkDe }) {
  const itens = await fs.readdir(raiz, { withFileTypes: true })
  const pastas = {}
  for (const d of itens.filter(x => x.isDirectory() && !oculto(x.name)).sort((a, b) => a.name.localeCompare(b.name))) {
    const base = path.join(raiz, d.name)
    let link = null
    try { link = await linkDe(base) } catch { /* pasta fora do SharePoint: sem link */ }
    // sem link nada abre na nuvem: fica só o nome (Encerrado e Mudança de Gestão tinham 10 mil arquivos, 2/3 do índice)
    pastas[d.name] = link ? { link, ...(await varrerPasta(base)) } : { semLink: true, dirs: [], arquivos: [], cortado: false }
  }
  return { pastas }
}

// ---------------------------------------------------------------- leitura do índice (nuvem)

/** "a/b\\c" vira "a\\b\\c", sem barras nas pontas; recusa ".." (nada fora da pasta do projeto). */
export function normalizarRel(rel) {
  const r = String(rel ?? "").replace(/\//g, "\\").replace(/^\\+|\\+$/g, "")
  if (r.split("\\").some(t => t === ".." || t === ".")) throw new Error("Arquivo inválido.")
  return r
}
const nomeDe = rel => rel.split("\\").at(-1)
const paiDe = rel => (rel.includes("\\") ? rel.slice(0, rel.lastIndexOf("\\")) : "")
const ordemNome = (a, b) => a.nome.localeCompare(b.nome, "pt-BR", { numeric: true, sensitivity: "base" })
const dentro = (rel, base) => !base || rel.startsWith(`${base}\\`)

/** A entrada da pasta do projeto no índice, ou erro com mensagem para a tela. */
export function pastaNoIndice(indice, pasta) {
  const p = indice?.pastas?.[pasta]
  if (!p) throw new Error(indice ? `A pasta "${pasta}" não está na última lista enviada pelo PC do trabalho.` : "Ainda não há lista de arquivos enviada pelo PC do trabalho: atualize pela aba Integrações com o PC ligado.")
  return p
}

/** Como listarArquivosProjeto: todos os arquivos, com a subpasta de cada um. */
export function arquivosDoIndice(indice, pasta) {
  const p = pastaNoIndice(indice, pasta)
  return { pasta, cortado: !!p.cortado, arquivos: p.arquivos.map(([rel, tamanho, modificado]) => ({ rel, nome: nomeDe(rel), dir: paiDe(rel), tamanho, modificado })) }
}

/** Como listarPasta: um nível, subpastas (com quantos arquivos têm dentro e quantos mudaram depois de desde) e arquivos. */
export function nivelDoIndice(indice, pasta, rel = "", { desde } = {}) {
  const p = pastaNoIndice(indice, pasta)
  const r = normalizarRel(rel)
  if (r && !p.dirs.includes(r)) throw new Error("Subpasta não encontrada.")
  const pastas = p.dirs.filter(d => paiDe(d) === r).map(d => {
    const de = p.arquivos.filter(([a]) => dentro(a, d))
    const modificado = de.reduce((m, [, , q]) => (q && (!m || q > m) ? q : m), null)
    return { nome: nomeDe(d), rel: d, itens: de.length, novos: desde ? de.filter(([, , q]) => q && q > desde).length : 0, modificado }
  })
  const arquivos = p.arquivos.filter(([a]) => paiDe(a) === r).map(([a, tamanho, modificado]) => ({ nome: nomeDe(a), rel: a, tamanho, modificado }))
  return { rel: r, pastas: pastas.sort(ordemNome), arquivos: arquivos.sort(ordemNome) }
}

/** Quantos arquivos do projeto mudaram depois de desde. */
export function novidadesDoIndice(indice, pasta, desde) {
  const p = pastaNoIndice(indice, pasta)
  return desde ? p.arquivos.filter(([, , q]) => q && q > desde).length : 0
}

/** Link do SharePoint de um arquivo ou subpasta (rel vazio = a pasta do projeto), do mesmo jeito que o PC monta. */
export function linkDoIndice(indice, pasta, rel = "") {
  const p = pastaNoIndice(indice, pasta)
  if (!p.link) throw new Error("Esta pasta não está sincronizada com o SharePoint: abra pela Central do PC.")
  const r = normalizarRel(rel)
  if (!r) return p.link
  const url = `${p.link.replace(/\/+$/, "")}/${r.split("\\").map(encodeURIComponent).join("/")}`
  const ext = /\.[^.\\]+$/.exec(r)?.[0]?.toLowerCase() ?? ""
  return OFFICE.has(ext) ? `${url}?web=1` : url
}
