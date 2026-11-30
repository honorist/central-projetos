import { describe, expect, it } from "vitest"
import { contagem, contagemOs, diasVencida, itensDaSemana, linhas, montarEmail, ordenar, osAbertas, semanaDe, statusSugerido, sugerir } from "./programacao"
import type { Semana, SnapshotAlocados } from "./tipos"

const snap = {
  data: "2026-10-22", coletadoEm: "", ok: true, erro: null, backlog: [],
  projetos: [
    { id: "121", nome: "Nova Rede de Água Potável UG1", projetista: "ALICE", responsavelEmpresa: "Vitor S. Arruda", status: "Em Execução", previsao: "2026-10-21" },
    { id: "113", nome: "Rede UG1 válvulas", projetista: "JULIO", responsavelEmpresa: "Vitor S. Arruda", status: "Em Execução", previsao: "2026-10-21", prioridadeValidada: true },
    { id: "101", nome: "Temperatura Unidades Hidráulicas", responsavelEmpresa: "Wagner", status: "Atrasado", observacao: "Aguardando operador" },
    { id: "125", nome: "Vestiário", projetista: "JULIO", responsavelEmpresa: "Beatriz Lins", status: "Em Avaliação" },
    { id: "112", nome: "Blow down CR2", projetista: "JULIO", responsavelEmpresa: "Murilo Mendes", status: "Em Execução", previsao: "2026-11-30" },
  ],
  concluidos: [
    { id: "97", nome: "Dosagem Solenis", projetista: "JULIO", responsavelEmpresa: "Edgar", status: "Concluído", entrega: "2026-09-28", concluidoEm: "2026-10-15" },
    { id: "98", nome: "Feita nesta semana", status: "Concluído", concluidoEm: "2026-10-21" },
    { id: "90", nome: "Antiga", status: "Concluído", entrega: "2026-11-03", concluidoEm: "2026-09-30" },
  ],
} as unknown as SnapshotAlocados

describe("semanaDe", () => {
  it("segunda e sexta da semana", () => {
    expect(semanaDe("2026-10-22")).toEqual({ inicio: "2026-10-19", fim: "2026-10-23" })
    expect(semanaDe("2026-10-25")).toEqual({ inicio: "2026-10-19", fim: "2026-10-23" })
  })
})

describe("sugerir", () => {
  it("separa realizado, esta semana, backlog e pendência pelo portal", () => {
    const s = sugerir(snap, "2026-10-19")
    const bloco = (os: string) => s.filter(i => i.os === os).map(i => i.bloco)
    expect(bloco("97")).toEqual(["realizado"])
    expect(bloco("90")).toEqual([])
    expect(bloco("98")).toEqual([])
    expect(bloco("121")).toEqual(["semana"])
    expect(bloco("101")).toEqual(["pendencia"])
    expect(s.find(i => i.os === "101")?.situacao).toBe("Aguardando operador")
    expect(bloco("125")).toEqual(["backlog"])
    expect(bloco("112")).toEqual(["backlog"])
  })
  it("combinado da semana anterior que não concluiu repete só em esta semana, com meta e data combinadas", () => {
    const anterior = { id: "s1", inicio: "2026-10-12", fim: "2026-10-16", itens: [{ os: "125", bloco: "semana", prioridade: false, meta: "90%, inserido no GreenDocs", data: "2026-10-23", dataManual: true }] } as unknown as Semana
    const s = sugerir(snap, "2026-10-19", anterior).filter(i => i.os === "125")
    expect(s.map(i => [i.bloco, i.meta, i.data, i.dataManual])).toEqual([["semana", "90%, inserido no GreenDocs", "2026-10-23", true]])
  })
  it("combinado salvo: o que está em esta semana não aparece também como realizado parcial", () => {
    const salva = { id: "s4", inicio: "2026-10-19", fim: "2026-10-23", itens: [
      { os: "125", bloco: "realizado", parcial: true, prioridade: false }, { os: "125", bloco: "semana", prioridade: false },
    ] } as unknown as Semana
    expect(itensDaSemana(snap, "2026-10-19", salva).filter(i => i.os === "125").map(i => i.bloco)).toEqual(["semana"])
  })
  it("realizado salvo com entrega fora da semana anterior sai; parcial e o sem data ficam", () => {
    const salva = { id: "s3", inicio: "2026-10-19", fim: "2026-10-23", itens: [
      { os: "97", bloco: "realizado", prioridade: false }, { os: "98", bloco: "realizado", prioridade: false },
      { os: "125", bloco: "realizado", parcial: true, prioridade: false }, { os: "500", bloco: "realizado", prioridade: false },
    ] } as unknown as Semana
    expect(itensDaSemana(snap, "2026-10-19", salva).filter(i => i.bloco === "realizado").map(i => i.os)).toEqual(["97", "125", "500"])
  })
  it("OS nova do portal aparece no backlog de um combinado já salvo", () => {
    const salva = { id: "s2", inicio: "2026-10-19", fim: "2026-10-23", itens: [{ os: "121", bloco: "semana", prioridade: false }] } as unknown as Semana
    const it = itensDaSemana(snap, "2026-10-19", salva)
    expect(it.find(i => i.os === "113")).toMatchObject({ bloco: "backlog", nova: true })
    expect(it.find(i => i.os === "121")).toMatchObject({ bloco: "semana" })
  })
})

