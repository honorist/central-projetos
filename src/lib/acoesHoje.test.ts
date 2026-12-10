import { describe, expect, it } from "vitest"
import type { Projeto, Snapshots, Tarefa } from "./tipos"
import type { PedidoVisita } from "./orientacoes"
import { acoesDoHoje, acoesTiradas, agruparPorPessoa, agruparPorSistema, montarCobrancaAcoes } from "./acoesHoje"

const base = { criadoEm: "2026-10-01T00:00:00Z", atualizadoEm: "2026-10-01T00:00:00Z" }
const HOJE = "2026-11-28"
const projetos = [{ id: "p1", nome: "Reforma da casa de bombas", pep: "504-E.99.9.00002", ...base }] as Projeto[]
const snaps = {
  sap: { data: HOJE, coletadoEm: "", ok: true, peps: [{ pep: "504-E.99.9.00002", budget: 100, real: 1, compromisso: 1 }], rcs: [
    { rc: "1", pep: "504-E.99.9.00002.01", valor: 560000, pendentes: ["GE"], aguardando: "GE com RENATO AUGUSTO QUINTELA", statusMe5a: "N", criadaEm: "2026-09-07" },
    { rc: "2", pep: "504-E.99.9.00002.01", valor: 250000, pendentes: [], liberadas: ["GE"], statusMe5a: "A", criadaEm: "2026-10-09" },
  ] },
  greendocs: { data: HOJE, coletadoEm: "", ok: true, termos: [], itens: [
    { item: "000-U-XXX-0108", rev: "1", titulo: "Termo de Encerramento - NR20", tipo: "TEP", etapa: "Aprovação Adicional Especialistas", comQuem: "Denise Rocha dos Anjos", diasParado: 169, docId: 940584, bloco: "B" },
    { item: "999-115-10052", rev: "2", titulo: "Planta de detalhes", etapa: "[DE] Aprovação", diasParado: 4, docId: 1, bloco: "A" },
  ] },
} as unknown as Snapshots
const tarefa = (x: Partial<Tarefa>) => ({ id: "t1", titulo: "Cobrar ART", status: "A fazer", ...base, ...x }) as Tarefa

describe("o que pede ação na Hoje", () => {
  const acoes = acoesDoHoje({ projetos, snaps, tarefas: [tarefa({ prazo: "2026-11-20", projetoId: "p1" }), tarefa({ id: "t2", status: "Feito" })], hoje: HOJE })

  it("junta RCs, GreenDocs e To-do, do mais parado para o mais recente", () => {
    expect(acoes.map(a => a.chave)).toEqual(["gd:940584:1", "rc:1:", "rc:2:", "todo:t1", "gd:1:2"])
  })
  it("RC esperando: com quem libera (pessoa); RC liberada sem pedido: com Suprimentos (área)", () => {
    const [esperando, semPedido] = acoes.filter(a => a.tipo === "rc")
    expect(esperando).toMatchObject({ com: "Renato Augusto Quintela", area: false, situacao: "esperando liberação GE", dias: 82 })
    expect(semPedido).toMatchObject({ com: "Suprimentos", area: true, situacao: "em cotação, sem pedido" })
  })
  it("GreenDocs: termo que criei fica com quem segura; o que está comigo fica com você", () => {
    expect(acoes.find(a => a.chave === "gd:940584:1")).toMatchObject({ com: "Denise Rocha dos Anjos", comVoce: false, situacao: "aprovação de Especialistas (TEP)" })
    expect(acoes.find(a => a.chave === "gd:1:2")).toMatchObject({ comVoce: true, situacao: "Aprovação" })
  })
  it("To-do: só as abertas; dias = atraso; projeto pelo nome", () => {
    expect(acoes.filter(a => a.tipo === "todo")).toHaveLength(1)
    expect(acoes.find(a => a.tipo === "todo")).toMatchObject({ dias: 8, projeto: "Reforma da casa de bombas", comVoce: true })
  })
  it("por pessoa: Com você primeiro, depois quem tem o item mais antigo", () => {
    expect(agruparPorPessoa(acoes).map(g => [g.titulo, g.acoes.length, g.area])).toEqual([["Com você", 2, false], ["Denise Rocha dos Anjos", 1, false], ["Renato Augusto Quintela", 1, false], ["Suprimentos", 1, true]])
  })
  it("por sistema: RC, GreenDocs e To-do (Zeev vazio some; To-do fica mesmo vazio)", () => {
    expect(agruparPorSistema(acoes).map(g => [g.chave, g.acoes.length])).toEqual([["rc", 2], ["gd", 2], ["todo", 1]])
    expect(agruparPorSistema([]).map(g => g.chave)).toEqual(["todo"])
  })
})

