import path from "node:path"
import { describe, expect, it } from "vitest"
import { arquivoMapa, chaveEmpresa, chavesComCodigos, chavesDosFornecedores, codigoRainbow, impressao, porChave, quemReler, ehPrincipal, empresasDoContrato, montarEmpresa, nivel, normalizarEmpresa, empresasPorPedido, listaCompleta, argsDaColeta, diasAte, docDaPessoa, pessoaDaConsulta, ehCpf } from "./rainbow-coletar.mjs"

describe("mapa de contratos do Rainbow (arquivo local, fora do OneDrive)", () => {
  it("RAINBOW_MAPA vence; senão a pasta local da Central (CENTRAL_LOCAL no servidor), senão a do Windows", () => {
    expect(arquivoMapa({ RAINBOW_MAPA: "/x/mapa.json", CENTRAL_LOCAL: "/data/local" })).toBe("/x/mapa.json")
    expect(arquivoMapa({ CENTRAL_LOCAL: "/data/local" })).toBe(path.join("/data/local", "rainbow-contratos.json"))
    expect(arquivoMapa({ LOCALAPPDATA: "pasta-local-do-windows" })).toBe(path.join("pasta-local-do-windows", "CentralProjetos", "rainbow-contratos.json"))
  })
})

describe("codigoRainbow", () => {
  it("põe os zeros do Rainbow no número do SAP", () => {
    expect(codigoRainbow("4699999002")).toBe("004699999002")
    expect(codigoRainbow("004699999002")).toBe("004699999002")
  })
})

describe("ehPrincipal", () => {
  const empresas = [{ nome: "504 KAPA PROJETOS LTDA" }, { nome: "504 CONTRATADA EXEMPLO ENGENHARIA" }, { nome: "504 OMEGA ENGENHARIA" }]
  it("acha a contratada pelo começo do nome, sem o prefixo 504", () => {
    expect(ehPrincipal(empresas, "CONTRATADA EXEMPLO ENGENHARIA LTDA")).toBe(1)
  })
  it("casa nome abreviado e sem espaço (TAUMONTAGENS x TAU MONTAGENS)", () => {
    expect(ehPrincipal([{ empresa: "504 RUMO NORTE ENGENHARIA" }, { empresa: "504 TAUMONTAGENS" }], "TAU MONTAGENS ENGENHARIA S/A")).toBe(1)
  })
  it("nenhuma parecida ou sem fornecedor = -1", () => {
    expect(ehPrincipal(empresas, "FORNECEDOR A AUTOMAÇÃO LTDA")).toBe(-1)
    expect(ehPrincipal(empresas, undefined)).toBe(-1)
  })
  it("normaliza acento e pontuação", () => {
    expect(normalizarEmpresa("504 Construções S/A")).toBe("construcoessa")
  })
})

describe("empresasDoContrato", () => {
  it("só o código exato, sem CNPJ repetido", () => {
    const l = empresasDoContrato([
      { codigo: "004699999002", cnpj: "1", empresa: "A" },
      { codigo: "004699999002", cnpj: "1", empresa: "A" },
      { codigo: "14699999002", cnpj: "2", empresa: "B" },
      { codigo: "004699999002", cnpj: "3", empresa: "C" },
    ], "4699999002")
    expect(l.map(e => e.empresa)).toEqual(["A", "C"])
  })
})

