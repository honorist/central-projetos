import { describe, expect, it } from "vitest"
import { aplicarSituacao, camposDoFormulario, cartaoDaApi, paraConferir, solicitacao, urlDireta, dataHoraEtapa, etapasGuardadas, foraDaColeta, formularioGuardado, rcDe, resumoDoFormulario, temFormulario, primeiraDataEtapas, ultimaDataEtapas } from "./zeev-coletar.mjs"
import { dataISO, juntarHistoricoZeev } from "./gravar-snapshot.mjs"

// mesmo formato que lerRelatorioNaPagina devolve da página do relatório (dados fictícios)
const v = valor => ({ valor })
const RELATORIO_OS = {
  blocos: [
    { bloco: "Dados da Solicitação", campos: [
      { chave: "gestor", rotulo: "Gestor", valor: "" },
      { chave: "areaDeExecucao", rotulo: "Área de execução", valor: "Máquina de Secagem G1" },
      { chave: "descricaoDoServicoASerExecutado", rotulo: "Descrição do serviço à ser executado", valor: "Instalação de seccionadoras em 5 motores\n466-26-039 Transportador de folhas\n466-25-035 Agrupador longitudinal" },
      { chave: "estimativaDeCusto", rotulo: "Estimativa de Custo", valor: "76.000,00" },
      { chave: "especificacao", rotulo: "Especificação Técnica Simplificada", valor: "", arquivos: [{ nome: "et_rev1", url: "https://x/1" }, { nome: "Download", url: "https://x/1" }] },
    ] },
    { bloco: "Dados do Fornecedor", campos: [{ chave: "solicitante", rotulo: "Nome da empresa", valor: "70003 - EMPRESA X LTDA" }] },
    { bloco: "SAP", campos: [{ chave: "numeroDaRc", rotulo: "Número da RC", valor: "109999007" }] },
    { bloco: "Variáveis", campos: [{ chave: "codUser", rotulo: "codUser", valor: "6511" }] },
  ],
  tabelas: [
    { bloco: "Dados da Proposta - Itens da LPU", colunas: [{ chave: "", rotulo: "Item" }, { chave: "", rotulo: "Unidade" }, { chave: "", rotulo: "Quantidade" }, { chave: "", rotulo: "Quantidade Utilizada" }, { chave: "", rotulo: "Preço Total" }],
      linhas: [[v("Cabo de cobre nu 25 mm²"), v("m"), v("50,00"), v(""), v("2.422,50")]] },
    // linha em branco do modelo: o Zeev guarda a lista de opções inteira e o total zerado
    { bloco: "Dados da Proposta - Itens fora da LPU", colunas: [{ chave: "", rotulo: "Item" }, { chave: "", rotulo: "Preço Total" }], linhas: [[v("AN1, AN2, AN3, ..."), v("0,00")]] },
    { bloco: "Anexos Opcionais", colunas: [{ chave: "arquivo", rotulo: "Arquivo" }], linhas: [[{ valor: "", arquivos: [{ nome: "proposta_66", url: "https://x/2" }] }]] },
  ],
}

