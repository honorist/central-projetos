import { describe, expect, it } from "vitest"
import { pedidosDasRcs } from "./sap-coletar.mjs"
import { DIAS_FALHA, DIAS_PARTIDAS, LEITOR_ME53N, falhaVigente, podePularPartidas, realSemPedidos, rcsPorContratoDoAlv, contratosDoZeev, colunasDaGrade, linhaDaRc, pedidosParaVerificarTodos, rcsDaMe5a, sapCaiu, MSG_SAP_CAIU, itensDaMe2n, limparTextoRc, linhaDoLayout, montarContratos, montarRcs, partesDaColeta, pedidosDasPartidas, pepsParaColetar, rcEmLiberacao, recomecaDepoisDaQueda, usdPlausivel, nomesDosFornecedores, codigosSemNome, contratosDoZeevOuAnteriores } from "./sap-coletar.mjs"

describe("partes da coleta do SAP (botões)", () => {
  it("sem --so lê tudo; cada parte só a dela", () => {
    expect(partesDaColeta([])).toEqual({ so: null, budget: true, rcsDosPeps: true, contratos: true, soLiberacao: false })
    expect(partesDaColeta(["--so", "budget"])).toMatchObject({ budget: true, rcsDosPeps: false, contratos: false, soLiberacao: false })
    expect(partesDaColeta(["--so", "contratos"])).toMatchObject({ budget: false, rcsDosPeps: false, contratos: true })
    expect(partesDaColeta(["--so", "rcs"])).toMatchObject({ budget: false, contratos: false, soLiberacao: true })
    expect(() => partesDaColeta(["--so", "tudo"])).toThrow(/desconhecido/)
  })
  it("RC em liberação: falta etapa ou ainda sem pedido (e não eliminada)", () => {
    expect(rcEmLiberacao({ pendentes: ["GE"] })).toBe(true)
    expect(rcEmLiberacao({ pendentes: [], statusMe5a: "N" })).toBe(true)
    expect(rcEmLiberacao({ pendentes: [], pedido: "4500" })).toBe(false)
    expect(rcEmLiberacao({ pendentes: [], statusMe5a: "B" })).toBe(false)
    expect(rcEmLiberacao({ pendentes: ["GE"], eliminada: true })).toBe(false)
  })
})

describe("contratos (OS do Zeev + pedidos da ME2N)", () => {
  const os = (id, contrato, limite) => ({ id, formulario: [{ campos: [
    { rotulo: "Número de contrato", valor: contrato }, { rotulo: "Nome da empresa", valor: "70002 - TAU MONTAGENS ENGENHARIA S/A" },
    ...(limite ? [{ rotulo: "Limite contrato", valor: limite }] : []),
  ] }] })

  it("Zeev ilegível (arquivo trocado pelo OneDrive no meio da leitura): usa os contratos da coleta anterior e avisa", () => {
    const anteriores = [
      { contrato: "4699999003", fornecedorCodigo: "70002", fornecedor: "TAU MONTAGENS", limite: 7000000, os: ["700"], itens: [{ pedido: "1" }] },
      { contrato: "4699999005", fornecedorCodigo: "70001", fornecedor: "FORNECEDOR A", os: [], itens: [] },
    ]
    const r = contratosDoZeevOuAnteriores(null, anteriores)
    expect(r.contratos).toEqual([{ contrato: "4699999003", fornecedorCodigo: "70002", fornecedor: "TAU MONTAGENS", limite: 7000000, os: ["700"] }])
    expect(r.aviso).toMatch(/Zeev/)
    expect(contratosDoZeevOuAnteriores({ historico: [] }, anteriores).contratos).toHaveLength(1)
    const lido = contratosDoZeevOuAnteriores({ historico: [os("700", "4699999003")] }, anteriores)
    expect(lido.aviso).toBeUndefined()
    expect(lido.contratos.map(c => c.contrato)).toEqual(["4699999003"])
    expect(contratosDoZeevOuAnteriores(null, undefined)).toEqual({ contratos: [] })
  })

  it("acha o contrato, o fornecedor e o limite da OS mais recente", () => {
    const c = contratosDoZeev([os("700", "4699999003", "7.000.000,00"), os("600", "4699999003", "6.000.000,00"), { id: "1", formulario: [] }])
    expect(c).toEqual([{ contrato: "4699999003", fornecedorCodigo: "70002", fornecedor: "TAU MONTAGENS ENGENHARIA S/A", limite: 7000000, os: ["600", "700"] }])
  })

  it("lista os pedidos do contrato; eliminado aparece mas não soma", () => {
    const item = (pedido, it, preco, extra = {}) => ({ pedido, item: it, data: "16/10/2026", texto: "Mão de obra", eliminado: false, quantidade: 1, preco, moeda: "BRL", aFornecer: preco, contrato: "4699999003", ...extra })
    const [c] = montarContratos([{ contrato: "4699999003", fornecedorCodigo: "70002", limite: 1000, os: ["700"] }], new Map([["70002", [
      item("3699999013", "1", 300), item("3699999013", "2", 50), item("3699999006", "1", 100, { eliminado: true }),
      item("3699999001", "1", 999, { contrato: "4600018950" }),
    ]]]))
    expect(c.itens.map(i => i.pedido)).toEqual(["3699999013", "3699999013", "3699999006"])
    expect(c).toMatchObject({ pedidos: 1, totalPedidos: 350, aFornecer: 350, saldo: 650 })
  })

  it("o valor fixado do SAP (ME33K) vale antes do limite da OS; sem ele, fica o do Zeev", () => {
    const item = { pedido: "3699999013", item: "1", data: "16/10/2026", texto: "x", eliminado: false, quantidade: 1, preco: 400, moeda: "BRL", aFornecer: 0, contrato: "4699999002" }
    const alvos = [{ contrato: "4699999002", fornecedorCodigo: "700004", limite: 1000, os: [] }, { contrato: "4699999003", fornecedorCodigo: "700004", limite: 700, os: [] }]
    const fixados = new Map([["4699999002", { valorFixado: 10500000, moeda: "BRL", validadeInicio: "08/10/2025", validadeFim: "10/10/2027" }]])
    const [sap, zeev] = montarContratos(alvos, new Map([["700004", [item]]]), new Map(), fixados)
    expect(sap).toMatchObject({ valorFixado: 10500000, origemValor: "sap", validadeFim: "10/10/2027", saldo: 10499600, limite: 1000 })
    expect(zeev).toMatchObject({ origemValor: "zeev", saldo: 700 })
    expect(zeev.valorFixado).toBeUndefined()
  })

  it("cada item ganha a RC de origem e o texto dela; pedido sem RC conhecida fica sem", () => {
    const item = (pedido, it) => ({ pedido, item: it, data: "13/07/2026", texto: "Mão de Obra - Contratada Exemplo", eliminado: false, quantidade: 1, preco: 10, moeda: "BRL", aFornecer: 0, contrato: "4699999002" })
    const rcs = [{ rc: "109999003", texto: "Engenharia detalhada das torres\nConsultor: Wagner", pedidos: ["3699999009"] }, { rc: "109999002", pedidos: [] }]
    const [c] = montarContratos([{ contrato: "4699999002", fornecedorCodigo: "700004", os: [] }],
      new Map([["700004", [item("3699999009", "1"), item("3699999009", "2"), item("3600020000", "1")]]]), new Map([["4699999002", rcs]]))
    expect(c.itens.map(i => [i.pedido, i.rc, i.textoRc])).toEqual([
      ["3699999009", "109999003", "Engenharia detalhada das torres\nConsultor: Wagner"],
      ["3699999009", "109999003", "Engenharia detalhada das torres\nConsultor: Wagner"],
      ["3600020000", undefined, undefined],
    ])
    expect(c.rcs).toBe(rcs)
  })

  it("texto da RC: quebras do SAP viram linhas e as vazias saem", () => {
    expect(limparTextoRc("Engenharia detalhada.\r\n\r\n  Consultor: Wagner \rContrato Contratada Exemplo: 4699999002")).toBe("Engenharia detalhada.\nConsultor: Wagner\nContrato Contratada Exemplo: 4699999002")
    expect(limparTextoRc("  \r\n")).toBeUndefined()
  })
})

