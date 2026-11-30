import { describe, expect, it } from "vitest"
import { alertaSumidos, conferirSumidos, listarSumidos } from "./sumidos.mjs"

const aberta = r => !r.pedido && !r.eliminada

describe("itens que sumiram da coleta (29/11/2026: só saem confirmados no sistema)", () => {
  it("lista só os que estavam em aberto e não vieram agora", () => {
    const antes = [{ rc: "1" }, { rc: "2", pedido: "45" }, { rc: "3", eliminada: true }, { rc: "4" }]
    const agora = [{ rc: "4" }]
    expect(listarSumidos(antes, agora, r => r.rc, aberta).map(r => r.rc)).toEqual(["1"])
  })
  it("sem coleta anterior: nada sumiu", () => {
    expect(listarSumidos(null, [{ rc: "1" }], r => r.rc, aberta)).toEqual([])
  })
  it("relida volta atualizada; inexistente sai; erro fica como estava", async () => {
    const sumidos = [{ rc: "1" }, { rc: "2" }, { rc: "3" }]
    const r = await conferirSumidos(sumidos, async it => (it.rc === "1" ? { estado: "atual", item: { rc: "1", pedido: "45" } } : it.rc === "2" ? { estado: "inexistente" } : { estado: "erro", erro: "tela" }))
    expect(r.atualizados).toEqual([{ rc: "1", pedido: "45" }])
    expect(r.removidos).toEqual([{ rc: "2" }])
    expect(r.mantidos).toEqual([{ rc: "3" }])
  })
  it("exceção vira erro; queda de sessão para de conferir e o resto fica como estava", async () => {
    const sumidos = [{ rc: "1" }, { rc: "2" }, { rc: "3" }, { rc: "4" }]
    let n = 0
    const r = await conferirSumidos(sumidos, async it => {
      n++
      if (n === 2) throw new Error("sessão do SAP desconectada")
      return { estado: "atual", item: it }
    })
    expect(r.atualizados.map(i => i.rc)).toEqual(["1"])
    expect(r.mantidos.map(i => i.rc)).toEqual(["2", "3", "4"])
    expect(n).toBe(2)
  })
  it("exceção comum não para a conferência dos outros", async () => {
    const r = await conferirSumidos([{ rc: "1" }, { rc: "2" }], async it => { if (it.rc === "1") throw new Error("tela lenta"); return { estado: "inexistente" } })
    expect(r.mantidos.map(i => i.rc)).toEqual(["1"])
    expect(r.removidos.map(i => i.rc)).toEqual(["2"])
  })
  it("prazo vencido: o que falta conferir fica como estava (revisão 29/11)", async () => {
    let agora = 0
    const r = await conferirSumidos([{ rc: "1" }, { rc: "2" }, { rc: "3" }], async it => { agora += 60000; return { estado: "atual", item: it } }, { prazoMs: 90000, relogio: () => agora })
    expect(r.atualizados.map(i => i.rc)).toEqual(["1", "2"])
    expect(r.mantidos.map(i => i.rc)).toEqual(["3"])
  })
  it("muitos 'inexistente' seguidos (tela errada em cascata): a sequência não vale e tudo fica como estava", async () => {
    const r = await conferirSumidos([1, 2, 3, 4, 5, 6, 7].map(n => ({ rc: String(n) })), async () => ({ estado: "inexistente" }), { maxInexistentesSeguidos: 5 })
    expect(r.removidos).toEqual([])
    expect(r.mantidos.map(i => i.rc)).toEqual(["1", "2", "3", "4", "5", "6", "7"])
  })
  it("'inexistente' intercalado com relidos não dispara a trava", async () => {
    const r = await conferirSumidos([1, 2, 3, 4].map(n => ({ rc: String(n) })), async it => (Number(it.rc) % 2 ? { estado: "inexistente" } : { estado: "atual", item: it }), { maxInexistentesSeguidos: 2 })
    expect(r.removidos.map(i => i.rc)).toEqual(["1", "3"])
  })
  it("alerta só quando algum ficou sem conferir", () => {
    expect(alertaSumidos("SAP", { atualizados: [], removidos: [], mantidos: [] })).toBe("")
    expect(alertaSumidos("SAP", { atualizados: [], removidos: [], mantidos: [{}, {}] })).toBe("SAP: leitura incompleta, 2 item(ns) não conferido(s) e mantido(s) como estavam")
  })
})
