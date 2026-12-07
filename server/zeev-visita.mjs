// "Preparar no Zeev" de um pedido de visita (07/12/2026): o processo Acesso Visitantes preenchido pelo código do
// MCP do Zeev (preencher.mjs), que abre o Chrome visível e PARA antes do envio. Nunca envia: quem envia é o
// usuário. Na nuvem vai pela ponte (o MCP e o Chrome só existem no PC), como a Nova compra.

import crypto from "node:crypto"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { ErroConflito, ErroValidacao } from "./armazem.mjs"
import { obterConfig } from "./config.mjs"
import { LIMITE_CARGA } from "./ponte.mjs"
import { ESPERA_ZEEV_MS, PC_AINDA_ABRINDO, PC_NAO_ABRIU } from "./zeev-compra-nuvem.mjs"
import { REPETIR_MS, SESSAO_VENCIDA } from "./zeev-compra.mjs"

const importarPadrao = () => import(pathToFileURL(path.join(process.env.ZEEV_MCP_DIR ?? obterConfig().mcps.zeev, "preencher.mjs")).href)
const traduzirErro = e => (/sess[aã]o|login|captcha/i.test(e?.message ?? "") ? new Error(SESSAO_VENCIDA) : e)
const conferir = form => { if (form?.processo !== "visitantes") throw new ErroValidacao("Só o Acesso Visitantes passa por aqui") }

class ErroRepetido extends ErroConflito {
  constructor() {
    super(undefined)
    this.message = "Este pedido acabou de ser aberto no Zeev. Confira a janela do Chrome no PC antes de abrir de novo."
  }
}

export function criarZeevVisita({ importarMcp = importarPadrao, agora = Date.now } = {}) {
  const abertas = new Map()
  const mcp = async () => (await importarMcp()).prepararOuPreencher
  return {
    async validar(form) {
      conferir(form)
      try {
        const r = await (await mcp())({ processo: form.processo, valores: form.valores, linhas: form.linhas, confirmado: false })
        return { ok: r.ok, erros: r.erros ?? [], avisos: r.avisos ?? [], resumo: r.resumo ?? [] }
      } catch (e) { throw traduzirErro(e) }
    },
    async preencher(form) {
      conferir(form)
      const chave = crypto.createHash("sha1").update(JSON.stringify(form)).digest("hex")
      const antes = abertas.get(chave)
      if (antes !== undefined && (antes === Infinity || agora() - antes < REPETIR_MS)) throw new ErroRepetido()
      abertas.set(chave, Infinity)
      try {
        const r = await (await mcp())({ processo: form.processo, valores: form.valores, linhas: form.linhas, confirmado: true })
        if (r.etapa !== "preenchido") { abertas.delete(chave); return { ok: false, erros: r.erros ?? ["O Zeev recusou os valores"] } }
        abertas.set(chave, agora())
        return { ok: r.ok, vazios: r.vazios ?? [], aviso_final: r.aviso_final }
      } catch (e) {
        abertas.delete(chave)
        throw traduzirErro(e)
      }
    },
  }
}

/** Na nuvem: pede ao PC pela ponte. */
export function criarZeevVisitaPelaPonte({ ponte, espera = ESPERA_ZEEV_MS }) {
  async function pedir(tarefa, form, seDemorar) {
    if (!ponte?.temChave()) throw new Error("A ponte com o PC não está configurada: o pedido no Zeev só abre pela Central do PC do trabalho")
    const carga = { form }
    if (JSON.stringify(carga).length > LIMITE_CARGA) throw new Error("O pedido ficou grande demais para a ponte")
    const { id } = ponte.pedirAcao(tarefa, carga)
    const r = await ponte.aguardar(id, espera)
    if (!r) throw new Error(seDemorar)
    if (r.situacao !== "ok") throw new Error(r.erro || "a ação falhou no PC")
    return r.resultado
  }
  return {
    validar: form => pedir("zeev:visita-validar", form, PC_NAO_ABRIU),
    preencher: form => pedir("zeev:visita-preencher", form, PC_AINDA_ABRINDO),
  }
}

/** Lado do PC: só as duas ações do pedido de visita. */
export function atenderAcaoZeevVisita({ zeevVisita }) {
  return async (tarefa, carga) => {
    if (tarefa === "zeev:visita-validar") return zeevVisita.validar(carga?.form)
    if (tarefa === "zeev:visita-preencher") return zeevVisita.preencher(carga?.form)
    throw new Error(`ação desconhecida: ${tarefa}`)
  }
}
