import { describe, expect, it } from "vitest"
import { colunasDemandas, demandasDoProjeto, resumoDemandas } from "./demandas"
import type { Demanda, SnapshotDemandas } from "./tipos"

const d = (x: Partial<Demanda>): Demanda => ({
  id: 1, codigo: "D-0001", codigoDemanda: "D-0001", titulo: "", descricao: "", status: "demanda", statusTexto: "Em avaliação", coluna: "avaliacao",
  tipo: "Outro", sistema: "", projetoId: null, projeto: "Projeto a definir", solicitante: null, consultor: null, criadoEm: "2026-11-16T10:00:00",
  horasEstimadas: null, aguardandoEstimativa: true, horasApontadas: 0, bloqueado: false, bloqueio: null, motivoPausa: null, motivoRecusa: null,
  iniciadoEm: null, concluidoEm: null, ultimaMovimentacao: null, diasParado: 0, ...x,
})
const snap = (demandas: Demanda[]) => ({ data: "2026-11-16", coletadoEm: "", ok: true, erro: null, demandas, tipos: [], projetos: [], consultores: [] }) as unknown as SnapshotDemandas
const hoje = new Date("2026-11-16T12:00:00")

describe("Demandas na tela", () => {
  it("separa nas colunas; status desconhecido vai para outros", () => {
    const c = colunasDemandas(snap([d({ id: 1 }), d({ id: 2, coluna: "fila" }), d({ id: 3, coluna: "outros", statusTexto: "xyz" })]), hoje)
    expect(c.avaliacao.map(x => x.id)).toEqual([1])
    expect(c.fila.map(x => x.id)).toEqual([2])
    expect(c.outros.map(x => x.id)).toEqual([3])
  })

  it("encerradas só dos últimos 30 dias, mais recente primeiro", () => {
    const c = colunasDemandas(snap([
      d({ id: 1, coluna: "encerrada", concluidoEm: "2026-10-01T10:00:00" }),
      d({ id: 2, coluna: "encerrada", concluidoEm: "2026-11-10T10:00:00" }),
      d({ id: 3, coluna: "encerrada", concluidoEm: "2026-11-14T10:00:00" }),
    ]), hoje)
    expect(c.encerradas.map(x => x.id)).toEqual([3, 2])
  })

  it("avaliação e fila: mais parado primeiro", () => {
    const c = colunasDemandas(snap([d({ id: 1, diasParado: 1 }), d({ id: 2, diasParado: 9 })]), hoje)
    expect(c.avaliacao.map(x => x.id)).toEqual([2, 1])
  })

  it("demandas do projeto só as vinculadas a ele", () => {
    const s = snap([d({ id: 1 }), d({ id: 2 }), d({ id: 3 })])
    expect(demandasDoProjeto(s, { 1: "termo", 3: "outro" }, "termo").map(x => x.id)).toEqual([1])
  })

  it("sem snapshot: tudo vazio, sem erro", () => {
    expect(colunasDemandas(null, hoje)).toEqual({ avaliacao: [], fila: [], encerradas: [], outros: [] })
    expect(demandasDoProjeto(undefined, {}, "x")).toEqual([])
    expect(resumoDemandas(null)).toEqual({ abertas: 0, aguardandoEstimativa: 0, bloqueadas: 0, emExecucao: 0 })
  })

  it("resumo conta abertas, aguardando estimativa, bloqueadas e em execução", () => {
    const r = resumoDemandas(snap([d({ id: 1 }), d({ id: 2, coluna: "fila", status: "execucao", aguardandoEstimativa: false }), d({ id: 3, coluna: "fila", bloqueado: true, aguardandoEstimativa: false }), d({ id: 4, coluna: "encerrada", aguardandoEstimativa: false })]))
    expect(r).toEqual({ abertas: 3, aguardandoEstimativa: 1, bloqueadas: 1, emExecucao: 1 })
  })
})
