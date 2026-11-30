import { describe, expect, it } from "vitest"
import type { Nota, Projeto, Snapshots, Tarefa } from "./tipos"
import { diaLocal, eventosDoProjeto } from "./linhaTempo"
import { hojeISO } from "./vinculos"

const base = { criadoEm: "2026-10-01T12:00:00Z", atualizadoEm: "2026-10-01T12:00:00Z" }
const p: Projeto = { id: "p_1", nome: "Estação de Medição", pep: "504-E.99.9.00002", fast: 77, alocadosIds: ["126"], ...base }

const snaps: Snapshots = {
  sap: { data: "2026-10-23", coletadoEm: "", ok: true, peps: [], rcs: [{ rc: "100", pep: "504-E.99.9.00002", valor: 1, criadaEm: "2026-10-02", liberadaDesdeOntem: true }] },
  zeev: { data: "", coletadoEm: "", ok: true, solicitacoes: [], tarefas: [], historico: [{ id: "55", pep: "504-E.99.9.00002", titulo: "OS", etapasZeev: [{ etapa: "Abrir RC", fim: "2026-10-05 09:00", resultado: "ok", quem: "Ana" }] }] },
  greendocs: { data: "", coletadoEm: "", ok: true, itens: [{ item: "DOC-1", projeto: "504 - E.99.9.00002 - Estação", bloco: "C", etapa: "Aprovação", desde: "2026-10-10", comQuem: "Bia", docId: 9 }] },
  alocados: { data: "", coletadoEm: "", ok: true, projetos: [{ id: "126", nome: "Vestiário", recebido: "2026-10-12", projetista: "ALICE" }], backlog: [] },
  engv10: { data: "", coletadoEm: "", ok: true, fasts: [{ numero: 77, titulo: "F", criadoEm: "2026-09-01T10:00:00Z", status: "Aprovado" }] },
  outlook: { data: "", coletadoEm: "", ok: true, emails: [{ id: "e1", assunto: "FAST 77: parecer", recebido: "2026-10-20T23:30:00Z", de: "Carlos" }], agenda: [{ id: "c1", assunto: "Kickoff Estação de Medição", inicio: "2026-10-27T13:00:00" }] },
  rainbow: null, demandas: null, cronogramas: null,
}
const tarefas: Tarefa[] = [{ id: "t_1", titulo: "Cobrar", projetoId: "p_1", status: "Feito", criadoEm: "2026-10-03T12:00:00Z", atualizadoEm: "", concluidaEm: "2026-10-04T12:00:00Z" }]
const notas: Nota[] = [{ id: "n_1", projetoId: "p_1", titulo: "Ata 1", data: "2026-10-06", tipo: "Ata", texto: "", ...base }]

describe("linha do tempo", () => {
  it("junta todas as fontes, do mais recente para o mais antigo, com id estável e rota", () => {
    const ev = eventosDoProjeto(p, snaps, tarefas, notas)
    expect(ev.map(e => e.fonte)).toEqual(["outlook", "sap", "outlook", "alocados", "greendocs", "nota", "zeev", "tarefa", "tarefa", "sap", "engv10"])
    expect(ev.map(e => e.data)).toEqual([...ev.map(e => e.data)].sort().reverse())
    expect(new Set(ev.map(e => e.id)).size).toBe(ev.length)
    expect(ev.find(e => e.fonte === "greendocs")?.rota).toBe("/documentos/9")
    expect(ev.find(e => e.fonte === "zeev")).toMatchObject({ data: "2026-10-05", texto: "Abrir RC: ok", rota: "/zeev/55" })
    expect(ev.find(e => e.texto === "RC 100 liberada")?.data).toBe("2026-10-23")
  })
  it("marcos gravados no projeto entram na linha do tempo", () => {
    const comMarco = { ...p, marcos: [{ data: "2026-10-28", tipo: "fase" as const, texto: "Fase: FEL 3 → Execução" }] }
    const ev = eventosDoProjeto(comMarco, snaps, [], [])
    expect(ev[0]).toEqual({ id: "marco:fase:2026-10-28:0", data: "2026-10-28", fonte: "marco", texto: "Fase: FEL 3 → Execução", detalhe: undefined, rota: undefined })
  })
  it("cada marco aparece uma vez só", () => {
    const comMarco = { ...p, marcos: [{ data: "2026-10-28", tipo: "fase" as const, texto: "Fase: FEL 3 → Execução" }] }
    const ev = eventosDoProjeto(comMarco, snaps, [], [])
    expect(ev.filter(e => e.fonte === "marco")).toHaveLength(1)
    expect(new Set(ev.map(e => e.id)).size).toBe(ev.length)
  })
  it("ISO completo em UTC vira o dia no fuso do PC; data curta e hora local do Zeev ficam como estão", () => {
    const iso = "2026-10-20T23:30:00Z"
    expect(diaLocal(iso)).toBe(hojeISO(new Date(iso)))
    expect(diaLocal("2026-10-20")).toBe("2026-10-20")
    expect(diaLocal("2026-10-05 09:00")).toBe("2026-10-05")
  })
})