describe("montarEmpresa", () => {
  const itens = [
    { tipo: "Empresa", empresa: "504 X", prestador: "", grupo: "PGR", documento: "PGR", situacao: "Vencido", validade: "01/10/2026", dias_para_vencer: -27 },
    { tipo: "Prestador", empresa: "504 X", prestador: "FULANO", matricula: "12", grupo: "ASO", documento: "ASO", situacao: "Vence em 20 dias", validade: "17/11/2026", dias_para_vencer: 20 },
    { tipo: "Prestador", empresa: "504 X", prestador: "BELTRANO", grupo: "NR 35", documento: "NR 35", situacao: "Falta", validade: null, dias_para_vencer: null },
  ]
  const prestadores = [
    { nome: "ZE", funcao: "PROJETISTA", matricula: "1", cpf: "00000000000", funcionario_status: [] },
    { nome: "FULANO", funcao: "ENGENHEIRO", matricula: "12", cpf: "11111111111", funcionario_status: [] },
  ]
  const e = montarEmpresa({ nome: "504 X", cnpj: "00.000.000/0001-00" }, "subcontratada", prestadores, itens)
  it("classifica cada pendência", () => {
    expect(e.pendencias.map(p => p.nivel)).toEqual(["vencido", "avencer", "falta"])
    expect(e.pendencias[0]).not.toHaveProperty("prestador")
    expect(e.pendencias[1]).toMatchObject({ prestador: "FULANO", validade: "17/11/2026", dias: 20 })
  })
  it("prestador com pendência vem primeiro e nada de CPF na saída", () => {
    expect(e.prestadores.map(f => [f.nome, f.pendente])).toEqual([["FULANO", true], ["ZE", false]])
    expect(JSON.stringify(e)).not.toMatch(/cpf|00000000000|11111111111/i)
  })
  it("nível pelo texto do Rainbow", () => {
    expect([nivel("Vencido"), nivel("Falta"), nivel("A vencer"), nivel("Vence em 3 dias")]).toEqual(["vencido", "falta", "avencer", "avencer"])
  })
})

describe("empresas que entram pelo pedido do contrato (não pelo código do contrato)", () => {
  // 05/11/2026: no Rainbow o Lauro Campos Esteves (504 ZEBRA MOBILIDADE) está no pedido 3699999005 do
  // contrato 4699999002 (Contratada Exemplo), não no contrato; a Central só olhava o código do contrato
  const rainbow = [
    { codigo: "003699999005", empresa: "504 ZEBRA MOBILIDADE", cnpj: "11.111.111/0001-11", prestadores: 1 },
    { codigo: "003699999005", empresa: "504 CONTRATADA EXEMPLO ENGENHARIA", cnpj: "55.555.555/0001-55", prestadores: 0 },
    { codigo: "003699999011", empresa: "504 GRUPO ALFA SUL", cnpj: "66.666.666/0001-66", prestadores: 8 },
    { codigo: "003699999010", empresa: "504 QUIMERA FIBRAS", cnpj: "22.222.222/0001-22", prestadores: 0 },
    { codigo: "003600099999", empresa: "504 OUTRA", cnpj: "33.333.333/0001-33", prestadores: 4 },
  ]
  const pedidos = ["3699999005", "3699999011", "3699999010"]
  it("só pedido do contrato, só empresa que ainda não está, só com gente no pedido", () => {
    expect(empresasPorPedido(rainbow, pedidos, new Set(["55.555.555/0001-55"]))).toEqual([
      { empresa: "504 ZEBRA MOBILIDADE", cnpj: "11.111.111/0001-11", pedidos: ["3699999005"], noPedido: 1 },
      { empresa: "504 GRUPO ALFA SUL", cnpj: "66.666.666/0001-66", pedidos: ["3699999011"], noPedido: 8 },
    ])
  })
  it("a mesma empresa em dois pedidos soma as pessoas", () => {
    const dois = [{ codigo: "1", empresa: "X", cnpj: "c", prestadores: 2 }, { codigo: "2", empresa: "X", cnpj: "c", prestadores: 3 }]
    expect(empresasPorPedido(dois, ["1", "2"], new Set())).toEqual([{ empresa: "X", cnpj: "c", pedidos: ["1", "2"], noPedido: 5 }])
  })
  it("lista completa só quando todos os ativos da empresa cabem no pedido", () => {
    expect(listaCompleta(1, 1)).toBe(true) // empresa pequena: 1 ativo, 1 no pedido
    expect(listaCompleta(105, 8)).toBe(false) // empresa grande: o Rainbow não diz quem são os 8
  })
})

