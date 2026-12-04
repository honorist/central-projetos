import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import JSZip from "jszip"
import { describe, expect, it } from "vitest"
import { temModelosReais, usarMarcaDeTeste } from "./marca-teste.mjs"
import { modeloAta, caminhoAta, trocarTrecho, caminhoPasta, gerarAta, listarPastas, preencherModelo } from "./ata-implantacao.mjs"

usarMarcaDeTeste()
// o modelo da ata leva a marca (config/marca, fora do repositório): sem ele, os testes do modelo são pulados
const comModelo = it.skipIf(!temModelosReais())
const raiz = fs.mkdtempSync(path.join(os.tmpdir(), "central-ata-"))
fs.mkdirSync(path.join(raiz, "2025 - Reforma da casa de bombas", "13 – Implantação"), { recursive: true })
fs.mkdirSync(path.join(raiz, "2026 - Sem subpasta"))
fs.mkdirSync(path.join(raiz, "Encerrado"))
fs.writeFileSync(path.join(raiz, "solto.xlsx"), "")

const celula = (xml, ref) => new RegExp(`<c r="${ref}"[^>]*?(?:/>|>[\\s\\S]*?</c>)`).exec(xml)?.[0] ?? ""

describe("ata de passagem para a implantação", () => {
  it("lista só as pastas de projeto e não sai de 01 - Projetos", () => {
    expect(listarPastas(raiz)).toEqual(["2026 - Sem subpasta", "2025 - Reforma da casa de bombas"])
    expect(() => caminhoPasta("..", raiz)).toThrow()
    expect(() => caminhoPasta("2025 - Reforma da casa de bombas/../..", raiz)).toThrow()
    expect(() => caminhoPasta("não existe", raiz)).toThrow(/não está mais/)
  })

  it("trocarTrecho: trecho literal ou, com \"Rótulo: *\", a linha inteira que começa com o rótulo", () => {
    const modelo = "Consultor: xxxxx\nPlanejamento: Fulano de Tal\nDocumentação: Beltrano"
    expect(trocarTrecho(modelo, "Consultor: xxxxx", "Consultor: Ana")).toBe("Consultor: Ana\nPlanejamento: Fulano de Tal\nDocumentação: Beltrano")
    expect(trocarTrecho(modelo, "Planejamento: *", "Planejamento: Bruno")).toBe("Consultor: xxxxx\nPlanejamento: Bruno\nDocumentação: Beltrano")
    expect(trocarTrecho(modelo, "Planejamento: *", undefined)).toBe(modelo)
    expect(trocarTrecho("Plan (x): A", "Plan (x): *", "Plan (x): B")).toBe("Plan (x): B")
  })

  it("grava em 13 – Implantação (ou na raiz da pasta, se ela não existir)", () => {
    expect(caminhoAta("2025 - Reforma da casa de bombas", { pep: "504-E.99.9.00002" }, "2026-10-27", raiz))
      .toBe(path.join(raiz, "2025 - Reforma da casa de bombas", "13 – Implantação", "Ata KOM interno - 504-E.99.9.00002 - 2026-10-27.xlsx"))
    expect(caminhoAta("2026 - Sem subpasta", { nome: "Termopares" }, "2026-10-27", raiz)).toBe(path.join(raiz, "2026 - Sem subpasta", "Ata KOM interno - Termopares - 2026-10-27.xlsx"))
  })

  comModelo("troca só as células pedidas; o resto do modelo (abas, mesclas, imagem, outros xxxxx) fica", async () => {
    const buf = await preencherModelo(fs.readFileSync(modeloAta()), {
      "Lista de presença": { D6: "504-E.99.9.00002 – Medição <gás>" },
      "Ata de reunião": { B9: { trocar: [["Consultor (coordenador do projeto): xxxxx", "Consultor (coordenador do projeto): Ana"], ["Planejamento: *", "Planejamento: Bruno Quintanilha"], ["Controle de documentação: *", undefined]] } },
    })
    const zip = await JSZip.loadAsync(buf)
    const orig = await JSZip.loadAsync(fs.readFileSync(modeloAta()))
    const p1 = await zip.file("xl/worksheets/sheet1.xml").async("string")
    const p2 = await zip.file("xl/worksheets/sheet2.xml").async("string")
    expect(celula(p1, "D6")).toBe('<c r="D6" s="70" t="inlineStr"><is><t xml:space="preserve">504-E.99.9.00002 – Medição &lt;gás&gt;</t></is></c>')
    const b9 = celula(p2, "B9")
    expect(b9).toContain("Consultor (coordenador do projeto): Ana")
    expect(b9).toContain("Planejamento: Bruno Quintanilha") // "Rótulo: *" troca a linha toda, seja qual for o nome do modelo
    expect(b9.match(/Planejamento:/g)).toHaveLength(1)
    expect(b9).toContain("Controle de documentação: ") // "para" vazio mantém o do modelo
    expect(b9).toContain('s="21"')
    // o "xxxxx" de 2.1 (C14) é o mesmo texto de 3.1, 3.2...: não muda
    expect(celula(p2, "C14")).toBe(celula(await orig.file("xl/worksheets/sheet2.xml").async("string"), "C14"))
    expect((p1.match(/<mergeCell /g) ?? []).length).toBe(78)
    expect(Object.keys(zip.files).filter(n => /^xl\/(worksheets\/sheet\d|media\/)/.test(n)).sort()).toEqual(Object.keys(orig.files).filter(n => /^xl\/(worksheets\/sheet\d|media\/)/.test(n)).sort())
    await expect(preencherModelo(fs.readFileSync(modeloAta()), { "Aba que não existe": { A1: "x" } })).rejects.toThrow(/não está no modelo/)
  })

  comModelo("gerarAta grava o arquivo na pasta do projeto", async () => {
    const arq = await gerarAta({ pasta: "2025 - Reforma da casa de bombas", projeto: { pep: "504-E.99.9.00002" }, hoje: "2026-10-27", celulas: { "Lista de presença": { G4: "27/10/2026" } } }, { raiz })
    expect(fs.existsSync(arq)).toBe(true)
    expect(path.dirname(arq)).toBe(path.join(raiz, "2025 - Reforma da casa de bombas", "13 – Implantação"))
  })
})
