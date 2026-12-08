import { describe, expect, it } from "vitest"
import { cadeia, datasDaTarefa, etapaAtual, filtrar, finalizada, seloSituacao, grupoDe, numeroBR, partesEtapa, reais, resumoOs, resumoRc, situacaoRc } from "./zeev"
// @ts-expect-error módulo .mjs sem tipos (script de gravação)
import { juntarHistoricoZeev } from "../../scripts/gravar-snapshot.mjs"

describe("memória do Zeev", () => {
  it("une sem perder: o que não veio hoje fica, a RC achada antes não some", () => {
    const anterior = { data: "2026-10-21", historico: [{ id: "1", processo: "OS", rc: "", primeiraVez: "2026-10-01" }, { id: "2", processo: "RC", rc: "109999006" }] }
    const h = juntarHistoricoZeev(anterior, [{ id: "2", processo: "RC", rc: "" }, { id: "3", processo: "OPA" }], "2026-10-22")
    expect(h.map((x: { id: string }) => x.id)).toEqual(["3", "2", "1"])
    expect(h.find((x: { id: string }) => x.id === "2")).toMatchObject({ rc: "109999006", ultimaVez: "2026-10-22", primeiraVez: "2026-10-21" })
    expect(h.find((x: { id: string }) => x.id === "1")).toMatchObject({ primeiraVez: "2026-10-01" })
  })
})
import type { SnapshotSap, ZeevItem } from "./tipos"

const sap = {
  data: "2026-10-22", coletadoEm: "", ok: true, erro: null, peps: [],
  rcs: [
    { rc: "109999006", valor: 250000, pendentes: ["GE", "GC"], aguardando: "GE com Renato Augusto Quintela" },
    { rc: "109999005", valor: 500000, eliminada: true },
    { rc: "109999004", valor: 1000, pedido: "4500012345" },
  ],
  pedidos: [{ pedido: "4500012345", fornecedor: "BRAVO", compromissoUsd: 100, rcs: ["109999004"] }],
} as unknown as SnapshotSap

describe("cadeia Zeev -> RC -> pedido", () => {
  it("RC aguardando liberação mostra quem está com ela", () => {
    const c = cadeia({ id: "1", rc: "109999006" }, sap)
    expect(c.situacaoRc).toBe("aguardando GE com Renato Augusto Quintela")
    expect(c.pedidos).toEqual([])
  })
  it("RC com pedido traz o pedido e o fornecedor", () => {
    const c = cadeia({ id: "2", rc: "109999004" }, sap)
    expect(c.situacaoRc).toBe("com pedido")
    expect(c.pedidos[0]).toMatchObject({ pedido: "4500012345", fornecedor: "BRAVO" })
  })
  it("RC eliminada e RC que o SAP não conhece", () => {
    expect(situacaoRc(sap.rcs.filter(r => r.rc === "109999005"))).toBe("eliminada")
    expect(cadeia({ id: "3", rc: "109999999" }, sap).itensRc).toEqual([])
  })
})

