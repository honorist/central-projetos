import { describe, expect, it } from "vitest"
import type { Projeto } from "./tipos"
import { comMarco, comMarcosDaMudanca } from "./marcos"

const base = { criadoEm: "2026-10-01T00:00:00Z", atualizadoEm: "2026-10-01T00:00:00Z" }
const p: Projeto = { id: "p_1", nome: "NR20", fase: "FEL 3", ...base }

describe("marcos do projeto", () => {
  it("mudança de fase, ata de passagem e cronograma ligado viram marcos; edição comum não", () => {
    expect(comMarcosDaMudanca(p, { nome: "NR-20" }, "2026-10-28")).toEqual({ nome: "NR-20" })
    expect(comMarcosDaMudanca(p, { fase: "FEL 3" }, "2026-10-28")).toEqual({ fase: "FEL 3" })
    expect(comMarcosDaMudanca(p, { fase: "Execução", passagemImplantacao: "2026-10-28" }, "2026-10-28").marcos).toEqual([
      { data: "2026-10-28", tipo: "fase", texto: "Fase: FEL 3 → Execução" },
      { data: "2026-10-28", tipo: "implantacao", texto: "Ata de passagem para a implantação gerada" },
    ])
    expect(comMarcosDaMudanca(p, { cronograma: "NR20.mpp" }, "2026-10-28").marcos).toEqual([{ data: "2026-10-28", tipo: "cronograma", texto: "Cronograma ligado: NR20.mpp" }])
    expect(comMarcosDaMudanca(p, { cronograma: undefined }, "2026-10-28").marcos).toBeUndefined()
  })
  it("não repete o mesmo marco no mesmo dia", () => {
    const m = { data: "2026-10-28", tipo: "report" as const, texto: "Report de out/2026 gerado" }
    expect(comMarco(comMarco(undefined, m), m)).toEqual([m])
  })
})
