// Rotas das Orientações (07/12/2026).
// Públicas (sem login, liberadas no portão só pelo prefixo /api/publico/):
//   GET  /api/publico/orientacoes/<cracha|visita>           conteúdo da página
//   GET  /api/publico/orientacoes/<cracha|visita>/anexo/<n>  anexo da página (só tipos de documento e imagem)
//   POST /api/publico/visita                                 pedido de visita (limite por IP)
// Internas (com sessão): anexos da página (listar, enviar, remover) e "Preparar no Zeev" de um pedido.
// O conteúdo e os pedidos em si passam pelas rotas genéricas das coleções "orientacoes" e "visitas".

import fs from "node:fs/promises"
import path from "node:path"
import { ErroValidacao } from "../armazem.mjs"
import { usuarioAtual } from "../acesso-contexto.mjs"
import { ID_PADROES_ZEEV, PAGINAS, centroDoPedido, montarVisitaZeev, normalizarPedidoVisita, opcoesEpiPublicas, origemDoPedido, paginaPublica } from "../orientacoes.mjs"
import { lerCorpo, responder, TIPOS } from "./http.mjs"

/** O que pode ser anexo de página pública: documento e imagem. HTML, SVG e afins nunca (rodariam no domínio da Central). */
export const EXT_ANEXO_PUBLICO = Object.freeze([".pdf", ".png", ".jpg", ".jpeg", ".webp", ".xlsx", ".docx", ".pptx"])
const EXT_INLINE = new Set([".pdf", ".png", ".jpg", ".jpeg", ".webp"])
/** Formulário de visita: 20 visitantes e o motivo cabem folgados nisto. */
const LIMITE_PEDIDO = 32 * 1024
/** Anexo de até ~15 MB (em base64 cresce 4/3). */
const LIMITE_ANEXO = 21 * 1024 * 1024

const hojeLocal = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10) }

