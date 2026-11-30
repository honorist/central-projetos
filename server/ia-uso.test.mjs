import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { criarUsoIa, lerCabecalhos, LIMITES_GROQ, segundosDe } from "./ia-uso.mjs"

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "central-ia-uso-"))
const cab = h => ({ get: n => h[n.toLowerCase()] ?? null })

describe("limite do Groq (29/11/2026): o que o Groq informa e o que a Central soma", () => {
  it("lê os cabeçalhos de limite do Groq (pedidos/dia e tokens/minuto) e o tempo para renovar", () => {
    expect(lerCabecalhos(cab({ "x-ratelimit-limit-requests": "1000", "x-ratelimit-remaining-requests": "987", "x-ratelimit-reset-requests": "2m59.56s",
      "x-ratelimit-limit-tokens": "8000", "x-ratelimit-remaining-tokens": "7500", "x-ratelimit-reset-tokens": "7.66s" })))
      .toEqual({ limiteDia: 1000, restantesDia: 987, renovaDiaSeg: 180, limiteMin: 8000, restantesMin: 7500, renovaMinSeg: 8 })
    expect(lerCabecalhos(cab({}))).toBeNull()
    expect(segundosDe("1h2m3s")).toBe(3723)
    expect(segundosDe("450ms")).toBe(1)
  })
  it("cada PC grava o seu; o resumo soma os dois PCs no dia e usa o último aviso do Groq", async () => {
    const dir = tmp()
    const pc1 = criarUsoIa({ dir, pc: "PC1", agora: () => new Date("2026-11-29T10:00:00-03:00") })
    const pc2 = criarUsoIa({ dir, pc: "PC2", agora: () => new Date("2026-11-29T11:00:00-03:00") })
    await pc1.registrar({ tokens: 1200, groq: { limiteDia: 1000, restantesDia: 990, renovaDiaSeg: 100, limiteMin: 8000, restantesMin: 6800, renovaMinSeg: 5 } })
    await pc2.registrar({ tokens: 800, groq: { limiteDia: 1000, restantesDia: 980, renovaDiaSeg: 50, limiteMin: 8000, restantesMin: 7200, renovaMinSeg: 3 } })
    await pc1.registrar({ tokens: 500, groq: null })
    const r = await pc1.resumo()
    expect(r.hoje).toEqual({ pedidos: 3, tokens: 2500 })
    expect(r.limites).toEqual(LIMITES_GROQ)
    expect(r.groq.restantesDia).toBe(980) // o aviso mais recente (PC2, 11h)
    expect(r.groq.em).toBe(new Date("2026-11-29T11:00:00-03:00").toISOString())
  })
  it("dia novo zera a conta; o aviso do Groq de ontem não vale mais", async () => {
    const dir = tmp()
    let hora = new Date("2026-11-29T23:00:00-03:00")
    const u = criarUsoIa({ dir, pc: "PC1", agora: () => hora })
    await u.registrar({ tokens: 100, groq: { limiteDia: 1000, restantesDia: 10, renovaDiaSeg: 1, limiteMin: 8000, restantesMin: 1, renovaMinSeg: 1 } })
    hora = new Date("2026-11-30T08:00:00-03:00")
    const r = await u.resumo()
    expect(r.hoje).toEqual({ pedidos: 0, tokens: 0 })
    expect(r.groq).toBeNull()
  })
  it("limite estourado (429): a mensagem diz quando volta", async () => {
    const u = criarUsoIa({ dir: tmp(), pc: "PC1", agora: () => new Date("2026-11-29T10:00:00-03:00") })
    expect(u.mensagemLimite(cab({ "retry-after": "125" }), "Rate limit reached for tokens per day")).toBe("Limite grátis do Groq atingido (tokens por dia). Volta por volta das 10:02.")
  })
})
