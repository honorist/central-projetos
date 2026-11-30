import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { caminhoNoProjeto, linkSharePoint, listarArquivosProjeto, listarPasta, nomeArquivoProjeto, salvarArquivoProjeto, urlSharePoint } from "./arquivos-projeto.mjs"

const raiz = fs.mkdtempSync(path.join(os.tmpdir(), "central-arq-"))
fs.mkdirSync(path.join(raiz, "2026 - Termopares"))
const b64 = t => Buffer.from(t).toString("base64")

describe("arquivo arrastado para a pasta do projeto", () => {
  it("nome: só o nome, sem caractere proibido; programa e script são recusados", () => {
    expect(nomeArquivoProjeto(["C:", "temp", "..", "Memorial: rev 1?.pdf"].join("\\"))).toBe("Memorial- rev 1-.pdf")
    expect(nomeArquivoProjeto("../../segredo.docx")).toBe("segredo.docx")
    expect(() => nomeArquivoProjeto("instalar.exe")).toThrow(/não é aceito/)
    expect(() => nomeArquivoProjeto("x.PS1")).toThrow(/não é aceito/)
    expect(() => nomeArquivoProjeto("...")).toThrow()
  })
  it("grava dentro da pasta do projeto e nunca sobrescreve", async () => {
    const a = await salvarArquivoProjeto({ pasta: "2026 - Termopares", nome: "lista.xlsx", base64: b64("1") }, { raiz })
    const b = await salvarArquivoProjeto({ pasta: "2026 - Termopares", nome: "lista.xlsx", base64: b64("2") }, { raiz })
    expect(a).toBe(path.join(raiz, "2026 - Termopares", "lista.xlsx"))
    expect(b).toBe(path.join(raiz, "2026 - Termopares", "lista (2).xlsx"))
    expect(fs.readFileSync(a, "utf8")).toBe("1")
  })
  it("lista a pasta do projeto (com subpastas, sem temporário do Office) e não deixa sair dela", async () => {
    const dir = path.join(raiz, "2026 - Termopares", "13 – Implantação")
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, "Ata.xlsx"), "x")
    fs.writeFileSync(path.join(dir, "~$Ata.xlsx"), "x")
    const { arquivos } = await listarArquivosProjeto("2026 - Termopares", { raiz })
    const ata = arquivos.find(a => a.nome === "Ata.xlsx")
    expect(ata).toMatchObject({ rel: path.join("13 – Implantação", "Ata.xlsx"), dir: "13 – Implantação", tamanho: 1 })
    expect(arquivos.some(a => a.nome.startsWith("~$"))).toBe(false)
    expect(caminhoNoProjeto("2026 - Termopares", ata.rel, { raiz })).toBe(path.join(dir, "Ata.xlsx"))
    expect(() => caminhoNoProjeto("2026 - Termopares", "..\\..\\segredo.txt", { raiz })).toThrow(/fora da pasta/)
    expect(() => caminhoNoProjeto("2026 - Termopares", path.join(path.parse(process.cwd()).root, "Windows", "win.ini"), { raiz })).toThrow(/inválido/)
  })
  it("pasta fora de 01 - Projetos, inexistente ou arquivo vazio: recusa", async () => {
    await expect(salvarArquivoProjeto({ pasta: "..", nome: "a.pdf", base64: b64("x") }, { raiz })).rejects.toThrow()
    await expect(salvarArquivoProjeto({ pasta: "2026 - Termopares/../..", nome: "a.pdf", base64: b64("x") }, { raiz })).rejects.toThrow()
    await expect(salvarArquivoProjeto({ pasta: "Outra", nome: "a.pdf", base64: b64("x") }, { raiz })).rejects.toThrow(/não está mais/)
    await expect(salvarArquivoProjeto({ pasta: "2026 - Termopares", nome: "a.pdf", base64: "" }, { raiz })).rejects.toThrow(/vazio/)
  })
})