describe("filtrar", () => {
  const lista: ZeevItem[] = [
    { id: "10", processo: "REQUISIÇÃO DE COMPRAS - CAPEX", aberta: true, rc: "109999006" },
    { id: "30", processo: "ACESSO VISITANTES", aberta: false },
    { id: "20", processo: "REQUISIÇÃO DE COMPRAS - CAPEX", aberta: false },
  ]
  it("ordena do mais novo e filtra situação, compras e texto", () => {
    expect(filtrar(lista).map(z => z.id)).toEqual(["30", "20", "10"])
    expect(filtrar(lista, { situacao: "andamento" }).map(z => z.id)).toEqual(["10"])
    expect(filtrar(lista, { soCompras: true }).map(z => z.id)).toEqual(["20", "10"])
    expect(filtrar(lista, { texto: "109999006" }).map(z => z.id)).toEqual(["10"])
    expect(filtrar(lista, { grupo: "outros" }).map(z => z.id)).toEqual(["30"])
  })
  it("selo da situação: a desconhecida fica em aviso (não verde de finalizada) e diz desde quando", () => {
    expect(seloSituacao({ id: "1", aberta: true })).toEqual({ texto: "Em andamento", tom: "andamento" })
    expect(seloSituacao({ id: "1", aberta: false, situacao: "Cancelado" })).toEqual({ texto: "Cancelado", tom: "perigo" })
    expect(seloSituacao({ id: "1", aberta: false, situacao: "Aprovado" })).toEqual({ texto: "Aprovado", tom: "ok" })
    expect(seloSituacao({ id: "1", aberta: false, situacao: "Situação desconhecida", situacaoDesconhecidaDesde: "2026-11-30" }))
      .toEqual({ texto: "Situação desconhecida", tom: "aviso", titulo: "Não foi mais vista no Zeev desde 30/11; saiu do andamento até a coleta conseguir conferir" })
  })
  it("situação desconhecida (sem resposta do Zeev, 08/12/2026) não está em andamento nem nas finalizadas", () => {
    const comDesconhecida: ZeevItem[] = [...lista, { id: "40", processo: "X", aberta: false, situacao: "Situação desconhecida", situacaoDesconhecidaDesde: "2026-11-30" }]
    expect(filtrar(comDesconhecida, { situacao: "finalizadas" }).map(z => z.id)).toEqual(["30", "20"])
    expect(filtrar(comDesconhecida, { situacao: "andamento" }).map(z => z.id)).toEqual(["10"])
    expect(filtrar(comDesconhecida).map(z => z.id)).toContain("40")
    expect(finalizada(comDesconhecida[3])).toBe(false)
    expect(finalizada(lista[1])).toBe(true)
    expect(finalizada(lista[0])).toBe(false)
  })
})

const OS: ZeevItem = {
  id: "760357", processo: "AUTORIZAÇÃO DE SERVIÇOS OS (ORDEM DE SERVIÇO)", aberta: true, etapa: "T05 - Realiza abertura de RC", comQuem: "ES , +1", rc: "109999007",
  empresa: "EMPRESA X LTDA",
  formulario: [
    { bloco: "Dados da Solicitação", campos: [
      { rotulo: "Área de execução", valor: "Máquina de Secagem G1" },
      { rotulo: "Centro de Custo", valor: "2BR0405532 - Máquinas de Secagem L2" },
      { rotulo: "Descrição simplificada do projeto", valor: "Instalação de seccionadoras" },
      { rotulo: "Descrição do serviço à ser executado", valor: "Instalação de seccionadoras em 5 motores\n466-26-039 Transportador" },
      { rotulo: "Estimativa de Custo", valor: "76.000,00" },
    ] },
    { bloco: "Dados do Fornecedor", campos: [{ rotulo: "Número de contrato", valor: "4699999004" }, { rotulo: "Saldo do contrato", valor: "6992097.1899999995" }] },
  ],
  etapasZeev: [
    { etapa: "T06 - Emitir PC base AF no SAP", inicio: "2026-10-14 16:41", fim: "2026-10-21 11:21", resultado: "Revisado" },
    { etapa: "T05 - Realiza abertura de RC", inicio: "2026-10-21 11:21", prazo: "2026-10-22 11:21", aberta: true, atrasada: true, quem: "A, B" },
  ],
}
const RC: ZeevItem = {
  id: "764415", processo: "REQUISIÇÃO DE COMPRAS - CAPEX", aberta: false, titulo: "ZRFU ReqC Def Técnica", rc: "109999008",
  justificativa: "Contratação direta para consultoria no pátio de madeira.\nCC: 2BR0405571", descritivo: "Contratação direta para consultoria no pátio de madeira.",
  formulario: [{ bloco: "Total da requisição", campos: [{ rotulo: "Total dos serviços", valor: "120.000,00" }, { rotulo: "Grupo de compradores", valor: "G31 - Fulana" }] }],
}

