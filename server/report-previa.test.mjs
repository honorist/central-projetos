import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { exportarSlides } from "./report-previa.mjs"

const pasta = () => fs.mkdtempSync(path.join(os.tmpdir(), "previa-"))

describe("exportarSlides fora do Windows (nuvem): LibreOffice + pdftoppm", () => {
  it("converte para PDF, tira um PNG por slide e deixa slide1..slideN", async () => {
    const dir = pasta()
    const arq = path.join(dir, "Report.pptx")
    fs.writeFileSync(arq, "x")
    const chamadas = []
    const executar = async (cmd, args) => {
      chamadas.push(cmd)
      if (cmd === "soffice") fs.writeFileSync(path.join(dir, "Report.pdf"), "pdf")
      if (cmd === "pdftoppm") for (const n of ["01", "02", "10"]) fs.writeFileSync(`${args.at(-1)}-${n}.png`, "png")
    }
    await exportarSlides(arq, dir, { plataforma: "linux", executar })
    expect(chamadas).toEqual(["soffice", "pdftoppm"])
    expect(fs.readdirSync(dir).filter(n => n.endsWith(".png")).sort()).toEqual(["slide1.png", "slide10.png", "slide2.png"])
  })
  it("sem LibreOffice instalado: mensagem clara", async () => {
    const dir = pasta()
    const executar = async () => { const e = new Error("spawn soffice ENOENT"); e.code = "ENOENT"; throw e }
    await expect(exportarSlides(path.join(dir, "R.pptx"), dir, { plataforma: "linux", executar })).rejects.toThrow("Este servidor não tem o LibreOffice para gerar a prévia")
  })
  it("no Windows continua pelo PowerPoint", async () => {
    const dir = pasta()
    const chamadas = []
    await exportarSlides(path.join(dir, "R.pptx"), dir, { plataforma: "win32", executar: async cmd => { chamadas.push(cmd) } })
    expect(chamadas).toEqual(["powershell.exe"])
  })
})
