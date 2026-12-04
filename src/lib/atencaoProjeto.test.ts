import { describe, expect, it } from "vitest"
import { alertasDoProjeto, rcsEmAprovacao } from "./atencaoProjeto"
import type { Financeiro } from "./vinculos"
import type { GdItem, Projeto, SapRc, Tarefa, ZeevItem } from "./tipos"

const HOJE = "2026-12-03"
const p = { id: "p1", nome: "Medição", status: "Em andamento" } as Projeto
const finBase = (x: Partial<Financeiro> = {}): Financeiro => ({ budget: 100, real: 10, compromisso: 10, saldo: 80, consumoPct: 20, pedidos: [], peps: [], rcs: [], rcsAbertas: [], temDados: true, compromissoSap: 10, foraDoSap: [], ...x })
const rc = (x: Partial<SapRc>): SapRc => ({ rc: "0101", valor: 1000, pendentes: ["GE"], ...x })
const base = { p, fin: finBase(), docs: [] as GdItem[], tarefas: [] as Tarefa[], zeev: [] as ZeevItem[], hoje: HOJE }
const titulos = (a: ReturnType<typeof alertasDoProjeto>) => a.map(x => `${x.nivel}:${x.titulo}`)

describe("alertasDoProjeto", () => {
  it("sem nada errado devolve []", () => {
    expect(alertasDoProjeto(base)).toEqual([])
  })
  it("saldo negativo: perigo, leva ao Financeiro", () => {
    const a = alertasDoProjeto({ ...base, fin: finBase({ saldo: -5 }) })
    expect(a[0]).toMatchObject({ nivel: "perigo", titulo: "Saldo negativo", irPara: "Financeiro" })
  })
  it("previsão já estourou (sem saldo negativo): perigo", () => {
    expect(titulos(alertasDoProjeto({ ...base, previsao: { data: null, jaEstourou: true } }))).toEqual(["perigo:Saldo já estourou no ritmo atual"])
  })
  it("saldo negativo e previsão estourada: só o saldo negativo", () => {
    expect(titulos(alertasDoProjeto({ ...base, fin: finBase({ saldo: -1 }), previsao: { data: null, jaEstourou: true } }))).toEqual(["perigo:Saldo negativo"])
  })
  it("saldo acaba em até 90 dias: aviso; 91 não", () => {
    expect(titulos(alertasDoProjeto({ ...base, previsao: { data: "2027-01-02", jaEstourou: false, emDias: 30 } }))).toEqual(["aviso:Saldo acaba em ~30 dias"])
    expect(alertasDoProjeto({ ...base, previsao: { data: "2027-03-04", jaEstourou: false, emDias: 91 } })).toEqual([])
  })
  it("físico: -5 aviso, -5.1 perigo, 0 nada", () => {
    expect(titulos(alertasDoProjeto({ ...base, fisico: { previsto: 50, realizado: 45, desvio: -5 } }))).toEqual(["aviso:Físico 5 p.p. atrás do planejado"])
    expect(titulos(alertasDoProjeto({ ...base, fisico: { previsto: 50, realizado: 44.9 } }))).toEqual(["perigo:Físico 5 p.p. atrás do planejado"])
    expect(alertasDoProjeto({ ...base, fisico: { previsto: 50, realizado: 50 } })).toEqual([])
  })
  it("fisico { erro }: sem alerta físico", () => {
    expect(alertasDoProjeto({ ...base, fisico: { erro: "não abriu" } })).toEqual([])
  })
  it("RC em aprovação há 30+ dias: perigo; menos: aviso", () => {
    const fin = finBase({ rcs: [rc({ rc: "1", criadaEm: "2026-10-01" }), rc({ rc: "2", criadaEm: "2026-11-30" })] })
    expect(titulos(alertasDoProjeto({ ...base, fin }))).toEqual(["perigo:1 RC(s) em aprovação há 30+ dias", "aviso:1 RC(s) em aprovação"])
  })
  it("fin.temDados false: sem alerta de saldo nem de RC", () => {
    const fin = finBase({ temDados: false, saldo: -10, rcs: [rc({ criadaEm: "2026-01-01" })] })
    expect(alertasDoProjeto({ ...base, fin })).toEqual([])
  })
  it("documento parado 15+ dias: perigo, leva aos Documentos", () => {
    const docs = [{ item: "A", diasParado: 15 }, { item: "B", diasParado: 14 }] as GdItem[]
    expect(alertasDoProjeto({ ...base, docs })[0]).toMatchObject({ nivel: "perigo", titulo: "1 documento(s) parado(s) há 15+ dias", irPara: "Documentos" })
  })
  it("documento parado diz com quem está e o botão é cobrar", () => {
    const docs = [{ item: "A", diasParado: 20, comQuem: "Contratada" }, { item: "B", diasParado: 16, comQuem: "Contratada" }, { item: "C", diasParado: 15, comQuem: "Cliente, Contratada" }] as GdItem[]
    expect(alertasDoProjeto({ ...base, docs })[0]).toMatchObject({ detalhe: "Com Contratada (3), Cliente (1).", acao: "cobrar" })
  })
  it("pasta da norma vazia em etapa já passada: perigo, leva aos Arquivos", () => {
    const norma = [{ chave: "02", rotulo: "Termo de Abertura", etapa: "Planejamento", arquivos: 0, situacao: "falta" }, { chave: "13/06", rotulo: "Comissionamento", etapa: "Comissionamento", arquivos: 0, situacao: "pendente" }] as const
    expect(alertasDoProjeto({ ...base, norma: [...norma] })).toEqual([{ id: "norma", nivel: "perigo", titulo: "1 pasta(s) da norma vazia(s) em etapa já passada", irPara: "Arquivos", acao: "abrir pastas", detalhe: "02 Termo de Abertura." }])
  })
  it("pedido de material atrasado e item a pedir levam à aba Materiais", () => {
    const itens = [{ id: "a", tipo: "tag" as const, aba: "A", tagPai: "T", campos: {}, situacao: "pedido" as const, pedidoEm: "2026-11-01" }, { id: "b", tipo: "tag" as const, aba: "A", tagPai: "T", campos: {}, situacao: "a-pedir" as const }]
    const a = alertasDoProjeto({ ...base, p: { ...p, materiais: { itens } } })
    expect(a.map(x => [x.nivel, x.irPara, x.acao])).toEqual([["perigo", "Materiais", "cobrar"], ["aviso", "Materiais", "pedir"]])
  })
  it("tarefa atrasada: aviso, leva às Tarefas", () => {
    const tarefas = [{ id: "t", projetoId: "p1", status: "A fazer", prazo: "2026-12-01" }, { id: "u", projetoId: "p1", status: "Feito", prazo: "2026-12-01" }, { id: "v", projetoId: "outro", status: "A fazer", prazo: "2026-12-01" }] as Tarefa[]
    expect(alertasDoProjeto({ ...base, tarefas })[0]).toMatchObject({ nivel: "aviso", titulo: "1 tarefa(s) atrasada(s)", irPara: "Tarefas" })
  })
  it("prazo do projeto vencido: perigo, menos concluído e cancelado", () => {
    expect(titulos(alertasDoProjeto({ ...base, p: { ...p, fim: "2026-12-02" } }))).toEqual(["perigo:Prazo do projeto vencido"])
    expect(alertasDoProjeto({ ...base, p: { ...p, fim: "2026-12-02", status: "Concluído" } })).toEqual([])
    expect(alertasDoProjeto({ ...base, p: { ...p, fim: "2026-12-02", status: "Cancelado" } })).toEqual([])
  })
  it("perigo antes de aviso, na ordem da tabela", () => {
    const a = alertasDoProjeto({ ...base, fin: finBase({ saldo: -1 }), tarefas: [{ id: "t", projetoId: "p1", status: "A fazer", prazo: "2026-01-01" }] as Tarefa[], fisico: { previsto: 50, realizado: 40 } })
    expect(titulos(a)).toEqual(["perigo:Saldo negativo", "perigo:Físico 10 p.p. atrás do planejado", "aviso:1 tarefa(s) atrasada(s)"])
  })
})