describe("formulário pela estrutura da página", () => {
  it("guarda blocos sem vazios e sem 'Variáveis', tabelas sem linha em branco e anexos sem repetição", () => {
    const g = formularioGuardado(RELATORIO_OS)
    expect(g.formulario.map(b => b.bloco)).toEqual(["Dados da Solicitação", "Dados do Fornecedor", "SAP"])
    expect(g.formulario[0].campos.map(c => c.rotulo)).not.toContain("Gestor")
    expect(g.tabelas).toHaveLength(1)
    expect(g.tabelas[0].colunas.map(c => c.rotulo)).toEqual(["Item", "Unidade", "Quantidade", "Preço Total"])
    expect(g.anexos.map(a => a.nome)).toEqual(["et_rev1", "proposta_66"])
  })
  it("resumo: serviço inteiro (com as linhas de baixo), empresa sem código, RC e itens", () => {
    const r = resumoDoFormulario(formularioGuardado(RELATORIO_OS))
    expect(r.descritivo).toContain("466-25-035 Agrupador longitudinal")
    expect(r).toMatchObject({ empresa: "EMPRESA X LTDA", estimativa: "76.000,00", rcSap: "109999007", itens: "Cabo de cobre nu 25 mm²" })
  })
  it("etapas: datas do relatório (en-US) em aaaa-mm-dd hh:mm; a aberta tem prazo", () => {
    expect(dataHoraEtapa("10/14/2026 4:41:48 PM")).toBe("2026-10-14 16:41")
    expect(dataHoraEtapa("10/8/2026 12:05:00 AM")).toBe("2026-10-08 00:05")
    const e = etapasGuardadas([
      { etapa: "T06 - Emitir PC", inicio: "10/14/2026 4:41:48 PM", fim: "10/21/2026 11:21:06 AM", concluida: true, resultado: "Revisado", obs: "Rc aguardando aprovação", pessoas: [{ nome: "FULANO", papel: "Suprimentos" }] },
      { etapa: "T05 - Abrir RC", inicio: "10/21/2026 11:21:07 AM", fim: "10/22/2026 11:21:00 AM", concluida: false, atrasada: true, resultado: "Ongoing", pessoas: [{ nome: "A" }, { nome: "B" }] },
    ])
    expect(e[0]).toMatchObject({ fim: "2026-10-21 11:21", resultado: "Revisado", obs: "Rc aguardando aprovação", quem: "FULANO", papel: "Suprimentos" })
    expect(e[1]).toMatchObject({ prazo: "2026-10-22 11:21", aberta: true, atrasada: true, quem: "A, B" })
  })
  it("memória: o cartão de hoje não apaga o formulário nem o link direto", () => {
    const anterior = { historico: [{ id: "9", formulario: [{ bloco: "SAP", campos: [] }], etapasZeev: [{ etapa: "T01" }], url: "https://zeev.exemplo.com/2.0/audit?c=abc" }] }
    const [h] = juntarHistoricoZeev(anterior, [{ id: "9", url: "https://zeev.exemplo.com/report/my" }], "2026-10-23")
    expect(h.formulario).toHaveLength(1)
    expect(h.etapasZeev).toHaveLength(1)
    expect(h.url).toBe("https://zeev.exemplo.com/2.0/audit?c=abc")
  })
  it("OS da Fornecedor Fora Exemplo fica fora: pelo cartão (com quem) ou pela contratada do formulário, e sai da memória", () => {
    expect(foraDaColeta({ comQuem: "FORNECEDOR FORA EXEMPLO LTDA" })).toBe(true)
    expect(foraDaColeta({ formulario: [{ bloco: "x", campos: [{ rotulo: "Nome da empresa", valor: "700005 - FORNECEDOR FORA EXEMPLO LTDA" }] }] })).toBe(true)
    expect(foraDaColeta({ comQuem: "SIGMA", empresa: "SIGMA" })).toBe(false)
    const h = juntarHistoricoZeev({ historico: [{ id: "1", empresa: "FORNECEDOR FORA EXEMPLO LTDA" }, { id: "2", empresa: "SIGMA" }] }, [], "2026-10-23")
    expect(h.map(x => x.id)).toEqual(["2"])
  })
  it("data com mês > 12 não vira data inválida", () => {
    expect(dataISO("10/31/2024")).toBeUndefined()
    expect(dataISO("31/10/2024")).toBe("2024-10-31")
  })
})

describe("última atualização do processo", () => {
  it("pega a data mais recente das etapas (formato en-US do relatório)", () => {
    expect(ultimaDataEtapas([
      { tarefa: "Realizar solicitação", texto: "9/9/2026 | 8:42:35 AM | HF" },
      { tarefa: "T03 - Criar RC (RPA)", texto: "10/7/2026 | 11:23:44 AM | Aprovado" },
    ])).toBe("2026-10-07")
    expect(ultimaDataEtapas([])).toBe("")
  })

  it("abertura = início da primeira etapa, quando o cartão não traz", () => {
    expect(primeiraDataEtapas([
      { tarefa: "T03", texto: "10/7/2026 | 11:23:44 AM" },
      { tarefa: "Realizar solicitação", texto: "9/9/2026 | 8:42:35 AM" },
    ])).toBe("09/09/2026")
    const h = juntarHistoricoZeev({ historico: [{ id: "3", aberturaEm: "09/09/2026" }] }, [{ id: "3", aberturaEm: "" }], "2026-10-22")
    expect(h[0].aberturaEm).toBe("09/09/2026")
  })

  it("na memória: mantém a do relatório e vira hoje quando a etapa muda", () => {
    const anterior = { data: "2026-10-20", historico: [{ id: "1", etapa: "T01", situacao: "Ongoing", comQuem: "A", ultimaAtualizacao: "2026-10-15" }, { id: "2", etapa: "T02", situacao: "Ongoing", comQuem: "B", ultimaAtualizacao: "2026-10-10" }] }
    const h = juntarHistoricoZeev(anterior, [{ id: "1", etapa: "T01", situacao: "Ongoing", comQuem: "A" }, { id: "2", etapa: "T03", situacao: "Ongoing", comQuem: "C" }], "2026-10-22")
    expect(h.find(x => x.id === "1").ultimaAtualizacao).toBe("2026-10-15")
    expect(h.find(x => x.id === "2").ultimaAtualizacao).toBe("2026-10-22")
  })
})

