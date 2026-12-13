import { describe, expect, it } from "vitest"
import type { Projeto, ReportMensal, Snapshots, Tarefa } from "./tipos"
import type { Financeiro } from "./vinculos"
import { anexosDoRascunho, apoioDo, cfeEstimado, comprasDoProjeto, datasDoCronograma, destaqueDo, faltando, faroisAutomaticos, itensDoCliente, limitesMes, mesAnterior, reportEmHtml, rotuloMes, sugestoesDoMes } from "./reportMensal"

const base = { criadoEm: "2026-10-01T00:00:00Z", atualizadoEm: "2026-10-01T00:00:00Z" }
const projeto = (x: Partial<Projeto>): Projeto => ({ id: "p_1", nome: "Medição de gás", pep: "504-E.99.9.00002", ...base, ...x })
const tarefa = (x: Partial<Tarefa>): Tarefa => ({ id: `t_${Math.random().toString(36).slice(2)}`, titulo: "x", projetoId: "p_1", status: "A fazer", ...base, ...x })
const snaps: Snapshots = { sap: null, zeev: null, greendocs: null, alocados: null, engv10: null, outlook: null, rainbow: null, demandas: null, cronogramas: null }

describe("compras do projeto", () => {
  it("RCs (com o pedido quando já virou) e pedidos sem RC conhecida; mais recentes primeiro; marca as do mês", () => {
    const fin = {
      budget: 620000, real: 0, compromisso: 0, saldo: 0, consumoPct: 0, rcsAbertas: [], peps: [], temDados: true, moeda: undefined,
      rcs: [
        { rc: "101", item: "1", valor: 1000, moeda: "BRL", valorUsd: 200, criadaEm: "2026-10-05", pendentes: ["GE"], descricao: "Montagem" },
        { rc: "101", item: "2", valor: 500, moeda: "BRL", valorUsd: 100, criadaEm: "2026-10-05", pendentes: [] },
        { rc: "102", valor: 50, moeda: "USD", criadaEm: "2026-03-01", pendentes: [], pedido: "3600", descricao: "Skid" },
        { rc: "103", valor: 9, eliminada: true },
      ],
      pedidos: [{ pedido: "3600", descricao: "Skid de medição", fornecedor: "BRAVO", realUsd: 40, compromissoUsd: 10 }, { pedido: "3500", descricao: "Avulso", realUsd: 5 }],
    } as unknown as Financeiro
    const c = comprasDoProjeto(fin, "2026-10")
    expect(c.map(x => [x.numero, x.tipo, x.valor, x.noMes])).toEqual([["101", "rc", 300, true], ["3600", "pedido", 50, false], ["3500", "pedido", 5, false]])
    expect(c[0].situacao).toBe("RC em liberação (GE)")
    expect(c[1]).toMatchObject({ descricao: "Skid de medição", fornecedor: "BRAVO", situacao: "pedido (RC 102)" })
  })
})