describe("'A vencer' do Rainbow com a validade já passada (05/11/2026: 17 de 78)", () => {
  it("vale a data: validade passada é vencido, mesmo o Rainbow dizendo 'A vencer'", () => {
    expect(nivel("A vencer", -128)).toBe("vencido")
    expect(nivel("A vencer", 0)).toBe("avencer")
    expect(nivel("Vence em 12 dias", 12)).toBe("avencer")
    expect(nivel("A vencer")).toBe("avencer") // sem data, fica o que o Rainbow diz
    expect(nivel("Falta")).toBe("falta")
  })
  it("na pendência: aparece como Vencido e guarda o que o Rainbow disse", () => {
    const e = montarEmpresa({ nome: "504 TAUMONTAGENS", cnpj: "1" }, "principal", [], [
      { tipo: "Empresa", grupo: "Mensal", documento: "I- Demonstrativo de controle de compensações", situacao: "A vencer", validade: "30/06/2026", dias_para_vencer: -128 },
    ])
    expect(e.pendencias[0]).toMatchObject({ nivel: "vencido", situacao: "Vencido", situacaoRainbow: "A vencer", dias: -128 })
  })
})

describe("mapa contrato -> empresas: relê só quem mudou", () => {
  const agora = Date.parse("2026-11-06T12:00:00Z"), dia = 864e5
  const e = (n, extra = {}) => ({ id_emp_terc: `cifrado${Math.random()}`, nome: `E${n}`, cgc: `${n}`, total_cadastrado: 5, total_ativo: 3, contrato_status: 1, ...extra })
  const grupos = porChave([e(1), e(2), e(3, { total_ativo: 4 }), e(4), e(5)])
  const fp = n => impressao([e(n)])
  const mapa = {
    "1|E1": { fp: fp(1), t: agora - dia, contratos: [{ codigo: "004699999002" }] },
    "2|E2": { fp: fp(2), t: agora - dia, contratos: [] },
    "3|E3": { fp: fp(3), t: agora - dia, contratos: [] }, // ativos mudou de 3 para 4
    "4|E4": { fp: fp(4), t: agora - 20 * dia, contratos: [] }, // guardado há 20 dias
  }
  it("o id do Rainbow muda a cada leitura: a chave é CNPJ + nome", () => {
    expect(chaveEmpresa(e(1))).toBe(chaveEmpresa(e(1)))
    expect(porChave([e(7), e(7), e(8)]).get("7|E7")).toHaveLength(2)
  })
  it("nova, mudou e a do contrato acompanhado relê; a parada fica do mapa; a velha entra por segurança", () => {
    const r = quemReler(grupos, mapa, { agora, sempre: chavesComCodigos(mapa, ["4699999002"]) })
    expect(r.chaves.sort()).toEqual(["1|E1", "3|E3", "4|E4", "5|E5"])
    expect([r.novas, r.mudaram, r.seguranca]).toEqual([1, 1, 1])
  })
  it("o limite de segurança por rodada vale, as mais velhas primeiro", () => {
    const m = { ...mapa, "2|E2": { ...mapa["2|E2"], t: agora - 30 * dia } }
    const r = quemReler(grupos, m, { agora, maxSeguranca: 1 })
    expect(r.chaves).toContain("2|E2")
    expect(r.chaves).not.toContain("4|E4")
  })
  it("código do contrato casa sem os zeros da frente", () => {
    expect([...chavesComCodigos(mapa, ["4699999002"])]).toEqual(["1|E1"])
    expect([...chavesComCodigos(mapa, ["999"])]).toEqual([])
  })
})

describe("empresa do fornecedor sempre relida (23/11/2026: Fornecedor A 4699999005 sumido pelo mapa velho)", () => {
  const grupos = porChave([
    { cgc: "44.444.444/0001-44", nome: "504 FORNECEDOR A AUTOMACAO" },
    { cgc: "1", nome: "504 TAUMONTAGENS" },
    { cgc: "2", nome: "504 SERRALHERIA XYZ" },
  ])
  it("casa o nome do SAP com o do Rainbow e ignora as parecidas por pouco", () => {
    expect([...chavesDosFornecedores(grupos, ["FORNECEDOR A AUTOMAÇÃO LTDA"])]).toEqual(["44.444.444/0001-44|504 FORNECEDOR A AUTOMACAO"])
  })
  it("fornecedor vazio ou sem parecida não traz nada", () => {
    expect([...chavesDosFornecedores(grupos, ["", "ABC"])]).toEqual([])
  })
  it("a chave do fornecedor entra no reler mesmo com o mapa parado e sem o código", () => {
    const k = "44.444.444/0001-44|504 FORNECEDOR A AUTOMACAO"
    const mapa = Object.fromEntries([...grupos].map(([c, l]) => [c, { fp: impressao(l), t: Date.now(), contratos: [] }]))
    const r = quemReler(grupos, mapa, { sempre: chavesDosFornecedores(grupos, ["FORNECEDOR A AUTOMAÇÃO LTDA"]) })
    expect(r.chaves).toEqual([k])
  })
})