// mesmo formato da tela do Zeev: "Rótulo:<TAB>valor", valor longo continua nas linhas de baixo
const RC = [
  "Dados da solicitação",
  "Solicitante:\tFULANO DE TAL",
  "Tipo de requisição:\tZRFU ReqC Def Técnica",
  "Justificativa da solicitação:\tContratação direta da empresa X para consultoria técnica no pátio de madeira.",
  "Escopo: levantamento geral das linhas de picagem; diagnóstico dos problemas existentes.",
  "CC: 2BR0000000",
  "Data da remessa:\t19/10/2026",
  "Nº da requisição no SAP:\t109999008",
  "Dados da compra",
  "Cód. material\tCód. serviço\tDescrição\tQtde\tQtde\tPreço\tPreço\tTotal",
  "7.01- PEP Serviço\tEspecialista pátio de madeiras\t\t1\t\t120.000,00\t\t120.000,00",
  "Total da requisição",
  "Total dos serviços:\t120.000,00",
].join("\n")

const OS = [
  "Dados da Solicitação",
  "Nome do solicitante\tFULANO DE TAL",
  "Gestor",
  "Número do Projeto\t504-M.99.9.00006.571",
  "Descrição simplificada do projeto",
  "Descrição do serviço à ser executado\tProjeto de engenharia para instalação de 16 termopares na CR2: levantamento de campo e folhas de dados.",
  "PEP: 504-E.99.9.00004 (Termopares)",
  "Engenheiro de Implantação",
  "Estimativa de Custo\t90.000,00",
  "Dados do Fornecedor",
  "Nome da empresa\t700004 - CONTRATADA EXEMPLO ENGENHARIA LTDA",
  "CNPJ\t00.000.000/0001-00",
].join("\n")

describe("formulário do Zeev", () => {
  it("RC CAPEX: do que se trata (1ª linha da justificativa), itens, total e RC do SAP", () => {
    const f = camposDoFormulario(RC)
    expect(f.descritivo).toBe("Contratação direta da empresa X para consultoria técnica no pátio de madeira.")
    expect(f.justificativa).toContain("Escopo: levantamento geral das linhas de picagem")
    expect(f.justificativa).toContain("CC: 2BR0000000")
    expect(f.itens).toBe("Especialista pátio de madeiras")
    expect(f.estimativa).toBe("R$ 120.000,00")
    expect(f.rcSap).toBe("109999008")
  })
  it("OS: serviço a ser executado (com a continuação), empresa sem o código, estimativa e PEP", () => {
    const f = camposDoFormulario(OS)
    expect(f.descritivo).toMatch(/^Projeto de engenharia para instalação de 16 termopares/)
    expect(f.descritivo).toContain("PEP: 504-E.99.9.00004")
    expect(f).toMatchObject({ empresa: "CONTRATADA EXEMPLO ENGENHARIA LTDA", estimativa: "90.000,00", pepForm: "504-M.99.9.00006.571" })
  })
  it("texto longo não é cortado", () => {
    const longo = "Instalação de seccionadoras. ".repeat(40)
    expect(camposDoFormulario(`Descrição do serviço à ser executado\t${longo}`).descritivo.length).toBeGreaterThan(1000)
  })
  it("quais processos têm formulário lido e RC no texto", () => {
    expect(temFormulario("REQUISIÇÃO DE COMPRAS - CAPEX")).toBe(true)
    expect(temFormulario("AUTORIZAÇÃO DE SERVIÇOS OS (ORDEM DE SERVIÇO)")).toBe(true)
    expect(temFormulario("ACESSO VISITANTES")).toBe(false)
    expect(rcDe("RC 109999006 criada")).toBe("109999006")
  })
})

describe("link direto do relatório", () => {
  it("só aceita o relatório do Zeev guardado na 1ª leitura", () => {
    expect(urlDireta({ url: "https://zeev.exemplo.com/2.0/audit?c=abc%2Fdef" })).toBe("https://zeev.exemplo.com/2.0/audit?c=abc%2Fdef")
    expect(urlDireta({ url: "https://zeev.exemplo.com/report/my" })).toBe("")
    expect(urlDireta({})).toBe("")
    expect(urlDireta(undefined)).toBe("")
  })
})

