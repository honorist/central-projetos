// Ajudante da IA dos textos: o servidor em Rust roteia e valida, e a parte que pergunta à IA (Groq ou o Claude do
// PC, pela regra da tarefa de server/ia-regras.mjs) roda aqui, no mesmo código de server/ (prompt, escolha do motor
// e limpeza da resposta sem cópia). Só lê o Outlook: nada é enviado.
//   { acao: "qual", dados }                         -> { motor, modelo? }
//   { acao: "uso", dados }                          -> qual + o resumo do uso do Groq
//   { acao: "melhorar", dados, html }               -> { html, motor, modelo? }
//   { acao: "diretoria", dados, corpo }             -> { texto }
//   { acao: "resposta-ler", dados, id }             -> o e-mail lido no Outlook
//   { acao: "resposta-sugerir", dados, email }      -> { texto }
//   { acao: "resumo-fast", dados, numero, engv10 }  -> { texto, geradoEm } (a gravação é do Rust)
//   { acao: "riscos", dados, atividade, ctx }       -> { linhas, motor }
//   { acao: "melhorar-risco", dados, linha, ctx }   -> { problema, causa, acao, p, g, motivo, motor }
// Quem pergunta à IA devolve também o uso contado (uso-ia.mjs), para o Rust somar no ia-uso sem corrida.

import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { atender } from "./comum.mjs"
import { desviarUso } from "./uso-ia.mjs"

const MSG_TABELAS = "A IA mexeu nas tabelas do e-mail; mantive o texto original."
const MSG_SEM_SUGESTAO = "A IA não devolveu uma sugestão. Tente de novo."

await atender(async p => {
  // o cofre e o uso da IA olham CENTRAL_DADOS ao carregar; o Rust passa a pasta que ele usa
  if (p.dados) process.env.CENTRAL_DADOS = p.dados
  if (p.acao === "qual" || p.acao === "uso") {
    const { ia, usoIa } = await import("../../server/ia-padrao.mjs")
    return p.acao === "qual" ? ia.qual() : { ...(await ia.qual()), ...(await usoIa.resumo()) }
  }
  if (p.acao === "resposta-ler") {
    const { outlook } = await import("../../scripts/outlook-coletar.mjs")
    return outlook({ acao: "ler", id: p.id })
  }
  await desviarUso()
  const { ia, perguntarTarefa } = await import("../../server/ia-padrao.mjs")
  if (p.acao === "melhorar") {
    const { mesmaEstrutura, pedidoMelhorar, semTravessao } = await import("../../server/ia.mjs")
    const r = await ia.perguntarTarefa("cobranca", pedidoMelhorar(p.html), 120000, { temperatura: 0.9 })
    const novo = semTravessao(r.texto)
    if (!mesmaEstrutura(p.html, novo)) throw new Error(MSG_TABELAS)
    return { html: novo, motor: r.motor, ...(r.motor === "groq" ? { modelo: (await ia.qual()).modelo } : {}) }
  }
  if (p.acao === "diretoria") {
    const { melhorarParaDiretoria } = await import("../../server/texto-diretoria.mjs")
    return melhorarParaDiretoria(p.corpo)
  }
  if (p.acao === "resposta-sugerir") {
    const { montarPedido } = await import("../../server/resposta.mjs")
    return { texto: await perguntarTarefa("resposta-email", montarPedido(p.email)) }
  }
  if (p.acao === "resumo-fast") {
    // o criarResumoFast grava o resumo na pasta que recebe: aqui é uma pasta temporária, apagada no fim
    const { criarResumoFast } = await import("../../server/resumo-fast.mjs")
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "central-resumo-fast-"))
    try {
      return await criarResumoFast(tmp, { snapshot: async () => p.engv10 }).resumir(p.numero, true)
    } finally {
      await fs.rm(tmp, { recursive: true, force: true })
    }
  }
  if (p.acao === "riscos" || p.acao === "melhorar-risco") {
    const { lerMelhoria, lerRiscos, pedidoMelhorarRisco, pedidoRiscos } = await import("../../server/app-ia.mjs")
    if (p.acao === "riscos") {
      const r = await ia.perguntarTarefa("riscos", pedidoRiscos(p.atividade, p.ctx), 240000)
      return { linhas: lerRiscos(r.texto), motor: r.motor }
    }
    const r = await ia.perguntarTarefa("riscos", pedidoMelhorarRisco(p.linha, p.ctx), 240000)
    const m = lerMelhoria(r.texto)
    if (!m) throw new Error(MSG_SEM_SUGESTAO)
    return { ...m, motor: r.motor }
  }
  throw new Error(`Ação desconhecida: ${p.acao}`)
})