describe("explorador da aba Arquivos", () => {
  const proj = "2025 - Medição"
  const base = path.join(raiz, proj)
  fs.mkdirSync(path.join(base, "10 – Medições"), { recursive: true })
  fs.mkdirSync(path.join(base, "2 – Termo"), { recursive: true })
  fs.mkdirSync(path.join(base, "01 – Estudo", "Rev A"), { recursive: true })
  fs.writeFileSync(path.join(base, "01 – Estudo", "estudo.pdf"), "x")
  fs.writeFileSync(path.join(base, "01 – Estudo", "Rev A", "desenho.pdf"), "x")
  fs.writeFileSync(path.join(base, "01 – Estudo", "~$estudo.docx"), "x")
  fs.writeFileSync(path.join(base, "foto.jpg"), "xy")
  fs.writeFileSync(path.join(base, "desktop.ini"), "x")

  it("lista um nível: subpastas em ordem numérica (inclusive vazias, com itens) e depois os arquivos", async () => {
    const r = await listarPasta(proj, "", { raiz })
    expect(r.pastas.map(d => d.nome)).toEqual(["01 – Estudo", "2 – Termo", "10 – Medições"])
    expect(r.pastas[0].itens).toBe(2) // estudo.pdf + Rev A/desenho.pdf; a subpasta Rev A e o ~$ não contam
    expect(r.pastas[2].itens).toBe(0)
    expect(r.arquivos.map(a => a.nome)).toEqual(["foto.jpg"])
    const sub = await listarPasta(proj, "01 – Estudo", { raiz })
    expect(sub.pastas.map(d => d.rel)).toEqual([path.join("01 – Estudo", "Rev A")])
    expect(sub.arquivos).toMatchObject([{ nome: "estudo.pdf", rel: path.join("01 – Estudo", "estudo.pdf"), tamanho: 1 }])
  })
  it("não sai da pasta do projeto nem lista arquivo como pasta", async () => {
    await expect(listarPasta(proj, "../..", { raiz })).rejects.toThrow(/fora da pasta/)
    await expect(listarPasta(proj, "foto.jpg", { raiz })).rejects.toThrow(/não encontrada/)
  })
  it("arquivo solto vai para a subpasta aberta; subpasta inválida é recusada", async () => {
    const a = await salvarArquivoProjeto({ pasta: proj, nome: "medicao.xlsx", base64: b64("1"), dir: "10 – Medições" }, { raiz })
    expect(a).toBe(path.join(base, "10 – Medições", "medicao.xlsx"))
    await expect(salvarArquivoProjeto({ pasta: proj, nome: "a.pdf", base64: b64("1"), dir: "../.." }, { raiz })).rejects.toThrow(/fora da pasta/)
    await expect(salvarArquivoProjeto({ pasta: proj, nome: "a.pdf", base64: b64("1"), dir: "Nao existe" }, { raiz })).rejects.toThrow(/não encontrada/)
  })
  it("link do SharePoint: mapeamento de prefixo mais longo, nome remoto diferente, acento codificado, ?web=1 só no Office", async () => {
    const mapa = [
      { local: raiz, remoto: "https://x.sharepoint.com/personal/eu/Documents/" },
      { local: base, remoto: "https://x.sharepoint.com/sites/PMO/Documentos de Projetos/Medição" },
    ]
    expect(await linkSharePoint(proj, "", { raiz, mapa })).toBe("https://x.sharepoint.com/sites/PMO/Documentos%20de%20Projetos/Medi%C3%A7%C3%A3o")
    expect(await linkSharePoint(proj, path.join("01 – Estudo", "estudo.pdf"), { raiz, mapa }))
      .toBe("https://x.sharepoint.com/sites/PMO/Documentos%20de%20Projetos/Medi%C3%A7%C3%A3o/01%20%E2%80%93%20Estudo/estudo.pdf")
    expect(await linkSharePoint(proj, path.join("10 – Medições", "medicao.xlsx"), { raiz, mapa })).toMatch(/medicao[.]xlsx[?]web=1$/)
    expect(() => urlSharePoint(path.join(path.parse(process.cwd()).root, "outro", "lugar"), mapa)).toThrow(/não está sincronizada/)
  })
})
