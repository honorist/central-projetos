// Coleta agendada (tarefa "Central de Projetos - coleta", 8h e 13h): pede ao servidor da
// Central para atualizar tudo, assim o andamento aparece na tela; se o servidor não
// estiver no ar, roda o orquestrador direto.
//
// Um PC coletor por vez: antes de começar, confere a trava dados/_pcs/coletor.json. Se outro
// PC pegou a rodada há menos de 2 h, esta fica com ele (os dois gravando o mesmo ultimo.json
// geravam cópias de conflito no OneDrive). A trava vence sozinha: não precisa soltar.
// No PC que não deve coletar nunca, instale as tarefas com -SemColeta.
//
// Uso: node scripts/coleta-agendada.mjs

import { spawn } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { segredosLocais } from "../server/acesso.mjs"

const PORTA = Number(process.env.PORT ?? 4310)
const RAIZ = path.resolve(import.meta.dirname, "..")
const DADOS = process.env.CENTRAL_DADOS ?? path.join(RAIZ, "dados")
const TRAVA = path.join(DADOS, "_pcs", "coletor.json")
const VALIDADE_MS = 2 * 3600000

/**
 * Cabeçalhos do POST da coleta: JSON e X-Central (proteção contra sites de fora) e, com o login ligado,
 * X-Central-Interno com o token do arquivo local (o servidor só o aceita de pedido local). Exportada para teste.
 */
export function cabecalhosColeta(dir) {
  return { "Content-Type": "application/json", "X-Central": "1", "X-Central-Interno": segredosLocais(dir).tokenInterno }
}

/**
 * Pede a coleta ao servidor. Só falha do fetch vale como "fora" (aí roda o orquestrador direto);
 * segredo local ilegível é "sem-segredo" e não dispara nada. cabecalhos/fetchFn são ganchos de teste.
 */
export async function pedirColeta({ tarefa, porta, cabecalhos = cabecalhosColeta, fetchFn = fetch }) {
  let headers
  try { headers = cabecalhos() } catch { return { estado: "sem-segredo" } }
  try {
    const r = await fetchFn(`http://127.0.0.1:${porta}/api/atualizar/${tarefa}`, { method: "POST", headers, signal: AbortSignal.timeout(10000) })
    return { estado: "pedido", status: r.status }
  } catch { return { estado: "fora" } }
}

/**
 * O que fazer com o resultado do pedirColeta: a mensagem do console, o código de saída e se roda o
 * orquestrador direto. HTTP 400 ou mais é recusa da Central (em geral o token interno mudou depois que ela
 * subiu): não roda o orquestrador, que coletaria em paralelo com a Central no ar. Exportada para teste.
 */
export function desfechoColeta(p, tarefa) {
  if (p.estado === "sem-segredo") return { mensagem: "Não consegui ler o segredo local: coleta não pedida", codigo: 1, orquestrar: false }
  if (p.estado === "pedido" && p.status >= 400) {
    return { mensagem: `A Central recusou a coleta (HTTP ${p.status}): reinicie a Central para ela ler o token interno de novo`, codigo: 1, orquestrar: false }
  }
  if (p.estado === "pedido") return { mensagem: `Central no ar: ${tarefa} pedido ao servidor (HTTP ${p.status})`, codigo: 0, orquestrar: false }
  if (tarefa === "status") return { mensagem: "Central fora do ar: a varredura da equipe só roda pelo servidor", codigo: 1, orquestrar: false }
  return { mensagem: "Central fora do ar: rodando o orquestrador direto", codigo: 0, orquestrar: true }
}

/** Quem está com a rodada: null se ninguém (ou a trava venceu). Exportada para teste. */
export function coletorAtual(arquivo = TRAVA, agora = Date.now()) {
  try {
    const t = JSON.parse(fs.readFileSync(arquivo, "utf8").replace(/^﻿/, ""))
    return t.pc && Date.parse(t.ate) > agora ? t : null
  } catch { return null }
}

