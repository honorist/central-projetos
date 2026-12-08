import { describe, expect, it } from "vitest"
import type { DiaSap, GdItem, Projeto, SnapshotGreendocs, SnapshotSap, SnapshotZeev, StatusPessoa, ZeevItem } from "./tipos"
import { mudancasGreendocs, mudancasSap, mudancasZeev } from "./mudancas"
import { curvaDoProjeto, paradasPorLiberador, previsaoEstouro, rcsParadas } from "./sap-serie"
import { mapaParados, numeroDaRevisao, retrabalhoPorEmpresa } from "./greendocs"
import { contratosDasOs, etapaAcimaDoNormal, linhasRepetidas, tempoTipicoEtapas } from "./zeev"
import { zeevDoProjeto } from "./vinculos"
import { pautaSegunda, relatorioSemanal } from "./relatorio"

const base = { coletadoEm: "", ok: true, erro: null }
const P = { id: "p_1", nome: "Termopares CR2", pep: "504-E.99.9.00004", centrosCusto: ["2BR0405532"], criadoEm: "", atualizadoEm: "" } as Projeto

describe("o que mudou desde ontem", () => {
  it("Zeev: aberta, andou de etapa, finalizada e tarefa nova", () => {
    const ontem = { ...base, data: "2026-10-22", solicitacoes: [], tarefas: [], historico: [{ id: "1", aberta: true, etapa: "T03" }, { id: "2", aberta: true, etapa: "T05" }] } as SnapshotZeev
    const hoje = { ...base, data: "2026-10-23", solicitacoes: [], tarefas: [{ id: "9", titulo: "T10 - Informar dados" }], historico: [{ id: "1", aberta: true, etapa: "T04", comQuem: "A" }, { id: "2", aberta: false, situacao: "Concluído", processo: "OS" }, { id: "3", aberta: true, titulo: "Nova OS" }] } as SnapshotZeev
    expect(mudancasZeev(hoje, ontem).map(m => m.texto)).toEqual([
      "#1 T03 → T04 (com A)", "#2 finalizada (Concluído): OS", "#3 aberta: Nova OS", "Tarefa nova com você: #9 T10 - Informar dados",
    ])
  })
  it("Zeev: a que ficou sem resposta do Zeev não aparece como finalizada (08/12/2026)", () => {
    const ontem = { ...base, data: "2026-12-07", solicitacoes: [], tarefas: [], historico: [{ id: "1", aberta: true, etapa: "T03" }] } as SnapshotZeev
    const hoje = { ...base, data: "2026-12-08", solicitacoes: [], tarefas: [], historico: [{ id: "1", aberta: false, situacao: "Situação desconhecida", situacaoDesconhecidaDesde: "2026-11-30", processo: "OS" }] } as SnapshotZeev
    expect(mudancasZeev(hoje, ontem).map(m => m.texto)).toEqual(["#1 sem resposta do Zeev desde 30/11/2026, saiu do andamento: OS"])
  })
  it("SAP: RC liberada, virou pedido e PEP com valor novo", () => {
    const ontem = { ...base, data: "1", peps: [{ pep: "X", real: 0, compromisso: 0 }], rcs: [{ rc: "1", valor: 0, pendentes: ["GE", "GC"] }, { rc: "2", valor: 0 }] } as SnapshotSap
    const hoje = { ...base, data: "2", peps: [{ pep: "X", real: 5000, compromisso: 0 }], rcs: [{ rc: "1", valor: 0, pendentes: ["GC"] }, { rc: "2", valor: 0, pedido: "45" }] } as SnapshotSap
    expect(mudancasSap(hoje, ontem).map(m => m.texto)).toEqual(["RC 1 liberada em GE (falta GC)", "RC 2 virou pedido 45", "PEP X: +5.000 em real + compromisso"])
  })
  it("GreenDocs: mudou de etapa e saiu das pendências", () => {
    const ontem = { ...base, data: "1", itens: [{ item: "D1", etapa: "Análise" }, { item: "D2", etapa: "Aprovação" }] } as SnapshotGreendocs
    const hoje = { ...base, data: "2", itens: [{ item: "D1", etapa: "Aprovação", comQuem: "B" }] } as SnapshotGreendocs
    expect(mudancasGreendocs(hoje, ontem).map(m => m.tipo)).toEqual(["andou", "saiu"])
  })
})

