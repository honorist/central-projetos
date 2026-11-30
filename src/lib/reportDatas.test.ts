import { describe, expect, it } from "vitest"
import { datasDivergentes, mesDoReport } from "./reportDatas"

describe("report mensal sem efeito colateral (29/11/2026)", () => {
  it("datas do cronograma diferentes das do projeto: aponta as duas; iguais: null", () => {
    expect(datasDivergentes({ inicio: "2026-01-10" }, { inicio: "2026-02-01", fim: "2026-12-20" })).toEqual({
      inicio: { atual: "2026-01-10", cronograma: "2026-02-01" }, fim: { atual: undefined, cronograma: "2026-12-20" },
    })
    expect(datasDivergentes({ inicio: "2026-02-01", fim: "2026-12-20" }, { inicio: "2026-02-01", fim: "2026-12-20" })).toBeNull()
    expect(datasDivergentes({ inicio: "2026-02-01" }, {})).toBeNull()
  })
  it("mês lembrado: escolhido num mês anterior ao atual volta para o mês anterior ao de hoje", () => {
    expect(mesDoReport({ mes: "2026-10", em: "2026-11-05" }, "2026-12-02")).toBe("2026-11")
    expect(mesDoReport({ mes: "2026-09", em: "2026-11-05" }, "2026-11-20")).toBe("2026-09")
    expect(mesDoReport("2026-08", "2026-11-20")).toBe("2026-10")
    expect(mesDoReport(undefined, "2026-11-20")).toBe("2026-10")
  })
})