describe("um contrato só e consultas (07/12/2026)", () => {
  it("argsDaColeta: --contrato só com dígitos, --fornecedor, --consulta e --dias", () => {
    expect(argsDaColeta(["--contrato", "46.9999-0001", "--fornecedor", "ACME"])).toMatchObject({ contrato: "4699990001", fornecedor: "ACME", dias: 60 })
    expect(argsDaColeta(["--consulta", "pedido.json", "--dias", "30"])).toMatchObject({ consulta: "pedido.json", dias: 30, contrato: undefined })
    expect(argsDaColeta([])).toMatchObject({ contrato: undefined, consulta: undefined })
  })
  it("diasAte conta pela data dd/mm/aaaa; sem data, undefined", () => {
    const hoje = new Date(2026, 11, 7)
    expect(diasAte("10/12/2026", hoje)).toBe(3)
    expect(diasAte("01/12/2026", hoje)).toBe(-6)
    expect(diasAte(null, hoje)).toBeUndefined()
  })
  it("documento válido = ok; válido com data passada = vencido; falta = falta", () => {
    const hoje = new Date(2026, 11, 7)
    expect(docDaPessoa({ documento: "ASO", situacao: "Válido", validade: "01/06/2027" }, hoje).nivel).toBe("ok")
    expect(docDaPessoa({ documento: "ASO", situacao: "Válido", validade: "01/12/2026" }, hoje).nivel).toBe("vencido")
    expect(docDaPessoa({ documento: "NR35", situacao: "Falta" }, hoje).nivel).toBe("falta")
    expect(docDaPessoa({ documento: "NR10", situacao: "A vencer", validade: "20/12/2026" }, hoje)).toMatchObject({ nivel: "avencer", dias: 13 })
  })
  it("pessoa da consulta sai sem CPF, mesmo se o Rainbow mandar", () => {
    const p = pessoaDaConsulta("504 EMPRESA", { nome: "FULANO", funcao: "Eletricista", cpf: "12345678901", func_cpf: "123.456.789-01", id_func_terc: "x" }, [{ documento: "ASO", situacao: "Válido" }])
    expect(JSON.stringify(p)).not.toMatch(/\d{3}\.?\d{3}\.?\d{3}-?\d{2}/)
    expect(p).toMatchObject({ nome: "FULANO", empresa: "504 EMPRESA", funcao: "Eletricista" })
  })
  it("ehCpf: 11 dígitos sem letras", () => {
    expect(ehCpf("123.456.789-01")).toBe(true)
    expect(ehCpf("Maria 12345678901")).toBe(false)
    expect(ehCpf("Maria")).toBe(false)
  })
})

import { prestadoresLidos, POR_PAGINA_PRESTADORES } from "./rainbow-coletar.mjs"

describe("prestadores já lidos vão para a leitura dos documentos (14/12/2026)", () => {
  const pessoa = n => ({ nome: `Pessoa ${n}`, funcionario_status: [{ id_grupo_cobranca: "0", status: 1 }] })
  it("cada empresa pelo id do Rainbow, só com a lista que veio inteira", () => {
    const empresas = [{ id_emp_terc: "A" }, { id_emp_terc: "B" }, { id_emp_terc: "C" }, { id_emp_terc: "D" }]
    const cheia = Array.from({ length: POR_PAGINA_PRESTADORES }, (_, i) => pessoa(i))
    const r = prestadoresLidos(empresas, [[pessoa(1)], { erro: "caiu" }, cheia, []])
    // B falhou e C pode ter mais gente que a página: essas o MCP lê de novo, como antes
    expect(Object.keys(r)).toEqual(["A", "D"])
    expect(r.A).toEqual([pessoa(1)])
    expect(r.D).toEqual([])
  })
  it("sem empresas, nada", () => {
    expect(prestadoresLidos([], [])).toEqual({})
  })
})
