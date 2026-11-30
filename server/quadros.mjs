// Quadro branco (Excalidraw) de cada projeto, um por projeto (pedido do usuário em 13/11/2026).
// Fica fora das coleções do armazém de propósito: o armazém guarda em memória todos os registros e
// confere as pastas a cada 10 s, e um quadro com prints colados pode ter vários MB.
//
// dados/quadros/<projeto>/cena.json             desenho (elementos + fundo/grade), gravado a cada edição
// dados/quadros/<projeto>/imagens/<id>.json     cada imagem colada, gravada uma vez (o desenho só referencia o id)
// dados/_versoes/quadros/<projeto>/<data>.json  cópia do desenho às 11h e às 16h, por 2 meses (como a Gestão FEL,
//                                               que também grava sozinha a cada poucos segundos)
//
// Conflito entre PCs como nos registros: quem grava manda o atualizadoEm que leu.

import fs from "node:fs/promises"
import path from "node:path"
import { gravarAtomico, ErroConflito, ErroValidacao } from "./armazem.mjs"
import { copiaVencida, deveGuardarCopia } from "./versoes-horario.mjs"

const RE_PROJETO = /^p_[a-z0-9]+$/
const RE_IMAGEM = /^[A-Za-z0-9_-]{1,100}$/
const RE_DATAURL = /^data:image\/[a-z0-9.+-]+;base64,/i

async function lerJson(arquivo) {
  try {
    return JSON.parse((await fs.readFile(arquivo, "utf8")).replace(/^﻿/, ""))
  } catch (e) {
    if (e.code === "ENOENT") return null
    throw e
  }
}

export function criarQuadros(dados) {
  const raiz = path.join(dados, "quadros")

  const pasta = projeto => {
    if (!RE_PROJETO.test(String(projeto ?? ""))) throw new ErroValidacao("Projeto inválido.")
    return path.join(raiz, projeto)
  }
  const arqCena = projeto => path.join(pasta(projeto), "cena.json")
  const arqImagem = (projeto, id) => {
    if (!RE_IMAGEM.test(String(id ?? ""))) throw new ErroValidacao("Imagem inválida.")
    return path.join(pasta(projeto), "imagens", `${id}.json`)
  }

  /** O desenho do projeto ({ elementos, fundo, atualizadoEm }) ou null se ainda não tem. */
  async function obter(projeto) {
    return lerJson(arqCena(projeto))
  }

  /** Grava o desenho. `versao` é o atualizadoEm lido; se o disco tiver outro, devolve conflito (a menos que forcar). */
  async function salvar(projeto, { elementos, fundo }, { versao, forcar } = {}) {
    if (!Array.isArray(elementos)) throw new ErroValidacao("elementos tem de ser uma lista.")
    const atual = await obter(projeto)
    if (atual && !forcar && atual.atualizadoEm !== versao) throw new ErroConflito(atual)
    if (atual) await guardarVersao(projeto, atual)
    const registro = { projeto, elementos, fundo: fundo ?? {}, criadoEm: atual?.criadoEm ?? new Date().toISOString(), atualizadoEm: new Date().toISOString() }
    await gravarAtomico(arqCena(projeto), registro)
    return registro
  }

  async function guardarVersao(projeto, atual) {
    const dir = path.join(dados, "_versoes", "quadros", projeto)
    const copias = []
    for (const n of (await fs.readdir(dir).catch(() => [])).filter(n => n.endsWith(".json"))) {
      const st = await fs.stat(path.join(dir, n)).catch(() => null)
      if (st) copias.push({ n, feitaEm: st.mtime })
    }
    const agora = new Date()
    const ultima = copias.reduce((m, c) => (!m || c.feitaEm > m ? c.feitaEm : m), null)
    if (!deveGuardarCopia(ultima, agora)) return
    await gravarAtomico(path.join(dir, `${String(atual.atualizadoEm ?? "sem-data").replace(/[:.]/g, "-")}.json`), atual)
    for (const c of copias) if (copiaVencida(c.feitaEm, agora)) await fs.rm(path.join(dir, c.n), { force: true }).catch(() => {})
  }

  /** Todas as imagens do quadro: { [id]: { id, mimeType, dataURL, created } }. */
  async function imagens(projeto) {
    const dir = path.join(pasta(projeto), "imagens")
    const out = {}
    for (const n of (await fs.readdir(dir).catch(() => [])).filter(n => n.endsWith(".json"))) {
      const img = await lerJson(path.join(dir, n)).catch(() => null)
      if (img?.id) out[img.id] = img
    }
    return out
  }

  /** Grava uma imagem colada. A mesma imagem (mesmo id) não é regravada. */
  async function salvarImagem(projeto, { id, mimeType, dataURL, created }) {
    const arquivo = arqImagem(projeto, id)
    if (!RE_DATAURL.test(String(dataURL ?? ""))) throw new ErroValidacao("Só imagens podem ser coladas no quadro.")
    if (await fs.stat(arquivo).catch(() => null)) return { id, nova: false }
    await gravarAtomico(arquivo, { id, mimeType: String(mimeType ?? ""), dataURL, created: Number(created) || Date.now() })
    return { id, nova: true }
  }

  /** Cópias guardadas do desenho, da mais nova para a mais antiga. */
  async function versoes(projeto) {
    pasta(projeto)
    const dir = path.join(dados, "_versoes", "quadros", projeto)
    const nomes = (await fs.readdir(dir).catch(() => [])).filter(n => n.endsWith(".json")).sort().reverse()
    const out = []
    for (const n of nomes) { const r = await lerJson(path.join(dir, n)).catch(() => null); if (r) out.push({ versao: n.slice(0, -5), registro: r }) }
    return out
  }

  return { obter, salvar, imagens, salvarImagem, versoes }
}
