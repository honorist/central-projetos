// Mantém a Central no ar: sobe o servidor e, se ele cair, sobe de novo (espera cresce
// até 5 min se cair em sequência). A tarefa "Central de Projetos - servidor" do Windows
// roda este script ao entrar no Windows.
//
// Parar de verdade: o "Parar Central.bat" grava o arquivo %TEMP%\central-entrada\parar antes
// de matar o servidor; ao ver esse arquivo, o vigia encerra em vez de subir de novo (sem ele,
// o servidor morto de fora voltava em 5 s e o Parar não parava nada).
// Porta já ocupada por outra Central: o vigia não desiste; confere a porta a cada minuto e
// sobe quando ela ficar livre.
//
// Log: o que o servidor escreve vai para %TEMP%\central-entrada\servico.log; os eventos do
// vigia (subiu, caiu, por quê) vão também para o log persistente (server/log.mjs).
//
// Uso: node scripts/servico.mjs

import { spawn } from "node:child_process"
import fs from "node:fs"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { logar, podarLogs } from "../server/log.mjs"

const RAIZ = path.resolve(import.meta.dirname, "..")
const PORTA = Number(process.env.PORT ?? 4310)
const PASTA = path.join(os.tmpdir(), "central-entrada")
const LOG = path.join(PASTA, "servico.log")
export const ARQ_PARAR = path.join(PASTA, "parar")
const log = (msg, nivel = "info", extra) => {
  try { fs.mkdirSync(PASTA, { recursive: true }); fs.appendFileSync(LOG, `${new Date().toISOString()} ${msg}\n`) } catch { /* o vigia não pode cair por causa do log */ }
  if (nivel) logar(nivel, "vigia", msg, extra)
}
const pedidoDeParar = () => { try { fs.rmSync(ARQ_PARAR); return true } catch { return false } }

/** Há alguém escutando na porta? */
const portaOcupada = () => new Promise(ok => {
  const s = net.connect({ host: "127.0.0.1", port: PORTA })
  s.once("connect", () => { s.destroy(); ok(true) })
  s.once("error", () => ok(false))
  s.setTimeout(2000, () => { s.destroy(); ok(false) })
})

/** Nome do código de saída: -1 (4294967295) é processo morto de fora (Stop-Process, taskkill). */
export function motivoDaSaida(codigo, sinal) {
  if (codigo === 4294967295 || codigo === -1 || sinal === "SIGKILL" || sinal === "SIGTERM") return "morto de fora (Stop-Process ou taskkill), sem pedido de parada"
  if (codigo === 2) return "exceção não tratada (veja o log persistente)"
  if (codigo === 1) return "erro na partida ou falha interna (veja o log persistente)"
  return `código ${codigo}${sinal ? `, sinal ${sinal}` : ""}`
}

let espera = 5000
function subir() {
  if (pedidoDeParar()) { log("pedido de parada encontrado antes de subir; vigia encerrado"); return }
  const inicio = Date.now()
  const filho = spawn(process.execPath, [path.join(RAIZ, "server", "server.mjs")], {
    cwd: RAIZ, windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
    // 16 threads de disco em vez de 4: uma pasta presa pelo OneDrive não para as outras rotas (ver server/threadpool.mjs)
    env: { ...process.env, UV_THREADPOOL_SIZE: process.env.UV_THREADPOOL_SIZE ?? "16" },
  })
  log(`servidor iniciado (pid ${filho.pid})`)
  filho.stdout.on("data", d => log(String(d).trim(), null))
  filho.stderr.on("data", d => log(`ERRO ${String(d).trim()}`, null))
  filho.on("error", e => log(`não deu para iniciar o servidor: ${e.message}`, "erro"))
  filho.on("exit", (codigo, sinal) => {
    const noAr = Math.round((Date.now() - inicio) / 1000)
    if (pedidoDeParar()) { log(`servidor parado a pedido (Parar Central.bat) depois de ${noAr}s; vigia encerrado`); return }
    // código 0 = já havia uma Central rodando na porta: espera ela sair, conferindo a porta a cada minuto
    if (codigo === 0) {
      log("servidor saiu normalmente (porta já em uso); o vigia confere a porta a cada 60 s")
      const t = setInterval(async () => { if (!(await portaOcupada())) { clearInterval(t); log("porta livre: subindo a Central"); subir() } }, 60000)
      return
    }
    espera = Date.now() - inicio > 10 * 60000 ? 5000 : Math.min(espera * 2, 5 * 60000)
    log(`servidor caiu (${motivoDaSaida(codigo, sinal)}) depois de ${noAr}s; sobe de novo em ${Math.round(espera / 1000)}s`, "aviso", { codigo, sinal, noAr })
    setTimeout(subir, espera)
  })
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.dirname, "servico.mjs")) {
  podarLogs()
  subir()
}
