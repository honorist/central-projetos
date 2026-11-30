import { describe, expect, it } from "vitest"
import { criarVigiaSessoes, estadoSessao } from "./sessoes.mjs"

describe("aviso de sessão do Zeev (29/11/2026: só avisa, nunca loga)", () => {
  it("vencida, ok e sem rede", () => {
    expect(estadoSessao({ sistema: "Zeev", resultado: "vencida" })).toEqual({ sistema: "Zeev", estado: "vencida", texto: "Sessão do Zeev caiu: entre de novo pela janela de login antes da próxima coleta" })
    expect(estadoSessao({ sistema: "Zeev", resultado: "ok" }).estado).toBe("ok")
    expect(estadoSessao({ sistema: "Zeev", erro: "fetch failed" })).toEqual({ sistema: "Zeev", estado: "nao-verificado", texto: "não deu para verificar a sessão do Zeev (sem rede?)" })
  })
  it("o vigia confere ao subir e guarda o estado; erro do verificador vira não verificado", async () => {
    const v = criarVigiaSessoes({ verificadores: { Zeev: async () => "vencida" }, intervaloMs: 3600000 })
    await v.conferir()
    expect(v.estado()).toEqual([expect.objectContaining({ sistema: "Zeev", estado: "vencida" })])
    const w = criarVigiaSessoes({ verificadores: { Zeev: async () => { throw new Error("rede") } } })
    await w.conferir()
    expect(w.estado()[0].estado).toBe("nao-verificado")
  })
})