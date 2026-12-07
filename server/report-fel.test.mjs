// Página do estudo em FEL no report mensal (paginaFel, via gerarReportCliente). Item 58 do plano de 11/11/2026.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import JSZip from "jszip"
import { describe, expect, it } from "vitest"
import { layoutTextosFel } from "./layout-fel.mjs"
import { gerarReportCliente, H, W } from "./report-mensal.mjs"
import { usarMarcaDeTeste } from "./marca-teste.mjs"

// a arte da marca fica fora do repositório: os testes usam imagens de 1 px
usarMarcaDeTeste()

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "central-report-fel-"))
const foto = path.join(tmp, "f.png")
fs.writeFileSync(foto, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"))

// item no formato que a Gestão FEL manda (lib/reportFel.ts do app): números de exemplo, não são os do estudo
const fase = (id, x = {}) => ({ id, rotulo: id === "EXEC" ? "Execução" : id.replace("FEL", "FEL "), atual: false, periodo: "", total: 0, concluidos: 0, atrasados: 0,
  gate: id === "EXEC" ? undefined : { status: "pendente" }, orcado: null, aprovado: 0, previsto: 0, investimento: null, ...x })
const itemFel = (x = {}) => ({
  tipo: "fel", nome: "Estudo de teste", sobre: "FAST 1 · FEL 1 · Novembro/2026", status: { prazo: "verde" },
  kpi: { fase: "FEL 1", faseSub: "out/26 a jan/27 · mês 2 de 4", entregaveis: { concluidos: 0, total: 0, atrasados: 0 }, gate: { fel: "FEL 1", status: "pendente", vencido: false },
    custo: { etapa: "FEL 1", orcado: null, contingencia: null, aprovado: 0, previsto: 0, rotulo: null } },
  fases: [fase("FEL1", { atual: true, periodo: "out/26 a jan/27", investimento: { valor: 1000000, contingencia: 0, valorEur: 900000, contingenciaEur: 0, classe: 5, precisao: { inferior: -0.3, superior: 0.5 } } }),
    fase("FEL2", { periodo: "fev/27 a jul/27" }), fase("FEL3", { periodo: "ago/27 a dez/27" }), fase("EXEC", { periodo: "jan/28 a jun/29" })],
  escopo: { fonte: "Fornecedor X · preço indicativo, out/26, EPC", total: 2000000, totalEur: 1800000, etapas: [{ nome: "Etapa 1 · Linha", valor: 2000000, valorEur: 1800000, meses: 11 }] },
  equipe: { pessoas: 3 },
  cronograma: { mesReport: "2026-11", fases: [{ id: "FEL1", inicio: "2026-10", fim: "2027-01", gateStatus: "pendente" }], aprovacao: "2028-01",
    implantacao: { inicio: "2028-01", fim: "2029-06", meses: 18, etapas: [{ nome: "Linha", ordem: 1, inicio: "2028-01", fim: "2028-11", meses: 11 }] } },
  destaque: "Destaque do mês", entregas: ["Entrega A", "    subitem recuado", "", "Entrega B"], proximos: ["Passo 1"], riscos: "Risco 1\nRisco 2", apoio: [],
  fotos: [], ...x,
})
const gerar = async (it, nome) => {
  const arq = await gerarReportCliente({ cliente: { nome: "Estudo de teste" }, mes: "2026-11", nomeArquivo: nome, itens: [it] }, { raiz: tmp, fotoDe: (_id, n) => (n === "f.png" ? foto : null) })
  const zip = await JSZip.loadAsync(fs.readFileSync(arq))
  const slides = Object.keys(zip.files).filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n))
  const xml = await zip.file("ppt/slides/slide2.xml").async("string")
  return { arq, slides, xml, texto: [...xml.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map(m => m[1]).join("\n") }
}
// caixas das imagens do slide, em polegadas
const imagens = xml => [...xml.matchAll(/<p:pic>([\s\S]*?)<\/p:pic>/g)].map(([, c]) => {
  const o = c.match(/<a:off x="(-?\d+)" y="(-?\d+)"/), e = c.match(/<a:ext cx="(\d+)" cy="(\d+)"/)
  return { x: o[1] / 914400, y: o[2] / 914400, w: e[1] / 914400, h: e[2] / 914400 }
})
const dentroDoSlide = c => c.x >= -0.01 && c.y >= -0.01 && c.x + c.w <= W + 0.01 && c.y + c.h <= H + 0.01

