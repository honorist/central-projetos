import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { cabecalhosColeta, desfechoColeta, pedirColeta, coletorAtual, confirmarTrava, decidirRodada, pegarRodada } from "./coleta-agendada.mjs"
import { segredosLocais } from "../server/acesso.mjs"

describe("trava por fonte (29/11/2026: o PC sem SAP GUI coleta só as fontes web)", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "central-coletor-fonte-"))
  const travas = { web: path.join(tmp, "_pcs", "coletor.json"), sap: path.join(tmp, "_pcs", "coletor-sap.json") }
  const t0 = Date.parse("2026-11-30T11:00:00Z")
  it("PC sem SAP GUI com a trava web livre pede só as web; não pega a trava do SAP", () => {
    expect(decidirRodada({ pc: "CASA_PC", temSap: false, agora: t0, travas })).toBe("web")
    expect(coletorAtual(travas.sap, t0 + 1000)).toBeNull()
  })
  it("PC com SAP GUI e a trava web com o outro pede só o SAP", () => {
    expect(decidirRodada({ pc: "NOTE0001", temSap: true, agora: t0 + 60000, travas })).toBe("sap")
    expect(coletorAtual(travas.sap, t0 + 61000)).toMatchObject({ pc: "NOTE0001" })
  })
  it("PC com SAP GUI e as duas travas livres pede tudo", () => {
    const t1 = t0 + 5 * 3600000
    expect(decidirRodada({ pc: "NOTE0001", temSap: true, agora: t1, travas })).toBe("tudo")
  })
  it("as duas travas com o outro PC: nada", () => {
    const t2 = t0 + 5 * 3600000 + 60000
    expect(decidirRodada({ pc: "CASA_PC", temSap: false, agora: t2, travas })).toBeNull()
  })
  it("o PC sem SAP GUI confirma a trava web depois de esperar: se o outro gravou por cima, desiste (revisão 29/11)", async () => {
    const tr = path.join(tmp, "_pcs", "coletor-confirma.json")
    pegarRodada(tr, "CASA_PC", Date.now())
    expect(await confirmarTrava({ arquivo: tr, pc: "CASA_PC", esperaMs: 10 })).toBe(true)
    // o NOTE0001 gravou por cima durante a espera (chegou pelo OneDrive)
    expect(await confirmarTrava({ arquivo: tr, pc: "CASA_PC", esperaMs: 10, durante: () => fs.writeFileSync(tr, JSON.stringify({ pc: "NOTE0001", inicio: new Date().toISOString(), ate: new Date(Date.now() + 3600000).toISOString() })) })).toBe(false)
  })
  it("trava do Outlook automático vale 15 min e o mesmo PC renova", () => {
    const tr = path.join(tmp, "_pcs", "coletor-outlook.json")
    const v = 15 * 60000
    expect(pegarRodada(tr, "NOTE0001", t0, v)).toBeNull()
    expect(pegarRodada(tr, "CASA_PC", t0 + 5 * 60000, v)).toMatchObject({ pc: "NOTE0001" })
    expect(pegarRodada(tr, "NOTE0001", t0 + 10 * 60000, v)).toBeNull()
    expect(pegarRodada(tr, "CASA_PC", t0 + 26 * 60000, v)).toBeNull()
  })
})

describe("um PC coletor por vez", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "central-coletor-"))
  const trava = path.join(tmp, "_pcs", "coletor.json")
  it("o primeiro PC pega a rodada; o segundo vê a trava e fica de fora; a trava vence em 2 h", () => {
    const t0 = Date.parse("2026-10-23T08:00:00Z")
    expect(pegarRodada(trava, "PC-FORTE", t0)).toBeNull()
    expect(coletorAtual(trava, t0 + 60000)).toMatchObject({ pc: "PC-FORTE" })
    expect(pegarRodada(trava, "PC-FRACO", t0 + 60000)).toMatchObject({ pc: "PC-FORTE" })
    // o mesmo PC pode pegar de novo (coleta manual no meio)
    expect(pegarRodada(trava, "PC-FORTE", t0 + 120000)).toBeNull()
    // venceu: o outro pega
    expect(pegarRodada(trava, "PC-FRACO", t0 + 3 * 3600000)).toBeNull()
    expect(coletorAtual(trava, t0 + 3 * 3600000 + 1000)).toMatchObject({ pc: "PC-FRACO" })
  })
  it("trava inexistente ou quebrada não bloqueia ninguém", () => {
    expect(coletorAtual(path.join(tmp, "nao-existe.json"))).toBeNull()
    fs.writeFileSync(trava, "{ quebrado")
    expect(pegarRodada(trava, "PC-X")).toBeNull()
  })
})

