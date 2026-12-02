// Aba Arquivos na nuvem (sem a pasta do OneDrive): as rotas respondem pela lista do PC, e o "Trazer do GreenDocs"
// segue para o desenhosGd (que na nuvem pede ao PC pela ponte). 02/12/2026: a exceção do GreenDocs tinha ido para a
// rota errada e o botão dava "Só na Central do PC" no site da nuvem.
import http from "node:http"
import os from "node:os"
import path from "node:path"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

let base, srv
const chamadas = []
const indice = {
  data: "2026-12-02", pc: "PC-TESTE", pasta: "01 - Projetos",
  pastas: { "2026 - Projeto A": { link: "https://sp.exemplo.test/A", cortado: false, dirs: ["05 – Desenhos"], arquivos: [["05 – Desenhos\\DE-1.pdf", 10, "2026-12-01T10:00:00.000Z"]] } },
}

beforeAll(async () => {
  // a pasta dos projetos não existe aqui: o modo da nuvem
  vi.stubEnv("CENTRAL_PROJETOS_DIR", path.join(os.tmpdir(), "central-nao-existe-01-projetos"))
  vi.resetModules()
  const { criarRotasProjetosArquivos } = await import("./projetos-arquivos.mjs")
  const projeto = { id: "p_1", nome: "Projeto A", pasta: "2026 - Projeto A" }
  const armazem = { snapshot: async f => (f === "arquivos" ? indice : null), obter: async () => projeto, listar: async () => ({ registros: [] }) }
  const desenhosGd = {
    previa: async p => { chamadas.push(["previa", p.id]); return { itens: [{ item: "DE-1" }] } },
    baixar: async (p, ids) => { chamadas.push(["baixar", ids]); return { feitos: [], falhas: [], pasta: "x" } },
    andamento: p => ({ situacao: "rodando", feitos: 332, falhas: 0, total: 1167, inicio: "2026-12-02T19:13:00.000Z", projeto: p.id }),
  }
  const rotas = criarRotasProjetosArquivos({ DADOS: os.tmpdir(), armazem, auditar: () => {}, desenhosGd, quadros: {} })
  srv = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://x")
    const [, , a, b, c] = url.pathname.split("/").map(decodeURIComponent)
    if (!(await rotas(req, res, url, { a, b, c }))) { res.writeHead(404); res.end() }
  }).listen(0)
  base = `http://127.0.0.1:${srv.address().port}/api`
})
afterAll(() => { srv?.close(); vi.unstubAllEnvs() })

describe("aba Arquivos na nuvem", () => {
  it("a barra do Trazer do GreenDocs pergunta o andamento (também na nuvem, sem a pasta)", async () => {
    const r = await (await fetch(`${base}/projetos/p_1/greendocs-andamento`)).json()
    expect(r.andamento).toMatchObject({ situacao: "rodando", feitos: 332, total: 1167, projeto: "p_1" })
  })
  it("Trazer do GreenDocs (prévia e baixar) vai para o desenhosGd, não para o aviso de 'só no PC'", async () => {
    const r = await fetch(`${base}/projetos/p_1/greendocs-desenhos`)
    expect(r.status).toBe(200)
    expect((await r.json()).itens).toEqual([{ item: "DE-1" }])
    const b = await fetch(`${base}/projetos/p_1/greendocs-desenhos`, { method: "POST", body: JSON.stringify({ docIds: [7] }) })
    expect(b.status).toBe(200)
    expect(chamadas).toEqual([["previa", "p_1"], ["baixar", [7]]])
  })

  it("a lista e a escolha da pasta continuam vindo do índice do PC", async () => {
    const n = await (await fetch(`${base}/projetos/p_1/pasta?rel=`)).json()
    expect(n.pastas.map(p => p.nome)).toEqual(["05 – Desenhos"])
    expect(n.daColeta.pc).toBe("PC-TESTE")
    const ps = await (await fetch(`${base}/projetos-pastas`)).json()
    expect(ps.pastas).toEqual(["2026 - Projeto A"])
  })
})
