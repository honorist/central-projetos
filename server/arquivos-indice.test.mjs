// Índice das pastas dos projetos para a nuvem (02/12/2026): o PC varre, a nuvem responde a aba Arquivos por ele.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { arquivosDoIndice, linkDoIndice, montarIndice, nivelDoIndice, normalizarRel, novidadesDoIndice, pastaNoIndice } from "./arquivos-indice.mjs"

const LINK = "https://empresa.exemplo.test/sites/Projetos/Documentos%20Compartilhados/2026%20-%20Projeto%20A"
const indice = {
  pc: "PC-TESTE", data: "2026-12-02",
  pastas: {
    "2026 - Projeto A": {
      link: LINK, cortado: false,
      dirs: ["02 – Termo", "05 – Desenhos", "05 – Desenhos\\Civil", "09 – Vazia"],
      arquivos: [
        ["Leia-me.pdf", 10, "2026-11-01T10:00:00.000Z"],
        ["02 – Termo\\TAP rev1.docx", 20, "2026-12-01T10:00:00.000Z"],
        ["05 – Desenhos\\Civil\\DE-001.pdf", 30, "2026-11-20T10:00:00.000Z"],
      ],
    },
    Encerrado: { semLink: true, dirs: [], arquivos: [], cortado: false },
  },
}

describe("índice das pastas na nuvem", () => {
  it("um nível como o Explorer: subpastas (com vazias, contagem e novos) e arquivos", () => {
    const raiz = nivelDoIndice(indice, "2026 - Projeto A", "", { desde: "2026-11-15T00:00:00.000Z" })
    expect(raiz.pastas.map(p => [p.nome, p.itens, p.novos])).toEqual([["02 – Termo", 1, 1], ["05 – Desenhos", 1, 1], ["09 – Vazia", 0, 0]])
    expect(raiz.arquivos.map(a => a.nome)).toEqual(["Leia-me.pdf"])
    const civil = nivelDoIndice(indice, "2026 - Projeto A", "05 – Desenhos/Civil")
    expect(civil.rel).toBe("05 – Desenhos\\Civil")
    expect(civil.arquivos.map(a => a.rel)).toEqual(["05 – Desenhos\\Civil\\DE-001.pdf"])
    expect(() => nivelDoIndice(indice, "2026 - Projeto A", "Não existe")).toThrow(/Subpasta não encontrada/)
  })

  it("lista completa (busca no nome) e novidades desde a última visita", () => {
    const r = arquivosDoIndice(indice, "2026 - Projeto A")
    expect(r.arquivos.find(a => a.nome === "TAP rev1.docx")).toEqual({ rel: "02 – Termo\\TAP rev1.docx", nome: "TAP rev1.docx", dir: "02 – Termo", tamanho: 20, modificado: "2026-12-01T10:00:00.000Z" })
    expect(novidadesDoIndice(indice, "2026 - Projeto A", "2026-11-15T00:00:00.000Z")).toBe(2)
  })

  it("link do SharePoint: pasta, subpasta e arquivo (Office com ?web=1), cada trecho codificado", () => {
    expect(linkDoIndice(indice, "2026 - Projeto A")).toBe(LINK)
    expect(linkDoIndice(indice, "2026 - Projeto A", "05 – Desenhos\\Civil")).toBe(`${LINK}/05%20%E2%80%93%20Desenhos/Civil`)
    expect(linkDoIndice(indice, "2026 - Projeto A", "02 – Termo\\TAP rev1.docx")).toBe(`${LINK}/02%20%E2%80%93%20Termo/TAP%20rev1.docx?web=1`)
    expect(() => linkDoIndice(indice, "Encerrado", "x.pdf")).toThrow(/não está sincronizada/)
  })

  it("nada fora da pasta do projeto; pasta que não veio e índice que ainda não chegou dão mensagem clara", () => {
    expect(() => normalizarRel("..\\outro")).toThrow(/inválido/)
    expect(() => linkDoIndice(indice, "2026 - Projeto A", "02 – Termo\\..\\..\\x")).toThrow(/inválido/)
    expect(() => pastaNoIndice(indice, "2025 - Outro")).toThrow(/não está na última lista/)
    expect(() => pastaNoIndice({ pastas: null }, "2025 - Outro")).toThrow(/não está na última lista/)
    expect(() => pastaNoIndice(null, "x")).toThrow(/Ainda não há lista/)
  })

  it("no PC: varre a pasta (vazias inclusive, ocultos e temporários do Office fora) e pasta sem link fica só com o nome", async () => {
    const raiz = fs.mkdtempSync(path.join(os.tmpdir(), "central-indice-"))
    const criar = (rel, txt) => { const a = path.join(raiz, rel); fs.mkdirSync(path.dirname(a), { recursive: true }); if (txt !== undefined) fs.writeFileSync(a, txt) }
    criar("2026 - A/02 – Termo/TAP.docx", "x")
    criar("2026 - A/02 – Termo/~$TAP.docx", "lock")
    criar("2026 - A/desktop.ini", "")
    fs.mkdirSync(path.join(raiz, "2026 - A", "09 – Vazia"), { recursive: true })
    criar("Encerrado/velho.pdf", "y")
    const r = await montarIndice({ raiz, linkDe: async c => { if (c.endsWith("Encerrado")) throw new Error("sem"); return "https://x.test/A" } })
    expect(r.pastas["2026 - A"].dirs.sort()).toEqual(["02 – Termo", "09 – Vazia"])
    expect(r.pastas["2026 - A"].arquivos.map(a => a[0])).toEqual(["02 – Termo\\TAP.docx"])
    expect(r.pastas.Encerrado).toEqual({ semLink: true, dirs: [], arquivos: [], cortado: false })
  })
})
