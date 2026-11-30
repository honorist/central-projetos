import { describe, expect, it } from "vitest"
import type { Projeto, Snapshots } from "./tipos"
import { rcsDoHoje, zeevDoHoje } from "./hoje"

const proj = (id: string, pep: string, extra: Partial<Projeto> = {}) => ({ id, nome: id, pep, ...extra }) as Projeto

describe("RCs da tela Hoje", () => {
  const sap = { data: "2026-11-06", peps: [], rcs: [
    { rc: "1", pep: "504-E.99.9.00004.771", valor: 94200, pendentes: ["GE", "GC"], statusMe5a: "N", criadaEm: "2026-11-05" },
    { rc: "2", pep: "504-E.99.9.00002.703", valor: 250000, pendentes: [], liberadas: ["GE"], statusMe5a: "A", criadaEm: "2026-10-09" },
    { rc: "3", pep: "504-E.99.9.00002.703", valor: 500000, pendentes: [], statusMe5a: "N", criadaEm: "2026-10-20" },
    { rc: "4", pep: "504-E.99.9.00002.703", valor: 9, pendentes: [], pedido: "4500", statusMe5a: "B" },
    { rc: "5", pep: "504-E.99.9.00002.703", valor: 9, pendentes: ["GE"], eliminada: true },
    { rc: "6", pep: "504-X.99", valor: 9, pendentes: ["GE"] },
  ] } as unknown as Snapshots["sap"]
  const projetos = [proj("termopares", "504-E.99.9.00004"), proj("gas", "504-E.99.9.00002"), proj("velho", "504-X.99", { arquivado: true })]

  it("separa esperando liberação e liberadas sem pedido; tira com pedido, eliminada e de projeto arquivado", () => {
    const r = rcsDoHoje(projetos, sap, "2026-11-06")
    expect(r.esperando.map(x => x.rc)).toEqual(["1"])
    expect(r.semPedido.map(x => x.rc)).toEqual(["2", "3"]) // há mais tempo primeiro
    expect(r.semPedido[0]).toMatchObject({ dias: 28, emCotacao: true })
    expect(r.esperando[0].projeto.id).toBe("termopares")
    // sem câmbio do dia: não converte (29/11/2026); a soma fica por moeda
    expect(r.total).toMatchObject({ completa: false, porMoeda: { BRL: 844200 } })
    expect(rcsDoHoje(projetos, { ...sap, cambio: { usdBrl: 5, data: "2026-11-06", fonte: "PTAX" } } as never, "2026-11-06").total).toMatchObject({ completa: true, usd: 168840 })
  })
})

describe("Zeev da tela Hoje", () => {
  const zeev = {
    data: "2026-11-06",
    tarefas: [
      { id: "677504", processo: "Autorização De Serviços OS (Ordem de Serviço)", titulo: "T10 - Informar dados para abertura de requisição CAPEX", desde: "2026-04-22" },
      { id: "597341", processo: "Processo observações de práticas ambientais - OPA", titulo: "T05 - Ajustar OPA", desde: "2025-09-19" },
      { id: "674412", processo: "Processo observações de práticas ambientais - OPA", titulo: "T05 - Ajustar OPA", desde: "2026-04-01" },
    ],
    solicitacoes: [
      { id: "677504", processo: "AUTORIZAÇÃO DE SERVIÇOS OS (ORDEM DE SERVIÇO)", situacao: "Ongoing", aberta: true },
      { id: "764424", processo: "AUTORIZAÇÃO DE SERVIÇOS OS (ORDEM DE SERVIÇO)", situacao: "Ongoing", aberta: true, etapa: "T06 - Emitir PC base AF no SAP" },
      { id: "702627", processo: "AUTORIZAÇÃO DE SERVIÇOS OS (ORDEM DE SERVIÇO)", situacao: "Ongoing", aberta: true },
      { id: "768827", processo: "ACESSO VISITANTES", situacao: "Ongoing", aberta: true },
      { id: "700000", processo: "AUTORIZAÇÃO DE SERVIÇOS OS (ORDEM DE SERVIÇO)", situacao: "Finalizada", aberta: false },
    ],
    historico: [
      { id: "764424", processo: "AUTORIZAÇÃO DE SERVIÇOS OS (ORDEM DE SERVIÇO)", empresa: "CONTRATADA EXEMPLO ENGENHARIA LTDA", descritivo: "Projeto de engenharia para 16 termopares\nmais texto",
        etapasZeev: [{ etapa: "T06 - Emitir PC base AF no SAP", inicio: "2026-11-05 10:00", prazo: "2026-11-06 14:30", aberta: true, quem: "NESTOR CARVALHAL" }] },
      { id: "702627", processo: "AUTORIZAÇÃO DE SERVIÇOS OS (ORDEM DE SERVIÇO)", empresa: "FORNECEDOR A AUTOMAÇÃO LTDA", descritivo: "Objetivo de contratação:\nRevisão da lógica do passador de ponta",
        etapasZeev: [{ etapa: "T11 - Solicitar Autorização de medição dos Serviços realizados", inicio: "2026-07-01 09:00", prazo: "2026-07-07 09:00", aberta: true, quem: "FORNECEDOR A AUTOMAÇÃO LTDA" }] },
    ],
  } as unknown as Snapshots["zeev"]

  it("comigo: tarefas uma a uma; OPA vira um grupo", () => {
    const z = zeevDoHoje(zeev, "2026-11-06")
    expect(z.nComigo).toBe(3)
    expect(z.comigo.map(t => t.z.id)).toEqual(["677504"])
    expect(z.comigoRotina).toHaveLength(1)
    expect(z.comigoRotina[0].itens.map(t => t.z.id)).toEqual(["597341", "674412"])
  })
  it("andando: minhas abertas com outros, sem a que já está comigo; vencida primeiro; descrição do relatório", () => {
    const z = zeevDoHoje(zeev, "2026-11-06")
    expect(z.andando.map(a => a.z.id)).toEqual(["702627", "764424"])
    expect(z.andando[0]).toMatchObject({ atrasada: true, prazo: "2026-07-07", comQuem: "FORNECEDOR A AUTOMAÇÃO LTDA", descricao: "Revisão da lógica do passador de ponta" })
    expect(z.andando[1]).toMatchObject({ atrasada: false, descricao: "Projeto de engenharia para 16 termopares" })
    expect(z.visitantes).toBe(1)
  })
})

describe("projeto Concluído fora da Hoje (29/11/2026)", () => {
  it("RC aberta de projeto Concluído não aparece nem soma", () => {
    const sap = { data: "2026-11-06", peps: [], rcs: [{ rc: "9", pep: "504-E.30.1.00001.1", valor: 1000, pendentes: ["GE"], statusMe5a: "N", criadaEm: "2026-11-01" }] } as unknown as Snapshots["sap"]
    const r = rcsDoHoje([proj("fechado", "504-E.30.1.00001", { status: "Concluído" })], sap, "2026-11-06")
    expect(r.esperando).toEqual([])
    expect(r.semPedido).toEqual([])
  })
})