const serie: DiaSap[] = [
  { data: "2026-09-01", peps: [{ pep: "504-E.99.9.00004", budget: 100000, real: 10000, compromisso: 10000 }], rcs: [{ rc: "7", pendentes: ["GE"], aguardando: "GE com Fulano" }] },
  { data: "2026-09-11", peps: [{ pep: "504-E.99.9.00004", budget: 100000, real: 20000, compromisso: 20000 }], rcs: [{ rc: "7", pendentes: ["GE"], aguardando: "GE com Fulano" }] },
  { data: "2026-09-21", peps: [{ pep: "504-E.99.9.00004", budget: 100000, real: 30000, compromisso: 30000 }], rcs: [{ rc: "7", pendentes: ["GE"], aguardando: "GE com Fulano", valorUsd: 500 }] },
]

describe("SAP no tempo", () => {
  it("curva do projeto e previsão de quando o saldo zera", () => {
    const c = curvaDoProjeto(serie, P)
    expect(c.map(x => x.saldo)).toEqual([80000, 60000, 40000])
    // 40.000 em 20 dias = 2.000/dia; faltam 40.000 -> 20 dias
    expect(previsaoEstouro(c)).toMatchObject({ porDia: 2000, data: "2026-10-11", jaEstourou: false })
  })
  it("RC parada: há quantos dias com o mesmo liberador", () => {
    const r = rcsParadas(serie, "2026-09-25")
    expect(r[0]).toMatchObject({ rc: "7", com: "GE com Fulano", desde: "2026-09-01", dias: 24 })
    expect(paradasPorLiberador(r)[0]).toMatchObject({ com: "Fulano", rcs: 1, maxDias: 24, valorUsd: 500 })
  })
})

describe("GreenDocs", () => {
  const itens = [
    { item: "A", rev: "0", fornecedor: "Contratada Exemplo", etapa: "Análise", comQuem: "Ana", diasParado: 3 },
    { item: "B", rev: "2", fornecedor: "Contratada Exemplo", etapa: "Reprovado - corrigir", comQuem: "Ana", diasParado: 9 },
    { item: "C", rev: "B", fornecedor: "X", etapa: "Aprovação", comQuem: "Bia", diasParado: 1 },
  ] as GdItem[]
  it("retrabalho por empresa e revisão em número", () => {
    expect([numeroDaRevisao("0"), numeroDaRevisao("B"), numeroDaRevisao("3")]).toEqual([0, 1, 3])
    expect(retrabalhoPorEmpresa(itens)[0]).toMatchObject({ empresa: "Contratada Exemplo", itens: 2, revMedia: 1, comRevisao: 1, reprovados: 1 })
  })
  it("mapa de parados por pessoa e etapa", () => {
    const m = mapaParados(itens)
    expect(m.pessoas).toEqual(["Ana", "Bia"])
    expect(m.celula("Ana", "Reprovado - corrigir")).toEqual({ n: 1, maxDias: 9 })
  })
  it("mapa de parados: etapa final que a origem já fechou não conta, mesmo sem a marca de concluído (08/12/2026)", () => {
    const m = mapaParados([...itens,
      { item: "D", etapa: "[DE] Liberado", comQuem: "Caio", diasParado: 30 },
      { item: "E", etapa: "[DOC] Aprovado", comQuem: "Caio", diasParado: 30 },
      { item: "F", etapa: "[DE] Cancelado", comQuem: "Caio", diasParado: 30 },
    ] as GdItem[])
    expect(m.pessoas).toEqual(["Ana", "Bia"])
  })
  it("pauta de segunda: só quem tem pendência na varredura, o mais antigo primeiro", () => {
    const pessoa = (nome: string, dias: number[]) => ({ nome, itensPendentes: dias.map((d, i) => ({ item: `${nome}-${i}`, etapa: "Análise", dias: d })) }) as unknown as StatusPessoa
    const p = pautaSegunda([pessoa("Bia", [1]), pessoa("Caio", []), pessoa("Ana", [3, 9])])
    expect(p.map(x => [x.nome, x.docs.map(d => d.dias), x.maisAntigo])).toEqual([["Ana", [9, 3], 9], ["Bia", [1], 1]])
  })
})