describe("cobrança de quem segura", () => {
  const acoes = acoesDoHoje({ projetos, snaps, tarefas: [], hoje: HOJE })
  it("pessoa: Para pelo cadastro; um item no assunto", () => {
    const c = montarCobrancaAcoes("Denise Rocha dos Anjos", acoes.filter(a => a.com === "Denise Rocha dos Anjos"), { area: false, cadastro: [{ id: "x", nome: "Denise Rocha dos Anjos", email: "denise@exemplo.com", ...base }] as never })
    expect(c.para).toBe("denise@exemplo.com")
    expect(c.assunto).toBe("Pendência: 000-U-XXX-0108 rev 1 · Termo de Encerramento - NR20")
    expect(c.html).toContain("Prezado(a) Denise,")
  })
  it("área: Para em branco e aviso", () => {
    const c = montarCobrancaAcoes("Suprimentos", acoes.filter(a => a.com === "Suprimentos"), { area: true })
    expect(c.para).toBe("")
    expect(c.aviso).toMatch(/Suprimentos é uma área/)
    expect(c.html).toContain("Prezados,")
  })
})

describe("recobrança na Hoje (29/11/2026)", () => {
  it("o e-mail começa retomando a cobrança anterior", () => {
    const acao = { chave: "rc:1", tipo: "rc", titulo: "RC 1", situacao: "aguardando", dias: 3, area: false } as unknown as Parameters<typeof montarCobrancaAcoes>[1][number]
    const c = montarCobrancaAcoes("Fulano", [acao], { area: false, anterior: { em: "2026-11-25T13:00:00.000Z", assunto: "Pendência: RC 1" } })
    expect(c.html).toContain("Retomando o e-mail de 25/11 sobre Pendência: RC 1.")
    expect(montarCobrancaAcoes("Fulano", [acao], { area: false }).html).not.toContain("Retomando")
  })
})

describe("tarefa delegada, Zeev sem responsável e e-mails na Hoje (29/11/2026)", () => {
  const zeev = { historico: [{ id: "800001", processo: "PROCESSO X", descritivo: "Algo", etapasZeev: [{ etapa: "T01 - Analisar", inicio: "2026-11-20 10:00", aberta: true }] }], tarefas: [], solicitacoes: [{ id: "800001", processo: "PROCESSO X", situacao: "Em andamento" }] }
  const outlook = { emails: [
    { id: "e1", de: "Fulano Qualquer", assunto: "Assunto 1", recebido: "2026-11-27T10:00:00" },
    { id: "e2", de: "Bruno Henrique Costa", assunto: "Assunto 2", recebido: "2026-11-20T10:00:00" },
    { id: "e3", de: "Carla Dias Moura", assunto: "Assunto 3", recebido: "2026-11-25T10:00:00" },
    { id: "e4", de: "Outro", assunto: "Descartado", recebido: "2026-11-28T10:00:00" },
  ], agenda: [] }
  const s = { ...snaps, zeev, outlook } as unknown as Snapshots
  const acoes = acoesDoHoje({ projetos, snaps: s, tarefas: [tarefa({ id: "t9", titulo: "Mandar ART", responsavel: "Beltrano Silva" }), tarefa({ id: "t8", titulo: "Minha", responsavel: "Ana Souza" })], hoje: HOJE, descartes: [{ tipo: "email", chave: "e4" }] as never })

  it("tarefa com responsável que não é você: com ele, tem Cobrar; responsável você: com você", () => {
    expect(acoes.find(a => a.chave === "todo:t9")).toMatchObject({ comVoce: false, com: "Beltrano Silva", area: false })
    expect(acoes.find(a => a.chave === "todo:t8")).toMatchObject({ comVoce: true })
  })
  it("Zeev sem responsável: não fica com você e não tem com quem", () => {
    const z = acoes.find(a => a.chave === "zeev:800001")
    expect(z).toMatchObject({ comVoce: false })
    expect(z?.com).toBeUndefined()
    expect(z?.situacao).toMatch(/sem responsável identificado/)
  })
  it("e-mails saíram da lista (pedido do usuário, 02/12/2026)", () => {
    expect(acoes.filter(a => a.tipo === "email")).toEqual([])
    expect(agruparPorSistema(acoes).map(g => g.chave)).not.toContain("email")
  })
  it("tirado da lista não volta; os tirados aparecem para pôr de volta", () => {
    const args = { projetos, snaps: s, tarefas: [], hoje: HOJE }
    const tirada = [{ tipo: "acao-hoje", chave: "zeev:800001" }] as never
    expect(acoesDoHoje({ ...args, descartes: tirada }).find(a => a.chave === "zeev:800001")).toBeUndefined()
    expect(acoesTiradas({ ...args, descartes: tirada }).map(a => a.chave)).toEqual(["zeev:800001"])
    expect(acoesTiradas({ ...args, descartes: [] })).toEqual([])
  })
})

