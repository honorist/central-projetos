import { describe, expect, it, beforeEach } from "vitest"
import ExcelJS from "exceljs"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { criarMateriais, definirCelula } from "./materiais.mjs"

let dir, m
const projeto = { nome: "Obra Teste" }
const TITULOS = ["SOLICITANTE", "CONSULTOR", "EQUIPAMENTO NOVO OU EXISTENTE", "NOME DO PROJETO", "TAG´- PAI", "TXT BREVE PT (ATE 40 CARACTERES)", "Numero caract", "UND. MEDIDA"]

async function modelo(nome, { linhasLivres = 3, obs = true } = {}) {
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet("PEDIDO A")
  ws.getCell("H4").value = "Data: "
  TITULOS.forEach((t, i) => { ws.getCell(7, 3 + i).value = t })
  ;["SR", "Fulano", "NOVO", "PROJETO EXEMPLO", "700-21-54", "PAINEL EXEMPLO", { formula: "LEN(H8)" }, "PC"].forEach((v, i) => { ws.getCell(8, 3 + i).value = v })
  if (obs) ws.getCell(8 + linhasLivres + 1, 3).value = "OBS:"
  wb.addWorksheet("PEDIDO B").getCell(7, 3).value = "SOLICITANTE"
  wb.addWorksheet("BD.INFORMAÇÕES").state = "hidden"
  fs.mkdirSync(path.join(dir, "materiais", "modelos"), { recursive: true })
  await wb.xlsx.writeFile(path.join(dir, "materiais", "modelos", `${nome}.xlsx`))
}
const abrir = async buf => { const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buf); return wb.getWorksheet("PEDIDO A") }
const item = (x = {}) => ({ id: "i1", tipo: "codigo", aba: "PEDIDO A", tagPai: "771-21-010", campos: { "EQUIPAMENTO NOVO OU EXISTENTE": "NOVO", "TXT BREVE PT (ATE 40 CARACTERES)": "VALVULA GAVETA 2POL", "UND. MEDIDA": "PC" }, ...x })

beforeEach(async () => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "mat-")); m = criarMateriais({ dados: dir }); await modelo("codigo") })

describe("modelos", () => {
  it("descreve as abas visíveis com as colunas, o exemplo e quais a Central preenche sozinha", async () => {
    const r = await m.modelos()
    expect(r.tag).toBeNull()
    expect(r.codigo.abas.map(a => a.nome)).toEqual(["PEDIDO A", "PEDIDO B"])
    const cols = r.codigo.abas[0].colunas
    expect(cols.map(c => c.titulo)).toEqual(TITULOS)
    expect(cols.filter(c => c.auto).map(c => c.titulo)).toEqual(["SOLICITANTE", "CONSULTOR", "NOME DO PROJETO", "TAG´- PAI", "Numero caract"])
    expect(cols[5]).toMatchObject({ exemplo: "PAINEL EXEMPLO" })
  })
  it("gravarModelo recusa o que não é planilha do modelo e aceita a que tem o cabeçalho", async () => {
    await expect(m.gravarModelo("tag", Buffer.from("não é xlsx").toString("base64"))).rejects.toThrow("Não consegui abrir como planilha")
    const bom = fs.readFileSync(path.join(dir, "materiais", "modelos", "codigo.xlsx")).toString("base64")
    await m.gravarModelo("tag", bom)
    expect((await m.modelos()).tag.abas).toHaveLength(2)
    await expect(m.gravarModelo("outro", bom)).rejects.toThrow("Modelo desconhecido")
  })
})

describe("config", () => {
  it("grava e lê; sem arquivo vem vazio", async () => {
    expect(await m.config()).toEqual({ solicitante: "", consultor: "", para: "", cc: "" })
    await m.gravarConfig({ solicitante: " SR ", consultor: "Eu", para: "a@x.com", cc: "", lixo: 1 })
    expect(await m.config()).toEqual({ solicitante: "SR", consultor: "Eu", para: "a@x.com", cc: "" })
  })
})