describe("PEPs a coletar", () => {
  it("pai e filhos de fora do pai, sem repetir o que está debaixo de outro PEP da lista", () => {
    const projetos = [
      { pep: "504-E.99.9.00002", pepsFilhos: ["504-E.99.9.00002.01", "504-M.99.9.00008"] },
      { pep: "504 - E.99.9.00002" }, // mesmo PEP escrito com espaços: entra uma vez
      { pepsFilhos: ["504-E.99.9.00001"] }, // sem pai, só filhos
      { nome: "sem PEP" },
    ]
    expect(pepsParaColetar(projetos)).toEqual(["504-E.99.9.00002", "504-M.99.9.00008", "504-E.99.9.00001"])
  })
})

const alv = (cols, linhas) => ({ colunas: cols.map(c => ({ nome: c, titulo: c })), linhas })

describe("SAP: montagem a partir das telas", () => {
  it("pedidos das partidas: real por Doc.compras, compromisso por Nº doc.ref; compromisso de RC vira US$ da RC", () => {
    const real = alv(["Doc.compras", "Val/MoeACC", "Valor/Moeda obj", "Texto do pedido", "Fornecedor"], [
      ["3699999001", "3.010,97", "15.790,71", "Gerenciamento", ""],
      ["3699999001", "288,28-", "1.460,64-", "Gerenciamento", ""],
    ])
    const compr = alv(["Tp.ref.", "Nº doc.ref", "Denominação", "Valor/MR", "Valor/MObj", "Fornecedor"], [
      ["PED.", "3599999001", "Sistema de queima de H2", "290.030,16", "1.643.919,93", "320917"],
      ["SolC", "109999006", "Fabricação, solda", "49.881,28", "250.000,00", ""],
    ])
    const { pedidos, rcUsd } = pedidosDasPartidas("504-E.99.9.00001", real, compr)
    expect(pedidos.find(p => p.pedido === "3699999001")).toMatchObject({ realUsd: 2722.69, realBrl: 14330.07 })
    expect(pedidos.find(p => p.pedido === "3599999001")).toMatchObject({ compromissoUsd: 290030.16, fornecedorCodigo: "320917" })
    expect(rcUsd.get("109999006")).toBe(49881.28)
  })

  it("RC: itens somados, liberação da ME53N, eliminação herdada da coleta anterior", () => {
    const me5a = [
      { rc: "109999006", item: "1", descricao: "Fabricação", moeda: "BRL", valor: 250000, status: "A", criadaEm: "09/10/2026", pepPai: "504-E.99.9.00002" },
      { rc: "18999001", item: "1", descricao: "Engenheiro", moeda: "BRL", valor: 100, status: "B", criadaEm: "30/07/2025", pepPai: "504-E.99.9.00002" },
      { rc: "18999001", item: "2", descricao: "Automação", moeda: "BRL", valor: 50, status: "B", criadaEm: "30/07/2025", pepPai: "504-E.99.9.00002" },
      { rc: "109999005", item: "1", descricao: "Trepanação", moeda: "BRL", valor: 500000, status: "N", criadaEm: "08/10/2026", pepPai: "504-E.99.9.00002" },
    ]
    const lidas = new Map([["109999006", { liberadas: ["GE", "GC"], pendentes: ["DC"], aguardando: "DC com Jonas Zanetti De Abreu", pep: "504-E.99.9.00002.703.04", pedidos: [] }]])
    const anterior = { rcs: [{ rc: "109999005", eliminada: true }] }
    const r = montarRcs(me5a, lidas, anterior, new Map([["109999006", 49881.28]]), "22/10/2026")
    expect(r.find(x => x.rc === "109999006")).toMatchObject({ pendentes: ["DC"], aguardando: "DC com Jonas Zanetti De Abreu", valorUsd: 49881.28, pep: "504-E.99.9.00002.703.04" })
    expect(r.find(x => x.rc === "18999001")).toMatchObject({ valor: "150,00", descricao: "Engenheiro (2 itens)", statusMe5a: "B" })
    expect(r.find(x => x.rc === "109999005")).toMatchObject({ eliminada: true, aguardando: "marcada para eliminação" })
  })
})

import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { lerAnterior } from "./sap-coletar.mjs"

describe("memória do SAP quando o ultimo.json não abre", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "central-sap-ant-"))
  it("primeira coleta: sem arquivo, sem memória", () => { expect(lerAnterior(dir)).toBeNull() })
  it("ultimo.json corrompido: usa o último datado que abrir; sem nenhum, para com erro", () => {
    fs.writeFileSync(path.join(dir, "ultimo.json"), "{ quebrado")
    expect(() => lerAnterior(dir)).toThrow(/cancelada/)
    fs.writeFileSync(path.join(dir, "2026-10-20.json"), JSON.stringify({ data: "2026-10-20", rcs: [{ rc: "1", eliminada: true }] }))
    fs.writeFileSync(path.join(dir, "2026-10-21.json"), "{ tambem quebrado")
    expect(lerAnterior(dir).data).toBe("2026-10-20")
    fs.writeFileSync(path.join(dir, "ultimo.json"), JSON.stringify({ data: "2026-10-22", rcs: [] }))
    expect(lerAnterior(dir).data).toBe("2026-10-22")
  })
})

import { precisaMe53n, statusAgregado } from "./sap-coletar.mjs"

