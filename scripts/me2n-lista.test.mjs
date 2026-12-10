import { describe, expect, it } from "vitest"
import { pedidosDaListaMe2n, statusDaLista } from "./me2n-lista.mjs"

// forma da lista exportada da ME2N ALLES (06/11/2026), com nomes e números inventados
const SEP = "------------------------------------------------------------------------------------"
const HIST = ["|Ctg.|Nº doc.   |Itm |TMv|Dt.lanç.|         Qtd.  em UMP|    Val. em moeda int  |  |", SEP]
const LOG = ["|Responsável       Data       Hora     Transação   Doc.modif.                      |", SEP]
const LISTA = [
  "﻿" + SEP,
  "|Pedido     Tip  Forneced.  Nome                                 GrC DatPedido     |",
  SEP,
  "|3600000001 ZPSK 90000      FORNECEDOR TESTE LTDA                G31 16.07.2024    |",
  "| 00001                    Serviço parcial encerrado                5120           |",
  "|    D P 4901                         1,000  LE       23.125,76  BRL       1 LE    |",
  "|             D 30.09.2024            1,000  LE  ReqC 15000001   00001             |",
  "|     a ser fornecido                                      0,00  BRL     0,00 %    |",
  SEP, ...HIST,
  "|WE  |5100000001|0001|101|17.09.24|                     |       13.214,72  BRL     |",
  "|Total entradas de mercadoria     |                     |       11.992,36  BRL     |",
  "|RE-L|5100000002|0001|   |30.09.24|                     |       11.992,36  BRL     |",
  SEP, SEP, ...LOG,
  "|CabeçDoc. 00106201YB                                                              |",
  "|Item     00001                                                                    |",
  "|USUARIO1          08.04.2025 15.29.47 ME23N       1400000001                      |",
  "|ELIKZ      Código de recebimento concluído Modif.                                 |",
  "|Ant:                                                                              |",
  "|Nov: X                                                                            |",
  "|EREKZ      Código da fatura final Modif.                                          |",
  "|Ant:                                                                              |",
  "|Nov: X                                                                            |",
  SEP,
  "| 00002 54335943           ITEM COM MATERIAL E ELIMINADO            0012100        |",
  "|  L   P 4901                             1  PC    1.000,00  BRL       1 PC    |",
  "|     a ser fornecido                     0  PC            0,00  BRL     0,00 %    |",
  SEP,
  "| 00003                    Mensalidade sem entrada                  5120           |",
  "|    D P 4901                             1  ZZ8      500,00  BRL       1 ZZ8   |",
  "|     a ser fornecido                                      0,00  BRL     0,00 %    |",
  SEP, ...LOG,
  "|CabeçDoc. 00100101PB                                                              |",
  "|Item     00003                                                                    |",
  "|DivisRem.  0001                                                                   |",
  "|USUARIO2          05.05.2026 14.18.44 ME23N       1500000001                      |",
  "|EINDT      Data de remessa do item Modif.                                         |",
  "|Nov: 05.05.2026                                                                   |",
  SEP,
  "|3600000002 ZPSK 90001      OUTRO FORNECEDOR LTDA                G31 04.05.2026    |",
  "| 00001                    Serviço aberto                           5120           |",
  "|    D P 4901                         1,000  LE        2.000,00  BRL       1 LE    |",
  "|     a ser fornecido                                  1.200,00  BRL    60,00 %    |",
  SEP, ...HIST,
  "|WE  |5100000003|0001|101|17.06.26|                     |        1.000,00  BRL     |",
  "|WE  |5100000004|0001|102|18.06.26|                     |          200,00- BRL     |",
  SEP,
  "| 00002                    Remessa final na MIGO                    5120           |",
  "|    D P 4901                         1,000  LE        1.000,00  BRL       1 LE    |",
  "|     a ser fornecido                                      0,00  BRL     0,00 %    |",
  SEP, ...HIST,
  "|WE  |5100000005|0001|101|17.06.26|                     |          600,00  BRL     |",
  SEP, ...LOG,
  "|CabeçDoc. 3600000002                                                              |",
  "|Item     00002                                                                    |",
  "|USUARIO3          01.07.2026 10.00.00 ME23N       1600000001                      |",
  "|EREKZ      Código da fatura final Modif.                                          |",
  "|Ant:                                                                              |",
  "|Nov: X                                                                            |",
  "|USUARIO3          02.07.2026 10.00.00 ME23N       1600000002                      |",
  "|EREKZ      Código da fatura final Modif.                                          |",
  "|Ant: X                                                                            |",
  "|Nov:                                                                              |",
  SEP,
].join("\r\n")

