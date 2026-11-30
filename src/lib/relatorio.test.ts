import { describe, expect, it } from "vitest"
import type { Projeto, Snapshots, Tarefa } from "./tipos"
import { relatorioSemanal } from "./relatorio"
import { formatUSD } from "./format"

const base = { criadoEm: "2026-10-01T00:00:00Z", atualizadoEm: "2026-10-01T00:00:00Z" }
const HOJE = "2026-11-29"
const tarefa = (projetoId: string) => ({ id: `t-${projetoId}`, titulo: "Entregar", status: "A fazer", prazo: "2026-12-01", projetoId, ...base }) as Tarefa

describe("resumo semanal: só projetos ativos (29/11/2026)", () => {
  it("projeto Concluído não tem seção", () => {
    const projetos = [{ id: "a", nome: "Ativo", ...base }, { id: "c", nome: "Fechado", status: "Concluído", ...base }] as Projeto[]
    const s = relatorioSemanal(projetos, {} as Snapshots, [tarefa("a"), tarefa("c")], HOJE)
    expect(s.map(x => x.projeto.id)).toEqual(["a"])
  })
})

import { relatorioEmHtml, relatorioEmTexto } from "./relatorio"

describe("resumo semanal em texto e caso vazio (29/11/2026)", () => {
  const secao = { projeto: { id: "a", nome: "Ativo", ...base } as Projeto, andou: ["RC 1 liberada"], pendente: ["Doc X parado"], vence: ["Entregar (prazo 01/12/2026)"] }
  it("texto com projeto, Andou, Pendente e Vence", () => {
    const t = relatorioEmTexto([secao], HOJE)
    expect(t).toContain("Ativo")
    expect(t).toContain("Andou:\n- RC 1 liberada")
    expect(t).toContain("Pendente:\n- Doc X parado")
    expect(t).toContain("Vence:\n- Entregar (prazo 01/12/2026)")
    expect(t).not.toMatch(/[—–]/)
  })
  it("sem seções: avisa em vez de e-mail vazio", () => {
    expect(relatorioEmTexto([], HOJE)).toContain("Nenhuma novidade nos projetos ativos nesta semana.")
    expect(relatorioEmHtml([], HOJE)).toContain("Nenhuma novidade nos projetos ativos nesta semana.")
  })
})

describe("resumo semanal: o que o SAP andou na semana e RC liberada esperando pedido (29/11/2026)", () => {
  const p = { id: "a", nome: "Medição", pep: "504-E.99.9.00002", ...base } as Projeto
  const rcAgora = (x: object) => ({ pep: "504-E.99.9.00002.1", ...x })
  const snaps = { sap: { data: HOJE, peps: [{ pep: "504-E.99.9.00002", budget: 1000, real: 300, compromisso: 100, moeda: "USD" }], rcs: [
    rcAgora({ rc: "1", pendentes: [], liberadas: ["GE"], descricao: "Válvula" }),
    rcAgora({ rc: "2", pendentes: [], pedido: "4500000001", descricao: "Bomba" }),
    rcAgora({ rc: "3", pendentes: [], liberadas: ["GE"], descricao: "Cabo" }),
    rcAgora({ rc: "4", pendentes: ["GE"], aguardando: "GE com Fulano" }),
  ] } } as unknown as Snapshots
  const semanaPassada = { data: "2026-11-22", peps: [{ pep: "504-E.99.9.00002", budget: 1000, real: 250, compromisso: 100, moeda: "USD" }], rcs: [
    { rc: "1", pep: "504-E.99.9.00002.1", pendentes: ["GE"] },
    { rc: "2", pep: "504-E.99.9.00002.1", pendentes: [] },
    { rc: "3", pep: "504-E.99.9.00002.1", pendentes: [] },
    { rc: "4", pep: "504-E.99.9.00002.1", pendentes: ["GE"] },
  ] } as never
  const [s] = relatorioSemanal([p], snaps, [], HOJE, semanaPassada)
  it("Andou: RC liberada na semana, RC que virou pedido e o Realizado lançado na semana", () => {
    expect(s.andou).toContain("RC 1 liberada desde 22/11: Válvula")
    expect(s.andou).toContain("RC 2 virou o pedido 4500000001: Bomba")
    expect(s.andou).toContain(`Realizado lançado desde 22/11: ${formatUSD(50)}`)
  })
  it("Pendente: RC liberada há 7 dias ou mais esperando pedido (a liberada nesta semana ainda não)", () => {
    expect(s.pendente).toContain("RC 3 liberada há 7 dias ou mais, esperando pedido em Suprimentos: Cabo")
    expect(s.pendente.some(l => l.startsWith("RC 1 liberada há"))).toBe(false)
    expect(s.pendente).toContain("RC 4 aguardando GE com Fulano")
  })
  it("sem o SAP de 7 dias atrás: nada do SAP da semana, sem inventar", () => {
    const [t] = relatorioSemanal([p], snaps, [], HOJE)
    expect(t.andou.some(l => /na semana|virou o pedido/.test(l))).toBe(false)
    expect(t.pendente.some(l => /esperando pedido/.test(l))).toBe(false)
  })
})

describe("Realizado da semana só com os mesmos PEPs nas duas datas (dado real de 29/11)", () => {
  it("PEP cadastrado depois da data de comparação: não conta o Realizado inteiro como da semana", () => {
    const p = { id: "e", nome: "Efluente", pep: "504-E.99.9.00002", pepsFilhos: ["504-E.99.9.00002.01"], ...base } as Projeto
    const snaps = { sap: { data: HOJE, rcs: [], peps: [{ pep: "504-E.99.9.00002", budget: 500, real: 469, compromisso: 0, moeda: "USD" }, { pep: "504-E.99.9.00002.01", budget: 0, real: 10, compromisso: 0, moeda: "USD" }] } } as unknown as Snapshots
    const antes = { data: "2026-11-18", rcs: [], peps: [{ pep: "504-E.99.9.00002.01", budget: 0, real: 10, compromisso: 0, moeda: "USD" }] } as never
    const [s] = relatorioSemanal([p], snaps, [], HOJE, antes).concat([{ andou: [] } as never])
    expect((s.andou ?? []).some((l: string) => /Realizado lançado/.test(l))).toBe(false)
  })
})