export function pegarRodada(arquivo = TRAVA, pc = os.hostname(), agora = Date.now(), validade = VALIDADE_MS) {
  const outro = coletorAtual(arquivo, agora)
  if (outro && outro.pc !== pc) return outro
  fs.mkdirSync(path.dirname(arquivo), { recursive: true })
  fs.writeFileSync(arquivo, JSON.stringify({ pc, inicio: new Date(agora).toISOString(), ate: new Date(agora + validade).toISOString() }, null, 1))
  return null
}

// trava por fonte (29/11/2026): o SAP só roda no PC com SAP GUI; as fontes web, no primeiro que pegar
export const TRAVA_SAP = path.join(DADOS, "_pcs", "coletor-sap.json")
// Outlook automático (a cada 5 min nos dois PCs): um por vez, a trava vale 15 min e quem roda renova
export const TRAVA_OUTLOOK = path.join(DADOS, "_pcs", "coletor-outlook.json")
export const VALIDADE_OUTLOOK_MS = 15 * 60000

/**
 * O que este PC coleta na rodada agendada: "tudo", "web" (sem o SAP), "sap" ou null (nada; o outro está com tudo).
 * PC sem SAP GUI nunca pega a trava do SAP.
 */
/**
 * Os dois PCs disparam às 8h e o OneDrive leva um tempo para sincronizar a trava: os dois podem achá-la
 * livre (revisão 29/11/2026). O PC sem SAP GUI espera, relê e só segue se a trava ainda for dele.
 * durante = gancho de teste (o que acontece na espera).
 */
export async function confirmarTrava({ arquivo = TRAVA, pc = os.hostname(), esperaMs = 120000, durante } = {}) {
  await new Promise(ok => setTimeout(ok, esperaMs))
  durante?.()
  return coletorAtual(arquivo)?.pc === pc
}

export function decidirRodada({ pc = os.hostname(), temSap, agora = Date.now(), travas = { web: TRAVA, sap: TRAVA_SAP } }) {
  const web = pegarRodada(travas.web, pc, agora) === null
  const sap = temSap && pegarRodada(travas.sap, pc, agora) === null
  return web && sap ? "tudo" : web ? "web" : sap ? "sap" : null
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.dirname, "coleta-agendada.mjs")) {
  // "tudo" (padrão) ou "status": a varredura da equipe do GreenDocs, para a tarefa noturna opcional
  // (instalar-tarefas.ps1 -StatusNoturno); o status não disputa a rodada, só o "tudo" usa a trava
  const pedida = /^(tudo|status)$/.test(process.argv[2] ?? "") ? process.argv[2] : "tudo"
  let tarefa = pedida
  if (pedida === "tudo") {
    const { acharSapLogon } = await import("./sap-motor.mjs")
    const temSap = !!acharSapLogon()
    tarefa = decidirRodada({ temSap })
    // sem SAP GUI: espera a trava assentar no OneDrive; se o PC do SAP ficou com ela, deixa a rodada com ele
    if (tarefa === "web" && !temSap && !(await confirmarTrava({ esperaMs: Number(process.env.CENTRAL_ESPERA_TRAVA_MS ?? 120000) }))) tarefa = null
    // só o SAP também é rodada (os alertas dele vão para o rotina.json, por fonte; revisão 29/11/2026)
    if (tarefa === "sap") tarefa = "sap-rodada"
  }
  if (!tarefa) {
    console.log(`Rodada já está com ${coletorAtual()?.pc ?? "outro PC"}; este PC não coleta agora`)
  } else {
    const d = desfechoColeta(await pedirColeta({ tarefa, porta: PORTA }), tarefa)
    console.log(d.mensagem)
    if (d.codigo) process.exitCode = d.codigo
    if (d.orquestrar) {
      spawn(process.execPath, [path.join(import.meta.dirname, "orquestrar.mjs"), tarefa], { stdio: "inherit", windowsHide: true })
        .on("exit", c => { process.exitCode = c ?? 0 })
    }
  }
}