describe("pedidosDaListaMe2n", () => {
  const m = pedidosDaListaMe2n(LISTA)

  it("separa os pedidos e os itens, com o item sem os zeros", () => {
    expect([...m.keys()]).toEqual(["3600000001", "3600000002"])
    expect(m.get("3600000001").itens.map(i => i.item)).toEqual(["1", "2", "3"])
    expect(m.get("3600000001").moeda).toBe("BRL")
  })

  it("valor, entregue pelas entradas de mercadoria e as marcas do registro de modificações (chave que não é o pedido)", () => {
    const i = m.get("3600000001").itens[0]
    expect(i).toMatchObject({ valor: 23125.76, entregue: 13214.72, faturado: 11992.36, remessaFinal: true, faturaFinal: true, eliminado: false })
  })

  it("item com material e eliminado (L na coluna E), com a quantidade antes do 'a ser fornecido'", () => {
    expect(m.get("3600000001").itens[1]).toMatchObject({ valor: 1000, eliminado: true, aSerFornecido: 0, remessaFinal: false })
  })

  it("item sem entrada de mercadoria com 'a ser fornecido' 0 não é remessa final; divisão de remessa não conta", () => {
    expect(m.get("3600000001").itens[2]).toMatchObject({ entregue: 0, remessaFinal: false, faturaFinal: false })
  })

  it("estorno (102) desconta; a última alteração vale (fatura final marcada e desmarcada)", () => {
    const [a, b] = m.get("3600000002").itens
    expect(a).toMatchObject({ entregue: 800, aSerFornecido: 1200, remessaFinal: false })
    // entrada parcial e nada mais a fornecer: remessa final marcada na própria entrada
    expect(b).toMatchObject({ entregue: 600, remessaFinal: true, faturaFinal: false })
  })

  it("situação no formato de statusPedidos", () => {
    expect(statusDaLista(m.get("3600000001"), "2026-11-06")).toMatchObject({ situacao: "aberto", sobra: 9911.04, /* o item 3 (sem entrega) segue aberto */ conferidoEm: "2026-11-06", fonte: "ME2N-ALLES" })
    expect(statusDaLista(m.get("3600000002"), "2026-11-06")).toMatchObject({ situacao: "aberto", sobra: 400 })
  })

  it("bloqueado (S) conta como eliminado; material entregue por inteiro tem remessa final (a automática do SAP)", () => {
    const bloq = pedidosDaListaMe2n(LISTA.replace("|    D P 4901                         1,000  LE        2.000,00", "|  S D P 4901                         1,000  LE        2.000,00"))
    expect(bloq.get("3600000002").itens[0].eliminado).toBe(true)
    const mat = pedidosDaListaMe2n(LISTA.replace("| 00002                    Remessa final na MIGO", "| 00002 74003570           Material inteiro      ")
      .replace("|          600,00  BRL     |", "|        1.000,00  BRL     |"))
    expect(mat.get("3600000002").itens[1]).toMatchObject({ material: "74003570", entregue: 1000, remessaFinal: true })
    // o mesmo entregue por inteiro, sendo serviço: sem marca (como a ME23N mostra)
    const serv = pedidosDaListaMe2n(LISTA.replace("|          600,00  BRL     |", "|        1.000,00  BRL     |"))
    expect(serv.get("3600000002").itens[1]).toMatchObject({ entregue: 1000, remessaFinal: false })
  })

  it("histórico em outra moeda marca o pedido (vai à ME23N)", () => {
    const usd = LISTA.replace("13.214,72  BRL", "13.214,72  USD")
    expect(pedidosDaListaMe2n(usd).get("3600000001").outraMoeda).toBe("USD")
  })

  it("linha de item fora do formato é erro (a coleta volta para a ME23N)", () => {
    expect(() => pedidosDaListaMe2n(LISTA.replace("1,000  LE       23.125,76  BRL       1 LE", "formato novo"))).toThrow(/fora do formato/)
  })
})

describe("fornecedor do pedido na ME2N (07/12/2026)", () => {
  it("código e nome do cabeçalho de cada pedido", () => {
    const m = pedidosDaListaMe2n(LISTA)
    expect(m.get("3600000001")).toMatchObject({ fornecedorCodigo: "90000", fornecedor: "FORNECEDOR TESTE LTDA" })
    expect(m.get("3600000002")).toMatchObject({ fornecedorCodigo: "90001", fornecedor: "OUTRO FORNECEDOR LTDA" })
  })
})

describe("faturado e data do pedido no status (10/12/2026)", () => {
  it("statusDaLista guarda o faturado de cada item e a data do pedido", () => {
    const s = statusDaLista(pedidosDaListaMe2n(LISTA).get("3600000001"), "2026-12-10")
    expect(s.data).toBe("2024-07-16")
    expect(s.itens[0].faturado).toBe(11992.36)
  })
})
