import { describe, expect, it } from "vitest"
import type { Acao } from "./acoesHoje"
import type { Compromisso, Projeto, Tarefa } from "./tipos"
import { pautaDoProjeto, projetoDoCompromisso } from "./pauta"

const base = { criadoEm: "", atualizadoEm: "" }
const proj = (id: string, nome: string, extra: Partial<Projeto> = {}) => ({ id, nome, ...base, ...extra }) as Projeto
const comp = (assunto: string) => ({ id: "c", assunto, inicio: "2026-12-01T10:00:00" }) as Compromisso

describe("agenda vira ata (29/11/2026)", () => {
  const ps = [proj("a", "Termopares CR2", { pep: "504-E.99.9.00004" }), proj("b", "Queima de H2"), proj("c", "Fechado", { status: "Concluído" })]
  it("acha o projeto citado no assunto; dois ou nenhum: null", () => {
    expect(projetoDoCompromisso(comp("Alinhamento Termopares CR2 com a Contratada Exemplo"), ps)?.id).toBe("a")
    expect(projetoDoCompromisso(comp("Termopares CR2 e Queima de H2"), ps)).toBeNull()
    expect(projetoDoCompromisso(comp("Almoço"), ps)).toBeNull()
    expect(projetoDoCompromisso(comp("Fechado: lições"), ps)).toBeNull()
  })
  it("pauta: pendências do projeto (mais paradas primeiro) e tarefas abertas dele, sem travessão", () => {
    const acoes = [
      { chave: "rc:1:", tipo: "rc", codigo: "RC 1", titulo: "Válvula", projeto: "Termopares CR2", situacao: "esperando liberação GE", com: "Fulano", comVoce: false, area: false, dias: 3 },
      { chave: "gd:9:", tipo: "gd", codigo: "DE-01", titulo: "Planta", projeto: "Termopares CR2", situacao: "aprovação", com: "Beltrano", comVoce: false, area: false, dias: 12 },
      { chave: "rc:2:", tipo: "rc", codigo: "RC 2", titulo: "Outra", projeto: "Queima de H2", situacao: "x", comVoce: false, area: false, dias: 50 },
    ] as Acao[]
    const tarefas = [{ id: "t", titulo: "Mandar ART", status: "A fazer", projetoId: "a", prazo: "2026-12-03", ...base }, { id: "u", titulo: "Feita", status: "Feito", projetoId: "a", ...base }] as Tarefa[]
    const t = pautaDoProjeto(ps[0], acoes, tarefas)
    expect(t.split("\n")).toEqual([
      "- DE-01 Planta: aprovação, com Beltrano, há 12 dias",
      "- RC 1 Válvula: esperando liberação GE, com Fulano, há 3 dias",
      "- Tarefa: Mandar ART (prazo 03/12/2026)",
    ])
    expect(t).not.toMatch(/[—–]/)
  })
  it("sem pendência", () => {
    expect(pautaDoProjeto(ps[1], [], [])).toBe("Sem pendências registradas na Central.")
  })
})
