// Resumo de um FAST para apresentação: o Claude lê o business case (sem ferramenta
// nenhuma) e devolve um texto curto. Fica guardado em dados/resumos-fast/<numero>.json
// para não pedir de novo a cada clique; "refazer" pede outro.

import fs from "node:fs/promises"
import path from "node:path"
import { gravarAtomico } from "./armazem.mjs"
import { perguntarTarefa } from "./ia-padrao.mjs"
import { decodificarEntidades } from "../scripts/bc-engv10.mjs"
import { obterConfig } from "./config.mjs"

export function criarResumoFast(dados, armazem) {
  const arq = numero => path.join(dados, "resumos-fast", `${Number(numero)}.json`)
  const guardado = async numero => { try { return JSON.parse(await fs.readFile(arq(numero), "utf8")) } catch { return null } }

  async function resumir(numero, refazer = false) {
    if (!refazer) { const g = await guardado(numero); if (g) return g }
    const eng = await armazem.snapshot("engv10")
    const f = eng?.fasts?.find(x => Number(x.numero) === Number(numero))
    if (!f) throw new Error(`FAST ${numero} não está na última coleta do EngV10.`)
    const secoes = (f.businessCase?.secoes ?? []).map(s => `## ${decodificarEntidades(s.titulo)}\n${decodificarEntidades(s.texto)}`).join("\n\n").slice(0, 30000)
    if (!secoes && !f.descricao) throw new Error("Este FAST não tem business case nem descrição para resumir.")
    const pedido = [
      `Resuma em português do Brasil o estudo (FAST) abaixo para eu apresentar numa reunião de gestão da ${obterConfig().empresa.nome}.`,
      "Formato, sem título e sem markdown pesado:",
      "- Uma frase de abertura dizendo o que é e por quê.",
      "- 3 a 5 tópicos curtos com '- ': problema, solução, ganhos, custo (CAPEX) e prazo, só o que estiver no texto.",
      "- Uma linha final 'Decisão pedida: ...' se o texto disser o que se pede; senão omita.",
      "Não invente números, datas nem nomes; use só o que está no texto. Não use travessão nem emoji.",
      "",
      `FAST #${f.numero}: ${decodificarEntidades(f.titulo)}`,
      f.descricao ? `Escopo: ${decodificarEntidades(f.descricao)}` : "",
      "",
      secoes,
    ].filter(Boolean).join("\n")
    const r = { texto: await perguntarTarefa("resumo-fast", pedido), geradoEm: new Date().toISOString() }
    await gravarAtomico(arq(numero), r)
    return r
  }

  return { resumir, guardado }
}