describe("ME53N só para o que mudou", () => {
  const hoje = "2026-10-23"
  const aberta = [{ rc: "1", status: "N", lib: "X1" }]
  it("status agregado: N manda, depois A, senão o do 1º item", () => {
    expect(statusAgregado(["B", "N"])).toBe("N")
    expect(statusAgregado(["B", "A"])).toBe("A")
    expect(statusAgregado(["B", "B"])).toBe("B")
  })
  it("RC aberta nova, com FRGKZ ou status diferente, ou conferida há mais de 7 dias: vai", () => {
    expect(precisaMe53n(aberta, undefined, hoje)).toBe(true)
    expect(precisaMe53n(aberta, { statusMe5a: "N", lib: "X2", conferidaEm: hoje }, hoje)).toBe(true)
    expect(precisaMe53n(aberta, { statusMe5a: "A", lib: "X1", conferidaEm: hoje }, hoje)).toBe(true)
    expect(precisaMe53n(aberta, { statusMe5a: "N", lib: "X1", conferidaEm: "2026-10-10" }, hoje)).toBe(true)
    expect(precisaMe53n(aberta, { statusMe5a: "N", lib: "X1" }, hoje)).toBe(true) // snapshot antigo, sem conferidaEm
  })
  it("RC aberta igual à coleta anterior e conferida há pouco: herda; eliminada nunca vai", () => {
    expect(precisaMe53n(aberta, { statusMe5a: "N", lib: "X1", conferidaEm: "2026-10-20" }, hoje)).toBe(false)
    expect(precisaMe53n(aberta, { statusMe5a: "N", lib: "X1", conferidaEm: hoje, eliminada: true }, hoje)).toBe(false)
  })
  it("RC com pedido (B): vai só enquanto o pedido não é conhecido", () => {
    const comPedido = [{ rc: "2", status: "B", lib: "X3" }]
    expect(precisaMe53n(comPedido, undefined, hoje)).toBe(true)
    expect(precisaMe53n(comPedido, { statusMe5a: "B", pedido: "4500000001" }, hoje)).toBe(false)
  })
})

describe("US$ da RC", () => {
  it("só aceita o US$ que bate com o R$ (3,5 a 7 reais por dólar)", () => {
    expect(usdPlausivel(250000, "BRL", 49881.28)).toBe(true)
    expect(usdPlausivel(632760.96, "BRL", 521653.8)).toBe(false)
    expect(usdPlausivel(100, "USD", 100)).toBe(true)
    expect(usdPlausivel(100, "BRL", undefined)).toBe(false)
  })
  it("montarRcs não herda o US$ errado da coleta anterior", () => {
    const linhas = [{ rc: "109999001", valor: 632760.96, moeda: "BRL", status: "B", descricao: "Serviços NR-20", pepPai: "504-M.99.9.00008" }]
    const anterior = { rcs: [{ rc: "109999001", valor: 632760.96, valorUsd: 521653.8, pedido: "3699999007" }] }
    const [r] = montarRcs(linhas, new Map(), anterior, new Map(), "27/10/2026")
    expect(r.valorUsd).toBeUndefined()
    const bom = { rcs: [{ rc: "109999001", valor: 632760.96, valorUsd: 120000, pedido: "3699999007" }] }
    expect(montarRcs(linhas, new Map(), bom, new Map(), "27/10/2026")[0].valorUsd).toBe(120000)
  })

  it("montarRcs ignora a linha de total do ALV (sem número de RC)", () => {
    const linhas = [
      { rc: "109999009", valor: 500000, moeda: "BRL", status: "A", descricao: "Trepanação", pepPai: "504-E.99.9.00002" },
      { rc: "", valor: 16996628.5, moeda: "BRL", status: "", descricao: "", pepPai: "504-E.99.9.00002" },
    ]
    expect(montarRcs(linhas, new Map(), null, new Map(), "30/10/2026").map(r => r.rc)).toEqual(["109999009"])
  })
})

import { juntarRcsMantidas, pedidosParaMe23n, pepsDaRodada, pepsDoProjeto } from "./sap-coletar.mjs"

describe("projeto parado, concluído ou cancelado: SAP a cada 30 dias", () => {
  const projetos = [
    { id: "a", status: "Em andamento", pep: "504-E.99.9.00002" },
    { id: "p", status: "Parado", pep: "504-E.99.9.00001" },
    { id: "c", status: "Concluído", pep: "504-M.99.9.00008" },
  ]
  it("mantém o parado lido há menos de 30 dias; lê o que passou disso ou nunca foi lido", () => {
    const r = pepsDaRodada(projetos, { "504-E.99.9.00001": "2026-10-25", "504-M.99.9.00008": "2026-10-04", "504-E.99.9.00002": "2026-11-03" }, "2026-11-04")
    expect(r.ler).toEqual(["504-E.99.9.00002"])
    expect(r.manter).toEqual(["504-E.99.9.00001", "504-M.99.9.00008"])
    expect(r.proxima).toEqual({ "504-E.99.9.00001": "2026-11-24" })
    expect(pepsDaRodada(projetos, {}, "2026-11-04").ler).toEqual(["504-E.99.9.00002", "504-E.99.9.00001"])
  })
  it("concluído e cancelado nunca voltam ao SAP, nem lidos há mais de 30 dias (29/11/2026)", () => {
    const r = pepsDaRodada([{ id: "c", status: "Concluído", pep: "A" }, { id: "x", status: "Cancelado", pep: "B" }], { A: "2026-01-01" }, "2026-11-29")
    expect(r.ler).toEqual([])
    expect(r.manter).toEqual(["A", "B"])
    expect(r.proxima).toEqual({})
  })
  it("projeto que reabre (volta a Em andamento) é lido na rodada seguinte", () => {
    expect(pepsDaRodada([{ id: "a", status: "Em andamento", pep: "A" }], { A: "2026-11-28" }, "2026-11-29").ler).toEqual(["A"])
  })
  it("parado lido há 40 dias volta a ser lido", () => {
    expect(pepsDaRodada([{ id: "p", status: "Parado", pep: "A" }], { A: "2026-10-20" }, "2026-11-29").ler).toEqual(["A"])
  })
  it("PEP parado no mesmo ramo de um projeto ativo é lido", () => {
    const ps = [{ id: "a", status: "Em andamento", pep: "504-E.99.9.00001" }, { id: "p", status: "Parado", pep: "504-E.99.9.00001.381" }]
    expect(pepsDaRodada(ps, { "504-E.99.9.00001": "2026-11-01" }, "2026-11-04").manter).toEqual([])
  })
  it("verificação de um projeto: lê só os PEPs dele", () => {
    expect(pepsDoProjeto(projetos[1], projetos)).toMatchObject({ ler: ["504-E.99.9.00001"], manter: ["504-E.99.9.00002", "504-M.99.9.00008"] })
    expect(partesDaColeta(["--projeto", "p_x1"])).toMatchObject({ so: "projeto", projeto: "p_x1", completa: true, budget: true, rcsDosPeps: true, contratos: false })
    expect(() => partesDaColeta(["--projeto", "../x"])).toThrow(/id válido/)
  })
  it("RCs dos PEPs mantidos vêm da coleta anterior, sem repetir as lidas", () => {
    const anterior = { rcs: [{ rc: "1", pep: "504-E.99.9.00001.381" }, { rc: "2", pep: "504-E.99.9.00002" }, { rc: "3", pep: "504-E.99.9.00001" }] }
    expect(juntarRcsMantidas([{ rc: "3", pep: "504-E.99.9.00001" }], anterior, ["504-E.99.9.00001"]).map(r => r.rc)).toEqual(["3", "1"])
  })
  it("ME23N: só pedido de projeto (PEP); o só de contrato não vai (fica na etapa 3); PEP mantido não vai; completa leva os do projeto, sem os já fechados", () => {
    const pepDoPedido = new Map([["P1", "504-E.99.9.00001"], ["P2", "504-E.99.9.00002"], ["P3", "504-E.99.9.00001"]])
    const itensDoContrato = new Map([["K1", [{ eliminado: false }]], ["P3", [{ eliminado: false }]], ["K2", [{ eliminado: true }]]])
    const statusPedidos = { P2: { situacao: "concluido" } }
    const base = { pedidos: ["K1", "P1", "P2", "P3", "K2"], itensDoContrato, pepDoPedido, statusPedidos }
    expect(pedidosParaMe23n({ ...base })).toEqual(["P1", "P3"])
    expect(pedidosParaMe23n({ ...base, mantidos: ["504-E.99.9.00001"] })).toEqual([])
    // P2 é do projeto lido, mas já está concluído: nem na verificação completa volta
    expect(pedidosParaMe23n({ ...base, mantidos: ["504-E.99.9.00001"], lidos: ["504-E.99.9.00002"], completa: true })).toEqual([])
    expect(pedidosParaMe23n({ ...base, statusPedidos: {}, lidos: ["504-E.99.9.00002"], completa: true })).toEqual(["P2"])
  })
})

