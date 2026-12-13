// Sugestão de resposta para um email (clique na tela Hoje). Lê o email completo
// no Outlook (só leitura) e pede ao Claude, sem ferramenta nenhuma liberada, um
// texto formal e ético para o usuário copiar. Nada é enviado nem salvo como
// rascunho; o resultado fica só em memória.

import { spawn } from "node:child_process"
import { existsSync, mkdirSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { outlook } from "../scripts/outlook-coletar.mjs"
import { obterConfig } from "./config.mjs"

// Claude Code: instalação nativa (~/.local/bin) ou pelo npm (o pacote traz o claude.exe em bin/)
const CLAUDE_EXE = process.env.CLAUDE_EXE ?? [
  path.join(os.homedir(), ".local", "bin", process.platform === "win32" ? "claude.exe" : "claude"),
  path.join(process.env.APPDATA ?? "", "npm", "node_modules", "@anthropic-ai", "claude-code", "bin", "claude.exe"),
].find(p => existsSync(p)) ?? "claude"
// pasta de trabalho NEUTRA (vazia, em %TEMP%): o pedido leva texto de terceiros (corpo do e-mail), então
// o Claude roda sem ferramenta nenhuma (--tools "") e longe das regras e arquivos da pasta de trabalho
const DIR_CLAUDE = process.env.CENTRAL_DIR_CLAUDE ?? path.join(os.tmpdir(), "central-claude")
try { mkdirSync(DIR_CLAUDE, { recursive: true }) } catch { /* sem a pasta o spawn avisa */ }
const ARGS_CLAUDE = ["-p", "--output-format", "text", "--tools", ""]
const NOME_SIMPLES = /^[a-z0-9][a-z0-9.-]*$/i
/** Argumentos do Claude Code; modelo e esforço vêm da regra da tarefa (ia-regras.mjs) e só entram se forem nomes simples. */
export function argsClaude({ modelo, esforco } = {}) {
  return [...ARGS_CLAUDE,
    ...(modelo && NOME_SIMPLES.test(modelo) ? ["--model", modelo] : []),
    ...(esforco && NOME_SIMPLES.test(esforco) ? ["--effort", esforco] : [])]
}

const sugestoes = new Map() // id -> {estado, texto, erro, inicio}

export function montarPedido(email) {
  const corpo = String(email.corpo ?? email.previa ?? "").slice(0, 12000)
  const { empresa, pessoas } = obterConfig()
  const quem = [pessoas.eu, `engenharia de projetos da ${empresa.nome}`, ...(empresa.local ? [empresa.local] : [])].join(", ")
  return [
    `Escreva uma sugestão de resposta em português do Brasil para o email abaixo, que eu (${quem}) vou copiar e colar.`,
    "Regras:",
    "- Tom sempre formal, cordial e ético: respeitoso, objetivo, sem ironia, sem pressão indevida, sem promessas que eu não fiz.",
    "- Não invente fatos, datas, valores, números de pedido ou compromissos. Onde faltar informação minha, deixe um campo entre colchetes, por exemplo [data de retorno].",
    "- Responda ao que foi pedido; se for só ciência, agradeça e confirme o recebimento.",
    "- Mesmo idioma do email recebido (português ou espanhol).",
    `- Não use travessão nem emoji. Sem assunto, sem explicações: devolva só o texto da resposta, com saudação e a assinatura 'Atenciosamente,\\n${pessoas.eu}'.`,
    "",
    `De: ${email.de ?? ""} <${email.email_de ?? ""}>`,
    `Para: ${email.para ?? ""}`,
    email.cc ? `Cc: ${email.cc}` : "",
    `Recebido: ${email.recebido ?? ""}`,
    `Assunto: ${email.assunto ?? ""}`,
    "",
    corpo,
  ].filter(l => l !== "").join("\n")
}

/** Pergunta ao Claude (sem ferramenta nenhuma) e devolve o texto; usado também no resumo do FAST. */
export function perguntarClaude(pedido, limiteMs = 180000, regra = {}) {
  return new Promise((ok, falha) => {
    const filho = spawn(CLAUDE_EXE, argsClaude(regra), { cwd: DIR_CLAUDE, windowsHide: true, env: process.env })
    let saida = "", erro = ""
    const t = setTimeout(() => { filho.kill(); falha(new Error("O Claude demorou demais para responder.")) }, limiteMs)
    filho.stdout.on("data", d => { saida += d.toString() })
    filho.stderr.on("data", d => { erro += d.toString() })
    filho.on("error", e => { clearTimeout(t); falha(e) })
    filho.on("close", codigo => {
      clearTimeout(t)
      if (codigo === 0 && saida.trim()) ok(saida.trim())
      else falha(new Error(erro.trim().split("\n").filter(l => !/Permission allow rule|stdin/i.test(l)).slice(-3).join(" ") || `código ${codigo}`))
    })
    // o processo pode morrer (tempo esgotado, claude.exe ausente) com o pedido ainda sendo escrito:
    // sem este tratador o EPIPE do stdin derrubava o servidor inteiro
    filho.stdin.on("error", () => {})
    filho.stdin.end(pedido)
  })
}

export function estadoSugestao(id) {
  return sugestoes.get(id) ?? { estado: "parado" }
}

export async function sugerir(id) {
  const atual = sugestoes.get(id)
  if (atual?.estado === "rodando") return atual
  const s = { estado: "rodando", inicio: new Date().toISOString(), texto: "", erro: null }
  sugestoes.set(id, s)
  try {
    const email = await outlook({ acao: "ler", id })
    // Groq se configurado no cofre, senão o Claude deste PC (29/11/2026); import dinâmico: ia-padrao importa este arquivo
    // em segundo plano, como antes: a tela consulta estadoSugestao até sair do "rodando"
    const { perguntarTarefa } = await import("./ia-padrao.mjs")
    perguntarTarefa("resposta-email", montarPedido(email))
      .then(texto => Object.assign(s, { estado: "ok", texto }))
      .catch(e => Object.assign(s, { estado: "erro", erro: e.message }))
  } catch (e) {
    Object.assign(s, { estado: "erro", erro: e.message })
  }
  return s
}
