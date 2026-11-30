import { describe, expect, it } from "vitest"
import { linhasPessoas, proximosVencimentos, resumoContrato, resumoTerceiros } from "./terceiros"
import type { RainbowContrato, SnapshotRainbow } from "./tipos"

const pend = (nivel: "vencido" | "falta" | "avencer", documento: string, extra: object = {}) =>
  ({ tipo: "Prestador" as const, documento, situacao: nivel, nivel, ...extra })

const contratadaPrincipal: RainbowContrato = {
  contrato: "4699999002", codigoRainbow: "004699999002", encontrado: true,
  empresas: [
    { nome: "504 CONTRATADA EXEMPLO ENGENHARIA", cnpj: "1", papel: "principal", prestadores: [{ nome: "ANA", funcao: "Projetista", pendente: true }, { nome: "BIA", pendente: false }],
      pendencias: [pend("avencer", "ASO", { prestador: "ANA", dias: 10, validade: "15/11/2026" }), { tipo: "Empresa", documento: "Seguro", situacao: "Falta", nivel: "falta" }] },
    { nome: "504 ZEBRA MOBILIDADE", cnpj: "2", papel: "subcontratada", viaPedido: ["3699999005"], noPedido: 1, prestadores: [{ nome: "LAURO CAMPOS ESTEVES", pendente: false }], pendencias: [] },
  ],
}
const sigma: RainbowContrato = {
  contrato: "4699999004", codigoRainbow: "004699999004", encontrado: true,
  empresas: [
    { nome: "504 SIGMA", cnpj: "3", papel: "principal", prestadores: [{ nome: "CARLOS", pendente: true }],
      pendencias: [pend("vencido", "NR-35", { prestador: "CARLOS", dias: -3 }), pend("falta", "ASO", { prestador: "DESLIGADO" })] },
    { nome: "504 GRUPO ALFA SUL", cnpj: "4", papel: "subcontratada", viaPedido: ["3699999011"], noPedido: 8, listaParcial: true, ativosDaEmpresa: 105, prestadores: [],
      pendencias: [{ tipo: "Empresa", documento: "PGR", situacao: "A vencer", nivel: "avencer", dias: 2 }] },
  ],
}
const fora: RainbowContrato = { contrato: "4699999005", codigoRainbow: "004699999005", encontrado: false, empresas: [] }
const snap = { data: "2026-11-05", coletadoEm: "", ok: true, erro: null, dias: 60, contratos: [contratadaPrincipal, sigma, fora] } as unknown as SnapshotRainbow

describe("Terceiros: os números do painel", () => {
  it("pessoas (a lista parcial conta o número do pedido), empresas, contratos e documentos", () => {
    expect(resumoTerceiros(snap)).toEqual({ pessoas: 12, empresas: 4, contratos: 3, naoEncontrados: 1, vencido: 1, falta: 2, avencer: 2 })
  })
  it("sem coleta: tudo zero", () => {
    expect(resumoTerceiros(null)).toEqual({ pessoas: 0, empresas: 0, contratos: 0, naoEncontrados: 0, vencido: 0, falta: 0, avencer: 0 })
  })
  it("resumo de um contrato (a linha que fica no Financeiro)", () => {
    expect(resumoContrato(sigma)).toEqual({ pessoas: 9, empresas: 2, vencido: 1, falta: 1, avencer: 1, parcial: true })
    expect(resumoContrato(contratadaPrincipal)).toMatchObject({ pessoas: 3, falta: 1, avencer: 1, parcial: false })
  })
})

describe("Terceiros: a lista de pessoas de todos os contratos", () => {
  it("cada pessoa com contrato e empresa; docs da empresa numa linha; pendência de quem saiu da lista também aparece", () => {
    const l = linhasPessoas(snap)
    expect(l.map(x => `${x.contrato}|${x.empresa.nome}|${x.nome}`)).toEqual([
      "4699999002|504 CONTRATADA EXEMPLO ENGENHARIA|Documentos da empresa",
      "4699999002|504 CONTRATADA EXEMPLO ENGENHARIA|ANA",
      "4699999002|504 CONTRATADA EXEMPLO ENGENHARIA|BIA",
      "4699999002|504 ZEBRA MOBILIDADE|LAURO CAMPOS ESTEVES",
      "4699999004|504 SIGMA|CARLOS",
      "4699999004|504 SIGMA|DESLIGADO",
      "4699999004|504 GRUPO ALFA SUL|Documentos da empresa",
    ])
    expect(l.find(x => x.nome === "ANA")?.pendencias.map(p => p.documento)).toEqual(["ASO"])
    expect(l[0].daEmpresa).toBe(true)
  })
})

describe("Terceiros: o que vence primeiro", () => {
  it("vencidos primeiro, depois os a vencer pelo prazo; o que só falta (sem data) não entra", () => {
    expect(proximosVencimentos(snap, 10).map(x => `${x.pendencia.documento}|${x.quem}|${x.contrato}`)).toEqual([
      "NR-35|CARLOS|4699999004",
      "PGR|504 GRUPO ALFA SUL|4699999004",
      "ASO|ANA|4699999002",
    ])
  })
  it("limita a quantidade", () => {
    expect(proximosVencimentos(snap, 1)).toHaveLength(1)
  })
})

describe("Terceiros: 'a vencer' com a validade já passada (o Rainbow marca assim) não entra no que vence primeiro", () => {
  it("só vencidos e os que ainda vão vencer (data de hoje em diante)", () => {
    const velho: RainbowContrato = { contrato: "9", codigoRainbow: "9", encontrado: true, empresas: [{ nome: "X", cnpj: "9", papel: "principal", prestadores: [],
      pendencias: [{ tipo: "Empresa", documento: "Antigo", situacao: "A vencer", nivel: "avencer", dias: -455 }, { tipo: "Empresa", documento: "Hoje", situacao: "A vencer", nivel: "avencer", dias: 0 }] }] }
    const s = { ...snap, contratos: [velho] } as SnapshotRainbow
    expect(proximosVencimentos(s, 10).map(v => v.pendencia.documento)).toEqual(["Hoje"])
  })
})
