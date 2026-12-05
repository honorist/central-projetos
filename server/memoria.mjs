// Memória do contêiner por coleta (05/12/2026): fora do Windows, o servidor lê o cgroup v2 enquanto cada
// coleta roda e grava no log o pico do programa (anon) e do cache de arquivo (file). É o que o Railway mede
// e cobra; o cache não pode ser liberado de dentro (o cgroup é só leitura), então o número serve para
// escolher o teto do serviço e o limite de heap dos coletores.

import fs from "node:fs"
import path from "node:path"
import { logar } from "./log.mjs"

const MB = 1048576
const mb = bytes => Math.round(bytes / MB)

/** { totalMb, programaMb, cacheMb } do cgroup v2; null sem cgroup legível (Windows, outro host). */
export function lerMemoriaCgroup(raiz = "/sys/fs/cgroup") {
  try {
    const total = Number(fs.readFileSync(path.join(raiz, "memory.current"), "utf8").trim())
    const stat = Object.fromEntries(fs.readFileSync(path.join(raiz, "memory.stat"), "utf8").split("\n")
      .map(l => l.trim().split(/\s+/)).filter(c => c.length === 2).map(([k, v]) => [k, Number(v)]))
    if (!Number.isFinite(total) || stat.anon == null) return null
    return { totalMb: mb(total), programaMb: mb(stat.anon), cacheMb: mb(stat.file ?? 0) }
  } catch {
    return null
  }
}

const agendarPadrao = (fn, ms) => {
  const t = setInterval(fn, ms)
  t.unref?.()
  return { parar: () => clearInterval(t) }
}

/**
 * Começa a medir a coleta `tarefa`; devolve a função que para e grava a linha do pico (uma vez só).
 * `rodando`: quantas coletas estão rodando agora (com a fila não única, o pico é do contêiner inteiro).
 */
export function iniciarMedicao(tarefa, { ler = lerMemoriaCgroup, intervaloMs = 5000, rodando = () => 1, agendar = agendarPadrao, log = m => logar("info", "memoria", m) } = {}) {
  let pico = null
  let juntas = 0
  const amostrar = () => {
    try {
      const m = ler()
      juntas = Math.max(juntas, rodando())
      if (!m) return
      pico = pico ? { totalMb: Math.max(pico.totalMb, m.totalMb), programaMb: Math.max(pico.programaMb, m.programaMb), cacheMb: Math.max(pico.cacheMb, m.cacheMb) } : m
    } catch { /* medir nunca derruba a coleta */ }
  }
  amostrar()
  const relogio = agendar(amostrar, intervaloMs)
  let parou = false
  return () => {
    if (parou) return
    parou = true
    relogio.parar()
    amostrar()
    if (pico) log(`${tarefa}: pico programa ${pico.programaMb} MB, total ${pico.totalMb} MB, cache ${pico.cacheMb} MB, coletas juntas ${juntas}`)
  }
}
