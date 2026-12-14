// Prévia do "Trazer do GreenDocs" na nuvem (14/12/2026): a pasta do OneDrive não existe lá; o índice que o PC manda
// (snapshot arquivos) faz o papel dela, com o mesmo resultado da prévia feita no PC.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterAll, describe, expect, it } from "vitest"
import { criarDesenhosGreendocs, vistaDoIndice } from "./greendocs-desenhos.mjs"

const dados = fs.mkdtempSync(path.join(os.tmpdir(), "gd-previa-"))
afterAll(() => fs.rmSync(dados, { recursive: true, force: true }))

const itens = [
  { docId: 1, item: "100-DE-0001", rev: "1", disciplina: "ELETRICA" },
  { docId: 2, item: "100-DE-0002", rev: "0", disciplina: "Civil" },
  { docId: 3, item: "100-DOC-0003", rev: "2", disciplina: "" },
]
const gd = { liberadosDoProjeto: async () => itens }
const indice = {
  dirs: ["01 – Geral", "05 – Desenhos e Projetos", "05 – Desenhos e Projetos\\Elétrica", "05 – Desenhos e Projetos\\Elétrica\\Superados"],
  arquivos: [["05 – Desenhos e Projetos\\Elétrica\\100 DE 0001 rev0.pdf", 10, null], ["01 – Geral\\lista.xlsx", 5, null]],
}

describe("prévia pelo índice das pastas", () => {
  it("destino, pasta nova e 'já está na pasta' como na prévia do PC", async () => {
    const d = criarDesenhosGreendocs({ dados, entrar: async () => gd })
    const r = await d.previa({ id: "p_1", pasta: "2026 - Exemplo" }, { indice: { pastas: { "2026 - Exemplo": indice } } })
    const porItem = Object.fromEntries(r.itens.map(i => [i.item, i]))
    expect(porItem["100-DE-0001"]).toMatchObject({ situacao: "novo", destino: "05 – Desenhos e Projetos › Elétrica", pastaNova: false, naPasta: true })
    expect(porItem["100-DE-0002"]).toMatchObject({ destino: "05 – Desenhos e Projetos › Civil", pastaNova: true, naPasta: false })
    expect(porItem["100-DOC-0003"]).toMatchObject({ destino: "05 – Desenhos e Projetos › Sem disciplina", pastaNova: true, naPasta: false })
  })

  it("sem a subpasta 05 no índice, o nome padrão; projeto fora do índice dá o erro para a tela", async () => {
    const v = vistaDoIndice({ dirs: ["02 – Termo"], arquivos: [] })
    expect(v.sub05()).toBe("05 – Desenhos e Projetos")
    expect(v.subpasta("05 – Desenhos e Projetos", "Mecânica")).toEqual({ rel: "05 – Desenhos e Projetos\\Mecânica", existe: false })
    const d = criarDesenhosGreendocs({ dados, entrar: async () => gd })
    await expect(d.previa({ id: "p_1", pasta: "Outra" }, { indice: null })).rejects.toThrow(/lista de arquivos/)
    await expect(d.previa({ id: "p_1", pasta: "Outra" }, { indice: { pastas: {} } })).rejects.toThrow(/não está na última lista/)
  })
})