describe("cabecalhosColeta (login ligado: a coleta agendada leva o token interno)", () => {
  it("traz JSON, X-Central e X-Central-Interno igual ao token do arquivo local", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "central-local-"))
    const { tokenInterno } = segredosLocais(dir)
    expect(cabecalhosColeta(dir)).toEqual({ "Content-Type": "application/json", "X-Central": "1", "X-Central-Interno": tokenInterno })
  })
  it("sem argumento usa CENTRAL_LOCAL", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "central-local-"))
    const antes = process.env.CENTRAL_LOCAL
    process.env.CENTRAL_LOCAL = dir
    try {
      expect(cabecalhosColeta()["X-Central-Interno"]).toBe(segredosLocais(dir).tokenInterno)
    } finally {
      if (antes === undefined) delete process.env.CENTRAL_LOCAL; else process.env.CENTRAL_LOCAL = antes
    }
  })
})

describe("desfechoColeta (o que fazer com a resposta do pedido)", () => {
  it("Central recusou (HTTP 401/403/500): avisa para reiniciar, sai com 1 e não roda o orquestrador", () => {
    for (const status of [400, 401, 403, 500]) {
      expect(desfechoColeta({ estado: "pedido", status }, "tudo")).toEqual({
        mensagem: `A Central recusou a coleta (HTTP ${status}): reinicie a Central para ela ler o token interno de novo`,
        codigo: 1,
        orquestrar: false,
      })
    }
  })
  it("Central aceitou: só avisa", () => {
    expect(desfechoColeta({ estado: "pedido", status: 202 }, "web")).toEqual({ mensagem: "Central no ar: web pedido ao servidor (HTTP 202)", codigo: 0, orquestrar: false })
  })
  it("sem segredo: sai com 1; fora do ar: orquestrador direto, menos no status", () => {
    expect(desfechoColeta({ estado: "sem-segredo" }, "tudo")).toMatchObject({ codigo: 1, orquestrar: false })
    expect(desfechoColeta({ estado: "fora" }, "tudo")).toMatchObject({ codigo: 0, orquestrar: true })
    expect(desfechoColeta({ estado: "fora" }, "status")).toMatchObject({ codigo: 1, orquestrar: false })
  })
})

describe("pedirColeta (só falha do fetch conta como Central fora do ar)", () => {
  it("segredo ilegível: não pede, não chama o fetch e não cai no orquestrador", async () => {
    let chamou = false
    const r = await pedirColeta({ tarefa: "tudo", porta: 1, cabecalhos: () => { throw new Error("sem disco") }, fetchFn: async () => { chamou = true } })
    expect(r).toEqual({ estado: "sem-segredo" })
    expect(chamou).toBe(false)
  })
  it("fetch falhou: fora do ar", async () => {
    const r = await pedirColeta({ tarefa: "tudo", porta: 1, cabecalhos: () => ({}), fetchFn: async () => { throw new Error("ECONNREFUSED") } })
    expect(r).toEqual({ estado: "fora" })
  })
  it("fetch respondeu: pedido com o status", async () => {
    let init
    const r = await pedirColeta({ tarefa: "web", porta: 4310, cabecalhos: () => ({ a: "b" }), fetchFn: async (u, i) => { init = i; return { status: 200 } } })
    expect(r).toEqual({ estado: "pedido", status: 200 })
    expect(init.method).toBe("POST")
    expect(init.headers).toEqual({ a: "b" })
  })
})