const os = (id: string, campos: [string, string][], extra: Partial<ZeevItem> = {}): ZeevItem => ({
  id, processo: "AUTORIZAÇÃO DE SERVIÇOS OS", aberta: true, formulario: [{ bloco: "x", campos: campos.map(([rotulo, valor]) => ({ rotulo, valor })) }], ...extra,
})

describe("Zeev: tempo das etapas, contratos, repetidos e ligação com o projeto", () => {
  it("mediana da etapa e a aberta acima do normal", () => {
    const fechada = (id: string, ini: string, fim: string) => os(id, [], { etapasZeev: [{ etapa: "T05 - Abrir RC", inicio: ini, fim }] })
    const hist = [fechada("1", "2026-10-01 08:00", "2026-10-02 08:00"), fechada("2", "2026-10-01 08:00", "2026-10-03 08:00"), fechada("3", "2026-10-01 08:00", "2026-10-04 08:00")]
    const tip = tempoTipicoEtapas(hist)
    expect(tip.get("os|T05")).toEqual({ mediana: 2, casos: 3 })
    const aberta = os("4", [], { etapasZeev: [{ etapa: "T05 - Abrir RC", inicio: "2026-10-10 08:00", aberta: true }] })
    expect(etapaAcimaDoNormal(aberta, tip, "2026-10-20")).toMatchObject({ dias: 10, mediana: 2, acima: true })
  })
  it("saldo do contrato: o da OS mais nova", () => {
    const c = contratosDasOs([
      os("10", [["Número de contrato", "46"], ["Nome da empresa", "1 - RIO"], ["Limite contrato", "1.000,00"], ["Novo saldo", "800,00"]]),
      os("20", [["Número de contrato", "46"], ["Limite contrato", "1.000,00"], ["Novo saldo", "300,00"]]),
    ])
    expect(c[0]).toMatchObject({ contrato: "46", contratada: "RIO", limite: 1000, saldo: 300, atualizadoPor: "20" })
    expect(c[0].os).toHaveLength(2)
  })
  it("OS de situação desconhecida no contrato vem marcada, não como fechada (08/12/2026)", () => {
    const c = contratosDasOs([os("10", [["Número de contrato", "46"]], { aberta: false, situacao: "Situação desconhecida", situacaoDesconhecidaDesde: "2026-11-30" })])
    expect(c[0].os[0]).toMatchObject({ id: "10", aberta: false, desconhecida: true })
  })
  it("linhas repetidas na proposta", () => {
    expect([...linhasRepetidas([["cabo", "10"], ["eletroduto", "5"], ["Cabo", "10"]])].sort()).toEqual([0, 2])
  })
  it("OS ligada ao projeto pelo centro de custo do formulário", () => {
    const z = { ...base, data: "", solicitacoes: [], tarefas: [], historico: [os("5", [["Centro de Custo", "2BR0405532 - Máquinas de Secagem L2"]]), os("6", [["Centro de Custo", "2BR0000000 - Outro"]])] } as SnapshotZeev
    expect(zeevDoProjeto(P, z, []).map(x => x.id)).toEqual(["5"])
  })
})

describe("relatório semanal", () => {
  it("só projetos com algo a dizer; tarefa que vence entra", () => {
    const snaps = { sap: null, zeev: null, greendocs: null, alocados: null, engv10: null, outlook: null, rainbow: null, demandas: null, cronogramas: null }
    const r = relatorioSemanal([P], snaps, [{ id: "t_1", titulo: "Emitir RC", projetoId: "p_1", status: "A fazer", prazo: "2026-10-25", criadoEm: "", atualizadoEm: "" }], "2026-10-23")
    expect(r[0].vence).toEqual(["Emitir RC (prazo 25/10/2026)"])
  })
})