describe("layout da ME2N (o padrão global /PEDIDOSF esconde o Contrato e filtra linhas)", () => {
  const alv = { colunas: [{ nome: "VARIANT", titulo: "Layout" }, { nome: "TEXT" }, { nome: "DEFAULT" }], linhas: [["/PEDIDOSF", "", "Configuração preliminar"], ["1DEFAULT", "Layout standard SAP visão base", ""], ["CENTRAL ", "Central de Projetos", ""]] }
  it("acha a linha do layout pelo nome (sem ligar para espaços)", () => {
    expect(linhaDoLayout(alv, "CENTRAL")).toBe(2)
    expect(linhaDoLayout(alv, "1DEFAULT")).toBe(1)
  })
  it("layout que não existe: -1", () => {
    expect(linhaDoLayout(alv, "OUTRO")).toBe(-1)
    expect(linhaDoLayout({ colunas: [], linhas: [] }, "CENTRAL")).toBe(-1)
  })
})

describe("itens da ME2N (layout CENTRAL)", () => {
  const colunas = ["EBELP", "BEDAT", "TXZ01", "LOEKZ", "MENGE", "NETPR", "WAERS", "WTLIEF", "EBELN", "KONNR"].map(nome => ({ nome }))
  it("a linha de cabeçalho do pedido (só Doc.compras, sem item) não vira item", () => {
    const linhas = [
      ["", "", "", "", "", "", "", "", "", ""],
      ["", "", "", "", "", "", "", "", "3699999003", ""],
      ["1", "03.11.2025", "Engenheiro Senior - Contratada Exemplo", "", "1", "18.079,00", "BRL", "0,00", "3699999003", "4699999002"],
      ["2", "03.11.2025", "Projetista Senior - Contratada Exemplo", "L", "1", "61.675,20", "BRL", "0,00", "3699999003", "4699999002"],
    ]
    const itens = itensDaMe2n({ colunas, linhas })
    expect(itens.map(i => i.item)).toEqual(["1", "2"])
    expect(itens[0]).toMatchObject({ pedido: "3699999003", data: "03/11/2025", preco: 18079, moeda: "BRL", contrato: "4699999002", eliminado: false })
    expect(itens[1].eliminado).toBe(true)
  })
})

describe("SAP fechado no meio da coleta (05/11/2026: gravou 20 RCs e 23 pedidos por cima de 27 e 33)", () => {
  it("janela que sumiu ou nenhuma sessão: a coleta não vale", () => {
    expect(sapCaiu(["pedidos do fornecedor 70001 (ME2N): Sessao /app/con[0]/ses[1] nao existe mais."])).toBe(true)
    expect(sapCaiu(["RCs dos contratos (ME5A): Nenhuma sessao SAP logada e livre encontrada."])).toBe(true)
  })
  it("alertas normais (autorização, prazo da ME23N) não derrubam a coleta", () => {
    expect(sapCaiu(["contrato 4699999003 (TAU MONTAGENS): sem autorização na ME33K", "111 pedido(s) ficaram para a próxima coleta (ME23N passou de 12 min)"])).toBe(false)
    expect(sapCaiu([])).toBe(false)
  })
  it("SAP caiu e nada foi gravado: recomeça uma vez na hora, não duas (08/12/2026)", () => {
    const caiu = new Error(MSG_SAP_CAIU)
    expect(recomecaDepoisDaQueda(caiu, false)).toBe(true)
    expect(recomecaDepoisDaQueda(caiu, true)).toBe(false)
    expect(recomecaDepoisDaQueda(new Error("Ainda não há coleta completa do SAP"), false)).toBe(false)
  })
})

describe("assinatura do layout (colunas da grade principal, na ordem)", () => {
  const tela = cols => ({ janelas: [{ campos: [{ tipo: "texto" }, { tipo: "alv", colunas: cols.map(nome => ({ nome })) }] }, { campos: [{ tipo: "alv", colunas: [{ nome: "VARIANT" }] }] }] })
  it("lê só a grade da janela principal", () => {
    expect(colunasDaGrade(tela(["EBELP", "EBELN", "KONNR"]))).toBe("EBELP,EBELN,KONNR")
  })
  it("ordem diferente ou sem grade: outra assinatura (aí troca de layout)", () => {
    expect(colunasDaGrade(tela(["EBELN", "EBELP", "KONNR"]))).not.toBe(colunasDaGrade(tela(["EBELP", "EBELN", "KONNR"])))
    expect(colunasDaGrade({ janelas: [{ campos: [] }] })).toBe("")
  })
})

