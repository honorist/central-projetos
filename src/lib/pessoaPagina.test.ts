import { describe, expect, it } from "vitest"
import { doQueAPessoaParticipa } from "./pessoaPagina"
import type { Nota, Pessoa, Projeto, Snapshots, Tarefa } from "./tipos"

const renato = { id: "pe1", nome: "Renato Augusto Quintela", outrosNomes: ["RENATO A QUINTELA"], email: "renato@x.com" } as Pessoa
const ana = { id: "pe2", nome: "Aline Taborda Reis" } as Pessoa
const pessoas = [renato, ana]
const projetos = [
  { id: "p1", nome: "Termopares", equipe: [{ pessoaId: "pe1", funcao: "Gerente" }] },
  { id: "p2", nome: "NR20", responsavel: "Renato Quintela" },
  { id: "p3", nome: "Arquivado", arquivado: true, equipe: [{ pessoaId: "pe1" }] },
  { id: "p4", nome: "De outra pessoa", responsavel: "Aline Taborda Reis" },
] as unknown as Projeto[]
const snaps = {
  sap: { rcs: [{ rc: "101", valor: 1, aguardando: "GE com Renato Quintela" }, { rc: "102", valor: 1, aguardando: "DC com Outra Pessoa" }, { rc: "103", valor: 1, aguardando: "GE com Renato Quintela", eliminada: true }] },
  greendocs: { itens: [{ item: "D-1", comQuem: "Aline Taborda Reis, RENATO A QUINTELA" }, { item: "D-2", comQuem: "Aline Taborda Reis" }] },
  zeev: { solicitacoes: [{ id: "7", comQuem: "Renato Augusto Quintela" }], tarefas: [], historico: [{ id: "7", comQuem: "Renato Augusto Quintela" }, { id: "8", comQuem: "Renato Augusto Quintela", aberta: false }, { id: "9", comQuem: "Renato Augusto Quintela", processo: "Processo observações de práticas ambientais - OPA" }] },
  alocados: { projetos: [{ id: "132", nome: "OS A", responsavelEmpresa: "Renato Quintela" }, { id: "133", nome: "OS B", projetista: "Aline Taborda Reis" }], backlog: [] },
} as unknown as Snapshots
const tarefas = [
  { id: "t1", titulo: "Cobrar", status: "A fazer", responsavel: "Renato Quintela" },
  { id: "t2", titulo: "Feita", status: "Feito", responsavel: "Renato Quintela" },
  { id: "t3", titulo: "Descartada", status: "A fazer", responsavel: "Renato Quintela", descartada: true },
] as unknown as Tarefa[]
const notas = [
  { id: "n1", titulo: "Kickoff", data: "2026-11-01", participantes: ["Renato Quintela", "Aline Taborda Reis"], texto: "" },
  { id: "n2", titulo: "Outra", data: "2026-11-02", participantes: ["Aline Taborda Reis"], texto: "" },
] as unknown as Nota[]

describe("doQueAPessoaParticipa: o que cada tela já tem da pessoa, pelo mesmo casamento de nomes do cadastro", () => {
  const r = doQueAPessoaParticipa(renato, { pessoas, projetos, snaps, tarefas, notas })
  it("projetos: equipe (com a função) e responsável; arquivado fica de fora", () => {
    expect(r.projetos.map(x => [x.projeto.id, x.como])).toEqual([["p1", "Gerente"], ["p2", "responsável"]])
  })
  it("RCs aguardando a pessoa (eliminada não), documentos com ela, Zeev aberto com ela (sem as rotinas OPA) e OS dos Alocados", () => {
    expect(r.rcs.map(x => x.rc)).toEqual(["101"])
    expect(r.docs.map(x => x.item)).toEqual(["D-1"])
    expect(r.zeev.map(x => x.id)).toEqual(["7"])
    expect(r.os.map(x => x.id)).toEqual(["132"])
  })
  it("tarefas abertas dela e reuniões em que participou", () => {
    expect(r.tarefas.map(x => x.id)).toEqual(["t1"])
    expect(r.notas.map(x => x.id)).toEqual(["n1"])
  })
  it("a outra pessoa recebe só o que é dela", () => {
    const a = doQueAPessoaParticipa(ana, { pessoas, projetos, snaps, tarefas, notas })
    expect(a.projetos.map(x => x.projeto.id)).toEqual(["p4"])
    expect(a.docs.map(x => x.item)).toEqual(["D-1", "D-2"])
    expect(a.os.map(x => x.id)).toEqual(["133"])
    expect(a.rcs).toEqual([])
  })
})
