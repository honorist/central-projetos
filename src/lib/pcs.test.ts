import { describe, expect, it } from "vitest"
import { umPorPc } from "./pcs"

describe("umPorPc", () => {
  it("fica com o registro mais recente de cada PC, em ordem de nome", () => {
    const r = umPorPc([
      { pc: "A", este: false, visto: "2026-12-01T00:00:00Z" },
      { pc: "B", este: false, visto: "2026-12-11T00:00:00Z" },
      { pc: "A", este: true, visto: "2026-12-13T00:00:00Z" },
      { pc: "B", este: false, visto: "2026-11-29T00:00:00Z" },
    ])
    expect(r.map(p => [p.pc, p.visto])).toEqual([["A", "2026-12-13T00:00:00Z"], ["B", "2026-12-11T00:00:00Z"]])
  })
})
