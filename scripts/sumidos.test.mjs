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
    expect(r.mantidos.map(i => i.rc)).toEqual(["3"])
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

import { prazoDosMantidos, resumoSumidos } from "./sumidos.mjs"

describe("lote mantido não fica para sempre (08/12/2026)", () => {
  const cascata = async () => ({ estado: "inexistente" })
  const lote = [1, 2, 3, 4, 5, 6].map(n => ({ rc: String(n), etapa: "velha" }))
  it("o mantido ganha a data desde quando está mantido; na rodada seguinte é conferido de novo e a data fica", async () => {
    const r1 = await conferirSumidos(lote, cascata, { hoje: "2026-12-01" })
    expect(r1.mantidos.map(i => i.mantidoDesde)).toEqual(lote.map(() => "2026-12-01"))
    let vistos = 0
    const r2 = await conferirSumidos(r1.mantidos, async it => { vistos++; return cascata(it) }, { hoje: "2026-12-04" })
    expect(vistos).toBe(5)
    expect(r2.mantidos.map(i => i.mantidoDesde)).toEqual(lote.map(() => "2026-12-01"))
    expect(r2.vencidos).toEqual([])
  })
  it("mantido há 7 dias ou mais sai da lista, com alerta", async () => {
    const velhos = lote.map(i => ({ ...i, mantidoDesde: "2026-12-01" }))
    const r = await conferirSumidos(velhos, cascata, { hoje: "2026-12-08" })
    expect(r.mantidos).toEqual([])
    expect(r.vencidos.map(i => i.rc)).toEqual(["1", "2", "3", "4", "5", "6"])
    expect(alertaSumidos("RCs", r)).toBe("RCs: 6 item(ns) sem confirmação há 7 dias ou mais saíram da lista")
    expect(resumoSumidos("RCs", r)).toMatch(/6 fora por prazo/)
  })
  it("conferido de novo e achado: volta sem a marca de mantido", async () => {
    const r = await conferirSumidos([{ rc: "1", mantidoDesde: "2026-12-01" }], async it => ({ estado: "atual", item: { ...it, etapa: "nova" } }), { hoje: "2026-12-03" })
    expect(r.atualizados).toEqual([{ rc: "1", etapa: "nova" }])
  })
  it("prazoDosMantidos: marca hoje quem não tinha data e separa os vencidos", () => {
    const p = prazoDosMantidos([{ id: "a" }, { id: "b", mantidoDesde: "2026-12-02" }, { id: "c", mantidoDesde: "2026-12-01" }], "2026-12-08")
    expect(p.ficam).toEqual([{ id: "a", mantidoDesde: "2026-12-08" }, { id: "b", mantidoDesde: "2026-12-02" }])
    expect(p.vencidos.map(i => i.id)).toEqual(["c"])
  })
})

describe("item que terminou não trava a conferência (10/12/2026)", () => {
  const lote = n => Array.from({ length: n }, (_, i) => ({ rc: String(i + 1) }))
  it("62 excluídos seguidos (o sistema disse que o documento não existe): todos saem (11/12/2026)", async () => {
    const r = await conferirSumidos(lote(62), async () => ({ estado: "excluido" }), { hoje: "2026-12-11" })
    expect(r.removidos).toHaveLength(62)
    expect(r.mantidos).toEqual([])
    expect(alertaSumidos("GreenDocs documentos", r)).toBe("")
  })
  it("78 terminados seguidos: todos saem, nenhum mantido, sem alerta", async () => {
    const r = await conferirSumidos(lote(78), async () => ({ estado: "fechado" }), { hoje: "2026-12-10" })
    expect(r.removidos).toHaveLength(78)
    expect(r.mantidos).toEqual([])
    expect(alertaSumidos("GreenDocs documentos", r)).toBe("")
  })
  it("fechado no meio de inexistentes não zera nem soma a sequência", async () => {
    const estados = ["inexistente", "inexistente", "fechado", "inexistente", "inexistente", "inexistente"]
    let i = 0
    const r = await conferirSumidos(lote(7), async () => ({ estado: estados[i++] ?? "atual" }), { maxInexistentesSeguidos: 5 })
    expect(r.removidos.map(x => x.rc)).toEqual(["3"])
    expect(r.mantidos.map(x => x.rc)).toEqual(["1", "2", "4", "5", "6", "7"])
  })
  it("pararNaTrava=false: os da trava ficam mantidos e o resto é conferido", async () => {
    let i = 0
    const r = await conferirSumidos(lote(8), async it => (++i <= 5 ? { estado: "inexistente" } : { estado: "atual", item: it }), { maxInexistentesSeguidos: 5, pararNaTrava: false })
    expect(r.mantidos.map(x => x.rc)).toEqual(["1", "2", "3", "4", "5"])
    expect(r.atualizados.map(x => x.rc)).toEqual(["6", "7", "8"])
  })
  it("lote já marcado como mantido que agora responde fechado sai na hora, sem esperar o prazo", async () => {
    const velhos = lote(6).map(x => ({ ...x, mantidoDesde: "2026-12-08" }))
    const r = await conferirSumidos(velhos, async () => ({ estado: "fechado" }), { hoje: "2026-12-10" })
    expect(r.removidos).toHaveLength(6)
    expect(r.mantidos).toEqual([])
    expect(r.vencidos).toEqual([])
  })
})