describe("statusSugerido", () => {
  it("bloco vira o status do portal; realizado parcial não muda", () => {
    expect(statusSugerido("realizado")).toBe("Concluído")
    expect(statusSugerido("realizado", true)).toBeUndefined()
    expect(statusSugerido("semana")).toBe("Em Execução")
    expect(statusSugerido("backlog")).toBe("Em Avaliação")
    expect(statusSugerido("pendencia")).toBe("Aguardando")
  })
})

describe("ordenar", () => {
  it("sempre pelo número da OS, mesmo com prioridade", () => {
    const r = ordenar([{ os: "121", prioridade: false }, { os: "97", prioridade: false }, { os: "113", prioridade: true }, { os: "108", prioridade: true }])
    expect(r.map(i => i.os)).toEqual(["97", "108", "113", "121"])
  })
})

describe("linhas: data da semana", () => {
  const portal = { coletadoEm: "", projetos: [{ id: "124", nome: "Doc", previsao: "2026-10-30" }] } as unknown as SnapshotAlocados
  it("segue a previsão do portal, salvo se foi ajustada à mão na programação", () => {
    expect(linhas([{ os: "124", bloco: "semana", prioridade: false, data: "2026-10-24" }], portal)[0].data).toBe("2026-10-30")
    expect(linhas([{ os: "124", bloco: "semana", prioridade: false, data: "2026-10-27", dataManual: true }], portal)[0].data).toBe("2026-10-27")
  })
  it("prioridade marcada na semana anterior continua na sugestão", () => {
    const ant = { inicio: "2026-10-19", fim: "2026-10-25", itens: [{ os: "124", bloco: "backlog", prioridade: true }] } as unknown as Semana
    expect(sugerir(portal, "2026-10-26", ant).find(i => i.os === "124")?.prioridade).toBe(true)
  })
})

describe("montarEmail", () => {
  it("assunto, blocos e resumo no formato da reunião, sem emoji", () => {
    const ls = linhas(sugerir(snap, "2026-10-19"), snap)
    const m = montarEmail(ls, "2026-10-19", "2026-10-23")
    expect(m.assunto).toBe("Programação Semanal: Projetos Alocados/Contratada Exemplo (19/10 a 23/10/2026)")
    expect(m.html).toContain("Previsto para esta semana (19/10 a 23/10)")
    expect(m.html).toContain("JULIO")
    expect(m.texto).toContain(`113 "Rede UG1 válvulas" | Vitor | Julio | Prioridade`)
    const c = contagem(ls)
    expect(m.texto).toContain(`${c.semana} esta semana`)
    expect(/\p{Extended_Pictographic}/u.test(m.html + m.texto)).toBe(false)
    expect(/[–—]/.test(m.html + m.texto)).toBe(false)
  })
})

describe("OS abertas", () => {
  it("pelo número da OS; onde está na semana; dias de previsão vencida", () => {
    const itens = [
      { os: "121", bloco: "realizado" as const, prioridade: false, parcial: true },
      { os: "121", bloco: "semana" as const, prioridade: false },
      { os: "101", bloco: "pendencia" as const, prioridade: false },
      { os: "125", bloco: "backlog" as const, prioridade: false },
    ]
    const ls = osAbertas(snap, itens, "2026-10-23")
    expect(ls.map(l => l.a.id)).toEqual(["101", "112", "113", "121", "125"])
    expect(ls.find(l => l.a.id === "121")?.naSemana).toBe("semana")
    expect(ls.find(l => l.a.id === "113")?.naSemana).toBeUndefined()
    expect(ls.find(l => l.a.id === "121")?.vencida).toBe(2)
    expect(diasVencida("2026-11-30", "2026-10-23")).toBe(0)
    const c = contagemOs(ls)
    expect(c.porStatus).toEqual([["Atrasado", 1], ["Em Execução", 3], ["Em Avaliação", 1]])
    expect(c.vencidas).toBe(2)
    expect(c.fora).toBe(3)
  })
})