describe("OS e RC: cada uma com o que importa", () => {
  it("números do Zeev em pt-BR", () => {
    expect(numeroBR("6992097.1899999995")).toBe("6.992.097,19")
    expect(numeroBR("76.000,00")).toBe("76.000,00")
    expect(numeroBR("4699999004")).toBe("4699999004") // contrato, código: inteiro fica
    expect(numeroBR("Não")).toBe("Não")
    expect(reais("90000")).toBe("R$ 90.000,00")
    expect(reais("R$ 120.000,00")).toBe("R$ 120.000,00")
    expect(reais("")).toBe("")
  })
  it("datas da tarefa em dia/mês, mesmo as gravadas trocadas", () => {
    expect(datasDaTarefa({ id: "1", desde: "2024-31-10", prazo: "11/01/2024" }, "2024-11-05")).toEqual({ desde: "2024-10-31", prazo: "01/11/2024", dias: 5 })
    expect(datasDaTarefa({ id: "2", desde: "2026-10-01", prazo: "20/10/2026", dias: 3 }, "2026-10-04")).toEqual({ desde: "2026-10-01", prazo: "20/10/2026", dias: 3 })
  })
  it("tipo de processo e etapa atual", () => {
    expect([grupoDe(OS), grupoDe(RC), grupoDe({ id: "1", processo: "ACESSO VISITANTES" })]).toEqual(["os", "rc", "outros"])
    expect(partesEtapa("T03 - Elaborar proposta")).toEqual({ codigo: "T03", nome: "Elaborar proposta" })
    expect(etapaAtual(OS)).toMatchObject({ codigo: "T05", nome: "Realiza abertura de RC", comQuem: "A, B", prazo: "2026-10-22", atrasada: true })
    // sem o relatório, vale o cartão
    expect(etapaAtual({ id: "2", etapa: "T03 - Elaborar proposta", comQuem: "X" })).toMatchObject({ codigo: "T03", comQuem: "X", atrasada: false })
  })
  it("resumo da OS: serviço inteiro, área, CC, contratada, estimativa e RC gerada", () => {
    expect(resumoOs(OS)).toMatchObject({
      servico: "Instalação de seccionadoras em 5 motores\n466-26-039 Transportador", projeto: "Instalação de seccionadoras",
      area: "Máquina de Secagem G1", cc: "2BR0405532 - Máquinas de Secagem L2", contratada: "EMPRESA X LTDA",
      estimativa: "R$ 76.000,00", contrato: "4699999004", rc: "109999007",
    })
  })
  it("resumo da RC: tipo SAP, do que se trata, total, CC e comprador", () => {
    expect(resumoRc(RC)).toMatchObject({ tipoCodigo: "ZRFU", oQue: "Contratação direta para consultoria no pátio de madeira.", total: "R$ 120.000,00", cc: "2BR0405571", comprador: "G31 - Fulana" })
  })
})

import { GRUPOS_ZEEV, gruposComItens } from "./zeev"
describe("mesma lista do Zeev na tela geral e dentro do projeto (reformulação, 04/12/2026)", () => {
  const os = { id: "1", processo: "OS - Ordem de Serviço" } as ZeevItem
  const outro = { id: "2", processo: "Férias" } as ZeevItem
  it("os três grupos, na ordem da tela", () => expect(GRUPOS_ZEEV.map(g => g.id)).toEqual(["os", "rc", "outros"]))
  it("no projeto aparecem só os grupos que têm solicitação, na mesma ordem", () => {
    expect(gruposComItens([outro, os]).map(g => g.id)).toEqual([grupoDe(os), grupoDe(outro)].sort((a, b) => GRUPOS_ZEEV.findIndex(g => g.id === a) - GRUPOS_ZEEV.findIndex(g => g.id === b)))
    expect(gruposComItens([])).toEqual([])
  })
  it("conta em andamento e total de cada grupo", () => {
    const g = gruposComItens([os, { ...os, id: "3", aberta: false }])[0]
    expect([g.emAndamento, g.total]).toEqual([1, 2])
  })
})

import { processoValido } from "./zeev"
it("filtro de processo lembrado que não existe na lista não vale (não some tudo sem botão para limpar)", () => {
  expect(processoValido("Férias", ["Férias", "Viagem"])).toBe("Férias")
  expect(processoValido("Férias", ["Viagem"])).toBe("")
  expect(processoValido("", ["Viagem"])).toBe("")
})
