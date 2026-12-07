import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import JSZip from "jszip"
import { describe, expect, it } from "vitest"
import { caber, caminhoReport, encaixar, gerarReportCliente, indicadores, situacaoPrazo, tamanhoImagem } from "./report-mensal.mjs"
import { imagemPrevia } from "./report-previa.mjs"
import { criarFotos, nomeFoto } from "./reports-fotos.mjs"
import { anexosPermitidos } from "./email.mjs"
import { usarMarcaDeTeste } from "./marca-teste.mjs"

// a arte da marca fica fora do repositório: os testes usam imagens de 1 px
usarMarcaDeTeste()

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "central-report-"))

const item = (x = {}) => ({
  pep: "504-E.99.9.00002", nome: "Medição de gás", lider: "Ana Souza", objetivos: "Nova medição",
  orcamento: { budget: 620000, real: 210000, compromisso: 280000, saldo: 130000, temDados: true },
  status: { escopo: "verde", prazo: "amarelo" }, fisico: { previsto: 55, realizado: 48 },
  entregas: ["Kick-off"], proximos: ["Montagem"], curvaFisica: [{ mes: "2026-09", previsto: 45, realizado: 40 }, { mes: "2026-10", previsto: 55 }],
  curvaFinanceira: [{ data: "2026-10-01", budget: 620000, real: 190000, compromisso: 270000 }], ...x,
})

describe("report mensal (PPTX)", () => {
  it("grava na pasta do mês com o nome do cliente sem acento", () => {
    expect(caminhoReport("Caustificação", "2026-03", "R")).toBe(path.join("R", "2026", "03 - mar", "Caustificacao_mar2026.pptx"))
  })

  it("capa + visão geral + uma página por projeto; fotos que existem entram", async () => {
    const foto = path.join(tmp, "f.png")
    fs.writeFileSync(foto, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"))
    const arq = await gerarReportCliente({ cliente: { nome: "Energia" }, mes: "2026-10", hoje: "2026-10-27", modelo: "anterior", itens: [
      item({ fotos: [{ reportId: "r_1", nome: "f.png" }, { reportId: "r_1", nome: "sumiu.png" }], marcos: [{ nome: "Aprovação", data: "2026-01-10", concluido: true }, { nome: "Parada", data: "2027-02-10" }] }),
      item({ nome: "Outro", curvaFisica: [], curvaFinanceira: [] }),
    ] }, { raiz: tmp, fotoDe: (id, nome) => (nome === "f.png" ? foto : path.join(tmp, "nao-existe.png")) })
    expect(arq).toBe(caminhoReport("Energia", "2026-10", tmp))
    const zip = await JSZip.loadAsync(fs.readFileSync(arq))
    const slides = Object.keys(zip.files).filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n))
    expect(slides.length).toBe(4) // capa, visão geral, projeto 1, projeto 2 (sem página de linha do tempo)
    const geral = await zip.file("ppt/slides/slide2.xml").async("string")
    expect(geral).toContain("Visão geral")
    expect(geral).toContain("Outro")
    const p1 = await zip.file("ppt/slides/slide3.xml").async("string")
    expect(p1).toContain("504-E.99.9.00002 – Medição de gás")
    expect(p1).toContain("Kick-off")
    // a foto que existe entra (uma vez); a que sumiu não quebra a geração
    const midias = await Promise.all(Object.keys(zip.files).filter(n => /^ppt\/media\/.+/.test(n) && !zip.files[n].dir).map(n => zip.file(n).async("nodebuffer")))
    expect(midias.filter(b => b.equals(fs.readFileSync(foto))).length).toBe(1)
  })

  it("indicadores: desvio físico, dias de atraso, over run e consumo do orçamento", () => {
    const k = indicadores(item({ prazo: { baseline: "2026-04-29", tendencia: "2026-05-20" }, cfe: 640000 }))
    expect(k.desvioFisico).toBeCloseTo(-7)
    expect(k.desvioDias).toBe(21)
    expect(k.overRun).toBeCloseTo(640000 / 620000 - 1)
    expect(k.consumo).toBeCloseTo(490000 / 620000)
    const semNada = indicadores({ orcamento: {} })
    expect([semNada.desvioFisico, semNada.desvioDias, semNada.overRun, semNada.consumo]).toEqual([undefined, undefined, undefined, undefined])
    expect(indicadores(item({ fim: "2026-12-15" })).desvioDias).toBe(0) // sem tendência: vale o fim do projeto, sem desvio
  })

  it("recusa mês e cliente inválidos", async () => {
    await expect(gerarReportCliente({ cliente: { nome: "X" }, mes: "10/2026" }, { raiz: tmp })).rejects.toThrow(/Mês/)
    await expect(gerarReportCliente({ cliente: {}, mes: "2026-10" }, { raiz: tmp })).rejects.toThrow(/Cliente/)
  })
})

