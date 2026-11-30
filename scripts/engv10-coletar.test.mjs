import { describe, expect, it } from "vitest"
import { montarFast } from "./engv10-coletar.mjs"

describe("FAST do EngV10 no formato da Central", () => {
  const doc = {
    __id: "abc123", code: "456", title: "Troca da <b>caldeira</b>", status: "Em estudo", bcEtapa: "FEL1", manager: "Gerente X", managerArea: "Energia",
    dataAbertura: "2026-02-10T12:00:00Z", updatedAt: "2026-10-20", resumoObjetivo: "Reduzir consumo", gut: 48, engineeringConsultant: "Ana Souza",
    gravity: 4, urgency: 4, time: 3, hasPreviousStudy: true, pilarEstrategico: "",
  }
  it("campos legíveis, datas em dd/mm/aaaa, HTML vira texto e o papel do usuário é reconhecido", () => {
    const f = montarFast(doc, null, "ANA")
    expect(f).toMatchObject({ id: "abc123", numero: 456, titulo: "Troca da caldeira", status: "Em estudo", fase: "FEL1", responsavel: "Gerente X (gerente)", area: "Energia", criadoEm: "10/02/2026", atualizadoEm: "20/10/2026", nota: 48, papelDoUsuario: "Consultor de engenharia" })
    expect(f.campos).toMatchObject({ "Data de abertura": "10/02/2026", Gravidade: "4", "Estudo anterior": "sim", "Consultor de engenharia": "Ana Souza" })
    expect(f.campos).not.toHaveProperty("Pilar estratégico") // vazio não entra
    expect(f.orcamento).toBeUndefined()
  })
  it("sem o usuário como consultor, o FAST entra como vinculado a projeto; orçamento soma qtde x unitário", () => {
    const f = montarFast({ ...doc, engineeringConsultant: "Outro" }, { linhas: [{ qtde: 2, precoUnitario: 1500.5 }, { qtde: 1, valorUnit: 100 }] }, "ANA")
    expect(f.papelDoUsuario).toBe("vinculado a projeto da Central")
    expect(f.orcamento).toMatchObject({ valor: 3101, moeda: "BRL" })
    expect(f.businessCase.secoes.some(s => /Orçamento cadastrado/.test(s.titulo))).toBe(true)
  })
  it("orçamento como o portal: grupos e itens em R$ (não o Unit Moeda Origem), contingência, total e US$", () => {
    const orc = {
      __id: "x", reservaRiscos: 0,
      params: { contingenciaPct: 0.1, cambio: { USD: 5, EUR: 5.5 }, aprovacao: "2027-01-23", duracaoTotalMeses: 12 },
      linhas: [
        { id: "sec_1", grupo: 1, codigo: "1", descricao: "Engenharia", secao: true },
        { id: "p1", grupo: 1, codigo: "1.1", descricao: "Engenharia", disciplina: "GERAL", unidadeMedida: "vb", qtde: 1, moeda: "BRL", unitMoedaOrigem: 0, unitBRL: 100000, secao: false },
        { id: "sec_2", grupo: 2, codigo: "2", descricao: "Materiais / Equipamento", secao: true },
        { id: "p2", grupo: 2, codigo: "2.1", descricao: "Tubulação", qtde: 2, unitMoedaOrigem: 0, unitBRL: 50000, secao: false },
        { id: "sec_3", grupo: 3, codigo: "3", descricao: "Construção Civil", secao: true },
      ],
    }
    const f = montarFast(doc, orc, "ANA")
    const s = f.businessCase.secoes.find(x => /Orçamento cadastrado/.test(x.titulo))
    expect(s.orcamento).toMatchObject({ subtotal: 200000, contingenciaPct: 0.1, contingencia: 20000, total: 220000, cambioUsd: 5, totalUsd: 44000, aprovacao: "2027-01-23", duracaoMeses: 12 })
    expect(s.orcamento.grupos.map(g => [g.codigo, g.descricao, g.subtotal])).toEqual([["1", "Engenharia", 100000], ["2", "Materiais / Equipamento", 100000]])
    expect(s.orcamento.grupos[1].itens[0]).toMatchObject({ codigo: "2.1", qtde: 2, unitario: 50000, total: 100000 })
    expect(s.texto).not.toMatch(/__id|Unit Moeda/)
    expect(f.orcamento).toMatchObject({ valor: 220000, moeda: "BRL" })
  })
})

import { conferidorDeFastSumido } from "./engv10-coletar.mjs"

describe("FAST que sumiu da lista é conferido pelo id (29/11/2026)", () => {
  const velho = { id: "abc", numero: 456 }
  const montar = async d => ({ id: d.__id, numero: Number(d.code), titulo: d.title })
  it("não existe mais: sai", async () => {
    expect(await conferidorDeFastSumido(async () => null, () => true, montar)(velho)).toEqual({ estado: "inexistente" })
  })
  it("existe e ainda é do usuário ou da Central: volta atualizado", async () => {
    const r = await conferidorDeFastSumido(async () => ({ __id: "abc", code: "456", title: "Novo" }), () => true, montar)(velho)
    expect(r).toEqual({ estado: "atual", item: { id: "abc", numero: 456, titulo: "Novo" } })
  })
  it("existe mas saiu do alvo (consultor mudou): sai", async () => {
    expect(await conferidorDeFastSumido(async () => ({ __id: "abc", code: "456" }), () => false, montar)(velho)).toEqual({ estado: "inexistente" })
  })
})
