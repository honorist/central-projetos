// Regras que dependiam dos nomes da empresa, da contratada e das pessoas: agora vêm da configuração.
// Os testes rodam com config/central.exemplo.json (vite.config.ts): "Empresa Exemplo" / "EMPX",
// "Contratada Exemplo", "Fornecedor A", "Ana Souza" (eu) e "Bruno Quintanilha", "Carla Dias" (prioridade de e-mail).
// O resultado tem de ser o mesmo de antes da limpeza com os nomes reais trocados pelos do exemplo.
import { describe, expect, it } from "vitest"
import fsp from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { configPublica, definirConfig, ehDaEmpresa, lerConfig, obterConfig, regexPrimeiroNome } from "./config.mjs"
import { empresaDaEtapa, termoDeOutro } from "../scripts/greendocs-projetos.mjs"
import { pedidoMelhorar } from "./demandas.mjs"
import { pessoasDoProjetoGd } from "./equipe-greendocs.mjs"
import { divisoesPadrao, lerDivisoes, normalizarDivisoes } from "./divisoes.mjs"
import { pontuar, selecionarEmails } from "../scripts/outlook-coletar.mjs"
import { criarArmazem } from "./armazem.mjs"
import { serieDocsParados } from "./series.mjs"
import { divisaoDaPessoa } from "./organograma-projeto.mjs"

const TRAVESSAO = String.fromCharCode(0x2013)

describe("configuração em uso", () => {
  it("obterConfig devolve a de exemplo nos testes", () => {
    expect(obterConfig().empresa.sigla).toBe("EMPX")
    expect(configPublica(obterConfig())).toEqual(configPublica(lerConfig()))
  })
  it("ehDaEmpresa: começa com a empresa (como o antigo /^sigla\\b/i)", () => {
    expect(ehDaEmpresa("EMPX")).toBe(true)
    expect(ehDaEmpresa("Empresa Exemplo Brasil")).toBe(true)
    expect(ehDaEmpresa("empx")).toBe(true)
    expect(ehDaEmpresa("Fornecedor A")).toBe(false)
    expect(ehDaEmpresa("")).toBe(false)
  })
  it("regexPrimeiroNome aceita com e sem acento", () => {
    const r = regexPrimeiroNome("Délia Souza")
    expect(r.test("DELIA")).toBe(true)
    expect(r.test("Délia")).toBe(true)
    expect(r.test("Souza")).toBe(false)
  })
})

describe("GreenDocs: empresa da etapa", () => {
  it("etapa do fornecedor fica com o fornecedor; as outras com a empresa", () => {
    expect(empresaDaEtapa("[DE] Emissão", "Fornecedor A")).toBe("Fornecedor A")
    expect(empresaDaEtapa("Versão para Fornecedor", "")).toBe("Fornecedor")
    expect(empresaDaEtapa("Aprovação", "Fornecedor A")).toBe("EMPX")
  })
})

describe("GreenDocs: equipe do projeto", () => {
  const projeto = { id: "p", pep: "504-E.99.9.00001" }
  const P = "504 - E.99.9.00001 - Projeto"
  it("sem o usuário (primeiro nome de pessoas.eu), sem contas do sistema; empresa vazia = a empresa; fornecedor vira um cartão", () => {
    const snap = { itens: [
      { bloco: "C", projeto: P, comQuem: "Ana Souza, Bruno Quintanilha, Notificador, Serviço Greendocs", empresa: "" },
      { bloco: "C", projeto: P, comQuem: "Carla Dias", empresa: "EMPX" },
      { bloco: "C", projeto: P, comQuem: "Davi Lima", empresa: "Fornecedor A" },
    ] }
    expect(pessoasDoProjetoGd(projeto, snap)).toEqual([
      { nome: "Bruno Quintanilha", empresa: "EMPX" },
      { nome: "Carla Dias", empresa: "EMPX" },
      { nome: "Fornecedor A", empresa: "Fornecedor A", fornecedor: true },
    ])
  })
})

describe("divisões padrão", () => {
  it("vêm de empresa.divisoes; arquivo ausente = a lista da configuração", () => {
    expect(divisoesPadrao()).toEqual(obterConfig().empresa.divisoes)
    expect(lerDivisoes(path.join(os.tmpdir(), "nao-existe-divisoes.json"))).toEqual(obterConfig().empresa.divisoes)
  })
  it("o hífen entre a sigla e o nome vira o traço de antes", () => {
    expect(normalizarDivisoes(["EMPX - Área", "empx-Outros"])).toEqual([`EMPX ${TRAVESSAO} Área`, `EMPX ${TRAVESSAO} Outros`])
  })
})

