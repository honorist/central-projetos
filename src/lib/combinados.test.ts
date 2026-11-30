import { describe, expect, it } from "vitest"
import type { Nota, Tarefa } from "./tipos"
import type { Organizacao } from "./api"
import { combinadosDoProjeto, decisoesDoProjeto, mesclarNaNota, podeOrganizar, riscosDoProjeto, tarefasNovas } from "./combinados"
import { acaoDaTarefa } from "./acoesHoje"

const base = { criadoEm: "", atualizadoEm: "" }
const org = (combinados: Organizacao["combinados"], extra: Partial<Organizacao> = {}): Organizacao => ({ decisoes: [], riscos: [], combinados, ...extra })
const tarefa = (x: Partial<Tarefa>) => ({ id: "t", titulo: "T", status: "A fazer", origem: "ata", projetoId: "p1", ...base, ...x }) as Tarefa
const nota = (x: Partial<Nota>) => ({ id: "n", titulo: "N", data: "2026-11-29", texto: "", projetoId: "p1", ...base, ...x }) as Nota

describe("combinados viram tarefas (29/11/2026)", () => {
  it("combinado com quem e prazo vira tarefa do projeto, origem ata, A fazer", () => {
    expect(tarefasNovas(org([{ texto: "Liberar RC 109999009", quem: "Gustavo", prazo: "2026-12-02" }]), { projetoId: "p1", notaId: "n1", existentes: [] }))
      .toEqual([{ titulo: "Liberar RC 109999009", projetoId: "p1", notaId: "n1", origem: "ata", status: "A fazer", responsavel: "Gustavo", prazo: "2026-12-02" }])
  })
  it("o próprio usuário (eu, Ana) fica sem responsável; sem prazo fica sem prazo", () => {
    const r = tarefasNovas(org([{ texto: "A", quem: "eu", prazo: null }, { texto: "B", quem: "Ana", prazo: null }, { texto: "C", quem: "EU", prazo: null }]), { projetoId: "p1", notaId: "n1", existentes: [] })
    expect(r.map(t => ["responsavel" in t, "prazo" in t])).toEqual([[false, false], [false, false], [false, false]])
  })
  it("nome fora do cadastro fica como escrito", () => {
    expect(tarefasNovas(org([{ texto: "A", quem: "Fulano da Silva", prazo: null }]), { projetoId: "p1", notaId: "n1", existentes: [] })[0].responsavel).toBe("Fulano da Silva")
  })
  it("organizar de novo a mesma nota não duplica a tarefa (mesmo texto, sem diferença de maiúsculas e espaços)", () => {
    const existentes = [tarefa({ titulo: "Enviar ET rev.1", notaId: "n1" }), tarefa({ titulo: "Outra", notaId: "n2" })]
    const r = tarefasNovas(org([{ texto: "  enviar et REV.1 ", quem: null, prazo: null }, { texto: "Outra", quem: null, prazo: null }]), { projetoId: "p1", notaId: "n1", existentes })
    expect(r.map(t => t.titulo)).toEqual(["Outra"])
  })
  it("organização sem combinados não cria tarefa", () => {
    expect(tarefasNovas(org([], { decisoes: ["D"] }), { projetoId: "p1", notaId: "n1", existentes: [] })).toEqual([])
  })
})

describe("decisões, riscos e combinados da aba", () => {
  const notas = [
    nota({ id: "a", titulo: "Reunião 1", data: "2026-11-12", decisoes: ["Skid na parada de março"], riscos: ["Sem data do skid"] }),
    nota({ id: "b", titulo: "Reunião 2", data: "2026-11-20", decisoes: ["Trepanação com a Zeta"] }),
    nota({ id: "c", projetoId: "p2", data: "2026-11-25", decisoes: ["De outro projeto"] }),
  ]
  it("decisões do projeto, a mais recente primeiro, com a nota de origem", () => {
    expect(decisoesDoProjeto(notas, "p1")).toEqual([
      { texto: "Trepanação com a Zeta", data: "2026-11-20", notaId: "b", titulo: "Reunião 2" },
      { texto: "Skid na parada de março", data: "2026-11-12", notaId: "a", titulo: "Reunião 1" },
    ])
  })
  it("riscos do projeto", () => {
    expect(riscosDoProjeto(notas, "p1")).toEqual([{ texto: "Sem data do skid", data: "2026-11-12", notaId: "a" }])
  })
  it("combinados: abertos com prazo (mais cedo antes), abertos sem prazo, depois feitos; só origem ata e não descartados", () => {
    const ts = [
      tarefa({ id: "f", titulo: "feita", status: "Feito", prazo: "2026-11-01" }),
      tarefa({ id: "s", titulo: "sem prazo" }),
      tarefa({ id: "b", titulo: "dez", prazo: "2026-12-05" }),
      tarefa({ id: "a", titulo: "nov", prazo: "2026-11-30" }),
      tarefa({ id: "m", titulo: "manual", origem: "manual" }),
      tarefa({ id: "d", titulo: "descartada", descartada: true }),
      tarefa({ id: "o", titulo: "outro projeto", projetoId: "p2" }),
    ]
    expect(combinadosDoProjeto(ts, "p1").map(t => t.id)).toEqual(["a", "b", "s", "f"])
  })
})

describe("acaoDaTarefa (a mesma ação de tarefa da Hoje)", () => {
  it("delegada: com o responsável, não é com você; minha: com você", () => {
    const nomes = new Map([["p1", "Projeto 1"]])
    const d = acaoDaTarefa(tarefa({ id: "t9", titulo: "Mandar ART", responsavel: "Beltrano Silva", prazo: "2026-12-02" }), nomes, "2026-11-29")
    expect(d).toMatchObject({ chave: "todo:t9", tipo: "todo", titulo: "Mandar ART", projeto: "Projeto 1", com: "Beltrano Silva", comVoce: false, situacao: "prazo 02/12/2026" })
    expect(acaoDaTarefa(tarefa({ id: "t8", responsavel: "Ana Souza" }), nomes, "2026-11-29")).toMatchObject({ com: undefined, comVoce: true, situacao: "sem prazo" })
  })
})

describe("revisão final (29/11/2026): gravar na nota mais nova e um Organizar por vez", () => {
  it("mesclarNaNota usa a versão atual da nota (edição feita durante a IA não se perde) e soma sem repetir", () => {
    const antiga = nota({ id: "n1", titulo: "Antes", decisoes: ["A"] })
    const atual = nota({ id: "n1", titulo: "Editado durante a IA", decisoes: ["A"], riscos: ["R"] })
    const r = mesclarNaNota([atual], antiga, { decisoes: ["a ", "B"], combinados: [], riscos: ["r", "S"] }, "2026-11-29T10:00:00.000Z")
    expect(r).toMatchObject({ titulo: "Editado durante a IA", decisoes: ["A", "B"], riscos: ["R", "S"], organizadaEm: "2026-11-29T10:00:00.000Z" })
  })
  it("mesclarNaNota: nota apagada nesse meio tempo cai na cópia guardada", () => {
    const antiga = nota({ id: "n1", titulo: "Antes" })
    expect(mesclarNaNota([], antiga, { decisoes: ["D"], combinados: [], riscos: [] }, "x")).toMatchObject({ titulo: "Antes", decisoes: ["D"] })
  })
  it("podeOrganizar: enquanto um Organizar roda, nenhum outro começa", () => {
    expect(podeOrganizar(null)).toBe(true)
    expect(podeOrganizar("novo")).toBe(false)
    expect(podeOrganizar("n1")).toBe(false)
  })
})