describe("página do estudo em FEL no report mensal", () => {
  it("capa e uma página do estudo, sem a carteira de projetos; nome pedido pela tela vira o nome do arquivo", async () => {
    const r = await gerar(itemFel(), "2026_11_11_PROJETO_TESTE")
    expect(path.basename(r.arq)).toBe("2026_11_11_PROJETO_TESTE.pptx")
    expect(path.dirname(r.arq)).toBe(path.join(tmp, "2026", "11 - nov")) // pasta pelo mês do report
    expect(r.slides.length).toBe(2)
    expect(r.texto).toContain("Estudo de teste")
    expect(r.texto).toContain("FAST 1 · FEL 1 · NOVEMBRO/2026") // o cabeçalho sai em maiúsculas
  })

  it("indicadores: fase atual, gate sem data e etapa sem verba", async () => {
    const { texto } = await gerar(itemFel(), "indicadores")
    expect(texto).toContain("FASE ATUAL")
    expect(texto).toContain("out/26 a jan/27 · mês 2 de 4")
    expect(texto).toContain("GATE FEL 1")
    expect(texto).toContain("Data a ser definida")
    expect(texto).toContain("gate pendente")
    expect(texto).toContain("Sem verba para FEL 1")
  })

  it("gate vencido e custo aprovado abaixo do orçado saem escritos", async () => {
    const { texto } = await gerar(itemFel({ kpi: { fase: "FEL 2", faseSub: "", gate: { fel: "FEL 2", data: "2026-10-15", status: "pendente", vencido: true },
      custo: { etapa: "FEL 2", orcado: 300000, contingencia: 30000, aprovado: 200000, previsto: 0, rotulo: "orçado na FEL 1" } } }), "vencido")
    expect(texto).toContain("15/out/26")
    expect(texto).toContain("data vencida, gate pendente")
    expect(texto).toContain("US$ 200 mil aprovado")
    expect(texto).toContain("orçado na FEL 1: US$ 300 mil + contingência US$ 30 mil")
  })

  it("Execução como etapa atual não tem gate", async () => {
    const { texto } = await gerar(itemFel({ kpi: { fase: "Execução", faseSub: "", custo: { etapa: "Execução", orcado: null, aprovado: 0, previsto: 0 } } }), "exec")
    expect(texto).toContain("não se aplica")
    expect(texto).toContain("a Execução não tem gate")
    expect(texto).toContain("CUSTO DA EXECUÇÃO")
  })

  it("textos do mês como foram escritos: recuo mantido, sem marcador; sem apoio, o bloco Apoio não sai", async () => {
    const { texto, xml } = await gerar(itemFel(), "textos")
    expect(texto).toContain("Destaque do mês")
    expect(xml).toContain("Entrega A")
    expect(xml).toContain("    subitem recuado") // espaços do começo viram espaços fixos
    expect(texto).not.toContain("• Entrega A")
    expect(texto).toContain("Risco 1")
    expect(texto).toContain("RISCOS")
    expect(texto).not.toContain("APOIO")
    expect((await gerar(itemFel({ apoio: ["Decidir X"] }), "apoio")).texto).toContain("APOIO")
  })

  it("markdown nos textos do mês: negrito, itálico e título saem formatados, sem os asteriscos (07/12/2026)", async () => {
    const { texto, xml } = await gerar(itemFel({ destaque: "**2 de 3** orçamentos", entregas: ["**Valmet** recebida", "# Prazo", "    - sub"], riscos: "*A1 vence*", apoio: ["**Decidir** critério"] }), "markdown")
    expect(texto).not.toMatch(/\*|^# /m)
    expect(xml).toMatch(/<a:rPr[^>]*\bb="1"[^>]*>(?:(?!<\/a:r>).)*<a:t>Valmet<\/a:t>/)
    expect(xml).toMatch(/<a:rPr[^>]*\bb="1"[^>]*>(?:(?!<\/a:r>).)*<a:t>2 de 3<\/a:t>/)
    expect(xml).toMatch(/<a:rPr[^>]*\bi="1"[^>]*>(?:(?!<\/a:r>).)*<a:t>A1 vence<\/a:t>/)
    expect(xml).toMatch(/<a:rPr[^>]*sz="1600"[^>]*\bb="1"[^>]*>(?:(?!<\/a:r>).)*<a:t>Prazo<\/a:t>|<a:rPr[^>]*\bb="1"[^>]*sz="1600"[^>]*>(?:(?!<\/a:r>).)*<a:t>Prazo<\/a:t>/)
    // recuo vira espaço fixo, depois o marcador; o texto do item vem no trecho seguinte (`texto` junta trechos com \n)
    expect(texto).toMatch(/^[  ]{4}• \nsub$/m)
  })

  it("destaque longo demais é cortado com … e nunca deixa ** aberto", async () => {
    const { texto } = await gerar(itemFel({ destaque: `**${"palavra ".repeat(400).trim()}**` }), "markdown-longo")
    expect(texto).toContain("…")
    expect(texto).not.toContain("*")
  })

  it("sem textos e sem imagens, os avisos de vazio", async () => {
    const { texto } = await gerar(itemFel({ destaque: undefined, entregas: [], proximos: [], riscos: undefined, fotos: [] }), "vazio")
    expect(texto).toContain("Sem entregas no mês")
    expect(texto).toContain("A definir")
    expect(texto).toContain("Sem pontos de atenção no mês.")
    expect(texto).toContain("Sem imagens neste mês.")
  })

  it("tabela das etapas sem a linha Execução; escopo em € com a fonte; investimento com a faixa de precisão", async () => {
    const { texto } = await gerar(itemFel(), "tabela")
    expect(texto).toContain("ANDAMENTO POR ETAPA (US$)")
    expect(texto).toContain("FEL 3")
    expect(texto).not.toContain("jan/28 a jun/29") // período da Execução só aparece na linha do tempo, em outro formato
    expect(texto).toContain("€ 900 mil · -30% / +50%")
    expect(texto).toContain("ESCOPO DE IMPLANTAÇÃO (€)")
    expect(texto).toContain("€ 1,8 mi · Fornecedor X · preço indicativo, out/26, EPC")
    expect(texto).toContain("Etapa 1 · Linha: € 1,8 mi · 11 meses")
    expect(texto).toContain("LINHA DO TEMPO")
    expect(texto).toContain("report nov/26")
    expect(texto).toContain("aprovação jan/28")
  })

  it("até 3 imagens com legenda, todas dentro do slide; foto que não existe fica de fora", async () => {
    const fotos = [{ reportId: "r_1", nome: "f.png", legenda: "Legenda 1" }, { reportId: "r_1", nome: "f.png" }, { reportId: "r_1", nome: "f.png" }, { reportId: "r_1", nome: "f.png" }, { reportId: "r_1", nome: "sumiu.png" }]
    const { xml, texto } = await gerar(itemFel({ fotos }), "imagens")
    const caixas = imagens(xml)
    expect(caixas.length).toBe(4) // logo do cabeçalho + 3 fotos
    expect(caixas.every(dentroDoSlide)).toBe(true)
    expect(texto).toContain("Legenda 1")
    expect(texto).not.toContain("Sem imagens neste mês.")
  })

  // Decisão do usuário em 11/11/2026 para o texto longo: o gerador não reduz foto nem letra sozinho; a tela do Report
  // avisa que está longo (mesma conta: layout-fel.mjs) e o usuário pode escolher uma fonte menor para aquele report.
  const longo = Array.from({ length: 30 }, (_, i) => `Entrega ${i + 1}`)
  // tamanho da letra (pt) do texto das entregas no slide
  const letraDe = (xml, texto) => Number(xml.match(new RegExp(`<a:rPr[^>]*sz="(\\d+)"[^>]*>(?:(?!</a:r>)[\\s\\S])*?<a:t>${texto}</a:t>`))?.[1]) / 100

  it("texto longo sem fonte escolhida: continua em 14 pt e a conta diz que não cabe (as imagens passam do slide)", async () => {
    const it40 = itemFel({ entregas: longo, fotos: [{ reportId: "r_1", nome: "f.png" }] })
    const { xml } = await gerar(it40, "longo")
    expect(letraDe(xml, "Entrega 1")).toBe(14)
    expect(layoutTextosFel(it40).cabe).toBe(false)
    expect(imagens(xml).every(dentroDoSlide)).toBe(false)
  })

  it("fonte escolhida no report (10 pt): o gerador respeita, a conta diz que cabe e as imagens ficam dentro do slide", async () => {
    const it40 = itemFel({ entregas: longo, fonte: 10, fotos: [{ reportId: "r_1", nome: "f.png" }] })
    const { xml } = await gerar(it40, "longo-10pt")
    expect(letraDe(xml, "Entrega 1")).toBe(10)
    expect(letraDe(xml, "Passo 1")).toBe(10)
    expect(letraDe(xml, "Risco 1")).toBe(10)
    expect(layoutTextosFel(it40).cabe).toBe(true)
    expect(imagens(xml).every(dentroDoSlide)).toBe(true)
  })

  it("fonte fora de 10 a 14 pt é ignorada: sai em 14 pt", async () => {
    for (const fonte of [8, 20, 12.5, "12"]) expect(letraDe((await gerar(itemFel({ fonte }), "fonte-invalida")).xml, "Entrega A")).toBe(14)
  })

  it("rodapé de classificação no canto inferior direito, alinhado à direita (o esquerdo é das imagens do mês), mesmo texto e letra do modelo", async () => {
    const { xml, texto } = await gerar(itemFel({ fotos: [{ reportId: "r_1", nome: "f.png", legenda: "Legenda 1" }, { reportId: "r_1", nome: "f.png" }, { reportId: "r_1", nome: "f.png" }] }), "rodape")
    expect(texto).toContain("Classificação da informação: Restrita")
    expect(texto).toContain("Grupo de Acesso: Destinatários deste e-mail")
    const sp = [...xml.matchAll(/<p:sp>([\s\S]*?)<\/p:sp>/g)].map(m => m[1]).find(c => c.includes("Classificação da informação"))
    const o = sp.match(/<a:off x="(\d+)" y="(\d+)"/), e = sp.match(/<a:ext cx="(\d+)" cy="(\d+)"/)
    const r = { x: o[1] / 914400, y: o[2] / 914400, w: e[1] / 914400, h: e[2] / 914400 }
    expect(/algn="r"/.test(sp)).toBe(true)
    expect(Number(sp.match(/sz="(\d+)"/)[1])).toBe(800)
    expect(r.x + r.w).toBeCloseTo(W - 0.2, 2)
    expect(r.y).toBeCloseTo(14.42, 2)
    // as imagens do mês ficam todas à esquerda do rodapé
    for (const c of imagens(xml).filter(c => c.y > 3)) expect(c.x + c.w).toBeLessThan(r.x)
  })
})