describe("verificar todos os pedidos na ME23N (botão da coluna Situação)", () => {
  it("--so pedidos: só a ME23N, nada de carteira, RCs ou contratos", () => {
    expect(partesDaColeta(["--so", "pedidos"])).toMatchObject({ so: "pedidos", soPedidos: true, budget: false, rcsDosPeps: false, contratos: false, soLiberacao: false })
  })
  it("só os em aberto e os nunca conferidos (concluído e encerrado não voltam, pedido do usuário); sem repetir; todo eliminado no contrato fica de fora", () => {
    const anterior = {
      pedidos: [{ pedido: "3699999003", pep: "504-E.1" }, { pedido: "3799999001", pep: "504-E.2" }],
      contratos: [{ itens: [{ pedido: "3699999003", eliminado: false }, { pedido: "3699999008", eliminado: false }, { pedido: "3500023292", eliminado: true }] }],
      statusPedidos: { "3699999003": { situacao: "concluido" }, "3799999001": { situacao: "encerrado" }, "3699999008": { situacao: "aberto" } },
    }
    // 3699999008 é só de contrato: não vai (a situação dele vem da ME2N na etapa 3)
    expect(pedidosParaVerificarTodos(anterior)).toEqual([])
    expect(pedidosParaVerificarTodos({ ...anterior, statusPedidos: {} })).toEqual(["3699999003", "3799999001"]) // nunca conferidos
  })
  it("sem coleta anterior: nenhum", () => {
    expect(pedidosParaVerificarTodos(null)).toEqual([])
  })
})

describe("verificar todos: pedido cancelado (eliminado) não vai à ME23N", () => {
  it("já lido como eliminado na ME23N fica de fora, mesmo vindo das partidas do PEP", () => {
    const anterior = { pedidos: [{ pedido: "1" }, { pedido: "2" }], contratos: [], statusPedidos: { "1": { situacao: "eliminado" }, "2": { situacao: "aberto" } } }
    expect(pedidosParaVerificarTodos(anterior)).toEqual(["2"])
  })
})

describe("RCs da ME5A (layout CENTRAL): a linha de cabeçalho da RC não é item (05/11/2026: RC 109999010 saiu sem texto, data e moeda)", () => {
  it("só os itens de verdade", () => {
    const colunas = ["BNFPO", "STATU", "TXZ01", "BADAT", "BANFN", "GSWRT", "WAERS", "FRGKZ"].map(nome => ({ nome }))
    const linhas = [
      ["", "", "", "", "", "", "", ""],
      ["", "", "", "", "109999010", "", "", ""],
      ["1", "N", "Engenharia - Termopares", "05.11.2026", "109999010", "83.431,03", "BRL", "X"],
      ["2", "N", "Mobilização", "05.11.2026", "109999010", "10.769,51", "BRL", "X"],
    ]
    const r = rcsDaMe5a({ colunas, linhas }, "504-E.99.9.00004")
    expect(r.map(x => x.item)).toEqual(["1", "2"])
    expect(r[0]).toMatchObject({ rc: "109999010", descricao: "Engenharia - Termopares", moeda: "BRL", valor: 83431.03, status: "N", criadaEm: "05/11/2026", pepPai: "504-E.99.9.00004" })
  })
})

describe("linha da RC na ME5A para o duplo clique (no CENTRAL a 1ª linha é vazia)", () => {
  it("acha a linha do 1º item da RC", () => {
    const colunas = [{ nome: "BANFN" }, { nome: "BNFPO" }]
    // 1ª linha vazia, 2ª o cabeçalho da RC (sem item), depois os itens: o clique vai no 1º item
    expect(linhaDaRc({ colunas, linhas: [["", ""], ["109999010", ""], ["109999010", "1"], ["109999010", "2"]] }, "109999010")).toBe(2)
    expect(linhaDaRc({ colunas, linhas: [["", ""]] }, "109999010")).toBe(-1)
  })
})

import { liberacaoFinal, pedidosParaLiberacao } from "./sap-coletar.mjs"
describe("pedidosParaLiberacao", () => {
  const rcs = [
    { rc: "1", pep: "504-E.99.9.00004.771.01", pedido: "3600000001" },
    { rc: "2", pep: "504-E.99.9.00004.771.01", pedido: "3600000001" },
    { rc: "3", pep: "504-E.99.9.00002", pedido: "3600000002" },
    { rc: "4", pep: "504-E.99.9.00002", pedido: "3600000003" },
    { rc: "5", pep: "504-E.99.9.00002" },
    { rc: "6", pep: "504-E.99.9.00002", pedido: "3600000004", eliminada: true },
    { rc: "7", pep: "504-E.99.9.00001", pedido: "3600000005" },
  ]
  it("vai o pedido novo, o memorizado e o com etapa pendente; o liberado, o de RC eliminada e o de PEP mantido não", () => {
    const lib = {
      "3600000001": { memorizado: true, liberadas: [], pendentes: [] },
      "3600000002": { memorizado: false, liberadas: ["27"], pendentes: [] },
    }
    expect(pedidosParaLiberacao(rcs, lib, ["504-E.99.9.00001"])).toEqual(["3600000001", "3600000003"])
    expect(pedidosParaLiberacao(rcs, { ...lib, "3600000003": { memorizado: false, liberadas: ["GE"], pendentes: ["GC"] } }, ["504-E.99.9.00001"])).toEqual(["3600000001", "3600000003"])
  })
  it("liberação final: não memorizado e sem etapa pendente (sem estratégia também)", () => {
    expect(liberacaoFinal({ memorizado: false, semEstrategia: true, liberadas: [], pendentes: [] })).toBe(true)
    expect(liberacaoFinal({ memorizado: true, liberadas: [], pendentes: [] })).toBe(false)
    expect(liberacaoFinal(undefined)).toBe(false)
  })
})

