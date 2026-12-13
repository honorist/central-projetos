// Rotas da Nova compra no Zeev (03/12/2026): gerar (IA da Central), validar e preencher (MCP do Zeev, no PC ou
// pela ponte) e os padrões da compra. Só o master ou quem tem "Pode montar compras no Zeev".

import { usuarioAtual } from "../acesso-contexto.mjs"
import { podeComprarZeev } from "../permissoes.mjs"
import { lerCorpo, responder } from "./http.mjs"

/** Itens, observação e justificativa cabem folgados nisto. */
const LIMITE_CORPO = 64 * 1024
const corpo = async req => (await lerCorpo(req, { limite: LIMITE_CORPO })) ?? {}
/** Soma de quantidade x preço das linhas (exportado para o ajudante do servidor em Rust). */
export const total = rc => (rc?.linhas ?? []).reduce((s, l) => s + Number(String(l.quantidade ?? 0).replace(",", ".")) * Number(String(l.preco ?? "0").replace(/\./g, "").replace(",", ".")), 0)

export function criarRotasZeevCompra({ zeevCompra, padroes, armazem, auditar }) {
  /** O cadastro do projeto (nome, PEP raiz, filhos): sempre do armazém, nunca do corpo. */
  async function projetoDe(projetoId) {
    const p = projetoId ? await armazem.obter("projetos", String(projetoId)) : null
    return p ? { id: p.id, nome: p.nome, pep: p.pep, pepsFilhos: p.pepsFilhos } : null
  }
  return async function rotasZeevCompra(req, res, _url, { a, b, c }) {
    if (a !== "zeev" || b !== "compra") return false
    const eu = usuarioAtual()
    // o usuário interno da coleta ({ email: "sistema" }) não monta compra
    if (!podeComprarZeev(eu)) { responder(res, 403, { erro: "Seu usuário não monta compras no Zeev" }); return true }
    const m = req.method

    if (c === "padroes" && m === "GET") { responder(res, 200, await padroes.ler()); return true }
    if (c === "padroes" && m === "PUT") {
      const r = await padroes.gravar(await corpo(req))
      auditar("zeev-compra-padroes", {})
      responder(res, 200, r)
      return true
    }
    if (c === "gerar" && m === "POST") {
      const { projetoId, pep, tipo, contrato, itens, observacao, datas } = await corpo(req)
      // nome e PEP raiz sempre do cadastro do projeto; o PEP folha escolhido tem de estar debaixo dele
      const projeto = await projetoDe(projetoId)
      if (!projeto) { responder(res, 404, { erro: "Projeto não encontrado" }); return true }
      responder(res, 200, await zeevCompra.gerar({ projeto, pep, tipo, contrato, itens, observacao, datas }))
      return true
    }
    if ((c === "validar" || c === "preencher") && m === "POST") {
      const { rc, projetoId, pep } = await corpo(req)
      const projeto = await projetoDe(projetoId)
      if (!projeto) { responder(res, 404, { erro: "Projeto não encontrado" }); return true }
      // a RC que vai ao Zeev tem de ser a que a Central montou para este projeto (PEP, bloco final, campos fixos)
      zeevCompra.conferir(rc, { projeto, pep })
      if (c === "validar") { responder(res, 200, await zeevCompra.validar(rc)); return true }
      const r = await zeevCompra.preencher(rc)
      auditar("zeev-compra-preenchida", { projetoId, tipo: rc?.valores?.tipo_requisicao, total: Math.round(total(rc) * 100) / 100, ok: r.ok })
      responder(res, 200, r)
      return true
    }
    responder(res, 405, { erro: "Rota inexistente" })
    return true
  }
}
