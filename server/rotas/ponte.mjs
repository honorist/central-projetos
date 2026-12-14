// Rotas da ponte PC e nuvem (30/11/2026).
// Com sessão: POST /api/ponte/chave (só o master, na nuvem: a chave volta uma vez) e GET /api/ponte/estado
// (na nuvem: pedidos e quando o PC foi visto; no PC: a situação da ponte deste PC).
// Só com a chave (Authorization: Bearer, nuvem): GET /api/ponte/pedido, POST /api/ponte/pedido/<id> e
// POST /api/ponte/snapshot/<fonte>. Essas passam pelo portão sem sessão (ROTAS_PONTE_CHAVE) e nunca aceitam a
// sessão no lugar da chave; a chave nunca abre rota de usuário (o portão não olha o Authorization).
// Também só com a chave (14/12/2026): POST /api/ponte/cloudflare/pedir e /codigo, a renovação da sessão das demandas
// que a tarefa do Outlook na nuvem conduz (ponte-cloudflare.mjs).

import { usuarioAtual } from "../acesso-contexto.mjs"
import { logar } from "../log.mjs"
import { ErroPonte, LIMITE_RESULTADO } from "../ponte.mjs"
import { lerCorpo, responder } from "./http.mjs"

/** Rotas de /api/ponte que respondem pela chave, sem sessão. */
export const ROTAS_PONTE_CHAVE = new Set(["pedido", "snapshot", "progresso", "cloudflare"])
export const LIMITE_SNAPSHOT = 25 * 1024 * 1024
const TENTATIVAS = 10
const JANELA_MS = 15 * 60000

/**
 * Ids que o PC diz estar rodando (?rodando=a,b): só ids no formato da fila (16 hex), no máximo 50. Sem o
 * parâmetro, null (nada é derrubado); vazio, lista vazia.
 */
export function idsRodando(url) {
  const bruto = url.searchParams.get("rodando")
  if (bruto === null) return null
  return bruto.split(",").filter(id => /^[0-9a-f]{16}$/.test(id)).slice(0, 50)
}

/** Endereço de quem pede: o último do X-Forwarded-For (o que o proxy do servidor acrescentou) ou o do socket. */
const enderecoDe = req => String(req.headers["x-forwarded-for"] ?? "").split(",").map(s => s.trim()).filter(Boolean).at(-1) ?? req.socket?.remoteAddress ?? "?"

/**
 * Tentativas erradas por endereço: passou de 10 em 15 min, 429 até a janela acabar (nem a chave certa
 * passa). A chave tem 32 bytes aleatórios; o limite é para o log e o processador, não para adivinhação.
 */
export function criarLimite({ agora = Date.now } = {}) {
  const erros = new Map() // endereço -> { n, desde }
  const vivo = r => r && agora() - r.desde < JANELA_MS
  return {
    bloqueado: end => { const r = erros.get(end); return vivo(r) && r.n >= TENTATIVAS },
    errou: end => {
      const r = erros.get(end)
      if (vivo(r)) r.n++
      else erros.set(end, { n: 1, desde: agora() })
      // a lista não cresce sem fim
      if (erros.size > 5000) for (const [k, v] of erros) if (!vivo(v)) erros.delete(k)
    },
  }
}