describe("report mensal", () => {
  it("mês de referência é o que acabou; rótulo e limites do mês", () => {
    expect(mesAnterior("2026-11-03")).toBe("2026-10")
    expect(mesAnterior("2027-01-10")).toBe("2026-12")
    expect(rotuloMes("2026-10")).toBe("Outubro/2026")
    expect(limitesMes("2026-02")).toEqual({ ini: "2026-02-01", fim: "2026-02-28" })
  })

  it("sugere como entrega o que foi feito no mês e como próximo passo o que está aberto até o fim do mês seguinte", () => {
    const tarefas = [
      tarefa({ titulo: "Kick-off com a montadora", status: "Feito", concluidaEm: "2026-10-15T10:00:00Z" }),
      tarefa({ titulo: "Feita em setembro", status: "Feito", concluidaEm: "2026-09-30T10:00:00Z" }),
      tarefa({ titulo: "Plano de ataque", prazo: "2026-11-20" }),
      tarefa({ titulo: "Só em dezembro", prazo: "2026-12-10" }),
      tarefa({ titulo: "De outro projeto", projetoId: "p_2", status: "Feito", concluidaEm: "2026-10-10T10:00:00Z" }),
    ]
    const s = sugestoesDoMes(projeto({ fim: "2026-11-30" }), snaps, tarefas, "2026-10")
    expect(s.entregas).toEqual(["Kick-off com a montadora"])
    expect(s.proximos).toEqual(["Plano de ataque (até 20/11/2026)", "Conclusão do projeto prevista para 30/11/2026"])
  })

  it("aponta o que falta preencher", () => {
    expect(faltando(undefined)).toEqual(["tudo"])
    const r = { id: "r_1", projetoId: "p_1", mes: "2026-10", entregas: ["a"], proximos: [], status: { escopo: "verde", prazo: "verde" }, ...base } as ReportMensal
    expect(faltando(r)).toEqual(["próximos passos", "avanço físico"])
    expect(faltando({ ...r, status: { prazo: "verde" } })).toEqual(["próximos passos", "avanço físico"])
  })

  it("faróis automáticos: custo pelo over run, prazo pelos dias de atraso", () => {
    expect(faroisAutomaticos({ budget: 100, cfe: 100 }).custo).toBe("verde")
    expect(faroisAutomaticos({ budget: 100, cfe: 108 }).custo).toBe("amarelo")
    expect(faroisAutomaticos({ budget: 100, cfe: 111 }).custo).toBe("vermelho")
    expect(faroisAutomaticos({ baseline: "2026-04-29", tendencia: "2026-04-29" }).prazo).toBe("verde")
    expect(faroisAutomaticos({ baseline: "2026-04-29", tendencia: "2026-05-20" })).toMatchObject({ prazo: "amarelo", atraso: 21 })
    expect(faroisAutomaticos({ baseline: "2026-04-29", tendencia: "2026-07-01" }).prazo).toBe("vermelho")
    expect(faroisAutomaticos({})).toMatchObject({ custo: undefined, prazo: undefined })
  })

  it("CFE do SAP: real + compromisso (que já inclui as RCs), nunca abaixo do orçamento; o digitado vale mais", () => {
    const fin = { budget: 620000, real: 210000, compromisso: 280000, saldo: 130000, consumoPct: 0, pedidos: [], peps: [], rcsAbertas: [], temDados: true,
      rcs: [{ rc: "1", valor: 500000, moeda: "BRL", valorUsd: 98884.58 }, { rc: "2", valor: 250000, moeda: "BRL" }, { rc: "3", valor: 9, pedido: "45" }, { rc: "4", valor: 9, eliminada: true }] } as unknown as Financeiro
    const e = cfeEstimado(fin, 5)
    expect(e.rcsSemPedido).toBeCloseTo(98884.58 + 50000) // só para mostrar (a 2 sem US$ vira dólar pela PTAX)
    expect(e.cfe).toBe(620000) // 210k + 280k = 490k: abaixo do orçamento, vale o orçamento (RCs não somam de novo)
    const estourado = cfeEstimado({ ...fin, real: 400000 }, 5)
    expect(estourado.cfe).toBe(680000) // 400k + 280k passa do orçamento
    const projetos = [projeto({ clienteId: "c_1" })]
    const r = { id: "r_1", projetoId: "p_1", mes: "2026-10", cfe: 700000, status: { custo: "verde" }, ...base } as ReportMensal
    const [it] = itensDoCliente("c_1", projetos, [r], snaps, "2026-10")
    expect(it.cfe).toBe(700000)
    expect(it.status.custo).toBe("verde") // marcado à mão vale sobre o automático
  })

  it("só os projetos ativos do cliente; objetivos: do mês > do projeto > FAST no EngV10 > descrição", () => {
    const projetos = [projeto({ clienteId: "c_1", descricao: "descrição", fast: 7 }), projeto({ id: "p_2", clienteId: "c_2" }), projeto({ id: "p_3", clienteId: "c_1", arquivado: true })]
    const eng = { fasts: [{ numero: 7, titulo: "F", descricao: "resumo", businessCase: { secoes: [{ titulo: "Objetivo", texto: "objetivo do FAST" }] } }] } as unknown as Snapshots["engv10"]
    const itens = itensDoCliente("c_1", projetos, [], { ...snaps, engv10: eng }, "2026-10")
    expect(itens.map(i => i.projeto.id)).toEqual(["p_1"])
    expect(itens[0].objetivos).toBe("objetivo do FAST")
    expect(itensDoCliente("c_1", projetos, [], snaps, "2026-10")[0].objetivos).toBe("descrição")
    const comCampo = [projeto({ clienteId: "c_1", descricao: "descrição", objetivos: "escrito no projeto" })]
    expect(itensDoCliente("c_1", comCampo, [], snaps, "2026-10")[0].objetivos).toBe("escrito no projeto")
    // report antigo com a descrição copiada não conta; texto do mês, sim
    const r = (o: string) => [{ id: "r_0", projetoId: "p_1", mes: "2026-10", objetivos: o, ...base }] as ReportMensal[]
    expect(itensDoCliente("c_1", comCampo, r("descrição"), snaps, "2026-10")[0].objetivos).toBe("escrito no projeto")
    expect(itensDoCliente("c_1", comCampo, r("só em outubro"), snaps, "2026-10")[0].objetivos).toBe("só em outubro")
  })

  it("corpo do e-mail: assunto, título do projeto, faróis, listas e texto escapado", () => {
    const r = { id: "r_1", projetoId: "p_1", mes: "2026-10", entregas: ["Skid <recebido>"], proximos: ["Montagem"], status: { escopo: "verde" }, fisico: { previsto: 40, realizado: 35.4 }, ...base } as ReportMensal
    const itens = itensDoCliente("c_1", [projeto({ clienteId: "c_1", responsavel: "Ana Souza" })], [r], snaps, "2026-10")
    const { assunto, html } = reportEmHtml({ id: "c_1", nome: "Energia", ...base }, "2026-10", itens, { comAnexo: true })
    expect(assunto).toBe("Report mensal de projetos – Energia – Outubro/2026")
    expect(html).toContain("504-E.99.9.00002 – Medição de gás")
    expect(html).toContain("Skid &lt;recebido&gt;")
    expect(html).toContain("previsto 40% · realizado 35%")
    expect(html).toContain("Sem ocorrência")
    expect(html).toContain("está em anexo")
  })
})