describe("prévia", () => {
  it("só serve imagem de prévia com id e número válidos", () => {
    expect(imagemPrevia("7e6bdbeff616", 2)).toMatch(/central-previa[\\/]7e6bdbeff616[\\/]slide2\.png$/)
    expect(imagemPrevia("../x", 1)).toBeNull()
    expect(imagemPrevia("7e6bdbeff616", "1/../../a")).toBeNull()
  })
})

describe("anexo do rascunho", () => {
  it("só aceita PPTX que existe dentro da pasta dos reports", () => {
    const dentro = path.join(tmp, "2026", "10 - out", "Energia_out2026.pptx")
    expect(anexosPermitidos([dentro], tmp)).toEqual([path.resolve(dentro)])
    expect(anexosPermitidos(undefined, tmp)).toBeUndefined()
    expect(() => anexosPermitidos([path.join(os.homedir(), "segredo.pptx")], tmp)).toThrow(/fora da pasta/)
    expect(() => anexosPermitidos([path.join(tmp, "..", "x.pptx")], tmp)).toThrow(/fora da pasta/)
    expect(() => anexosPermitidos([path.join(tmp, "a.exe")], tmp)).toThrow(/fora da pasta/)
    expect(() => anexosPermitidos([path.join(tmp, "nao-tem.pptx")], tmp)).toThrow(/não encontrado/)
  })
})

describe("fotos do report", () => {
  const fotos = criarFotos(tmp)
  it("nome limpo e único; só jpg/png", () => {
    expect(nomeFoto("Skid Válvulas.JPEG")).toBe("Skid_Valvulas.jpg")
    expect(nomeFoto("a.png", ["a.png", "a_2.png"])).toBe("a_3.png")
    expect(() => nomeFoto("planilha.xlsx")).toThrow(/JPG ou PNG/)
  })
  it("grava, acha e tira; não sai da pasta do report", async () => {
    const nome = await fotos.salvar("r_teste1", { nome: "obra.png", base64: Buffer.from("x").toString("base64") })
    expect(fs.existsSync(fotos.caminho("r_teste1", nome))).toBe(true)
    await fotos.remover("r_teste1", nome)
    expect(fs.existsSync(fotos.caminho("r_teste1", nome))).toBe(false)
    expect(fotos.caminho("r_teste1", "../../segredo.png")).toBeNull()
    expect(() => fotos.caminho("../fora", "a.png")).toThrow(/Report inválido/)
    await expect(fotos.salvar("r_teste1", { nome: "a.png", base64: "" })).rejects.toThrow(/vazia/)
  })
})

describe("fotos sem distorcer", () => {
  it("lê o tamanho do PNG e do JPG (com a orientação do celular) e encaixa centralizado", () => {
    const png = Buffer.alloc(33); png.writeUInt32BE(0x89504e47, 0); png.writeUInt32BE(800, 16); png.writeUInt32BE(600, 20)
    fs.writeFileSync(path.join(tmp, "a.png"), png)
    expect(tamanhoImagem(path.join(tmp, "a.png"))).toEqual({ w: 800, h: 600 })
    // JPG 4000x3000 com EXIF orientação 6 (deitada): vira 3000x4000
    const exif = Buffer.from([0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0])
    const app1 = Buffer.concat([Buffer.from([0xff, 0xe1, 0, exif.length + 2]), exif])
    const sof = Buffer.from([0xff, 0xc0, 0, 11, 8, 0x0b, 0xb8, 0x0f, 0xa0, 3, 1, 0x22, 0, 0, 0, 0])
    fs.writeFileSync(path.join(tmp, "b.jpg"), Buffer.concat([Buffer.from([0xff, 0xd8]), app1, sof]))
    expect(tamanhoImagem(path.join(tmp, "b.jpg"))).toEqual({ w: 3000, h: 4000 })
    expect(tamanhoImagem(path.join(tmp, "nao-existe.jpg"))).toBeNull()
    // retrato 3000x4000 numa caixa 4x3: altura cheia, largura 2,25, centralizada
    expect(encaixar({ w: 3000, h: 4000 }, 0, 0, 4, 3)).toEqual({ x: 0.875, y: 0, w: 2.25, h: 3 })
    expect(encaixar(null, 1, 2, 4, 3)).toMatchObject({ x: 1, y: 2, w: 4, h: 3 })
  })
})

