// Apresentação do projeto de um estudo FEL (apresentacao-fel.mjs, via gerarReportCliente com modelo
// "apresentacao"). Itens 57 e 58 do plano de 11/11/2026.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import JSZip from "jszip"
import { describe, expect, it } from "vitest"
import { gerarReportCliente } from "./report-mensal.mjs"
import { usarMarcaDeTeste } from "./marca-teste.mjs"

// a arte da marca fica fora do repositório: os testes usam imagens de 1 px
usarMarcaDeTeste()

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "central-apresentacao-fel-"))

// corpo no formato que a Gestão FEL manda (lib/apresentacaoFel.ts do app): textos e números de exemplo
const apresentacao = (x = {}) => ({
  titulo: "Projeto de teste", subtitulo: "Subtítulo de teste", sobre: "FAST 1 · Projeto de teste · Apresentação do projeto",
  manchete: "Manchete do projeto", mancheteContexto: "Manchete do contexto",
  numeros: [{ valor: "10 mil", rotulo: "de exemplo" }, { valor: "", rotulo: "sem valor não entra" }],
  visao: "Texto da visão", objetivo: "Texto do objetivo",
  contexto: ["Contexto A"], oportunidades: ["Oportunidade A"], desafios: ["Desafio A"], implicacao: "Implicação de teste",
  situacao: { resumo: "Resumo da situação", linhas: [{ processo: "Processo A", limitacao: "Limitação A", consequencia: "Consequência A" }, { processo: "Processo B", limitacao: "", consequencia: "" }], conclusao: "Conclusão da situação" },
  premissas: [{ titulo: "Premissa A", texto: "Texto da premissa A" }],
  escopo: {
    alternativa: "Alternativa de teste", descricao: "Descrição da alternativa", principal: ["Escopo A"], vantagens: ["Vantagem A"], atencao: ["Atenção A"],
    fornecedor: { fonte: "Fornecedor X, indicativa out/26, EPC", total: 3000000, etapas: [{ nome: "Etapa 1 · Linha", valor: 1000000, meses: 11, itens: ["Item 1"] }, { nome: "Etapa 2 · Silo", valor: 2000000, meses: 12, itens: [] }] },
  },
  organograma: {
    equipe: [{ id: "a", nome: "Pessoa A", cargo: "Líder", empresa: "EMPX", fases: ["FEL1"] }, { id: "b", nome: "Vaga B", cargo: "Engenheiro", empresa: "A definir", chefe: "a", fases: [] }],
    partes: [{ id: "c", nome: "Pessoa C", cargo: "Gerente", area: "Operação", fases: [] }],
  },
  plano: {
    cronograma: { mesReport: "2026-11", fases: [{ id: "FEL1", inicio: "2026-10", fim: "2027-01", gateStatus: "pendente" }], aprovacao: "2028-01",
      implantacao: { inicio: "2028-01", fim: "2029-06", meses: 18, etapas: [{ nome: "Linha", ordem: 1, inicio: "2028-01", fim: "2028-11", meses: 11 }] } },
    fases: [{ id: "FEL1", rotulo: "FEL 1", investimento: { valor: 5000000, precisao: { inferior: -0.3, superior: 0.5 } } }],
  },
  proximos: [{ grupo: "Engenharia", itens: ["Passo A", "Passo B"] }],
  ...x,
})