describe("organograma: divisão pela área", () => {
  it("área de operação vai para a divisão da empresa", () => {
    expect(divisaoDaPessoa({ area: "Operação" })).toBe(`EMPX ${TRAVESSAO} Área`)
    expect(divisaoDaPessoa({ empresa: "Contratada Exemplo" })).toBe("Engenharia")
    expect(divisaoDaPessoa({ empresa: "EMPX" })).toBe("Engenharia")
    expect(divisaoDaPessoa({ empresa: "PJ" })).toBe("Engenharia")
    // só os fornecedores de pessoas.empresasEngenharia; os outros ficam sem divisão sugerida, como antes
    expect(divisaoDaPessoa({ empresa: "Fornecedor B" })).toBe("Engenharia")
    expect(divisaoDaPessoa({ empresa: "Fornecedor A" })).toBeUndefined()
  })
})

describe("Outlook: prioridade de e-mails", () => {
  it("remetentes de pessoas.prioridadeEmail e o primeiro nome de pessoas.eu", () => {
    const p = pontuar({ de: "Bruno Quintanilha", para: "Ana Souza", assunto: "FYI" })
    expect(p.motivos).toEqual(["remetente prioritário", "enviado para você"])
    expect(pontuar({ de: "Carla Dias" }).motivos).toEqual(["remetente prioritário"])
    expect(pontuar({ de: "Bruno Lima" }).pontos).toBe(0)
  })
  it("comunicado em massa da empresa fica de fora", () => {
    const base = { classe: 43, respondido: "nao", recebido: "2026-11-29 10:00", assunto: "Aviso" }
    expect(selecionarEmails([{ ...base, de: "EMPX Comunica" }, { ...base, de: "Bruno Quintanilha" }], []).map(e => e.de)).toEqual(["Bruno Quintanilha"])
  })
})

describe("nome da pessoa vindo da configuração entra literal na expressão", () => {
  it("termoDeOutro: ponto no primeiro nome não vira curinga", () => {
    const original = obterConfig()
    try {
      definirConfig({ ...original, pessoas: { ...original.pessoas, eu: "A.na Souza" } })
      expect(termoDeOutro("A.na Souza")).toBe(false)
      expect(termoDeOutro("Axna Lima")).toBe(true)
    } finally { definirConfig(original) }
  })
})

describe("pedido de melhoria das demandas", () => {
  it("usa demandas.nomeCompleto na frase de abertura; sem ele, demandas.nome", () => {
    expect(pedidoMelhorar({ titulo: "t" })).toContain("para a Fornecedor A Serviços Industriais (contrato fixo da Empresa Exemplo, fábrica de celulose de Cidade Exemplo)")
    const original = obterConfig()
    try {
      definirConfig({ ...original, demandas: { nome: "Fornecedor A" } })
      expect(pedidoMelhorar({ titulo: "t" })).toContain("para a Fornecedor A (contrato fixo")
    } finally { definirConfig(original) }
  })
})

describe("série de documentos parados: com a empresa x com fornecedor", () => {
  it("rótulo com o nome da empresa; empresa vazia ou da empresa conta para ela", async () => {
    const r = await fsp.mkdtemp(path.join(os.tmpdir(), "central-serie-cfg-"))
    const a = criarArmazem(r)
    await a.salvar("projetos", { nome: "Ativo", pep: "504-E.99.9.00001" })
    const P = "0504 - E.99.9.00001 Ativo"
    const doc = (n, empresa) => ({ item: `D${n}`, bloco: "C", projeto: P, diasParado: 10, etapa: "Aprovação", empresa })
    await a.gravarSnapshot("greendocs", "2026-11-29", { data: "2026-11-29", itens: [doc(1, "EMPX"), doc(2, ""), doc(3, "Fornecedor A")] })
    const [s] = await serieDocsParados(a, { semanas: 1, hoje: "2026-11-29" })
    expect(s.pilha).toEqual([{ rotulo: "Com a Empresa Exemplo", valor: 2 }, { rotulo: "Com fornecedor", valor: 1 }])
  })
})
