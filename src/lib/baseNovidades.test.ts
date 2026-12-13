// Sino de novidades: a busca da base é cancelada quando a pessoa sai (signal do queryFn chega ao fetch).
import { afterEach, describe, expect, it, vi } from "vitest"
import { lerBaseNovidades } from "./baseNovidades"
import type { Snapshots } from "./tipos"

afterEach(() => { vi.unstubAllGlobals() })

const snaps = { sap: { data: "2026-01-02" }, zeev: { data: "2026-01-02" } } as unknown as Snapshots

describe("base das novidades", () => {
  it("o cancelamento da tela chega ao fetch e para a busca no meio", async () => {
    const ctrl = new AbortController()
    const sinais: AbortSignal[] = []
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      sinais.push(init!.signal!)
      // a pessoa sai enquanto a primeira busca está no ar
      ctrl.abort()
      return new Response(JSON.stringify(["2026-01-01"]), { status: 200 })
    }))
    await expect(lerBaseNovidades(snaps, {}, ctrl.signal, 0)).rejects.toThrow()
    expect(sinais).toHaveLength(1)
    expect(sinais[0].aborted).toBe(true)
  })

  it("sem cancelar, traz a coleta anterior de cada sistema", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(JSON.stringify(
      url.endsWith("/historico") ? ["2026-01-01", "2026-01-02"] : { data: "2026-01-01" },
    ), { status: 200 })))
    const base = await lerBaseNovidades(snaps, { zeev: "2026-01-02" }, new AbortController().signal, 0)
    expect(base.sap).toEqual({ data: "2026-01-01" })
    expect(base.zeev).toBe(snaps.zeev)
  })
})
