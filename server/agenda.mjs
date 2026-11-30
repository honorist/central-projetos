// Coleta agendada dentro do servidor (30/11/2026): no PC quem dispara as rodadas é o Agendador do Windows
// (scripts/instalar-tarefas.ps1, 8h e 13h); na nuvem não há agendador, então o próprio servidor confere a hora.
// Só liga com a variável CENTRAL_AGENDA (ex.: "08:00,13:00"); o fuso vem de TZ.
// Decisão do usuário (30/11/2026): na nuvem o servidor dorme quando ninguém usa (Railway App Sleeping) e NÃO é
// acordado só para coletar; quando acorda, roda uma vez se perdeu algum horário desde a última rodada.

import fs from "node:fs"
import path from "node:path"

/** "08:00,13:00" → ["08:00", "13:00"] (ignora o que não for HH:MM). */
export function lerHorarios(texto) {
  return String(texto ?? "").split(",").map(s => s.trim()).filter(s => /^([01]\d|2[0-3]):[0-5]\d$/.test(s))
}

/** O horário agendado mais recente que já passou (hoje ou ontem), como Date; null sem horários. */
export function ultimoHorario(agora, horarios) {
  let melhor = null
  for (const dias of [0, 1]) {
    for (const h of horarios) {
      const [hh, mm] = h.split(":").map(Number)
      const d = new Date(agora.getFullYear(), agora.getMonth(), agora.getDate() - dias, hh, mm)
      if (d <= agora && (!melhor || d > melhor)) melhor = d
    }
  }
  return melhor
}

/** Precisa rodar? Sim quando o último horário que passou é depois da última rodada (ou nunca rodou). */
export function precisaRodar(agora, horarios, ultimaRodada) {
  const h = ultimoHorario(agora, horarios)
  return !!h && (!ultimaRodada || ultimaRodada < h)
}

/**
 * Confere ao subir e de minuto em minuto; `rodar()` dispara a rodada. A hora da última rodada fica em `arquivo`
 * (no disco persistente), para valer depois que o servidor dorme e acorda. Devolve a função que desliga.
 */
export function iniciarAgenda({ horarios, rodar, arquivo, agora = () => new Date(), intervaloMs = 60000 }) {
  if (!horarios.length) return () => {}
  const ler = () => { try { const d = new Date(JSON.parse(fs.readFileSync(arquivo, "utf8")).ultimaRodada); return isNaN(d) ? null : d } catch { return null } }
  const gravar = d => { try { fs.mkdirSync(path.dirname(arquivo), { recursive: true }); fs.writeFileSync(arquivo, JSON.stringify({ ultimaRodada: d.toISOString() })) } catch { /* sem disco: roda de novo na próxima subida */ } }
  const conferir = () => {
    const t = agora()
    if (!precisaRodar(t, horarios, ler())) return
    gravar(t)
    rodar(t)
  }
  conferir()
  const timer = setInterval(conferir, intervaloMs)
  timer.unref?.()
  return () => clearInterval(timer)
}