describe("gerarPlanilha", () => {
  const cfg = { solicitante: "SR", consultor: "Eu" }
  it("escreve os itens a partir da linha 8, com o que é automático e a data", async () => {
    await m.gravarConfig(cfg)
    const { buffer, nome } = await m.gerarPlanilha({ tipo: "codigo", projeto, itens: [item(), item({ id: "i2", tagPai: "771-21-030", campos: { "TXT BREVE PT (ATE 40 CARACTERES)": "FLANGE" } })], hoje: "2026-12-04" })
    const ws = await abrir(buffer)
    expect([3, 4, 5, 6, 7, 8, 10].map(c => ws.getCell(8, c).value)).toEqual(["SR", "Eu", "NOVO", "OBRA TESTE", "771-21-010", "VALVULA GAVETA 2POL", "PC"])
    expect(ws.getCell(8, 9).value).toMatchObject({ formula: "LEN(H8)" })
    expect(ws.getCell(9, 7).value).toBe("771-21-030")
    expect(ws.getCell(9, 8).value).toBe("FLANGE")
    expect(ws.getCell("I4").value).toBe("04/12/2026")
    expect(nome).toBe("Solicitação de código de material - Obra Teste - 2026-12-04.xlsx")
  })
  it("o exemplo do modelo some das colunas que o item não preencheu", async () => {
    const ws = await abrir((await m.gerarPlanilha({ tipo: "codigo", projeto, itens: [item({ campos: {} })], hoje: "2026-12-04" })).buffer)
    expect(ws.getCell(8, 8).value).toBeNull()
    expect(ws.getCell(8, 10).value).toBeNull()
  })
  it("item sem TAG-PAI não gera planilha", async () => {
    await expect(m.gerarPlanilha({ tipo: "codigo", projeto, itens: [item({ tagPai: " " })], hoje: "2026-12-04" })).rejects.toThrow("Todo item precisa do TAG-PAI")
  })
  it("mais itens do que a aba comporta: avisa quantos cabem", async () => {
    const muitos = [1, 2, 3, 4].map(i => item({ id: `i${i}` }))
    await expect(m.gerarPlanilha({ tipo: "codigo", projeto, itens: muitos, hoje: "2026-12-04" })).rejects.toThrow("A aba PEDIDO A do modelo comporta 3 itens por pedido")
  })
  it("sem modelo, sem itens ou aba que não existe: erro claro", async () => {
    await expect(m.gerarPlanilha({ tipo: "reserva", projeto, itens: [item({ tipo: "reserva" })], hoje: "2026-12-04" })).rejects.toThrow("Falta o modelo da planilha")
    await expect(m.gerarPlanilha({ tipo: "codigo", projeto, itens: [], hoje: "2026-12-04" })).rejects.toThrow("Escolha ao menos um item")
    await expect(m.gerarPlanilha({ tipo: "codigo", projeto, itens: [item({ aba: "SUMIU" })], hoje: "2026-12-04" })).rejects.toThrow("O modelo não tem a aba SUMIU")
  })
  it("texto que começa com = vai como texto, nunca como fórmula", async () => {
    const ws = await abrir((await m.gerarPlanilha({ tipo: "codigo", projeto, itens: [item({ campos: { "UND. MEDIDA": "=1+1" } })], hoje: "2026-12-04" })).buffer)
    expect(ws.getCell(8, 10).value).toBe("=1+1")
  })
})

describe("definirCelula", () => {
  const xml = '<sheetData><row r="7"><c r="C7" s="3" t="s"><v>1</v></c></row><row r="8" spans="1:9"><c r="C8" s="5" t="s"><v>2</v></c><c r="E8" s="6"/></row><row r="10"/></sheetData>'
  it("troca o valor mantendo o estilo", () => {
    expect(definirCelula(xml, 8, 3, "A & B")).toContain('<c r="C8" s="5" t="inlineStr"><is><t xml:space="preserve">A &amp; B</t></is></c>')
  })
  it("limpa mantendo o estilo", () => {
    expect(definirCelula(xml, 8, 3, "")).toContain('<row r="8" spans="1:9"><c r="C8" s="5"/><c r="E8" s="6"/></row>')
  })
  it("célula que falta entra na ordem das colunas", () => {
    expect(definirCelula(xml, 8, 4, "x")).toMatch(/<c r="C8"[^]*<c r="D8" t="inlineStr">[^]*<c r="E8"/)
    expect(definirCelula(xml, 8, 6, "x")).toMatch(/<c r="E8" s="6"\/><c r="F8" t="inlineStr">/)
  })
  it("linha vazia fechada em si e linha que não existe", () => {
    expect(definirCelula(xml, 10, 3, "x")).toContain('<row r="10"><c r="C10" t="inlineStr"><is><t xml:space="preserve">x</t></is></c></row>')
    expect(definirCelula(xml, 9, 3, "x")).toMatch(/<\/row><row r="9"><c r="C9"[^]*<\/row><row r="10"\/>/)
    expect(definirCelula(xml, 12, 3, "x")).toMatch(/<row r="10"\/><row r="12">/)
  })
  it("limpar o que não existe não muda nada", () => {
    expect(definirCelula(xml, 9, 3, "")).toBe(xml)
    expect(definirCelula(xml, 8, 4, "")).toBe(xml)
  })
})
