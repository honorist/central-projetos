// Atualização automática de email e agenda em segundo plano.
// Com o Outlook clássico aberto: a cada 5 min. Com ele fechado: a cada 1 h (pedido do
// usuário), e a coleta abre o Outlook sem janela e fecha de novo no fim (só se foi ela
// que abriu e ninguém abriu janela). Não roda junto com a coleta do botão. Falha não
// grava erro: fica o último dado bom e a próxima rodada tenta de novo.
// Desligar: CENTRAL_OUTLOOK_AUTO_MIN=0; intervalo com ele fechado: CENTRAL_OUTLOOK_FECHADO_MIN.

import { execFile } from "node:child_process"
import os from "node:os"
import path from "node:path"
import fs from "node:fs"
import { estado, registrarExecucao } from "./atualizacao.mjs"
import { TRAVA_OUTLOOK, VALIDADE_OUTLOOK_MS, pegarRodada } from "../scripts/coleta-agendada.mjs"
import { logar } from "./log.mjs"

const MIN = Number(process.env.CENTRAL_OUTLOOK_AUTO_MIN ?? 5)
const MIN_FECHADO = Number(process.env.CENTRAL_OUTLOOK_FECHADO_MIN ?? 60)
const RAIZ = path.resolve(import.meta.dirname, "..")
const SAIDA = path.join(os.tmpdir(), "central-entrada", "outlook-auto.json")
let rodando = false
// o que aconteceu na última rodada, para a tela não dizer "a cada 5 min" quando não está rodando
const situacao = { ativo: MIN > 0, intervaloMin: MIN, intervaloFechadoMin: MIN_FECHADO, outlookAberto: null, ultimaTentativa: null, ultimoOk: null, motivo: "" }
export const estadoOutlookAuto = () => ({ ...situacao })

const rodar = (args, timeout) => new Promise((ok, falha) =>
  execFile(process.execPath, args, { cwd: RAIZ, windowsHide: true, timeout }, (err, out, errOut) => (err ? falha(new Error(errOut || err.message)) : ok(out))))

function outlookAberto() {
  return new Promise(ok => execFile("tasklist", ["/FI", "IMAGENAME eq OUTLOOK.EXE", "/NH"], { windowsHide: true },
    (err, out) => ok(!err && /outlook\.exe/i.test(out))))
}

async function rodada() {
  if (rodando) return
  const ex = estado()
  if (["rodando", "fila"].includes(ex.outlook?.estado)) return
  situacao.outlookAberto = await outlookAberto()
  // fechado: só a cada MIN_FECHADO (a coleta abre o Outlook sem janela e fecha no fim)
  const ultima = Date.parse(situacao.ultimoOk ?? situacao.ultimaTentativa ?? 0) || 0
  if (!situacao.outlookAberto && Date.now() - ultima < MIN_FECHADO * 60000) return
  // um PC por vez (29/11/2026): os dois gravando o outlook/ultimo.json a cada 5 min geravam cópias de conflito
  const outro = pegarRodada(TRAVA_OUTLOOK, os.hostname(), Date.now(), VALIDADE_OUTLOOK_MS)
  if (outro) { situacao.motivo = `com ${outro.pc} (um PC por vez)`; return }
  situacao.ultimaTentativa = new Date().toISOString()
  rodando = true
  // entra no histórico de execuções como "outlook-auto": antes as rodadas de 5 min eram invisíveis no painel
  const inicio = situacao.ultimaTentativa
  try {
    fs.mkdirSync(path.dirname(SAIDA), { recursive: true })
    await rodar([path.join("scripts", "outlook-coletar.mjs"), SAIDA], 240000)
    await rodar([path.join("scripts", "gravar-snapshot.mjs"), "outlook", SAIDA], 60000)
    situacao.ultimoOk = new Date().toISOString()
    situacao.motivo = ""
    registrarExecucao({ tarefa: "outlook-auto", inicio, fim: situacao.ultimoOk, estado: "ok" })
  } catch (e) {
    const motivo = e.message.split("\n")[0].slice(0, 120)
    situacao.motivo = `falhou: ${motivo}`
    console.error(`[outlook-auto] ${new Date().toLocaleTimeString("pt-BR")}: ${motivo}`)
    logar("aviso", "outlook-auto", `falhou: ${motivo}`, { outlookAberto: situacao.outlookAberto })
    registrarExecucao({ tarefa: "outlook-auto", inicio, fim: new Date().toISOString(), estado: "erro", alertas: [motivo] })
  } finally {
    rodando = false
  }
}

/** Liga a rodada de 5 em 5 min; devolve false quando fica desligada (variável em 0 ou fora do Windows). */
export function iniciarOutlookAuto({ plataforma = process.platform } = {}) {
  // COM do Outlook e tasklist só existem no Windows: fora dele nem liga (o aviso da subida já diz isso, uma vez)
  if (plataforma !== "win32") {
    situacao.ativo = false
    situacao.motivo = "só no Windows: o email e a agenda são atualizados pelo PC"
    return false
  }
  if (!(MIN > 0)) return false
  setTimeout(rodada, 20000)
  setInterval(rodada, MIN * 60000)
  console.log(`Email e agenda: atualização automática a cada ${MIN} min (com o Outlook aberto)`)
  return true
}
