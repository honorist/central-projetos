import { describe, expect, it } from "vitest"
import { mesesComReportFel, reportFelDoMes, type RegistroGestaoFel } from "./reportsGestaoFel"

const reg = (reports: Record<string, unknown>): RegistroGestaoFel => ({ titulo: "Estudo de teste", atualizadoEm: "2026-11-11T11:06:10.979Z", conteudo: { snapshot: { gestao: { reports } } } } as RegistroGestaoFel)

describe("report da Gestão FEL na tela de Reports (item 48 do plano de 11/11/2026)", () => {
  const r = reg({
    "2026-10": { entregas: [""] },
    "2026-11": {
      destaque: " Destaque ", entregas: ["Entrega A", "    subitem", "", "Entrega B  ", ""], proximos: ["Passo 1"],
      riscos: "Risco 1\n\nRisco 2\n", apoio: ["Apoio 1"], fotos: ["a.png", "b.png"], status: {},
    },
    "2026-09": { riscos: "só um risco" },
  })

  it("devolve o que foi escrito no mês: linhas como digitadas (recuo mantido), sem as linhas em branco", () => {
    expect(reportFelDoMes(r, "2026-11")).toEqual({
      mes: "2026-11", destaque: "Destaque", entregas: ["Entrega A", "    subitem", "Entrega B"], proximos: ["Passo 1"],
      riscos: ["Risco 1", "Risco 2"], apoio: ["Apoio 1"], imagens: 2,
    })
  })

  it("mês sem nada escrito (ou só com linha em branco) não tem report", () => {
    expect(reportFelDoMes(r, "2026-10")).toBeNull()
    expect(reportFelDoMes(r, "2026-12")).toBeNull()
  })

  it("lista os meses com report, do mais novo para o mais antigo", () => {
    expect(mesesComReportFel(r)).toEqual(["2026-11", "2026-09"])
  })

  it("registro sem reports, vazio ou ausente não quebra", () => {
    expect(mesesComReportFel(null)).toEqual([])
    expect(mesesComReportFel({} as RegistroGestaoFel)).toEqual([])
    expect(reportFelDoMes(undefined, "2026-11")).toBeNull()
  })
})