describe("pedidos de visita nas Pendências (08/12/2026)", () => {
  const hoje = "2026-12-08"
  const v = (id: string, estado: PedidoVisita["estado"], dataInicio: string, dataFim?: string) => ({ id, criadoEm: "2026-12-01T10:00:00Z", atualizadoEm: "", empresa: "Empresa X", dataInicio, dataFim: dataFim ?? dataInicio, horarioEntrada: "08:00", horarioSaida: "17:00", refeicao: false, motivo: "m", visitantes: [{ nome: "Ana Souza" }], estado }) as unknown as PedidoVisita
  const dos = (visitas: PedidoVisita[]) => acoesDoHoje({ projetos: [], snaps: {} as Snapshots, tarefas: [], hoje, visitas }).filter(a => a.tipo === "visita")

  it("novo: com você, preparar no Zeev", () => {
    expect(dos([v("a", "novo", "2026-12-10")])).toMatchObject([{ chave: "visita:a", comVoce: true, situacao: "10/12/2026, 08:00 às 17:00, preparar no Zeev" }])
  })
  it("preparado continua na lista, aguardando liberação, com o Zeev", () => {
    expect(dos([v("b", "preparado", "2026-12-10")])).toMatchObject([{ chave: "visita:b", comVoce: false, com: "Zeev", area: true, situacao: "10/12/2026, 08:00 às 17:00, aguardando liberação no Zeev" }])
  })
  it("liberado e descartado saem", () => {
    expect(dos([v("c", "liberado", "2026-12-10"), v("d", "descartado", "2026-12-10")])).toEqual([])
  })
  it("preparado de visita que já passou sai; em andamento (dataFim) fica", () => {
    expect(dos([v("e", "preparado", "2026-12-05"), v("f", "preparado", "2026-12-05", "2026-12-09"), v("g", "preparado", "2026-12-08")]).map(a => a.chave).sort()).toEqual(["visita:f", "visita:g"])
  })
  it("tirar da lista (descarte) vale para os dois estados", () => {
    const descartes = [{ tipo: "acao-hoje", chave: "visita:b" }] as never
    expect(acoesDoHoje({ projetos: [], snaps: {} as Snapshots, tarefas: [], hoje, visitas: [v("b", "preparado", "2026-12-10")], descartes })).toEqual([])
  })
})

describe("pedido de RC em aprovação fica nas pendências (09/12/2026)", () => {
  const sap = (lib: Record<string, unknown>) => ({ ...snaps, sap: { ...snaps.sap, rcs: [
    { rc: "7", pep: "504-E.99.9.00002.01", valor: 1000, moeda: "BRL", pendentes: [], liberadas: ["GE"], statusMe5a: "B", pedido: "3700000001", criadaEm: "2026-11-20", descricao: "Serviço de teste" },
    { rc: "8", pep: "504-E.99.9.00002.01", valor: 500, moeda: "BRL", statusMe5a: "B", pedido: "3700000002", criadaEm: "2026-11-21" },
  ], liberacaoPedidos: lib } }) as unknown as Snapshots
  it("pedido com etapa pendente aparece com quem libera; pedido liberado não aparece", () => {
    const acoes = acoesDoHoje({ projetos, snaps: sap({
      "3700000001": { memorizado: false, liberadas: [], pendentes: ["27"], aguardando: "27 com ANA TESTE", conferidaEm: "2026-12-09" },
      "3700000002": { memorizado: false, liberadas: ["27"], pendentes: [], conferidaEm: "2026-12-09" },
    }), tarefas: [], hoje: "2026-12-09" })
    const p = acoes.filter(a => a.chave.startsWith("pedido:"))
    expect(p).toHaveLength(1)
    expect(p[0]).toMatchObject({ chave: "pedido:3700000001", tipo: "rc", codigo: "RC 7", com: "Ana Teste", area: false, comVoce: false, situacao: "virou pedido 3700000001, em aprovação 27", titulo: "Serviço de teste" })
  })
  it("pedido memorizado fica com Suprimentos; pedido ainda não conferido não inventa pendência", () => {
    const acoes = acoesDoHoje({ projetos, snaps: sap({ "3700000001": { memorizado: true, liberadas: [], pendentes: [], conferidaEm: "2026-12-09" } }), tarefas: [], hoje: "2026-12-09" })
    expect(acoes.filter(a => a.chave.startsWith("pedido:")).map(a => [a.chave, a.com])).toEqual([["pedido:3700000001", "Suprimentos"]])
  })
})

describe("RC que virou pedido: vale o valor do pedido (10/12/2026)", () => {
  it("pedido com valor diferente da RC: a situação mostra os dois", () => {
    const s = { ...snaps, sap: { ...snaps.sap, rcs: [
      { rc: "7", pep: "504-E.99.9.00002.01", valor: 1000, moeda: "BRL", statusMe5a: "B", pedido: "3700000001", criadaEm: "2026-11-20" },
    ], liberacaoPedidos: { "3700000001": { memorizado: false, liberadas: [], pendentes: ["27"], conferidaEm: "2026-12-09" } },
    statusPedidos: { "3700000001": { pedido: "3700000001", moeda: "BRL", situacao: "aberto", sobra: 0, conferidoEm: "2026-12-10", itens: [{ item: "1", valor: 1250, eliminado: false, remessaFinal: false, faturaFinal: false, entregue: 0 }] } } } } as unknown as Snapshots
    const a = acoesDoHoje({ projetos, snaps: s, tarefas: [], hoje: "2026-12-10" }).find(x => x.chave === "pedido:3700000001")
    expect(a?.situacao?.replace(/\s/g, " ")).toBe("virou pedido 3700000001, em aprovação 27; valor do pedido R$ 1.250,00, a RC era R$ 1.000,00")
    expect(a?.valor?.brl).toBe(1250)
  })
})
