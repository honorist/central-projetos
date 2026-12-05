import { describe, expect, it } from "vitest"
import type { Tarefa } from "./tipos"
import { agruparTarefas, comStatus, faixaDoPrazo, filtrarTarefas, iniciais, ordenarTarefas, progressoSubtarefas, proximoPasso } from "./tarefasQuadro"

const HOJE = "2026-12-05"
const t = (x: Partial<Tarefa>): Tarefa => ({ id: x.titulo ?? "t", criadoEm: "", atualizadoEm: "", titulo: "T", status: "A fazer", ...x })

describe("faixaDoPrazo", () => {
  it("separa por distância do prazo", () => {
    expect(faixaDoPrazo(t({ prazo: "2026-12-04" }), HOJE)).toBe("atrasadas")
    expect(faixaDoPrazo(t({ prazo: "2026-12-05" }), HOJE)).toBe("hoje")
    expect(faixaDoPrazo(t({ prazo: "2026-12-08" }), HOJE)).toBe("3dias")
    expect(faixaDoPrazo(t({ prazo: "2026-12-12" }), HOJE)).toBe("7dias")
    expect(faixaDoPrazo(t({ prazo: "2026-12-13" }), HOJE)).toBe("depois")
    expect(faixaDoPrazo(t({}), HOJE)).toBe("sem")
  })
  it("feita não conta como atrasada", () => expect(faixaDoPrazo(t({ prazo: "2026-01-01", status: "Feito" }), HOJE)).toBe("feitas"))
})

describe("agruparTarefas", () => {
  const nome = (id: string) => ({ p1: "Zeta", p2: "Alfa" })[id]
  it("por prazo, na ordem de leitura e sem grupo vazio", () => {
    const g = agruparTarefas([t({ titulo: "a" }), t({ titulo: "b", prazo: "2026-12-01" }), t({ titulo: "c", prazo: HOJE })], "prazo", HOJE, nome)
    expect(g.map(x => x.id)).toEqual(["atrasadas", "hoje", "sem"])
  })
  it("por projeto em ordem alfabética, sem projeto no fim; projeto removido cai em sem projeto", () => {
    const g = agruparTarefas([t({ titulo: "a" }), t({ titulo: "b", projetoId: "p1" }), t({ titulo: "c", projetoId: "p2" }), t({ titulo: "d", projetoId: "sumiu" })], "projeto", HOJE, nome)
    expect(g.map(x => x.rotulo)).toEqual(["Alfa", "Zeta", "Sem projeto"])
    expect(g[2].tarefas.map(x => x.titulo)).toEqual(["a", "d"])
  })
})

describe("filtrarTarefas", () => {
  const lista = [
    t({ titulo: "Cotação da válvula", projetoId: "p1", prioridade: "Alta", responsavel: "Ana" }),
    t({ titulo: "Ata", notas: "falar da cotacao" }),
    t({ titulo: "Feita", status: "Feito" }),
    t({ titulo: "Descartada", descartada: true }),
    t({ titulo: "Com sub", subtarefas: [{ id: "s", titulo: "Ligar para o fornecedor", feito: false }] }),
  ]
  it("esconde feitas e descartadas", () => expect(filtrarTarefas(lista, {}).map(x => x.titulo)).toEqual(["Cotação da válvula", "Ata", "Com sub"]))
  it("mostra feitas quando pedido", () => expect(filtrarTarefas(lista, { verFeitas: true })).toHaveLength(4))
  it("busca sem acento em título, notas e subtarefas", () => {
    expect(filtrarTarefas(lista, { busca: "cotacao" })).toHaveLength(2)
    expect(filtrarTarefas(lista, { busca: "FORNECEDOR" }).map(x => x.titulo)).toEqual(["Com sub"])
  })
  it("filtra por projeto, prioridade e responsável", () => {
    expect(filtrarTarefas(lista, { projetoId: "p1" })).toHaveLength(1)
    expect(filtrarTarefas(lista, { projetoId: "_sem" })).toHaveLength(2)
    expect(filtrarTarefas(lista, { prioridade: "Alta" })).toHaveLength(1)
    expect(filtrarTarefas(lista, { responsavel: "Ana" })).toHaveLength(1)
    expect(filtrarTarefas(lista, { responsavel: "_eu" })).toHaveLength(2)
  })
})

it("proximoPasso anda A fazer, Fazendo, Feito e reabre", () => {
  expect(proximoPasso("A fazer")).toEqual({ status: "Fazendo", verbo: "Começar" })
  expect(proximoPasso("Fazendo").status).toBe("Feito")
  expect(proximoPasso("Aguardando").status).toBe("Fazendo")
  expect(proximoPasso("Feito").status).toBe("A fazer")
})

it("comStatus grava a conclusão ao concluir e limpa ao reabrir", () => {
  expect(comStatus(t({}), "Feito", HOJE).concluidaEm).toBe(HOJE)
  expect(comStatus(t({ status: "Feito", concluidaEm: "2026-11-01" }), "Feito", HOJE).concluidaEm).toBe("2026-11-01")
  expect(comStatus(t({ status: "Feito", concluidaEm: "2026-11-01" }), "A fazer", HOJE).concluidaEm).toBeUndefined()
})

it("ordenarTarefas: feitas no fim, prazo antes, prioridade desempata", () => {
  const l = [t({ titulo: "feita", status: "Feito" }), t({ titulo: "sem" }), t({ titulo: "baixa", prazo: HOJE, prioridade: "Baixa" }), t({ titulo: "alta", prazo: HOJE, prioridade: "Alta" })]
  expect(l.sort(ordenarTarefas).map(x => x.titulo)).toEqual(["alta", "baixa", "sem", "feita"])
})

it("progressoSubtarefas e iniciais", () => {
  expect(progressoSubtarefas(undefined)).toBeNull()
  expect(progressoSubtarefas([{ id: "a", titulo: "a", feito: true }, { id: "b", titulo: "b", feito: false }])).toEqual({ feitas: 1, total: 2 })
  expect(iniciais("Maria da Silva")).toBe("MS")
  expect(iniciais("ana")).toBe("A")
  expect(iniciais("  ")).toBe("?")
})
