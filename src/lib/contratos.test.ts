import { describe, expect, it } from "vitest"
import type { DiaSap, SapContrato } from "./tipos"
import { alertaContrato, valorDoContrato } from "./contratos"
import { curvaDoContrato, previsaoEstouro } from "./sap-serie"

const c = (x: Partial<SapContrato> = {}): SapContrato => ({ contrato: "4699999001", fornecedorCodigo: "70001", os: [], itens: [], pedidos: 3, totalPedidos: 1991455.82, aFornecer: 31775.48, ...x })
const HOJE = "2026-10-28"

describe("contrato acabando", () => {
  it("valor: Val.fixado do SAP, depois o digitado, depois o limite da OS", () => {
    expect(valorDoContrato(c({ valorFixado: 2000000, limite: 1 }), 5)).toBe(2000000)
    expect(valorDoContrato(c({ limite: 1 }), 5)).toBe(5)
    expect(valorDoContrato(c({ limite: 1 }))).toBe(1)
  })
  it("saldo quase no fim e validade perto: vermelho com os dois motivos", () => {
    const a = alertaContrato(c({ valorFixado: 2000000, validadeFim: "15/11/2026" }), { hoje: HOJE })
    expect(a?.nivel).toBe("vermelho")
    expect(a?.motivos).toEqual(["Saldo de R$ 8.544,18 (0% do contrato)", "Validade vence em 15/11/2026 (18 dias)"])
  })
  it("folgado: sem alerta; vencido: vermelho; pedidos acima do valor: vermelho", () => {
    expect(alertaContrato(c({ valorFixado: 10500000, totalPedidos: 2751386.74, validadeFim: "10/10/2027" }), { hoje: HOJE })).toBeNull()
    expect(alertaContrato(c({ valorFixado: 10500000, totalPedidos: 1, validadeFim: "30/08/2026" }), { hoje: HOJE })?.motivos).toEqual(["Validade venceu em 30/08/2026"])
    expect(alertaContrato(c({ valorFixado: 100, totalPedidos: 150 }), { hoje: HOJE })).toEqual({ nivel: "vermelho", motivos: ["Pedidos passaram do valor do contrato em R$ 50,00"] })
  })
  it("ritmo quase zero (centavos em meses) não quebra nem inventa previsão", () => {
    const dia = (data: string, totalPedidos: number): DiaSap => ({ data, peps: [], rcs: [], contratos: [{ contrato: "4699999002", valor: 10500000, totalPedidos, aFornecer: 0 }] })
    const curva = curvaDoContrato([dia("2026-09-01", 2751386.73), dia("2026-10-28", 2751386.74)], "4699999002", 10500000)
    expect(previsaoEstouro(curva)).toMatchObject({ data: null, jaEstourou: false })
    expect(alertaContrato(c({ contrato: "4699999002", valorFixado: 10500000, totalPedidos: 2751386.74 }), { curva, hoje: HOJE })).toBeNull()
  })
  it("curva de medição e previsão: o ritmo dos pedidos zera o saldo antes do fim da validade", () => {
    const dia = (data: string, totalPedidos: number, aFornecer: number): DiaSap => ({ data, peps: [], rcs: [], contratos: [{ contrato: "4699999002", valor: 1000, totalPedidos, aFornecer }] })
    const serie = [dia("2026-09-01", 400, 300), dia("2026-10-01", 600, 300), dia("2026-10-28", 780, 280)]
    const curva = curvaDoContrato(serie, "4699999002", 1000)
    expect(curva.at(-1)).toEqual({ data: "2026-10-28", budget: 1000, real: 500, compromisso: 280, saldo: 220 })
    const a = alertaContrato(c({ contrato: "4699999002", valorFixado: 1000, totalPedidos: 780, validadeFim: "10/10/2027" }), { curva, hoje: HOJE })
    expect(a?.motivos.at(-1)).toMatch(/^No ritmo dos pedidos, o saldo acaba por volta de .* \(antes do fim da validade\)$/)
  })
})
