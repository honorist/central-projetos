// Casos do grupo demandas: sistema de demandas do contrato fixo (login, sessão, criar, detalhar, editar, melhorar o texto)
// e o vínculo demanda -> projeto.
//
// O servidor de teste sobe com a ponte da nuvem ligada (CENTRAL_PONTE_NUVEM=1) e sem a chave dela: entrar, sessão, criar,
// detalhar e editar respondem o erro da ponte e nada sai da máquina (nem janela de login, nem MCP, nem Cloudflare).
// "Melhorar" pede ao Claude, que não existe neste ambiente: só a validação e o fato de haver erro em texto entram na
// referência. Os vínculos são um arquivo local do servidor e têm caminho feliz completo.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { subir } from "../lancador.mjs"
import { caso, comMensagemGenerica, entrarComo, ler, pularGrupo } from "../ajuda.mjs"

vi.setConfig({ testTimeout: 120000 })
const G = "demandas"
const PULAR = pularGrupo(G)
let central
let leitor

/** Transforma um valor em Response JSON para o caso() conferir (quando só parte da resposta importa). */
const como = (status, corpo) => new Response(JSON.stringify(corpo), { status, headers: { "content-type": "application/json" } })

/** Texto de erro do runtime (spawn ENOENT) nunca entra na referência: só se há `erro` em texto. */
async function erroEmTexto(r) {
  const lida = await ler(r)
  return como(lida.status, { erroEmTexto: typeof lida.corpo?.erro === "string" && lida.corpo.erro.length > 0, chaves: lida.corpo && typeof lida.corpo === "object" ? Object.keys(lida.corpo).sort() : null })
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

const NOVA = { titulo: "Demanda de teste", tipo: "Melhoria", sistema: "Sistema de teste", descricao: "Descricao inventada da demanda." }

// ------------------------------------------------------------------------------------------------ sessão e demandas (pela ponte)

describe.skipIf(PULAR)("sessao e demandas (ponte sem chave)", () => {
  it("POST /api/demandas/entrar", async () => {
    const rota = { rota: "POST /api/demandas/entrar" }
    // na nuvem o login abre janela no PC do trabalho: aqui a rota so recusa, sem abrir nada
    await caso(G, rota, "login so no PC do trabalho", await central.master("POST", "/api/demandas/entrar"))
    await caso(G, rota, "leitor recebe 403", await leitor("POST", "/api/demandas/entrar"))
    await caso(G, rota, "anonimo", await central.anonimo("POST", "/api/demandas/entrar"))
  })

  it("GET /api/demandas/sessao", async () => {
    const rota = { rota: "GET /api/demandas/sessao" }
    await caso(G, rota, "ponte sem chave", await central.master("GET", "/api/demandas/sessao"))
    await caso(G, rota, "leitor tem o mesmo erro", await leitor("GET", "/api/demandas/sessao"))
    await caso(G, rota, "anonimo", await central.anonimo("GET", "/api/demandas/sessao"))
  })

  it("POST /api/demandas/demandas", async () => {
    const rota = { rota: "POST /api/demandas/demandas" }
    const url = "/api/demandas/demandas"
    await caso(G, rota, "ponte sem chave", await central.master("POST", url, NOVA))
    await caso(G, rota, "corpo que nao e JSON", await comMensagemGenerica(await central.master("POST", url, "{ruim")))
    await caso(G, rota, "leitor recebe 403", await leitor("POST", url, NOVA))
    await caso(G, rota, "anonimo", await central.anonimo("POST", url, NOVA))
  })

  it("GET /api/demandas/demandas/:id", async () => {
    const rota = { rota: "GET /api/demandas/demandas/:id" }
    await caso(G, rota, "ponte sem chave", await central.master("GET", "/api/demandas/demandas/D-001"))
    await caso(G, rota, "leitor tem o mesmo erro", await leitor("GET", "/api/demandas/demandas/D-001"))
    await caso(G, rota, "anonimo", await central.anonimo("GET", "/api/demandas/demandas/D-001"))
  })

  it("PUT /api/demandas/demandas/:id", async () => {
    const rota = { rota: "PUT /api/demandas/demandas/:id" }
    const url = "/api/demandas/demandas/D-001"
    await caso(G, rota, "ponte sem chave", await central.master("PUT", url, { titulo: "Novo titulo" }))
    await caso(G, rota, "confirmando tambem recusa", await central.master("PUT", url, { titulo: "Novo titulo", confirmado: true }))
    await caso(G, rota, "leitor recebe 403", await leitor("PUT", url, { titulo: "x" }))
    await caso(G, rota, "anonimo", await central.anonimo("PUT", url, { titulo: "x" }))
  })

  it("POST /api/demandas/demandas/:id/melhorar", async () => {
    const rota = { rota: "POST /api/demandas/demandas/:id/melhorar" }
    const url = "/api/demandas/demandas/D-001/melhorar"
    await caso(G, rota, "sem titulo nem descricao", await central.master("POST", url, {}))
    await caso(G, rota, "titulo so com espacos", await central.master("POST", url, { titulo: "  ", descricao: " " }))
    // o Claude nao existe neste ambiente: so o fato de haver erro em texto
    await caso(G, rota, "Claude ausente neste PC", await erroEmTexto(await central.master("POST", url, { titulo: "Demanda de teste", descricao: "Rascunho da descricao." })))
    await caso(G, rota, "leitor recebe 403", await leitor("POST", url, { titulo: "x" }))
    await caso(G, rota, "anonimo", await central.anonimo("POST", url, { titulo: "x" }))
  })
})

// ------------------------------------------------------------------------------------------------ vínculos

describe.skipIf(PULAR)("vinculos demanda -> projeto", () => {
  it("GET /api/demandas/vinculos", async () => {
    const rota = { rota: "GET /api/demandas/vinculos" }
    const url = "/api/demandas/vinculos"
    await caso(G, rota, "sem vinculos", await central.master("GET", url))
    await caso(G, rota, "leitor ve os vinculos", await leitor("GET", url))
    await caso(G, rota, "anonimo", await central.anonimo("GET", url))
    // depois do PUT (abaixo) o GET devolve o mapa gravado: coberto nos casos do PUT
  })

  it("PUT /api/demandas/vinculos", async () => {
    const rota = { rota: "PUT /api/demandas/vinculos" }
    const url = "/api/demandas/vinculos"
    await caso(G, rota, "sem o id da demanda", await central.master("PUT", url, { projetoId: "p_exemplo1" }))
    await caso(G, rota, "id da demanda que nao e numero", await central.master("PUT", url, { demandaId: "abc", projetoId: "p_exemplo1" }))
    await caso(G, rota, "corpo que nao e JSON", await comMensagemGenerica(await central.master("PUT", url, "{ruim")))
    await caso(G, rota, "vincula a demanda ao projeto", await central.master("PUT", url, { demandaId: "12", projetoId: "p_exemplo1" }))
    await caso(G, rota, "id numerico tambem vale", await central.master("PUT", url, { demandaId: 7, projetoId: "p_exemplo2" }))
    await caso(G, rota, "o GET confirma os dois", await central.master("GET", url))
    await caso(G, rota, "troca o projeto da demanda", await central.master("PUT", url, { demandaId: "12", projetoId: "p_exemplo2" }))
    await caso(G, rota, "projeto vazio desfaz o vinculo", await central.master("PUT", url, { demandaId: "7", projetoId: "" }))
    await caso(G, rota, "o GET depois de desfazer", await central.master("GET", url))
    await caso(G, rota, "editor tambem vincula", await central.comum("PUT", url, { demandaId: "30", projetoId: "p_exemplo3" }))
    await caso(G, rota, "leitor recebe 403", await leitor("PUT", url, { demandaId: "31", projetoId: "p_exemplo1" }))
    await caso(G, rota, "anonimo", await central.anonimo("PUT", url, { demandaId: "31", projetoId: "p_exemplo1" }))
    await caso(G, rota, "o GET final", await central.master("GET", url))
  })
})
