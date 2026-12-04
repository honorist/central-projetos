// Rotas de tags e materiais (04/12/2026): os modelos da planilha do técnico de materiais, o destinatário e a
// planilha do pedido (para baixar ou já como rascunho no Outlook do PC). Nada é enviado pela Central.

import crypto from "node:crypto"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { TIPOS } from "../materiais.mjs"
import { lerCorpo, responder } from "./http.mjs"

const corpo = async (req, limite = 256 * 1024) => (await lerCorpo(req, { limite })) ?? {}
const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")

/** O e-mail do pedido, em HTML. Exportado para teste. */
export function corpoDoPedido({ tipo, projeto, itens }) {
  const pais = [...new Set(itens.map(i => String(i.tagPai).trim()))]
  return [
    "<p>Bom dia,</p>",
    `<p>Segue em anexo a planilha de ${esc(TIPOS[tipo].toLowerCase())} do projeto <b>${esc(projeto.nome)}</b>, com ${itens.length} ${itens.length === 1 ? "item" : "itens"}.</p>`,
    `<p>TAG-PAI: ${esc(pais.join(", "))}.</p>`,
    "<p>Fico no aguardo do retorno.</p>",
  ].join("")
}

export function criarRotasMateriais({ materiais, armazem, auditar, rascunho, plataforma = process.platform, hoje = () => new Date().toISOString().slice(0, 10) }) {
  /** Os itens escolhidos, sempre do cadastro do projeto (nunca do corpo do pedido). */
  async function pedido({ projetoId, tipo, ids }) {
    const p = projetoId ? await armazem.obter("projetos", String(projetoId)) : null
    if (!p) throw Object.assign(new Error("Projeto não encontrado"), { codigo: 404 })
    const quais = new Set((Array.isArray(ids) ? ids : []).map(String))
    const itens = (p.materiais?.itens ?? []).filter(i => i.tipo === tipo && quais.has(i.id))
    return { projeto: { nome: p.nome }, itens }
  }
  return async function rotasMateriais(req, res, _url, { a, b, c }) {
    if (a !== "materiais") return false
    const m = req.method
    try {
      if (!b && m === "GET") { responder(res, 200, { modelos: await materiais.modelos(), config: await materiais.config(), outlook: plataforma === "win32" }); return true }
      if (b === "config" && m === "PUT") { const r = await materiais.gravarConfig(await corpo(req)); auditar("materiais-config", {}); responder(res, 200, r); return true }
      if (b === "modelos" && c && m === "PUT") {
        const { base64 } = await corpo(req, 8 * 1024 * 1024)
        await materiais.gravarModelo(c, base64)
        auditar("materiais-modelo", { tipo: c })
        responder(res, 200, { modelos: await materiais.modelos() })
        return true
      }
      if ((b === "planilha" || b === "rascunho") && m === "POST") {
        const { projetoId, tipo, ids } = await corpo(req)
        const { projeto, itens } = await pedido({ projetoId, tipo, ids })
        const { nome, buffer } = await materiais.gerarPlanilha({ tipo, projeto, itens, hoje: hoje() })
        if (b === "planilha") { auditar("materiais-planilha", { projetoId, tipo, itens: itens.length }); responder(res, 200, { nome, base64: buffer.toString("base64") }); return true }
        if (plataforma !== "win32") { responder(res, 409, { erro: "O rascunho no Outlook só existe na Central do PC. Aqui, baixe a planilha e anexe ao e-mail." }); return true }
        const cfg = await materiais.config()
        if (!cfg.para) { responder(res, 400, { erro: "Informe o e-mail do técnico de materiais em Modelos e destinatário" }); return true }
        const dir = path.join(os.tmpdir(), "central-materiais", crypto.randomBytes(6).toString("hex"))
        await fs.mkdir(dir, { recursive: true })
        const arquivo = path.join(dir, nome)
        await fs.writeFile(arquivo, buffer)
        await rascunho({ para: cfg.para, cc: cfg.cc, assunto: `${TIPOS[tipo]} - ${projeto.nome}`, html: corpoDoPedido({ tipo, projeto, itens }), anexos: [arquivo] })
        auditar("materiais-rascunho", { projetoId, tipo, itens: itens.length })
        responder(res, 200, { ok: true, nome })
        return true
      }
    } catch (e) {
      responder(res, e.codigo ?? 400, { erro: e.message })
      return true
    }
    responder(res, 405, { erro: "Rota inexistente" })
    return true
  }
}
