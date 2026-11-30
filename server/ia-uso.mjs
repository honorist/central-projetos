// Uso do limite grátis do Groq (29/11/2026), pedido do usuário: "vc consegue monitorar o limite?".
// O Groq informa em cada resposta os pedidos que restam no dia e os tokens que restam no minuto (cabeçalhos
// x-ratelimit-*). Tokens por dia ele não informa: a Central soma o que gasta. A chave é a mesma nos dois PCs, então
// o limite também é: cada PC grava o seu arquivo em dados/integracoes/ia-uso/<PC>.json e o resumo soma os dois.

import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"

/** Limites do plano grátis do openai/gpt-oss-120b, da tela do Groq que o usuário colou em 29/11/2026. */
export const LIMITES_GROQ = { pedidosMin: 30, pedidosDia: 1000, tokensMin: 8000, tokensDia: 200000 }

/** "2m59.56s", "7.66s", "450ms", "1h2m3s" -> segundos (arredonda para cima). */
export function segundosDe(texto) {
  if (!texto) return null
  let s = 0
  for (const [, n, u] of String(texto).matchAll(/([\d.]+)(ms|h|m|s)/g)) s += Number(n) * { ms: 0.001, h: 3600, m: 60, s: 1 }[u]
  return Math.ceil(s)
}

/** Os cabeçalhos de limite do Groq (null se não vieram). */
export function lerCabecalhos(h) {
  const n = k => (h.get(k) === null ? null : Number(h.get(k)))
  if (n("x-ratelimit-remaining-requests") === null && n("x-ratelimit-remaining-tokens") === null) return null
  return {
    limiteDia: n("x-ratelimit-limit-requests"), restantesDia: n("x-ratelimit-remaining-requests"), renovaDiaSeg: segundosDe(h.get("x-ratelimit-reset-requests")),
    limiteMin: n("x-ratelimit-limit-tokens"), restantesMin: n("x-ratelimit-remaining-tokens"), renovaMinSeg: segundosDe(h.get("x-ratelimit-reset-tokens")),
  }
}

const diaLocal = d => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
const hm = d => d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })

export function criarUsoIa({ dir, pc = os.hostname(), agora = () => new Date() }) {
  const arq = path.join(dir, `${pc}.json`)
  const ler = async a => { try { return JSON.parse(await fs.readFile(a, "utf8")) } catch { return null } }
  let fila = Promise.resolve() // dois pedidos ao mesmo tempo no mesmo PC não perdem conta

  return {
    /** Depois de cada resposta do Groq: soma o pedido e os tokens do dia e guarda o último aviso de limite. */
    registrar({ tokens = 0, groq = null }) {
      fila = fila.then(async () => {
        const d = agora(), hoje = diaLocal(d)
        const a = await ler(arq)
        const atual = a?.dia === hoje ? a : { dia: hoje, pedidos: 0, tokens: 0, groq: null }
        atual.pedidos += 1
        atual.tokens += tokens || 0
        if (groq) atual.groq = { ...groq, em: d.toISOString() }
        await fs.mkdir(dir, { recursive: true })
        const tmp = `${arq}.${process.pid}.tmp`
        await fs.writeFile(tmp, JSON.stringify(atual, null, 1), "utf8")
        await fs.rename(tmp, arq)
      }).catch(() => {}) // contar uso nunca derruba o texto
      return fila
    },
    /** O que a tela mostra: soma dos PCs hoje, limites do plano e o aviso mais recente do Groq. */
    async resumo() {
      const hoje = diaLocal(agora())
      const nomes = await fs.readdir(dir).catch(() => [])
      const dias = (await Promise.all(nomes.filter(n => n.endsWith(".json")).map(n => ler(path.join(dir, n))))).filter(x => x?.dia === hoje)
      const groq = dias.map(x => x.groq).filter(Boolean).sort((a, b) => b.em.localeCompare(a.em))[0] ?? null
      return {
        hoje: { pedidos: dias.reduce((s, x) => s + x.pedidos, 0), tokens: dias.reduce((s, x) => s + x.tokens, 0) },
        limites: LIMITES_GROQ,
        groq,
      }
    },
    /** Erro 429: em vez do texto em inglês, qual limite acabou e quando volta. */
    mensagemLimite(h, erro = "") {
      const seg = Number(h.get("retry-after")) || segundosDe(h.get("x-ratelimit-reset-tokens")) || segundosDe(h.get("x-ratelimit-reset-requests"))
      const qual = /tokens per day/i.test(erro) ? "tokens por dia" : /requests per day/i.test(erro) ? "pedidos por dia"
        : /tokens per minute/i.test(erro) ? "tokens por minuto" : /requests per minute/i.test(erro) ? "pedidos por minuto" : "uso"
      return `Limite grátis do Groq atingido (${qual}).${seg ? ` Volta por volta das ${hm(new Date(agora().getTime() + seg * 1000))}.` : ""}`
    },
  }
}