describe("rcsEmAprovacao", () => {
  it("só RC viva, sem pedido e com etapa pendente", () => {
    const l = rcsEmAprovacao([rc({ rc: "1" }), rc({ rc: "2", pedido: "45" }), rc({ rc: "3", eliminada: true }), rc({ rc: "4", pendentes: [] })], [], HOJE)
    expect(l.map(r => r.numero)).toEqual(["1"])
  })
  it("etapa: aguardando, ou Liberação + a primeira pendente", () => {
    expect(rcsEmAprovacao([rc({ aguardando: "GE com Ana" })], [], HOJE)[0].etapa).toBe("GE com Ana")
    expect(rcsEmAprovacao([rc({ pendentes: ["GC", "DC"] })], [], HOJE)[0].etapa).toBe("Liberação GC")
  })
  it("a mesma RC no SAP e no Zeev conta uma vez (a do SAP)", () => {
    const z = { id: "999001", processo: "Requisição de compras - CAPEX", aberta: true, rc: "0109990001", descritivo: "Trepanação" } as ZeevItem
    const l = rcsEmAprovacao([rc({ rc: "0109990001", criadaEm: "2026-11-01" })], [z], HOJE)
    expect(l).toHaveLength(1)
    expect(l[0].origem).toBe("SAP")
  })
  it("RC‑CAPEX aberta no Zeev sem RC no SAP entra; OS e fechadas não", () => {
    const zs = [
      { id: "1", processo: "Requisição de compras - CAPEX", aberta: true, descritivo: "Válvula\nmais", etapa: "Aprovação GE", comQuem: "Ana" },
      { id: "2", processo: "Requisição de compras - CAPEX", aberta: false },
      { id: "3", processo: "Autorização De Serviços OS", aberta: true },
    ] as ZeevItem[]
    const l = rcsEmAprovacao([], zs, HOJE)
    expect(l).toEqual([expect.objectContaining({ numero: "1", origem: "Zeev", descricao: "Válvula", comQuem: "Ana" })])
  })
  it("RC sem criadaEm: dias undefined, vai para o fim; não conta como perigo", () => {
    const l = rcsEmAprovacao([rc({ rc: "a" }), rc({ rc: "b", criadaEm: "2026-12-01" }), rc({ rc: "c", criadaEm: "2026-10-01" })], [], HOJE)
    expect(l.map(r => [r.numero, r.dias])).toEqual([["c", 63], ["b", 2], ["a", undefined]])
    const a = alertasDoProjeto({ ...base, fin: finBase({ rcs: [rc({ rc: "a" })] }) })
    expect(titulos(a)).toEqual(["aviso:1 RC(s) em aprovação"])
  })
})

describe("RC do Zeev no alerta", () => {
  it("RC-CAPEX aberta no Zeev conta mesmo sem coleta do SAP", () => {
    const z = { id: "9", processo: "Requisição de compras - CAPEX", aberta: true, aberturaEm: "2026-12-01" } as ZeevItem
    expect(titulos(alertasDoProjeto({ ...base, fin: finBase({ temDados: false }), zeev: [z] }))).toEqual(["aviso:1 RC(s) em aprovação"])
  })
})