describe("lista de solicitações pela API do Zeev (sem rolar o Request tracking no Chrome)", () => {
  // item real de /api/internal/bpms/1.0/instances (05/11/2026)
  const rc = { c: 769793, serviceorflowname: "Requisição de compras - CAPEX v. 2",
    resume: "<b>Solicitante: </b>ANA SOUZA</br>\r\n<b>Data da solicitação: </b>30/10/2026</br>\r\n<b>Tipo de requisição: </b>ZRSV Req. compra Serviço</br>",
    startdate: "10/30/2026 9:28 AM", enddate: "", flowresult: "Ongoing", status: "Ongoing",
    link: "https://zeev.exemplo.com/2.0/audit?c=eaBKhIga%2FfDNREtMIWHjblHQ%2FVXz8bL0b6kOiyACjciRXyK1Ra5iAudBdUG4C5BG",
    tasktitle: "T01-Avaliar requisição de compra-CAPEX", taskexpires: "11/9/2026", taskresponsible: "EDGAR MOREIRA DA CUNHA" }
  const opa = { c: 770012, serviceorflowname: "Processo observações de práticas ambientais - OPA v. 3", resume: "", status: "Aprovado", flowresult: "Aprovado",
    link: "https://zeev.exemplo.com/2.0/audit?c=x", tasktitle: "", taskexpires: "", taskresponsible: "" }
  it("vira o mesmo cartão que a tela dava (processo em maiúsculas, sem a versão)", () => {
    expect(cartaoDaApi(rc)).toEqual({
      numero: 769793, processo: "REQUISIÇÃO DE COMPRAS - CAPEX", versao: "2",
      dados: { Solicitante: "ANA SOUZA", "Data da solicitação": "30/10/2026", "Tipo de requisição": "ZRSV Req. compra Serviço" },
      situacao: "Ongoing", atividade: "T01-Avaliar requisição de compra-CAPEX", responsavel: "EDGAR MOREIRA DA CUNHA", prazo: "09/11/2026",
      link: rc.link,
    })
  })
  it("e a solicitação gravada fica igual à de antes, agora com o prazo e o link direto", () => {
    expect(solicitacao(cartaoDaApi(rc))).toMatchObject({
      id: "769793", processo: "REQUISIÇÃO DE COMPRAS - CAPEX", titulo: "ZRSV Req. compra Serviço", situacao: "Ongoing", aberta: true,
      etapa: "T01-Avaliar requisição de compra-CAPEX", comQuem: "EDGAR MOREIRA DA CUNHA", prazo: "09/11/2026", aberturaEm: "30/10/2026",
      dados: { Solicitante: "ANA SOUZA", "Data da solicitação": "30/10/2026", "Tipo de requisição": "ZRSV Req. compra Serviço" },
      url: rc.link,
    })
  })
  it("concluída: etapa = situação, sem prazo nem responsável", () => {
    expect(solicitacao(cartaoDaApi(opa))).toMatchObject({ id: "770012", processo: "PROCESSO OBSERVAÇÕES DE PRÁTICAS AMBIENTAIS - OPA", situacao: "Aprovado", aberta: false, etapa: "Aprovado", comQuem: "", prazo: "", dados: {} })
  })
  it("cartão da tela (sem link) continua com a url da lista", () => {
    expect(solicitacao({ numero: 1, processo: "X", dados: {}, situacao: "Ongoing" }).url).toBe("https://zeev.exemplo.com/report/my")
  })
})

