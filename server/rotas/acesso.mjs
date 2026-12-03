// Rotas do login: estado, primeiro master, entrar, sair, minha senha e a tela Usuários (só master).
// O portão (quem pode passar) fica em server.mjs; aqui só o que cada rota faz.

import crypto from "node:crypto"
import { ErroAcesso } from "../acesso.mjs"
import { usuarioAtual } from "../acesso-contexto.mjs"
import { lerCorpo, responder } from "./http.mjs"

export const COOKIE_SESSAO = "central_sessao"
const MAX_AGE_S = 30 * 24 * 60 * 60
/** Rotas de /api/acesso que respondem sem sessão. */
export const ROTAS_PUBLICAS = new Set(["estado", "entrar", "criar-master", "sair"])

const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"])
/** Pedido feito do próprio PC: loopback e sem passar por proxy (X-Forwarded-For). */
export const pedidoLocal = req => LOOPBACK.has(req.socket?.remoteAddress) && req.headers["x-forwarded-for"] === undefined

/** Valor do cookie da sessão no pedido (ou null). */
export function lerCookieSessao(req) {
  for (const parte of String(req.headers.cookie ?? "").split(";")) {
    const i = parte.indexOf("=")
    if (i > 0 && parte.slice(0, i).trim() === COOKIE_SESSAO) return parte.slice(i + 1).trim() || null
  }
  return null
}

/** Confere o token interno em tempo constante. */
export function tokenConfere(recebido, esperado) {
  if (typeof recebido !== "string" || !recebido) return false
  const a = Buffer.from(recebido)
  const b = Buffer.from(esperado)
  return a.length === b.length && crypto.timingSafeEqual(a, b)
}

function cookie(req, valor, maxAge) {
  const partes = [`${COOKIE_SESSAO}=${valor}`, "HttpOnly", "SameSite=Lax", "Path=/"]
  if (maxAge !== undefined) partes.push(`Max-Age=${maxAge}`)
  if (req.headers["x-forwarded-proto"] === "https") partes.push("Secure")
  return partes.join("; ")
}
const LIMITE_CORPO = 64 * 1024
/** Corpo das rotas de acesso: no máximo 64 KB (413) e sempre um objeto JSON (400). */
async function lerCorpoAcesso(req) {
  const corpo = await lerCorpo(req, { limite: LIMITE_CORPO })
  if (!corpo || typeof corpo !== "object" || Array.isArray(corpo)) throw new ErroAcesso(400, "Pedido inválido")
  return corpo
}

const gravarCookie = (req, res, token, continuar) => res.setHeader("Set-Cookie", cookie(req, token, continuar === true ? MAX_AGE_S : undefined))
const apagarCookie = (req, res) => res.setHeader("Set-Cookie", cookie(req, "", 0))

export function criarRotasAcesso({ acesso, auditar }) {
  return async function rotasAcesso(req, res, _url, { a, b, c }) {
    if (a !== "acesso") return false
    const metodo = req.method

    if (b === "estado" && !c && metodo === "GET") {
      const { temMaster } = acesso.estado()
      responder(res, 200, { temMaster, podeCriarMaster: !temMaster && pedidoLocal(req) })
      return true
    }

    if (b === "criar-master" && !c && metodo === "POST") {
      if (!pedidoLocal(req)) { responder(res, 403, { erro: "O master só pode ser criado no próprio PC" }); return true }
      const { email, nome, senha, continuar } = await lerCorpoAcesso(req)
      const criado = acesso.criarMaster({ email, nome, senha })
      const { usuario, token } = acesso.entrar(email, senha, continuar === true)
      gravarCookie(req, res, token, continuar)
      auditar("acesso-master-criado", { email: criado.email })
      responder(res, 200, { usuario })
      return true
    }

    if (b === "entrar" && !c && metodo === "POST") {
      const { email, senha, continuar } = await lerCorpoAcesso(req)
      const { usuario, token } = acesso.entrar(email, senha, continuar === true)
      gravarCookie(req, res, token, continuar)
      responder(res, 200, { usuario })
      return true
    }

    if (b === "sair" && !c && metodo === "POST") {
      apagarCookie(req, res)
      responder(res, 204)
      return true
    }

    // daqui para baixo o portão já garantiu a sessão
    const eu = usuarioAtual()
    if (!eu) { responder(res, 401, { erro: "Entre com seu usuário", login: true }); return true }

    if (b === "eu" && !c && metodo === "GET") {
      responder(res, 200, { usuario: eu })
      return true
    }

    if (b === "minha-senha" && !c && metodo === "POST") {
      if (!eu.id) { responder(res, 403, { erro: "Só um usuário logado troca a própria senha" }); return true }
      const { atual, nova } = await lerCorpoAcesso(req)
      // o cookie novo repete a escolha feita no login (guardada na sessão); o corpo não decide
      const continuar = acesso.continuarDaSessao(lerCookieSessao(req))
      const { usuario, token } = acesso.trocarMinhaSenha(eu.id, atual, nova, continuar)
      gravarCookie(req, res, token, continuar)
      auditar("acesso-senha-trocada", { email: usuario.email })
      responder(res, 200, { usuario })
      return true
    }

    if (b === "sair-de-todos" && !c && metodo === "POST") {
      if (!eu.id) { responder(res, 403, { erro: "Só um usuário logado sai dos aparelhos" }); return true }
      acesso.sairDeTodos(eu.id)
      apagarCookie(req, res)
      auditar("acesso-saiu-de-todos", { email: eu.email })
      responder(res, 204)
      return true
    }

    if (b === "usuarios") {
      if (eu.papel !== "master") { responder(res, 403, { erro: "Só o master gerencia os usuários" }); return true }
      if (!c && metodo === "GET") { responder(res, 200, acesso.listar()); return true }
      if (!c && metodo === "POST") {
        const { email, nome, senha, papel, abas, podeComprarZeev } = await lerCorpoAcesso(req)
        const usuario = acesso.criarUsuario({ email, nome, senha, papel, abas, podeComprarZeev })
        auditar("acesso-usuario-criado", { id: usuario.id, email: usuario.email, papel: usuario.papel })
        responder(res, 201, { usuario })
        return true
      }
      if (c && metodo === "PUT") {
        const { nome, ativo, senhaNova, papel, abas, podeComprarZeev } = await lerCorpoAcesso(req)
        const usuario = acesso.alterarUsuario(c, { nome, ativo, senhaNova, papel, abas, podeComprarZeev })
        const campos = [nome !== undefined && "nome", ativo !== undefined && "ativo", senhaNova !== undefined && "senha", papel !== undefined && "papel", abas !== undefined && "telas", podeComprarZeev !== undefined && "compraZeev"].filter(Boolean)
        auditar("acesso-usuario-alterado", { id: usuario.id, email: usuario.email, campos })
        responder(res, 200, { usuario })
        return true
      }
    }

    responder(res, 404, { erro: "Rota inexistente" })
    return true
  }
}