describe("coleta mais rápida: o que não precisa voltar ao SAP", () => {
  it("ME5A do fornecedor uma vez só: as RCs repartidas por contrato, sem repetir e sem linha sem contrato", () => {
    const a = { colunas: [{ nome: "BANFN" }, { nome: "KONNR" }], linhas: [["100", "4600001"], ["100", "4600001"], ["101", " 4600001 "], ["200", "4600002"], ["300", ""], ["", "4600002"]] }
    const m = rcsPorContratoDoAlv(a)
    expect(m.get("4600001")).toEqual(["100", "101"])
    expect(m.get("4600002")).toEqual(["200"])
    expect(m.has("")).toBe(false)
    expect(() => rcsPorContratoDoAlv({ colunas: [{ nome: "BANFN" }], linhas: [] })).toThrow(/Contrato/)
  })
  it("consulta que sempre falha: fica guardada 5 dias e no 5º dia volta ao SAP", () => {
    const falhas = { "me33k:4600001": { em: "2026-11-11", motivo: "Sem autorização para o grupo de compradores 550" } }
    expect(falhaVigente(falhas, "me33k:4600001", "2026-11-11")).toMatchObject({ motivo: expect.stringContaining("550"), voltaEm: "2026-11-16" })
    expect(falhaVigente(falhas, "me33k:4600001", "2026-11-15")).toBeTruthy()
    expect(falhaVigente(falhas, "me33k:4600001", "2026-11-16")).toBeNull()
    expect(falhaVigente(falhas, "me33k:9999999", "2026-11-11")).toBeNull()
    expect(falhaVigente(undefined, "me33k:4600001", "2026-11-11")).toBeNull()
    expect(DIAS_FALHA).toBe(5)
  })

  it("falha da ME53N guardada por um leitor mais velho volta ao SAP já (09/12/2026)", () => {
    const falhas = { "me53n-texto:1": { em: "2026-12-08", motivo: "RC 1 não abriu" }, "me53n-texto:2": { em: "2026-12-08", motivo: "x", versao: LEITOR_ME53N } }
    expect(falhaVigente(falhas, "me53n-texto:1", "2026-12-09", DIAS_FALHA, LEITOR_ME53N)).toBeNull()
    expect(falhaVigente(falhas, "me53n-texto:2", "2026-12-09", DIAS_FALHA, LEITOR_ME53N)).toMatchObject({ voltaEm: "2026-12-13" })
    // sem versão pedida, vale como antes
    expect(falhaVigente(falhas, "me53n-texto:1", "2026-12-09")).toBeTruthy()
  })
  it("partidas da S_ALR: só pula com real e compromisso iguais aos da coleta anterior e lidas há menos de 7 dias", () => {
    const linhas = [{ pep: "504-E.99.9.00002", real: 1000.5, compromisso: 200 }, { pep: "504-E.99.9.00002.01", real: 0, compromisso: 200 }]
    const pepsAntes = [{ pep: "504-E.99.9.00002", real: 1000.5, compromisso: 200 }, { pep: "504-E.99.9.00002.01", real: 0, compromisso: 200 }, { pep: "504-E.99.9.00004", real: 9, compromisso: 9 }]
    const base = { pep: "504-E.99.9.00002", linhas, pepsAntes, lidaEm: "2026-11-10", hojeISO: "2026-11-11" }
    expect(podePularPartidas(base)).toBe(true)
    expect(DIAS_PARTIDAS).toBe(7)
    // 7 dias depois da última leitura, relê mesmo sem mudança
    expect(podePularPartidas({ ...base, hojeISO: "2026-11-16" })).toBe(true)
    expect(podePularPartidas({ ...base, hojeISO: "2026-11-17" })).toBe(false)
    // nunca lidas, ou sem coleta anterior
    expect(podePularPartidas({ ...base, lidaEm: undefined })).toBe(false)
    expect(podePularPartidas({ ...base, pepsAntes: undefined })).toBe(false)
    // qualquer total diferente, em qualquer linha (pai ou filho)
    expect(podePularPartidas({ ...base, linhas: [{ ...linhas[0], compromisso: 200.01 }, linhas[1]] })).toBe(false)
    expect(podePularPartidas({ ...base, linhas: [linhas[0], { ...linhas[1], real: 1 }] })).toBe(false)
    // elemento PEP novo ou que sumiu
    expect(podePularPartidas({ ...base, linhas: [...linhas, { pep: "504-E.99.9.00002.02", real: 0, compromisso: 0 }] })).toBe(false)
    expect(podePularPartidas({ ...base, linhas: [linhas[0]] })).toBe(false)
    // valor que a carteira não trouxe conta como zero dos dois lados
    expect(podePularPartidas({ ...base, linhas: [linhas[0], { pep: "504-E.99.9.00002.01", compromisso: 200 }] })).toBe(true)
  })
})

describe("RC de contrato com a releitura parada pelo usuário", () => {
  it("só os descartes do tipo rc-contrato contam; e-mail descartado não", async () => {
    const { rcsComReleituraParada } = await import("./sap-coletar.mjs")
    const parada = rcsComReleituraParada([
      { tipo: "rc-contrato", chave: "15999001" },
      { tipo: "email", chave: "17999002" },
      { tipo: "rc-contrato", chave: 17999001 },
      null,
    ])
    expect([...parada]).toEqual(["15999001", "17999001"])
    expect(rcsComReleituraParada(undefined).size).toBe(0)
  })
})

describe("nome do fornecedor no lugar do código", () => {
  const contratos = [{ contrato: "4699999004", fornecedorCodigo: "70003", fornecedor: "SIGMA PROJETOS E REPRESENTACOES LTDA" }]
  it("troca 'Fornecedor <código>' pelo nome que o contrato traz, no pedido e na RC", () => {
    const pedidos = [{ pedido: "3699999007", fornecedor: "Fornecedor 70003" }, { pedido: "1", fornecedorCodigo: "70003" }]
    const rcs = [{ rc: "109999001", pedido: "3699999007", fornecedor: "Fornecedor 70003" }]
    nomesDosFornecedores(pedidos, rcs, contratos)
    expect(pedidos.map(p => p.fornecedor)).toEqual(["SIGMA PROJETOS E REPRESENTACOES LTDA", "SIGMA PROJETOS E REPRESENTACOES LTDA"])
    expect(pedidos[0].fornecedorCodigo).toBe("70003")
    expect(rcs[0].fornecedor).toBe("SIGMA PROJETOS E REPRESENTACOES LTDA")
  })
  it("nome de verdade não muda; código sem nome conhecido fica como estava", () => {
    const pedidos = [{ pedido: "2", fornecedor: "TAU MONTAGENS ENGENHARIA S/A" }, { pedido: "3", fornecedor: "Fornecedor 11111" }]
    nomesDosFornecedores(pedidos, [], contratos)
    expect(pedidos.map(p => p.fornecedor)).toEqual(["TAU MONTAGENS ENGENHARIA S/A", "Fornecedor 11111"])
  })
  it("o que sobra sem nome vai à MK03 uma vez por código, e o nome achado entra", () => {
    const pedidos = [{ pedido: "3599999003", fornecedor: "Fornecedor 700006" }, { pedido: "9", fornecedorCodigo: "700006" }, { pedido: "2", fornecedor: "TAU MONTAGENS ENGENHARIA S/A", fornecedorCodigo: "70002" }]
    expect(codigosSemNome(pedidos)).toEqual(["700006"])
    nomesDosFornecedores(pedidos, [], contratos, new Map([["700006", "CONTRATADA EXEMPLO ENGENHARIA LTDA"]]))
    expect(pedidos.map(p => p.fornecedor)).toEqual(["CONTRATADA EXEMPLO ENGENHARIA LTDA", "CONTRATADA EXEMPLO ENGENHARIA LTDA", "TAU MONTAGENS ENGENHARIA S/A"])
    expect(codigosSemNome(pedidos)).toEqual([])
  })
})

import { conferidorDeRcSumida } from "./sap-coletar.mjs"

