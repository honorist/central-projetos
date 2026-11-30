// Saúde dos PCs que rodam a Central (um forte com NVIDIA e um mais fraco, os dois lendo a mesma
// pasta dados pelo OneDrive). Cada servidor grava a cada 5 min dados/_pcs/<PC>.json com o que
// fez por último; a tela de Integrações mostra os dois lado a lado. A pasta começa com "_" e fica
// fora das coleções (não faz a tela recarregar).

import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { DIR_BACKUPS } from "./cofre.mjs"
import { logar } from "./log.mjs"

const INTERVALO = 5 * 60000

/** Última vez que cada fonte terminou bem e mal, a partir do histórico de execuções deste PC. */
export function resumoColetas(execucoes) {
  const out = {}
  for (const e of execucoes) {
    const f = (out[e.tarefa] ??= {})
    if (e.estado === "ok") f.ok = e.fim
    else if (e.estado === "erro") f.falha = e.fim
    else if (e.estado === "pulado") f.pulado = e.fim
  }
  return out
}

export function criarPcs({ dados, historicoExecucoes }) {
  const DIR = path.join(dados, "_pcs")
  const desde = new Date().toISOString()

  async function gravar() {
    const backups = (await fs.readdir(DIR_BACKUPS).catch(() => [])).filter(n => n.startsWith("cofre-")).sort()
    const info = {
      pc: os.hostname(), visto: new Date().toISOString(), servidorDesde: desde,
      memoriaLivreGB: Math.round(os.freemem() / 1e8) / 10, memoriaTotalGB: Math.round(os.totalmem() / 1e8) / 10,
      coletas: resumoColetas(historicoExecucoes()),
      backupCofre: backups.at(-1)?.slice(6, 16) ?? null,
    }
    await fs.mkdir(DIR, { recursive: true })
    const arq = path.join(DIR, `${info.pc}.json`)
    await fs.writeFile(`${arq}.tmp`, JSON.stringify(info, null, 1))
    await fs.rename(`${arq}.tmp`, arq)
    lerLista().catch(() => {})
    return info
  }

  /** Só o registro de um PC (gravado por `gravar`): a pasta também guarda coletor.json (trava da coleta
   *  agendada) e <PC>-diagnostico.json, que não têm `servidorDesde` nem `coletas` e quebravam o painel dos PCs. */
  const ehRegistroDePc = j => j && typeof j === "object" && typeof j.visto === "string" && typeof j.servidorDesde === "string" && j.coletas && typeof j.coletas === "object"

  // A lista fica em memória por 60 s e é relida em segundo plano (a pasta está no OneDrive: 0,4 s por
  // readdir em 25/10/2026). gravar() deste PC também renova a lista.
  let cacheLista = null // { t, valor }
  let lendoLista = null
  function lerLista() {
    if (!lendoLista) lendoLista = listarDoDisco().then(v => { cacheLista = { t: Date.now(), valor: v }; return v }).finally(() => { lendoLista = null })
    return lendoLista
  }
  async function listar() {
    if (!cacheLista) return lerLista()
    if (Date.now() - cacheLista.t > 60000) lerLista().catch(() => {})
    return cacheLista.valor
  }

  async function listarDoDisco() {
    const nomes = (await fs.readdir(DIR).catch(() => [])).filter(n => n.endsWith(".json"))
    const pcs = []
    for (const n of nomes) {
      try {
        const j = JSON.parse(await fs.readFile(path.join(DIR, n), "utf8"))
        if (ehRegistroDePc(j)) pcs.push({ ...j, este: n === `${os.hostname()}.json` })
      } catch { /* arquivo ainda sincronizando */ }
    }
    return pcs.sort((a, b) => Number(b.este) - Number(a.este) || a.pc.localeCompare(b.pc))
  }

  function vigiar() {
    const avisar = e => logar("aviso", "pcs", `não gravou o estado deste PC: ${e.message}`)
    gravar().catch(avisar)
    setInterval(() => { gravar().catch(avisar) }, INTERVALO).unref()
  }

  return { gravar, listar, vigiar }
}
