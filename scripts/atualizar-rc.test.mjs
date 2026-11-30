import { describe, expect, it } from "vitest"
import { aplicar } from "./atualizar-rc.mjs"

const base = () => ({
  data: "2026-10-21",
  rcs: [
    { rc: "100000001", pep: "504-E.00.0.00001", descricao: "Serviço", valor: 1000, valorUsd: 200, pendentes: ["GE", "GC"], aguardando: "GE com Fulano" },
    { rc: "100000002", pep: "504-E.00.0.00001", valor: 5, pendentes: [] },
  ],
})

describe("atualizar uma RC", () => {
  it("atualiza a liberação e mantém o resto da linha", () => {
    const { snap, alteradas } = aplicar(base(), { rc: "100000001", itens: [{ item: "", liberadas: ["GE"], pendentes: ["GC"], aguardando: "GC com Beltrano" }] })
    expect(alteradas).toBe(1)
    const r = snap.rcs[0]
    expect(r).toMatchObject({ liberadas: ["GE"], pendentes: ["GC"], aguardando: "GC com Beltrano", valorUsd: 200, pep: "504-E.00.0.00001" })
    expect(r.liberadaDesdeOntem).toBe(false)
    expect(snap.rcs[1].pendentes).toEqual([])
  })

  it("marca liberada quando não sobra pendência", () => {
    const { snap } = aplicar(base(), { rc: "100000001", itens: [{ liberadas: ["GE", "GC"], pendentes: [] }] })
    expect(snap.rcs[0].liberadaDesdeOntem).toBe(true)
  })

  it("eliminada não conta como liberada", () => {
    const { snap } = aplicar(base(), { rc: "100000001", itens: [{ pendentes: [], eliminada: true }] })
    expect(snap.rcs[0]).toMatchObject({ eliminada: true, liberadaDesdeOntem: false })
  })

  it("erro de leitura só anota, não altera a liberação", () => {
    const { snap, alteradas } = aplicar(base(), { rc: "100000001", erro: "SAP fechado" })
    expect(alteradas).toBe(0)
    expect(snap.rcs[0]).toMatchObject({ pendentes: ["GE", "GC"], aguardando: "não verificado: SAP fechado" })
  })
})