describe("RC que sumiu da ME5A do PEP é conferida sozinha (29/11/2026)", () => {
  const velha = { rc: "1012345678", pep: "504-E.99.9.00002", pendentes: ["C1"], aguardando: "C1 com Fulano", valor: "100,00" }
  it("relida: volta atualizada (pedido, liberação, PEP) e conferida hoje", async () => {
    const conferir = conferidorDeRcSumida(async () => ({ rc: velha.rc, liberadas: ["C1"], pendentes: [], aguardando: undefined, pep: "504-E.99.9.00002.1", pedidos: [{ pedido: "4500001234" }] }), "2026-11-29")
    const r = await conferir(velha)
    expect(r.estado).toBe("atual")
    expect(r.item).toMatchObject({ rc: velha.rc, valor: "100,00", pedido: "4500001234", liberadas: ["C1"], pendentes: [], pep: "504-E.99.9.00002.1", conferidaEm: "2026-11-29" })
  })
  it("não aparece nem na ME5A filtrada pela RC: inexistente", async () => {
    const conferir = conferidorDeRcSumida(async () => { throw new Error("RC 1012345678 não apareceu na ME5A") }, "2026-11-29")
    expect(await conferir(velha)).toEqual({ estado: "inexistente" })
  })
  it("outro erro sobe (vira 'mantido' em conferirSumidos)", async () => {
    const conferir = conferidorDeRcSumida(async () => { throw new Error("sessão do SAP desconectada") }, "2026-11-29")
    await expect(conferir(velha)).rejects.toThrow(/desconectada/)
  })
})

import { rcsDePepsSemMe5a } from "./sap-coletar.mjs"

describe("ME5A de um PEP falhou: as RCs dele ficam da coleta anterior (revisão 29/11)", () => {
  const anterior = { rcs: [{ rc: "1", pep: "A.1" }, { rc: "2", pep: "B" }, { rc: "3", pep: "A" }, { rc: "4", pep: "A", pedido: "45" }] }
  it("leva adiante as do PEP que falhou e que não vieram agora", () => {
    expect(rcsDePepsSemMe5a(anterior, [{ rc: "3", pep: "A" }], ["A"]).map(r => r.rc)).toEqual(["1", "4"])
  })
  it("nenhum PEP falhou: nada", () => {
    expect(rcsDePepsSemMe5a(anterior, [], [])).toEqual([])
  })
})

describe("fila nas janelas com janela travada (02/12/2026)", () => {
  it("janela presa sai da fila e as outras terminam o serviço", async () => {
    const { rodarFila } = await import("./sap-coletar.mjs")
    const presas = new Set(), feitas = [], avisos = []
    const tarefas = [1, 2, 3, 4, 5].map(n => async s => {
      if (s.id === "a" && n === 1) { presas.add("a"); throw new Error("Tempo esgotado no SAP") }
      feitas.push(`${n}@${s.id}`)
    })
    await rodarFila([{ id: "a" }, { id: "b" }], tarefas, "teste", undefined, { travada: id => presas.has(id), avisar: m => avisos.push(m) })
    expect(feitas.map(f => f.split("@")[0]).sort()).toEqual(["2", "3", "4", "5"])
    expect(feitas.every(f => f.endsWith("@b"))).toBe(true)
    expect(avisos).toEqual(["teste: Tempo esgotado no SAP"])
  })
  it("todas presas: não espera nada, avisa quantos ficaram e a coleta não grava (sapCaiu)", async () => {
    const { rodarFila, sapCaiu } = await import("./sap-coletar.mjs")
    const avisos = []
    let chamadas = 0
    await rodarFila([{ id: "a" }, { id: "b" }], [1, 2, 3].map(() => async () => { chamadas++ }), "carteira", undefined, { travada: () => true, avisar: m => avisos.push(m) })
    expect(chamadas).toBe(0)
    expect(avisos[0]).toMatch(/o SAP travou.*3 item/)
    expect(sapCaiu(avisos)).toBe(true)
  })
})

describe("pedidos que não explicam o realizado do PEP (07/12/2026)", () => {
  const linhas = [{ pep: "504-E.99.9.00010", real: 457757, compromisso: 151108 }]
  const base = { pep: "504-E.99.9.00010", linhas, pepsAntes: linhas, lidaEm: "2026-12-03", hojeISO: "2026-12-07" }
  it("realizado sem pedido acima da folga: relê as partidas mesmo sem mudança nos totais", () => {
    expect(podePularPartidas({ ...base, pedidosAntes: [] })).toBe(false)
    expect(podePularPartidas({ ...base, pedidosAntes: [{ pep: "504-E.99.9.00010", realUsd: 100000 }] })).toBe(false)
  })
  it("pedidos explicam o realizado (ou sobra só lançamento direto pequeno): pode pular", () => {
    expect(podePularPartidas({ ...base, pedidosAntes: [{ pep: "504-E.99.9.00010", realUsd: 457365 }] })).toBe(true)
    expect(podePularPartidas({ ...base, pedidosAntes: [{ pep: "504-E.99.9.00010.703", realUsd: 457757 }] })).toBe(true)
    expect(podePularPartidas(base)).toBe(true) // sem a lista (chamada antiga): só os totais
    // diferença pequena entre a carteira e as partidas (até 1% do realizado): não relê toda coleta
    expect(podePularPartidas({ ...base, pedidosAntes: [{ pep: "504-E.99.9.00010", realUsd: 454289 }] })).toBe(true)
    expect(podePularPartidas({ ...base, pedidosAntes: [{ pep: "504-E.99.9.00010", realUsd: 450000 }] })).toBe(false)
  })
  it("conta só os pedidos do PEP e dos filhos", () => {
    expect(realSemPedidos("504-E.99.9.00010", linhas, [{ pep: "504-E.99.9.00010", realUsd: 457000 }, { pep: "504-E.99.9.00020", realUsd: 999 }])).toBe(757)
    expect(realSemPedidos("504-E.99.9.00099", linhas, [])).toBe(0)
  })
})

describe("mesmo pedido em vários PEPs (07/12/2026)", () => {
  it("a chave é pedido + PEP: mensalidade rateada fica em cada projeto", async () => {
    const { chavePedido } = await import("./sap-coletar.mjs")
    const a = { pedido: "3500000001", pep: "504-E.99.9.00010" }, b = { pedido: "3500000001", pep: "504-M.99.9.00018" }
    expect(chavePedido(a)).not.toBe(chavePedido(b))
    expect(new Map([a, b].map(p => [chavePedido(p), p])).size).toBe(2)
  })
})

import { DIAS_MANTIDO, alertaCarteiraMantida, manterAnterior, rcsMantidasSemMe5a } from "./sap-coletar.mjs"

