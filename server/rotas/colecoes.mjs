// CRUD genérico das coleções JSON, lixeira, versões anteriores e restauração.

import { VALIDADORES } from "../esquema.mjs"
import { lerCorpo, responder } from "./http.mjs"

/** Campos que mudaram entre duas versões de um registro (sem os carimbos), para a auditoria dizer o que foi editado. */
const camposAlterados = (antes, depois) => [...new Set([...Object.keys(antes ?? {}), ...Object.keys(depois ?? {})])]
  .filter(k => !["id", "criadoEm", "atualizadoEm"].includes(k) && JSON.stringify(antes?.[k]) !== JSON.stringify(depois?.[k]))

export function criarRotasColecoes({ armazem, auditar }) {
  return async function rotasColecoes(req, res, _url, { a, b, c, d }) {
    if (!a) return responder(res, 404, { erro: "Rota inexistente" })

    // "Desfazer" da exclusão: volta da lixeira a cópia mais nova do registro
    if (req.method === "POST" && b && c === "restaurar") {
      const r = await armazem.restaurar(a, b)
      if (r && a === "projetos") auditar("projeto-restaurado", { id: r.id, nome: r.nome })
      return r ? responder(res, 200, r) : responder(res, 404, { erro: "Nada na lixeira para restaurar" })
    }
    // lixeira da coleção e versões anteriores de um registro (dados/_versoes)
    if (req.method === "GET" && b === "lixeira" && !c) return responder(res, 200, await armazem.lixeira(a))
    // a lista vem sem os registros; cada versão é lida só quando a tela abre a dela
    if (req.method === "GET" && b && c === "versoes" && !d) return responder(res, 200, await armazem.versoesDe(a, b))
    if (req.method === "GET" && b && c === "versoes" && d) {
      const r = await armazem.versaoDe(a, b, d)
      return r ? responder(res, 200, r) : responder(res, 404, { erro: "Versão não encontrada" })
    }
    if (req.method === "GET" && !b) return responder(res, 200, await armazem.listar(a))
    if (req.method === "GET" && b) {
      const r = await armazem.obter(a, b)
      return r ? responder(res, 200, r) : responder(res, 404, { erro: "Não encontrado" })
    }
    if (req.method === "POST" && !b) {
      const { dados } = await lerCorpo(req)
      // orientações têm ids fixos (crachá, visita, padrões do Zeev) e pedidos de visita só nascem do formulário público
      if (a === "orientacoes" || a === "visitas") return responder(res, 400, { erro: "Este registro não se cria por aqui" })
      const invalido = VALIDADORES[a]?.(dados)
      if (invalido) return responder(res, 400, { erro: invalido })
      const r = await armazem.salvar(a, { ...dados, id: undefined })
      if (a === "projetos") auditar("projeto-criado", { id: r.id, nome: r.nome })
      return responder(res, 201, r)
    }
    if (req.method === "PUT" && b) {
      const { dados, versao, forcar } = await lerCorpo(req)
      // sem a versão lida, quem salva sobrescreve às cegas o que o outro PC gravou: só com forcar explícito
      if (versao === undefined && !forcar) return responder(res, 400, { erro: "Mande a versão lida (versao = atualizadoEm) ou forcar: true" })
      const invalido = VALIDADORES[a]?.(dados, b)
      if (invalido) return responder(res, 400, { erro: invalido })
      const antes = a === "projetos" ? await armazem.obter(a, b) : null
      const r = await armazem.salvar(a, { ...dados, id: b }, forcar ? undefined : versao)
      if (a === "projetos") auditar("projeto-editado", { id: r.id, nome: r.nome, campos: camposAlterados(antes, r), forcado: !!forcar })
      return responder(res, 200, r)
    }
    if (req.method === "DELETE" && b) {
      const antes = a === "projetos" ? await armazem.obter(a, b) : null
      await armazem.remover(a, b)
      if (a === "projetos") auditar("projeto-excluido", { id: b, nome: antes?.nome })
      return responder(res, 204)
    }
    return responder(res, 405, { erro: "Método não suportado" })
  }
}
