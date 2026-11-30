import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import JSZip from "jszip"
import { describe, expect, it } from "vitest"

const raiz = fs.mkdtempSync(path.join(os.tmpdir(), "central-conteudo-"))
process.env.CENTRAL_INDICE_DIR = path.join(raiz, "_indice")
const { atualizarIndice, buscarConteudo, extrairTexto } = await import("./arquivos-conteudo.mjs")

const proj = "2026 - Teste"
const base = path.join(raiz, proj)
fs.mkdirSync(path.join(base, "06 – Especificações"), { recursive: true })

async function office(caminho, arquivos) {
  const zip = new JSZip()
  for (const [nome, xml] of Object.entries(arquivos)) zip.file(nome, xml)
  fs.writeFileSync(caminho, await zip.generateAsync({ type: "nodebuffer" }))
}

describe("busca no conteúdo dos arquivos", () => {
  it("lê o texto de Word, Excel e texto simples", async () => {
    const docx = path.join(base, "06 – Especificações", "ET.docx")
    await office(docx, { "word/document.xml": "<w:document><w:p><w:r><w:t>Trepanação</w:t></w:r><w:r><w:t xml:space=\"preserve\"> em carga &amp; bloqueio</w:t></w:r></w:p></w:document>" })
    await office(path.join(base, "lista.xlsx"), { "xl/sharedStrings.xml": "<sst><si><t>Válvula esfera 6&quot;</t></si></sst>", "xl/worksheets/sheet1.xml": "<worksheet><c><v>42</v></c></worksheet>" })
    fs.writeFileSync(path.join(base, "nota.txt"), "Sulgás confirmou a janela")
    expect(await extrairTexto(docx)).toContain("em carga & bloqueio")
    expect(await extrairTexto(path.join(base, "lista.xlsx"))).toContain('Válvula esfera 6"')
  })
  it("acha sem acento e sem maiúscula, com trecho, e não lê o que está só na nuvem", async () => {
    const nuvem = new Set([path.join(base, "nota.txt").toLowerCase()])
    await atualizarIndice(proj, { raiz, nuvem })
    const r = await buscarConteudo(proj, "TREPANACAO bloqueio", { raiz })
    expect(r.achados.map(a => a.rel)).toEqual([path.join("06 – Especificações", "ET.docx")])
    expect(r.achados[0].trecho).toContain("Trepanação")
    expect((await buscarConteudo(proj, "valvula", { raiz })).achados.map(a => a.rel)).toEqual(["lista.xlsx"])
    expect((await buscarConteudo(proj, "sulgas", { raiz })).achados).toEqual([])
    expect(r.pulados).toBe(1)
  })
})