describe("valor mantido da coleta anterior tem prazo (08/12/2026)", () => {
  it("guarda desde quando fica o anterior; passou de 7 dias, vence", () => {
    const m = {}
    expect(manterAnterior(m, "me5a:A", "2026-12-08")).toEqual({ desde: "2026-12-08", vencido: false })
    expect(m).toEqual({ "me5a:A": "2026-12-08" })
    expect(manterAnterior({ "me5a:A": "2026-12-01" }, "me5a:A", "2026-12-08").vencido).toBe(false)
    expect(manterAnterior({ "me5a:A": "2026-11-30" }, "me5a:A", "2026-12-08")).toEqual({ desde: "2026-11-30", vencido: true })
    expect(DIAS_MANTIDO).toBe(7)
  })
  it("ME5A falhou: as RCs do PEP ficam até 7 dias; depois saem; ME5A que voltou limpa a marca", () => {
    const anterior = { rcs: [{ rc: "1", pep: "A.1" }, { rc: "2", pep: "B" }, { rc: "3", pep: "C" }, { rc: "4", pep: "D" }] }
    const mantidoDesde = { "me5a:A": "2026-12-05", "me5a:C": "2026-11-20", "me5a:D": "2026-11-01" }
    const r = rcsMantidasSemMe5a(anterior, [], ["A", "B", "C"], ["D"], mantidoDesde, "2026-12-08")
    expect(r.ficam.map(x => x.rc)).toEqual(["1", "2"])
    expect(r.sairam.map(x => x.rc)).toEqual(["3"])
    expect(r.porPep).toEqual([
      { pep: "A", desde: "2026-12-05", vencido: false, rcs: 1 },
      { pep: "B", desde: "2026-12-08", vencido: false, rcs: 1 },
      { pep: "C", desde: "2026-11-20", vencido: true, rcs: 1 },
    ])
    expect(mantidoDesde).toEqual({ "me5a:A": "2026-12-05", "me5a:B": "2026-12-08", "me5a:C": "2026-11-20" })
  })
  it("carteira não lida: o aviso diz desde quando; passou de 7 dias, diz que o valor não é de hoje", () => {
    const m = { "carteira:B": "2026-11-20" }
    expect(alertaCarteiraMantida("A", m, "2026-12-08")).toBe("carteira de A não lida; mantido o valor anterior (sem leitura desde 08/12)")
    expect(m["carteira:A"]).toBe("2026-12-08")
    expect(alertaCarteiraMantida("B", m, "2026-12-08")).toMatch(/^carteira de B sem leitura desde 20\/11 \(mais de 7 dias\): os valores dele na Central não são de hoje/)
  })
})

import { podarMantidos } from "./sap-coletar.mjs"

describe("marcas de valor mantido de PEP que saiu da rodada (08/12/2026)", () => {
  it("só ficam as dos PEPs lidos nesta rodada", () => {
    const m = { "me5a:A": "2026-12-01", "carteira:A": "2026-12-02", "me5a:X": "2026-10-01", "carteira:Y": "2026-10-01" }
    podarMantidos(m, ["A", "B"])
    expect(m).toEqual({ "me5a:A": "2026-12-01", "carteira:A": "2026-12-02" })
  })
})

describe("RC mantida por ME5A falhada não ganha marca própria (08/12/2026)", () => {
  it("a data fica só no mapa por PEP", () => {
    const m = {}
    const r = rcsMantidasSemMe5a({ rcs: [{ rc: "1", pep: "A" }] }, [], ["A"], [], m, "2026-12-08")
    expect(r.ficam[0]).toEqual({ rc: "1", pep: "A" })
    expect(m).toEqual({ "me5a:A": "2026-12-08" })
  })
})

import { lerRc } from "./sap-coletar.mjs"

describe("ME53N com o aviso 'Não foi possível selecionar todos os itens' (08/12/2026)", () => {
  const RC = "1000000001"
  const grade = { janelas: [{ titulo: "Lista", campos: [{ tipo: "alv", id: "wnd[0]/usr/cntlG", colunas: [{ nome: "BANFN" }, { nome: "BNFPO" }], linhas: [[RC, "10"]] }] }] }
  const alvMe5a = { colunas: [{ nome: "BANFN" }, { nome: "BNFPO" }], linhas: [[RC, "10"]] }
  const telaRc = { janelas: [{ titulo: `Exibir  ${RC}`, campos: [{ tipo: "campo", id: "wnd[0]/usr/ctxtCOBL-PS_POSID", valor: "A.1" }] }] }
  const aviso = { id: "wnd[1]/usr/txtMESSTXT1", tipo: "campo", valor: "Não foi possível selecionar todos os itens" }
  // o popup chega com o título da janela principal ainda da RC anterior (quirk do "Outro documento")
  const telaAviso = { janelas: [{ titulo: "Exibir  1000000000", campos: [] }, { titulo: "Informação", campos: [aviso] }] }
  const fake = (aoDuploClique, aoEnter) => {
    const chamadas = []
    return {
      chamadas,
      abrir: async () => {},
      agir: async a => {
        chamadas.push(a)
        if (a.alv_duplo_clique) return aoDuploClique
        if (a.tecla === "enter" && a.janela === 1) return aoEnter
        return grade
      },
      alv: async () => alvMe5a,
    }
  }

  it("dispensa o aviso com Enter e lê o que está visível, marcando itensOcultos", async () => {
    const s = fake(telaAviso, telaRc)
    const r = await lerRc(s, RC)
    expect(r.itensOcultos).toBe(true)
    expect(r.pep).toBe("A.1")
    expect(s.chamadas.some(a => a.tecla === "enter" && a.janela === 1)).toBe(true)
  })
  it("sem o aviso: igual a antes, sem a marca", async () => {
    const r = await lerRc(fake(telaRc, undefined), RC)
    expect(r.itensOcultos).toBeUndefined()
    expect(r.pep).toBe("A.1")
  })
  it("outro popup continua sendo falha", async () => {
    const outro = { janelas: [{ titulo: "SAP", campos: [] }, { titulo: "Erro", campos: [{ id: "wnd[1]/usr/txtMESSTXT1", tipo: "campo", valor: "Outra coisa" }] }] }
    const s = fake(outro, telaRc)
    await expect(lerRc(s, RC)).rejects.toThrow(/não abriu na ME53N/)
    expect(s.chamadas.some(a => a.tecla === "enter" && a.janela === 1)).toBe(false)
  })
  it("depois do Enter a RC ainda não abriu: falha", async () => {
    await expect(lerRc(fake(telaAviso, telaAviso), RC)).rejects.toThrow(/não abriu na ME53N/)
  })
})

describe("pedidos das RCs vão à ME2N para o valor (10/12/2026)", () => {
  it("só os de RC não eliminada, fora de PEP mantido, ainda não lidos ou abertos", () => {
    const rcs = [
      { rc: "1", pep: "504-E.99.9.00001.01", pedido: "3700000001" },
      { rc: "2", pep: "504-E.99.9.00001.01", pedido: "3700000002" },
      { rc: "3", pep: "504-E.99.9.00001.01", pedido: "3700000003", eliminada: true },
      { rc: "4", pep: "504-E.99.9.00002.01", pedido: "3700000004" },
      { rc: "5", pep: "504-E.99.9.00001.01", pedido: "3700000005" },
      { rc: "6", pep: "504-E.99.9.00001.01" },
    ]
    const status = { "3700000002": { situacao: "concluido" }, "3700000005": { situacao: "aberto" } }
    expect(pedidosDasRcs(rcs, status, ["504-E.99.9.00002"])).toEqual(["3700000001", "3700000005"])
  })
})
