// Log persistente da Central: um arquivo JSONL por dia em %LOCALAPPDATA%\CentralProjetos\logs
// (fora do OneDrive). Uma linha por evento: { t, pc, pid, nivel, origem, msg, ...extra }.
// Nunca derruba quem chama: se não der para gravar, o evento se perde em silêncio.
// Também registra as quedas do processo (exceção não tratada, promessa rejeitada) para o
// vigia (scripts/servico.mjs) e quem investiga depois saberem o motivo.

import fs from "node:fs"
import os from "node:os"
import path from "node:path"

export const DIR_LOGS = process.env.CENTRAL_LOGS
  ?? path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local"), "CentralProjetos", "logs")
const DIAS_GUARDADOS = 30

export const arquivoDoDia = (d = new Date()) => path.join(DIR_LOGS, `central-${d.toISOString().slice(0, 10)}.jsonl`)

/** nivel: info | aviso | erro | fatal. extra: campos a mais (código, duração, pilha...). */
export function logar(nivel, origem, msg, extra) {
  try {
    fs.mkdirSync(DIR_LOGS, { recursive: true })
    const d = new Date()
    fs.appendFileSync(arquivoDoDia(d), JSON.stringify({ t: d.toISOString(), pc: os.hostname(), pid: process.pid, nivel, origem, msg: String(msg), ...(extra ?? {}) }) + "\n", "utf8")
  } catch { /* log não pode derrubar ninguém */ }
}

const pilha = e => String(e?.stack ?? e ?? "").slice(0, 4000)
const rssMb = () => Math.round(process.memoryUsage().rss / 2 ** 20)

/**
 * Registra as quedas do processo. Exceção não tratada: o estado do processo não é confiável,
 * então grava e sai com código 2 (o vigia sobe de novo). Promessa rejeitada sem tratamento:
 * costuma ser uma requisição isolada, então grava e segue (sem isto o Node 24 derrubaria o
 * servidor inteiro por causa de um único pedido).
 */
export function vigiarProcesso(origem) {
  process.on("uncaughtException", e => {
    logar("fatal", origem, `exceção não tratada: ${e?.message ?? e}`, { pilha: pilha(e), rssMb: rssMb(), noAr: Math.round(process.uptime()) })
    console.error(e)
    setTimeout(() => process.exit(2), 300).unref()
  })
  process.on("unhandledRejection", e => {
    logar("erro", origem, `promessa rejeitada sem tratamento: ${e?.message ?? e}`, { pilha: pilha(e), rssMb: rssMb() })
    console.error(e)
  })
}

/**
 * Apaga os logs com mais de 30 dias (chamado ao subir; falhar não importa): central-<dia>.jsonl,
 * coleta-<tarefa>-<dia>T<hora>.log, execucoes-<mês>.jsonl e sap-chamadas-<mês>.jsonl (o mês inteiro precisa ter passado).
 */
export function podarLogs(dias = DIAS_GUARDADOS) {
  try {
    const limite = new Date(Date.now() - dias * 86400000).toISOString().slice(0, 10)
    for (const n of fs.readdirSync(DIR_LOGS)) {
      const dia = /^central-(\d{4}-\d{2}-\d{2})\.jsonl$/.exec(n)?.[1] ?? /^coleta-.+-(\d{4})(\d{2})(\d{2})T\d+\.log$/.exec(n)?.slice(1, 4).join("-")
      const mes = /^(?:execucoes|sap-chamadas)-(\d{4}-\d{2})\.jsonl$/.exec(n)?.[1]
      if ((dia && dia < limite) || (mes && `${mes}-31` < limite)) fs.rmSync(path.join(DIR_LOGS, n), { force: true })
    }
  } catch { /* sem pasta ainda */ }
}