const gerar = async (ap, nome) => {
  const arq = await gerarReportCliente({ cliente: { nome: "Projeto de teste" }, mes: "2026-11", itens: [], modelo: "apresentacao", nomeArquivo: nome, apresentacao: ap }, { raiz: tmp })
  const zip = await JSZip.loadAsync(fs.readFileSync(arq))
  const n = Object.keys(zip.files).filter(x => /^ppt\/slides\/slide\d+\.xml$/.test(x)).length
  const slides = [], xmls = []
  for (let i = 1; i <= n; i++) {
    const xml = await zip.file(`ppt/slides/slide${i}.xml`).async("string")
    xmls.push(xml)
    slides.push([...xml.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map(m => m[1]).join("\n"))
  }
  return { arq, slides, xmls }
}
// rótulo do cabeçalho de cada slide de conteúdo ("03" + "   SITUAÇÃO ATUAL")
const rotulos = slides => slides.map(t => t.match(/^(\d\d)\n {3}([^\n]+)/)?.slice(1).join(" ") ?? "")

describe("apresentação do projeto (estudo FEL)", () => {
  it("roteiro completo: capa, 9 slides de conteúdo numerados e o encerramento", async () => {
    const { arq, slides } = await gerar(apresentacao(), "APRESENTACAO_TESTE")
    expect(path.basename(arq)).toBe("APRESENTACAO_TESTE.pptx")
    expect(slides.length).toBe(11)
    expect(slides[0]).toContain("APRESENTAÇÃO DO PROJETO")
    expect(slides[0]).toContain("Projeto de teste")
    expect(slides[0]).toContain("Subtítulo de teste")
    expect(slides[0]).toContain("Novembro 2026")
    expect(slides[1]).toContain("DO QUE SE TRATA")
    expect(rotulos(slides).slice(2, 10)).toEqual(["02 CONTEXTO", "03 SITUAÇÃO ATUAL", "04 PREMISSAS", "05 ALTERNATIVA ESCOLHIDA", "06 INVESTIMENTO", "07 ORGANOGRAMA", "08 PLANO", "09 PRÓXIMOS PASSOS"])
    expect(slides[10]).toBe("") // encerramento: só a foto
  })

  it("do que se trata e contexto levam os textos da tela; número sem valor não entra", async () => {
    const { slides } = await gerar(apresentacao(), "textos")
    for (const t of ["Manchete do projeto", "Texto da visão", "Texto do objetivo", "10 mil", "de exemplo"]) expect(slides[1]).toContain(t)
    expect(slides[1]).not.toContain("sem valor não entra")
    for (const t of ["Manchete do contexto", "Contexto A", "Oportunidade A", "Desafio A", "Implicação de teste"]) expect(slides[2]).toContain(t)
  })

  it("situação atual: uma coluna por processo, com hífen onde falta limitação ou consequência", async () => {
    const { slides } = await gerar(apresentacao(), "situacao")
    for (const t of ["Resumo da situação", "Processo A", "Limitação A", "Consequência A", "Processo B", "Conclusão da situação"]) expect(slides[3]).toContain(t)
    expect(slides[3]).toContain("LIMITAÇÃO\n-")
  })

  it("situação atual sem nenhum processo preenchido: o slide não sai (antes saía só com o cabeçalho) e a numeração segue", async () => {
    for (const linhas of [[], [{ processo: "  ", limitacao: "Limitação solta", consequencia: "" }]]) {
      const { slides } = await gerar(apresentacao({ situacao: { resumo: "Resumo da situação", linhas, conclusao: "Conclusão da situação" } }), "sem-situacao")
      expect(slides.length).toBe(10)
      expect(slides.some(t => t.includes("SITUAÇÃO ATUAL"))).toBe(false)
      expect(rotulos(slides).slice(2, 9)).toEqual(["02 CONTEXTO", "03 PREMISSAS", "04 ALTERNATIVA ESCOLHIDA", "05 INVESTIMENTO", "06 ORGANOGRAMA", "07 PLANO", "08 PRÓXIMOS PASSOS"])
    }
  })

  it("investimento: total, etapas com valor, parcela e prazo; sem proposta do fornecedor o slide não sai", async () => {
    const { slides } = await gerar(apresentacao(), "investimento")
    expect(slides[6]).toContain("Proposta indicativa de US$ 3,0 mi em 2 etapas")
    expect(slides[6]).toContain("Fornecedor X, indicativa out/26, EPC. Valores em US$, sem contingência.")
    expect(slides[6]).toContain("33% · 11 meses")
    expect(slides[6]).toContain("67% · 12 meses")
    expect(slides[6]).toContain("Item 1")
    const sem = await gerar(apresentacao({ escopo: { ...apresentacao().escopo, fornecedor: undefined } }), "sem-investimento")
    expect(sem.slides.length).toBe(10)
    expect(sem.slides.some(t => t.includes("INVESTIMENTO\n"))).toBe(false)
  })

  it("organograma: equipe e partes interessadas; vaga a definir sai com interrogação no lugar das iniciais", async () => {
    const { slides } = await gerar(apresentacao(), "organograma")
    for (const t of ["EQUIPE DO PROJETO", "PARTES INTERESSADAS", "Pessoa A", "Vaga B", "Pessoa C", "Operação", "?"]) expect(slides[7]).toContain(t)
  })

  it("plano: marcos pelas datas do cronograma e o investimento estimado da última FEL que tem valor", async () => {
    const { slides } = await gerar(apresentacao(), "plano")
    expect(slides[8]).toContain("INÍCIO DO FEL 1\nout/26")
    expect(slides[8]).toContain("APROVAÇÃO\njan/28")
    expect(slides[8]).toContain("FIM DA EXECUÇÃO\nnov/28")
    expect(slides[8]).toContain("INVESTIMENTO ESTIMADO\nUS$ 5,0 mi\nFEL 1 · -30% / +50%")
    expect(slides[8]).toContain("hoje nov/26")
  })

  it("próximos passos: uma coluna por frente, itens numerados em sequência", async () => {
    const { slides } = await gerar(apresentacao(), "proximos")
    expect(slides[9]).toContain("ENGENHARIA\n1\nPasso A\n2\nPasso B")
  })

  it("rodapé de classificação nos slides de conteúdo com cabeçalho: mesmo texto do rodapé do modelo do report", async () => {
    const { slides } = await gerar(apresentacao(), "rodape")
    const rodape = "Classificação da informação: Restrita\nGrupo de Acesso: Destinatários deste e-mail"
    for (const i of [2, 3, 4, 5, 6, 7, 8, 9]) expect(slides[i], `slide ${i + 1}`).toContain(rodape)
    // capa e encerramento ficam sem
    for (const i of [0, 10]) expect(slides[i], `slide ${i + 1}`).not.toContain("Classificação da informação")
  })

  it("no slide Do que se trata o rodapé muda de lado (a foto ocupa o canto esquerdo): canto inferior direito, alinhado à direita; os outros 8 ficam à esquerda", async () => {
    const { slides, xmls } = await gerar(apresentacao(), "rodape-lado")
    expect(slides[1]).toContain("Classificação da informação: Restrita\nGrupo de Acesso: Destinatários deste e-mail")
    // caixa do rodapé em cada slide: x em polegadas e alinhamento
    const caixa = xml => {
      const sp = [...xml.matchAll(/<p:sp>([\s\S]*?)<\/p:sp>/g)].map(m => m[1]).find(c => c.includes("Classificação da informação"))
      const o = sp.match(/<a:off x="(\d+)" y="(\d+)"/), e = sp.match(/<a:ext cx="(\d+)" cy="(\d+)"/)
      return { x: o[1] / 914400, y: o[2] / 914400, w: e[1] / 914400, h: e[2] / 914400, direita: /algn="r"/.test(sp), pt: Number(sp.match(/sz="(\d+)"/)[1]) / 100 }
    }
    const d = caixa(xmls[1])
    expect(d.direita).toBe(true)
    expect(d.x + d.w).toBeCloseTo(26.65 - 0.2, 2) // mesma margem do modelo, espelhada
    expect([d.y, d.w, d.h, d.pt]).toEqual([caixa(xmls[2]).y, caixa(xmls[2]).w, caixa(xmls[2]).h, caixa(xmls[2]).pt])
    for (const i of [2, 3, 4, 5, 6, 7, 8, 9]) expect(caixa(xmls[i]), `slide ${i + 1}`).toMatchObject({ direita: false, pt: 8 })
    for (const i of [2, 3, 4, 5, 6, 7, 8, 9]) expect(caixa(xmls[i]).x).toBeCloseTo(0.2, 2)
  })
})