export function criarRotasOrientacoes({ armazem, auditar, anexos, limite, atrasDeProxy, zeevVisita, hoje = hojeLocal }) {
  async function enviarAnexo(res, id, nome) {
    const ext = path.extname(nome).toLowerCase()
    if (!EXT_ANEXO_PUBLICO.includes(ext)) return responder(res, 404, { erro: "Anexo não encontrado" })
    let conteudo
    try { conteudo = await fs.readFile(anexos.caminho(id, nome)) } catch { return responder(res, 404, { erro: "Anexo não encontrado" }) }
    res.writeHead(200, {
      "Content-Type": TIPOS[ext] ?? "application/octet-stream",
      "Content-Disposition": `${EXT_INLINE.has(ext) ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(nome)}`,
      "Cache-Control": "public, max-age=300",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
    })
    res.end(conteudo)
  }

  return async function rotasOrientacoes(req, res, url, { a, b, c, d }) {
    const m = req.method

    // --- públicas -------------------------------------------------------------------------------------
    if (a === "publico") {
      if (b === "orientacoes" && m === "GET" && Object.hasOwn(PAGINAS, c ?? "")) {
        const id = PAGINAS[c]
        if (!d) {
          const reg = await armazem.obter("orientacoes", id)
          if (!reg) { responder(res, 404, { erro: "Página ainda não publicada" }); return true }
          // 08/12/2026: da visita sai também a lista do tipo da EPI (só ela dos padrões do Zeev)
          const extra = id === PAGINAS.visita ? { opcoesEpi: opcoesEpiPublicas(await armazem.obter("orientacoes", ID_PADROES_ZEEV)) } : {}
          responder(res, 200, { ...paginaPublica(reg), ...extra })
          return true
        }
        const nome = url.pathname.split("/").map(decodeURIComponent)[6]
        if (d === "anexo" && nome && !url.pathname.split("/")[7]) {
          try { await enviarAnexo(res, id, nome) } catch { responder(res, 404, { erro: "Anexo não encontrado" }) }
          return true
        }
      }
      if (b === "visita" && !c && m === "POST") {
        const pagina = await armazem.obter("orientacoes", PAGINAS.visita)
        if (!pagina?.formularioVisita) { responder(res, 404, { erro: "O formulário de visita não está aberto" }); return true }
        const corpo = await lerCorpo(req, { limite: LIMITE_PEDIDO })
        // campo isca: gente não vê nem preenche; robô (ou o autofill do navegador) preenche. 08/12/2026: nunca
        // perde o pedido: valida e grava igual, marcado como suspeito para quem confere descartar.
        const suspeito = !!String(corpo?.site ?? "").trim()
        const opcoesEpi = opcoesEpiPublicas(await armazem.obter("orientacoes", ID_PADROES_ZEEV))
        const pedido = { ...normalizarPedidoVisita(corpo, { hoje: hoje(), opcoesEpi }), ...(suspeito ? { suspeito: true } : {}) }
        if (!limite.tentar(origemDoPedido(req, { atrasDeProxy }))) { responder(res, 429, { erro: "Muitos pedidos seguidos. Tente de novo em uma hora ou fale com o contato da página." }); return true }
        const r = await armazem.salvar("visitas", pedido)
        auditar("visita-pedida", { id: r.id, visitantes: r.visitantes.length, data: r.dataInicio, ...(suspeito ? { suspeito: true } : {}) })
        responder(res, 201, { ok: true })
        return true
      }
      responder(res, 404, { erro: "Rota inexistente" })
      return true
    }

    // --- internas: anexos das páginas ------------------------------------------------------------------
    if (a === "orientacoes" && (b === PAGINAS.cracha || b === PAGINAS.visita) && (c === "anexos" || c === "anexo")) {
      const nome = url.pathname.split("/").map(decodeURIComponent)[5]
      try {
        if (c === "anexos" && m === "GET") { responder(res, 200, await anexos.listar(b)); return true }
        if (c === "anexo" && m === "GET" && nome) { await enviarAnexo(res, b, nome); return true }
        if (c === "anexo" && m === "POST" && !nome) {
          const { nome: original, base64 } = await lerCorpo(req, { limite: LIMITE_ANEXO })
          if (!EXT_ANEXO_PUBLICO.includes(path.extname(String(original ?? "")).toLowerCase())) throw new ErroValidacao(`Só ${EXT_ANEXO_PUBLICO.join(", ")}: o anexo sai na página pública`)
          const salvo = await anexos.salvar(b, original, base64)
          auditar("anexo-orientacao", { pagina: b, arquivo: salvo })
          responder(res, 201, { nome: salvo })
          return true
        }
        if (c === "anexo" && m === "DELETE" && nome) {
          await anexos.remover(b, nome)
          auditar("anexo-orientacao-removido", { pagina: b, arquivo: nome })
          responder(res, 204)
          return true
        }
      } catch (e) {
        if (e instanceof ErroValidacao) throw e
        responder(res, e.code === "ENOENT" ? 404 : 400, { erro: e.code === "ENOENT" ? "Anexo não encontrado" : e.message })
        return true
      }
      responder(res, 405, { erro: "Método não suportado" })
      return true
    }

    // --- internas: Preparar no Zeev ------------------------------------------------------------------
    if (a === "visitas" && b && c === "zeev" && m === "POST") {
      const eu = usuarioAtual()
      if (!eu || eu.email === "sistema") { responder(res, 403, { erro: "Só um usuário prepara o pedido no Zeev" }); return true }
      const pedido = await armazem.obter("visitas", b)
      if (!pedido) { responder(res, 404, { erro: "Pedido não encontrado" }); return true }
      const { validar } = await lerCorpo(req, { limite: 4096 })
      const padroes = await armazem.obter("orientacoes", ID_PADROES_ZEEV)
      const form = montarVisitaZeev(pedido, padroes)
      if (validar) { responder(res, 200, await zeevVisita.validar(form)); return true }
      const r = await zeevVisita.preencher(form)
      auditar("visita-zeev-preparada", { id: b, ok: r.ok })
      if (r.ok) {
        // o centro de custo usado fica no pedido (preparar de novo usa o mesmo) e vira o "último" para o próximo alternar
        const centro = centroDoPedido(pedido, padroes)
        await armazem.salvar("visitas", { id: b, estado: "preparado", zeev: { preparadoEm: new Date().toISOString() }, ...(centro ? { centroCusto: centro } : {}) })
        if (centro && !pedido.centroCusto) await armazem.salvar("orientacoes", { id: ID_PADROES_ZEEV, ultimoCentroCusto: centro })
      }
      responder(res, 200, r)
      return true
    }
    return false
  }
}