describe("solicitação aberta que saiu das páginas recentes (08/12/2026)", () => {
  const hist = [
    { id: "101", processo: "OS", situacao: "Ongoing", aberta: true, ultimaVez: "2026-12-03" },
    { id: "102", processo: "OPA", situacao: "Ongoing", aberta: true, ultimaVez: "2026-11-18" },
    { id: "103", processo: "OS", situacao: "Aprovado", aberta: false, ultimaVez: "2026-11-01" },
    { id: "104", processo: "OS", situacao: "Ongoing", aberta: true, ultimaVez: "2026-12-08" },
    { id: "105", processo: "OS", situacao: "Situação desconhecida", aberta: false, situacaoDesconhecidaDesde: "2026-11-10", ultimaVez: "2026-11-10" },
  ]
  it("confere as abertas que não vieram na lista, a mais antiga primeiro, depois as de situação desconhecida, até o teto", () => {
    expect(paraConferir(hist, new Set(["104"]), 30, "2026-12-08").map(h => h.id)).toEqual(["102", "101", "105"])
    expect(paraConferir(hist, new Set(["104"]), 2, "2026-12-08").map(h => h.id)).toEqual(["102", "101"])
  })
  it("desconhecida há mais de 30 dias não é mais procurada (não gasta o teto da rodada)", () => {
    expect(paraConferir(hist, new Set(["104"]), 30, "2026-12-11").map(h => h.id)).toEqual(["102", "101"])
  })
  it("a busca pelo número atualiza situação, etapa e com quem; fechada sai do andamento", () => {
    const s = { ...hist[0], etapa: "T02", comQuem: "A", situacaoDesconhecidaDesde: "2026-11-25" }
    aplicarSituacao(s, cartaoDaApi({ c: 101, serviceorflowname: "OS v. 1", status: "Aprovado", flowresult: "Aprovado", link: "https://zeev.exemplo.com/2.0/audit?c=k" }))
    expect(s).toMatchObject({ situacao: "Aprovado", aberta: false, etapa: "Aprovado", comQuem: "", url: "https://zeev.exemplo.com/2.0/audit?c=k" })
    expect(s.situacaoDesconhecidaDesde).toBeUndefined()
    const t = { ...hist[1], etapa: "T01" }
    aplicarSituacao(t, cartaoDaApi({ c: 102, serviceorflowname: "OPA v. 1", status: "Ongoing", tasktitle: "T03", taskresponsible: "B" }))
    expect(t).toMatchObject({ situacao: "Ongoing", aberta: true, etapa: "T03", comQuem: "B" })
  })
  it("sem conseguir conferir por 7 dias, a memória marca a situação como desconhecida e ela não conta como aberta", () => {
    const h = juntarHistoricoZeev({ data: "2026-12-07", historico: hist }, [{ id: "104", situacao: "Ongoing", aberta: true }], "2026-12-08")
    const de = id => h.find(x => x.id === id)
    expect(de("102")).toMatchObject({ aberta: false, situacao: "Situação desconhecida", situacaoAnterior: "Ongoing", situacaoDesconhecidaDesde: "2026-11-18", ultimaVez: "2026-11-18" })
    expect(de("101")).toMatchObject({ aberta: true, situacao: "Ongoing" })
    expect(de("101").situacaoDesconhecidaDesde).toBeUndefined()
    expect(de("103")).toMatchObject({ aberta: false, situacao: "Aprovado" })
    expect(de("103").situacaoDesconhecidaDesde).toBeUndefined()
    expect(de("105").situacaoDesconhecidaDesde).toBe("2026-11-10")
  })
  it("vista de novo, a marca sai", () => {
    const [h] = juntarHistoricoZeev({ historico: [hist[4]] }, [{ id: "105", situacao: "Ongoing", aberta: true }], "2026-12-08")
    expect(h).toMatchObject({ aberta: true, situacao: "Ongoing", ultimaVez: "2026-12-08" })
    expect(h.situacaoDesconhecidaDesde).toBeUndefined()
    expect(h.situacaoAnterior).toBeUndefined()
  })
  it("desconhecida não sai da memória pelo corte de 2 anos dos encerrados", () => {
    const velha = { id: "106", processo: "OS", situacao: "Situação desconhecida", aberta: false, situacaoDesconhecidaDesde: "2024-01-10", ultimaVez: "2024-01-10", ultimaAtualizacao: "2024-01-05" }
    expect(juntarHistoricoZeev({ historico: [velha] }, [], "2026-12-08").map(x => x.id)).toEqual(["106"])
  })
})

describe("API do Zeev: igual à tela", () => {
  it("'Em andamento' (a API às vezes responde em português) fica 'Ongoing', como a tela gravava", () => {
    expect(cartaoDaApi({ c: 1, serviceorflowname: "X v. 1", status: "Em andamento", flowresult: "Em andamento" }).situacao).toBe("Ongoing")
  })
  it("mais de um responsável: 'NOME , +N' como a tela", () => {
    expect(cartaoDaApi({ c: 1, serviceorflowname: "X v. 1", status: "Ongoing", taskresponsible: "LORENA ANTUNES LESSA", taskcountresponsible: "2" }).responsavel).toBe("LORENA ANTUNES LESSA , +1")
    expect(cartaoDaApi({ c: 1, serviceorflowname: "X v. 1", status: "Ongoing", taskresponsible: "A", taskcountresponsible: "1" }).responsavel).toBe("A")
  })
})