describe("texto que cabe no quadro", () => {
  it("curto fica em 15 pt; longo diminui; longo demais é cortado numa palavra com reticências", () => {
    expect(caber("Nova medição", 12, 0.75)).toEqual({ texto: "Nova medição", fontSize: 15 })
    const medio = "Instalar 16 termopares industriais na região do ar primário da CR2. ".repeat(6).trim()
    const m = caber(medio, 12, 0.75)
    expect(m.fontSize).toBeLessThan(15)
    expect(m.texto).toBe(medio)
    const longo = medio.repeat(5)
    const l = caber(longo, 12, 0.75)
    expect(l.fontSize).toBe(10)
    expect(l.texto.endsWith("…")).toBe(true)
    expect(l.texto.length).toBeLessThan(longo.length)
    expect(l.texto).not.toMatch(/\s…$/)
  })
})

describe("moeda clara e pedidos ao cliente", () => {
  it("US$ explícito, R$ original da RC, PTAX no bridge, destaque e Precisamos de vocês", async () => {
    const arq = await gerarReportCliente({ cliente: { nome: "Moeda" }, mes: "2026-10", hoje: "2026-10-27", modelo: "anterior", cambio: { usdBrl: 5.5007, data: "2026-10-26" }, itens: [
      item({ destaque: "Skid montado", apoio: ["Liberar a área do skid"], compras: [{ numero: "109999009", tipo: "rc", descricao: "Trepanação", valor: 98884.58, original: { valor: 500000, moeda: "BRL" }, data: "2026-10-20", situacao: "RC liberada, sem pedido", noMes: true }] }),
      item({ nome: "Sem pedidos" }),
    ] }, { raiz: tmp })
    const zip = await JSZip.loadAsync(fs.readFileSync(arq))
    const geral = await zip.file("ppt/slides/slide2.xml").async("string")
    expect(geral).toContain("Destaque do mês")
    expect(geral).toContain("Skid montado")
    expect(geral).toContain("PRECISAMOS DE VOCÊS")
    expect(geral).toContain("Liberar a área do skid")
    const p1 = await zip.file("ppt/slides/slide3.xml").async("string")
    expect(p1).toContain("US$ 620 mil")
    expect(p1).toContain("R$ 500 mil")
    expect(p1).toContain("PTAX de 26/10")
    expect(p1).toContain("Precisamos de vocês: Liberar a área do skid")
    // projeto sem pedido ao cliente não ganha o trecho
    expect(await zip.file("ppt/slides/slide4.xml").async("string")).not.toContain("Precisamos de vocês")
  })
})