export function criarRotasPonte({ ponte, pontePc, auditar, limite = criarLimite(), cloudflare = null }) {
  /**
   * Confere a chave do pedido; já respondeu 401 ou 429 e devolve false quando não passa. A chave certa passa
   * mesmo com o endereço bloqueado (quem erra muito não tranca o PC de verdade atrás do mesmo proxy).
   */
  function chaveConfere(req, res) {
    const end = enderecoDe(req)
    const m = /^Bearer ([^\s]+)$/.exec(String(req.headers.authorization ?? ""))
    if (m && ponte.conferirChave(m[1])) return true
    if (limite.bloqueado(end)) { responder(res, 429, { erro: "Muitas tentativas" }); return false }
    limite.errou(end)
    responder(res, 401, { erro: "Chave da ponte inválida" })
    return false
  }

  return async function rotasPonte(req, res, url, { a, b, c }) {
    if (a !== "ponte") return false
    const metodo = req.method

    // ---- só com a chave (nuvem)
    if (ROTAS_PONTE_CHAVE.has(b)) {
      if (!ponte) { responder(res, 404, { erro: "Rota inexistente" }); return true }
      if (!chaveConfere(req, res)) return true
      if (b === "pedido" && !c && metodo === "GET") { responder(res, 200, { pedido: ponte.proximo(idsRodando(url)) }); return true }
      if (b === "pedido" && c && metodo === "POST") {
        // resultado: a resposta de uma ação (demanda criada, detalhe...), até 256 KB (02/12/2026)
        const { ok, erro, resultado } = await lerCorpo(req, { limite: LIMITE_RESULTADO + 64 * 1024 }) ?? {}
        const p = ponte.concluir(c, { ok: ok === true, erro: typeof erro === "string" ? erro : undefined, resultado })
        if (!p) { responder(res, 404, { erro: "Pedido não está com o PC (expirou ou já foi concluído)" }); return true }
        logar("info", "ponte", `pedido ${p.tarefa} concluído pelo PC: ${p.situacao}`)
        responder(res, 200, { pedido: p })
        return true
      }
      // andamento de uma ação longa (ex.: 332 de 1.167 baixados), só números
      if (b === "progresso" && c && metodo === "POST") {
        const corpo = await lerCorpo(req, { limite: 4 * 1024 }) ?? {}
        responder(res, ponte.progresso(c, corpo) ? 200 : 404, {})
        return true
      }
      if (b === "snapshot" && c && metodo === "POST") {
        const corpo = await lerCorpo(req, { limite: LIMITE_SNAPSHOT })
        try {
          const r = await ponte.receberSnapshot(c, corpo)
          logar("info", "ponte", `snapshot de ${c} recebido do PC${r.gravado ? "" : " (sem mudança)"}`)
          responder(res, 200, r)
        } catch (e) {
          if (!(e instanceof ErroPonte)) throw e
          responder(res, e.status, { erro: e.message })
        }
        return true
      }
      if (b === "cloudflare" && cloudflare && metodo === "POST" && (c === "pedir" || c === "codigo")) {
        const corpo = await lerCorpo(req, { limite: 4 * 1024 }) ?? {}
        try {
          const r = c === "pedir" ? await cloudflare.pedir(corpo) : await cloudflare.codigo(corpo)
          logar("info", "ponte", `renovação da Cloudflare (${c}): ok`)
          responder(res, 200, r)
        } catch (e) {
          if (!(e instanceof ErroPonte)) throw e
          logar("aviso", "ponte", `renovação da Cloudflare (${c}): ${e.message}`)
          responder(res, e.status, { erro: e.message })
        }
        return true
      }
      responder(res, 404, { erro: "Rota inexistente" })
      return true
    }

    // ---- com sessão (o portão já garantiu)
    if (b === "estado" && !c && metodo === "GET") {
      if (ponte) responder(res, 200, { modo: "nuvem", ...ponte.estado() })
      else responder(res, 200, { modo: "pc", ...(pontePc?.estado() ?? { configurada: false, situacao: "sem-chave" }) })
      return true
    }
    if (b === "chave" && !c && metodo === "POST") {
      if (!ponte) { responder(res, 404, { erro: "A chave da ponte é gerada na Central da nuvem" }); return true }
      if (usuarioAtual()?.papel !== "master") { responder(res, 403, { erro: "Só o master gera a chave da ponte" }); return true }
      const { chave, topico } = await ponte.gerarChave()
      auditar("ponte-chave-gerada")
      // a única vez que a chave e o tópico da campainha saem daqui
      responder(res, 200, { chave, topico })
      return true
    }
    responder(res, 404, { erro: "Rota inexistente" })
    return true
  }
}
