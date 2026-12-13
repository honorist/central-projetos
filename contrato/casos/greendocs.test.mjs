// Casos do grupo greendocs: busca de documento pelo número, arquivo (PDF) de um documento e o registro do que já foi baixado
// para as pastas dos projetos.
//
// A pasta do MCP do GreenDocs e o .env dele são isolados (não existem) e o cofre não tem credencial: o login nunca chega a
// acontecer e nenhuma chamada sai da máquina. As duas rotas que falam com o GreenDocs ficam "sem caminho feliz": só a
// validação (400), o erro 502 (texto do runtime fora da referência) e o acesso (401). Nenhum caso inicia processo filho.
import fs from "node:fs"
import path from "node:path"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { subir } from "../lancador.mjs"
import { caso, entrarComo, ler, pularGrupo } from "../ajuda.mjs"

vi.setConfig({ testTimeout: 60000 })
const G = "greendocs"
const PULAR = pularGrupo(G)
let central
let leitor

/** Transforma um valor em Response JSON para o caso() conferir (quando só parte da resposta importa). */
const como = (status, corpo) => new Response(JSON.stringify(corpo), { status, headers: { "content-type": "application/json" } })

/** Erro do runtime (arquivo .env ausente) nunca entra na referência: só se há `erro` em texto. */
async function erroEmTexto(r) {
  const lida = await ler(r)
  return como(lida.status, { erroEmTexto: typeof lida.corpo?.erro === "string" && lida.corpo.erro.length > 0, chaves: lida.corpo && typeof lida.corpo === "object" ? Object.keys(lida.corpo).sort() : null })
}

function plantar(arquivoRelativo, conteudo) {
  const alvo = path.join(central.dados, ...arquivoRelativo.split("/"))
  fs.mkdirSync(path.dirname(alvo), { recursive: true })
  fs.writeFileSync(alvo, typeof conteudo === "string" ? conteudo : JSON.stringify(conteudo, null, 2) + "\n", "utf8")
}

beforeAll(async () => {
  if (PULAR) return
  central = await subir()
  const r = await central.master("POST", "/api/acesso/usuarios", { email: "leitor@teste.com", nome: "Leitor", senha: "senha-do-leitor-1", papel: "leitor" })
  expect(r.status).toBe(201)
  const e = await entrarComo(central, "leitor@teste.com", "senha-do-leitor-1")
  expect((await e.pedir("POST", "/api/acesso/minha-senha", { atual: "senha-do-leitor-1", nova: "senha-do-leitor-2" })).status).toBe(200)
  leitor = (await entrarComo(central, "leitor@teste.com", "senha-do-leitor-2")).pedir
}, 60000)
afterAll(async () => { await central?.descer() })

describe.skipIf(PULAR)("greendocs", () => {
  it("GET /api/greendocs/termo", async () => {
    const rota = { rota: "GET /api/greendocs/termo" }
    // o número do documento precisa de 5 caracteres ou mais (depois de aparado)
    await caso(G, rota, "sem texto", await central.master("GET", "/api/greendocs/termo"))
    await caso(G, rota, "texto curto", await central.master("GET", "/api/greendocs/termo?texto=abc"))
    await caso(G, rota, "texto curto com espacos", await central.master("GET", "/api/greendocs/termo?texto=%20%20ab%20%20"))
    // texto bom: tenta entrar no GreenDocs, não acha o .env do MCP (isolado) e responde 502
    await caso(G, rota, "numero valido, GreenDocs fora do ar", await erroEmTexto(await central.master("GET", "/api/greendocs/termo?texto=000-U-XXX-0001")))
    await caso(G, rota, "leitor", await erroEmTexto(await leitor("GET", "/api/greendocs/termo?texto=000-U-XXX-0001")))
    await caso(G, rota, "anonimo", await central.anonimo("GET", "/api/greendocs/termo?texto=000-U-XXX-0001"))
  })

  it("GET /api/greendocs/arquivo/:docId", async () => {
    const rota = { rota: "GET /api/greendocs/arquivo/:docId" }
    await caso(G, rota, "documento valido, GreenDocs fora do ar", await erroEmTexto(await central.master("GET", "/api/greendocs/arquivo/12345")))
    await caso(G, rota, "leitor", await erroEmTexto(await leitor("GET", "/api/greendocs/arquivo/12345")))
    await caso(G, rota, "anonimo", await central.anonimo("GET", "/api/greendocs/arquivo/12345"))
    // id que não é só dígitos não é desta rota: cai na rota genérica das coleções
    await caso(G, rota, "id que nao e numero", await central.master("GET", "/api/greendocs/arquivo/abc"))
  })

  it("GET /api/arquivos-baixados", async () => {
    const rota = { rota: "GET /api/arquivos-baixados" }
    await caso(G, rota, "master, sem arquivo", await central.master("GET", "/api/arquivos-baixados"))
    await caso(G, rota, "anonimo", await central.anonimo("GET", "/api/arquivos-baixados"))
    // arquivo estragado: objeto vazio, sem erro
    plantar("arquivos-baixados.json", "{ nao e json")
    await caso(G, rota, "arquivo estragado", await central.master("GET", "/api/arquivos-baixados"))
    // o que as integrações já baixaram: por projeto, a chave do documento com a revisão e onde o arquivo foi gravado
    plantar("arquivos-baixados.json", {
      p_exemplo1: {
        "gd:1001": { revisao: "A", arquivo: "02 - Termos/TAP-exemplo-Rev-A.pdf", baixadoEm: "2026-12-01T10:00:00.000Z" },
        "zeev:5001:1": { arquivo: "10 - Medicoes/medicao-exemplo.pdf", baixadoEm: "2026-12-02T10:00:00.000Z" },
      },
      p_exemplo2: {},
    })
    await caso(G, rota, "master, com registros", await central.master("GET", "/api/arquivos-baixados"))
    await caso(G, rota, "leitor", await leitor("GET", "/api/arquivos-baixados"))
  })
})