describe("modelo novo do report (executivo, 05/11/2026; o anterior fica de backup)", () => {
  it("status da carteira: atrasado (prazo vermelho ou mais de 30 dias), atenção (amarelo) ou no prazo", () => {
    expect(situacaoPrazo(item({ status: { prazo: "vermelho" } }))).toBe("atrasado")
    expect(situacaoPrazo(item({ status: { prazo: "verde" }, prazo: { baseline: "2026-07-07", tendencia: "2027-04-27" } }))).toBe("atrasado")
    expect(situacaoPrazo(item({ status: { prazo: "amarelo" } }))).toBe("atencao")
    expect(situacaoPrazo(item({ status: { prazo: "verde" } }))).toBe("no prazo")
  })

  it("sem modelo = o novo: capa, carteira e uma página por projeto, com bridge, curva S e fotos", async () => {
    const foto = path.join(tmp, "g.png")
    fs.writeFileSync(foto, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"))
    const arq = await gerarReportCliente({ cliente: { nome: "Novo" }, mes: "2026-10", hoje: "2026-10-27", itens: [
      item({ status: { prazo: "vermelho", custo: "verde" }, destaque: "Skid montado e testado", riscos: "OS #649990 · 3 projetistas sênior: medição atrasada",
        prazo: { baseline: "2026-07-07", tendencia: "2027-04-27" }, fotos: [{ reportId: "r_1", nome: "g.png" }],
        recuperacao: { causa: "Atraso na entrega do skid", novaData: "2027-02-15", acoes: [{ acao: "Comissionar em paralelo com a interligação", responsavel: "H. Filho", ate: "2026-11-30", dias: 35 }] } }),
      item({ nome: "No prazo", status: { prazo: "verde", custo: "verde" }, destaque: "Projeto básico aprovado", recuperacao: { causa: "não deve sair" } }),
    ] }, { raiz: tmp, fotoDe: () => foto })
    const zip = await JSZip.loadAsync(fs.readFileSync(arq))
    const slides = Object.keys(zip.files).filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n))
    expect(slides.length).toBe(4)
    const carteira = await zip.file("ppt/slides/slide2.xml").async("string")
    expect(carteira).toContain("Carteira de projetos")
    expect(carteira).toContain("ATRASADO")
    expect(carteira).toContain("NO PRAZO")
    expect(carteira).toContain("Skid montado e testado")
    expect(carteira).not.toContain("Visão geral")
    const p1 = await zip.file("ppt/slides/slide3.xml").async("string")
    for (const t of ["Medição de gás", "ENTREGAS DO MÊS", "PRÓXIMOS PASSOS", "PLANO DE RECUPERAÇÃO", "Atraso na entrega do skid", "Comissionar em paralelo com a interligação", "RISCOS", "OS #649990", "CUSTO DO PROJETO", "CURVA S", "REGISTRO FOTOGRÁFICO"]) expect(p1).toContain(t)
    // plano de recuperação só no projeto atrasado
    const p2 = await zip.file("ppt/slides/slide4.xml").async("string")
    expect(p2).not.toContain("PLANO DE RECUPERAÇÃO")
    expect(p2).not.toContain("não deve sair")
    const midias = await Promise.all(Object.keys(zip.files).filter(n => /^ppt\/media\/.+/.test(n) && !zip.files[n].dir).map(n => zip.file(n).async("nodebuffer")))
    expect(midias.some(b => b.equals(fs.readFileSync(foto)))).toBe(true)
  })

  it("markdown no modelo novo: carteira e página do projeto saem formatadas, sem asteriscos (07/12/2026)", async () => {
    const arq = await gerarReportCliente({ cliente: { nome: "Markdown" }, mes: "2026-10", hoje: "2026-10-27", itens: [
      item({ destaque: "**Skid** entregue", entregas: ["**Teste** feito"], proximos: ["*Comissionar*"], riscos: "# Prazo\nfornecedor" }),
    ] }, { raiz: tmp })
    const zip = await JSZip.loadAsync(fs.readFileSync(arq))
    const textoDe = x => [...x.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map(m => m[1]).join("\n")
    const carteira = await zip.file("ppt/slides/slide2.xml").async("string")
    const p1 = await zip.file("ppt/slides/slide3.xml").async("string")
    expect(textoDe(carteira) + textoDe(p1)).not.toContain("*")
    expect(carteira).toMatch(/<a:rPr[^>]*\bb="1"[^>]*>(?:(?!<\/a:r>).)*<a:t>Skid<\/a:t>/)
    expect(p1).toMatch(/<a:rPr[^>]*\bb="1"[^>]*>(?:(?!<\/a:r>).)*<a:t>Teste<\/a:t>/)
    expect(p1).toMatch(/<a:rPr[^>]*\bi="1"[^>]*>(?:(?!<\/a:r>).)*<a:t>Comissionar<\/a:t>/)
    expect(textoDe(p1)).not.toMatch(/^# /m)
  })

  it("modelo anterior continua igual (backup)", async () => {
    const arq = await gerarReportCliente({ cliente: { nome: "Backup" }, mes: "2026-10", hoje: "2026-10-27", modelo: "anterior", itens: [item()] }, { raiz: tmp })
    const zip = await JSZip.loadAsync(fs.readFileSync(arq))
    expect(await zip.file("ppt/slides/slide2.xml").async("string")).toContain("Visão geral")
  })
})