describe("datas do projeto pelo cronograma", () => {
  it("linha de base primeiro; sem ela, as datas atuais", () => {
    expect(datasDoCronograma({ inicioBaseline: "2025-02-01", inicio: "2025-02-10", baseline: "2026-07-07", tendencia: "2027-02-02" })).toEqual({ inicio: "2025-02-01", fim: "2026-07-07", deLinhaDeBase: true })
    expect(datasDoCronograma({ inicio: "2025-02-10", tendencia: "2027-02-02" })).toEqual({ inicio: "2025-02-10", fim: "2027-02-02", deLinhaDeBase: false })
    expect(datasDoCronograma(undefined)).toEqual({ deLinhaDeBase: false })
  })
})

describe("destaque e pedidos ao cliente", () => {
  it("destaque: o escrito, senão a 1ª entrega; apoio sem linhas vazias; e-mail com o quadro no topo", () => {
    expect(destaqueDo({ entregas: ["Skid entregue"] })).toBe("Skid entregue")
    expect(destaqueDo({ destaque: "  Teste de aceitação ok ", entregas: ["Skid entregue"] })).toBe("Teste de aceitação ok")
    expect(apoioDo({ apoio: ["Liberar área", " ", ""] })).toEqual(["Liberar área"])
    const p = projeto({ clienteId: "c_1" })
    const r = { id: "r_1", projetoId: "p_1", mes: "2026-10", entregas: ["Skid entregue"], apoio: ["Liberar a área <G1>"], ...base } as ReportMensal
    const { html } = reportEmHtml({ id: "c_1", nome: "Energia", ...base } as never, "2026-10", itensDoCliente("c_1", [p], [r], snaps, "2026-10"))
    expect(html.indexOf("Precisamos de vocês")).toBeLessThan(html.indexOf("Medição de gás"))
    expect(html).toContain("Liberar a área &lt;G1&gt;")
    expect(html).toContain("<b>Destaque do mês:</b> Skid entregue")
  })
  it("markdown nos textos sai formatado no e-mail e continua escapado (07/12/2026)", () => {
    const p = projeto({ clienteId: "c_1" })
    const r = { id: "r_1", projetoId: "p_1", mes: "2026-10", destaque: "**Skid** entregue", entregas: ["*Teste* <ok>"], riscos: "# Prazo\n- fornecedor", apoio: ["**Liberar** área"], ...base } as ReportMensal
    const { html } = reportEmHtml({ id: "c_1", nome: "Energia", ...base } as never, "2026-10", itensDoCliente("c_1", [p], [r], snaps, "2026-10"))
    expect(html).toContain("<b>Destaque do mês:</b> <b>Skid</b> entregue")
    expect(html).toContain("<li><i>Teste</i> &lt;ok&gt;</li>")
    expect(html).toContain('<b style="color:#2E7D32">Prazo</b><br>• fornecedor')
    expect(html).toContain("<b>Liberar</b> área")
    expect(html).not.toContain("**")
  })
  it("compra de RC em R$ numa carteira em US$ guarda o valor original", () => {
    const fin = { budget: 1, real: 0, compromisso: 0, saldo: 0, consumoPct: 0, rcsAbertas: [], peps: [], temDados: true, pedidos: [],
      rcs: [{ rc: "101", valor: 500000, moeda: "BRL", valorUsd: 98884.58, criadaEm: "2026-10-20", pendentes: [] }] } as unknown as Financeiro
    expect(comprasDoProjeto(fin, "2026-10")[0]).toMatchObject({ valor: 98884.58, original: { valor: 500000, moeda: "BRL" } })
  })
})

describe("anexosDoRascunho", () => {
  it("anexa o caminho inteiro que o PC devolve", () => {
    expect(anexosDoRascunho("\\\\pc\\Report Mensal\\R.pptx")).toEqual(["\\\\pc\\Report Mensal\\R.pptx"])
    expect(anexosDoRascunho("/home/p/Report Mensal/R.pptx")).toEqual(["/home/p/Report Mensal/R.pptx"])
  })
  it("sem anexo quando a nuvem só dá o nome (ou nada)", () => {
    expect(anexosDoRascunho("R.pptx")).toEqual([])
    expect(anexosDoRascunho("")).toEqual([])
  })
})
