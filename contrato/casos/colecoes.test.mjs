// Casos do grupo colecoes: CRUD genérico das coleções JSON, lixeira, restauração e versões anteriores.
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { subir } from "../lancador.mjs"
import { caso, entrarComo, ler, pularGrupo } from "../ajuda.mjs"

const G = "colecoes"
const PULAR = pularGrupo(G)
let central
let leitor
beforeAll(async () => {
  if (PULAR) return
  central = await subir()
  // um leitor (só lê) para provar o 403 das escritas
  const r = await central.master("POST", "/api/acesso/usuarios", { email: "leitor@teste.com", nome: "Leitor", senha: "senha-do-leitor-1", papel: "leitor" })
  expect(r.status).toBe(201)
  const e = await entrarComo(central, "leitor@teste.com", "senha-do-leitor-1")
  const t = await e.pedir("POST", "/api/acesso/minha-senha", { atual: "senha-do-leitor-1", nova: "senha-do-leitor-2" })
  expect(t.status).toBe(200)
  const e2 = await entrarComo(central, "leitor@teste.com", "senha-do-leitor-2")
  leitor = e2.pedir
}, 60000)
afterAll(async () => { await central?.descer() })

/** Transforma um valor em Response JSON para o caso() conferir (quando só parte da resposta importa). */
const como = (status, corpo) => new Response(JSON.stringify(corpo), { status, headers: { "content-type": "application/json" } })

/**
 * Lista de versões de um registro: o `tamanho` (bytes do JSON guardado) depende de como cada servidor serializa
 * (o Rust guarda no SQLite), então dele fica só "é número maior que zero". Versão e ordem continuam no contrato.
 */
async function versoesComTamanhoPositivo(r) {
  const lida = await ler(r)
  if (!Array.isArray(lida.corpo)) return como(lida.status, lida.corpo)
  return como(lida.status, lida.corpo.map(({ tamanho, ...v }) => ({ ...v, tamanhoPositivo: typeof tamanho === "number" && tamanho > 0 })))
}

describe.skipIf(PULAR)("leituras (semente)", () => {
  it("GET /api/:colecao", async () => {
    const rota = { rota: "GET /api/:colecao" }
    const l = await caso(G, rota, "master lista projetos", await central.master("GET", "/api/projetos"))
    expect(l.corpo.registros).toHaveLength(3)
    await caso(G, rota, "comum lista notas", await central.comum("GET", "/api/notas"))
    await caso(G, rota, "interno lista pessoas", await central.interno("GET", "/api/pessoas"))
    await caso(G, rota, "colecao vazia", await central.master("GET", "/api/tarefas"))
    await caso(G, rota, "colecao desconhecida", await central.master("GET", "/api/inexistente"))
    await caso(G, rota, "anonimo", await central.anonimo("GET", "/api/projetos"))
  })

  it("GET /api/:colecao/lixeira", async () => {
    const rota = { rota: "GET /api/:colecao/lixeira" }
    const l = await caso(G, rota, "projetos com excluido", await central.master("GET", "/api/projetos/lixeira"))
    expect(l.corpo).toHaveLength(1)
    await caso(G, rota, "notas vazia", await central.master("GET", "/api/notas/lixeira"))
    await caso(G, rota, "anonimo", await central.anonimo("GET", "/api/projetos/lixeira"))
  })

  it("GET /api/:colecao/:id", async () => {
    const rota = { rota: "GET /api/:colecao/:id" }
    await caso(G, rota, "projeto existente", await central.master("GET", "/api/projetos/p_exemplo1"))
    await caso(G, rota, "comum le nota", await central.comum("GET", "/api/notas/n_exemplo1"))
    await caso(G, rota, "id inexistente", await central.master("GET", "/api/projetos/p_naoexiste"))
    await caso(G, rota, "id com formato invalido", await central.master("GET", "/api/projetos/p_nao_existe"))
    await caso(G, rota, "id mal formado", await central.master("GET", "/api/projetos/ID%20RUIM"))
    await caso(G, rota, "colecao desconhecida", await central.master("GET", "/api/inexistente/x_1"))
    await caso(G, rota, "anonimo", await central.anonimo("GET", "/api/projetos/p_exemplo1"))
  })

  it("GET /api/:colecao/:id/versoes", async () => {
    const rota = { rota: "GET /api/:colecao/:id/versoes" }
    const v = await caso(G, rota, "projeto com uma versao", await versoesComTamanhoPositivo(await central.master("GET", "/api/projetos/p_exemplo1/versoes")))
    expect(v.corpo).toHaveLength(1)
    expect(v.corpo[0].tamanhoPositivo).toBe(true)
    await caso(G, rota, "projeto sem versoes", await central.master("GET", "/api/projetos/p_exemplo2/versoes"))
    await caso(G, rota, "id inexistente", await central.master("GET", "/api/projetos/p_naoexiste/versoes"))
    await caso(G, rota, "anonimo", await central.anonimo("GET", "/api/projetos/p_exemplo1/versoes"))
  })

  it("GET /api/:colecao/:id/versoes/:versao", async () => {
    const rota = { rota: "GET /api/:colecao/:id/versoes/:versao" }
    const lista = await (await central.master("GET", "/api/projetos/p_exemplo1/versoes")).json()
    await caso(G, rota, "versao existente", await central.master("GET", `/api/projetos/p_exemplo1/versoes/${lista[0].versao}`))
    await caso(G, rota, "versao inexistente", await central.master("GET", "/api/projetos/p_exemplo1/versoes/2020-01-01T00-00-00-000Z"))
    await caso(G, rota, "versao que parece nome valido mas nao existe", await central.master("GET", "/api/projetos/p_exemplo1/versoes/lixo"))
    await caso(G, rota, "versao com ponto", await central.master("GET", "/api/projetos/p_exemplo1/versoes/a.b"))
    await caso(G, rota, "anonimo", await central.anonimo("GET", `/api/projetos/p_exemplo1/versoes/${lista[0].versao}`))
  })
})

describe.skipIf(PULAR)("escritas (em ordem fixa)", () => {
  let nota
  let projeto

  it("POST /api/:colecao", async () => {
    const rota = { rota: "POST /api/:colecao" }
    const criada = await caso(G, rota, "cria nota", await central.master("POST", "/api/notas", { dados: { titulo: "Nota de contrato", texto: "Texto inventado." } }))
    expect(criada.status).toBe(201)
    nota = criada.corpo
    // o corpo gravado é normalizado: o id real vem de uma nova leitura
    const lista = await (await central.master("GET", "/api/notas")).json()
    nota = lista.registros.find(n => n.titulo === "Nota de contrato")
    expect(nota.id).toBeTruthy()
    await caso(G, { rota: "GET /api/:colecao" }, "lista depois de criar nota", await central.master("GET", "/api/notas"))
    await caso(G, { rota: "GET /api/:colecao/:id" }, "nota criada", await central.master("GET", `/api/notas/${nota.id}`))

    const p = await caso(G, rota, "cria projeto valido", await central.master("POST", "/api/projetos", { dados: { nome: "Projeto de contrato", area: "Geral", fase: "FEL 1" } }))
    expect(p.status).toBe(201)
    projeto = (await (await central.master("GET", "/api/projetos")).json()).registros.find(x => x.nome === "Projeto de contrato")
    await caso(G, rota, "projeto com nome vazio", await central.master("POST", "/api/projetos", { dados: { nome: "  " } }))
    await caso(G, rota, "projeto com campo desconhecido", await central.master("POST", "/api/projetos", { dados: { nome: "X", campoQueNaoExiste: 1 } }))
    await caso(G, rota, "orientacoes nao se cria por aqui", await central.master("POST", "/api/orientacoes", { dados: { titulo: "x" } }))
    await caso(G, rota, "visitas nao se cria por aqui", await central.master("POST", "/api/visitas", { dados: {} }))
    await caso(G, rota, "colecao desconhecida", await central.master("POST", "/api/inexistente", { dados: { a: 1 } }))
    await caso(G, rota, "comum cria nota", await central.comum("POST", "/api/notas", { dados: { titulo: "Nota do comum" } }))
    await caso(G, rota, "leitor recebe 403", await leitor("POST", "/api/notas", { dados: { titulo: "x" } }))
    await caso(G, rota, "anonimo", await central.anonimo("POST", "/api/notas", { dados: { titulo: "x" } }))
    await caso(G, rota, "sem cabecalho da Central", await fetch(`${central.url}/api/notas`, { method: "POST", body: "{}" }))
  })

  it("PUT /api/:colecao/:id", async () => {
    const rota = { rota: "PUT /api/:colecao/:id" }
    const url = `/api/notas/${nota.id}`
    await caso(G, rota, "sem versao nem forcar", await central.master("PUT", url, { dados: { titulo: "Sem versao" } }))
    const ok = await caso(G, rota, "versao lida", await central.master("PUT", url, { dados: { titulo: "Nota editada" }, versao: nota.atualizadoEm }))
    expect(ok.status).toBe(200)
    // a versão antiga agora está velha: conflito 409 com o registro atual no corpo
    await caso(G, rota, "versao velha dá conflito", await central.master("PUT", url, { dados: { titulo: "Perdida" }, versao: nota.atualizadoEm }))
    await caso(G, rota, "forcar passa por cima", await central.master("PUT", url, { dados: { texto: "Texto forcado" }, forcar: true }))
    await caso(G, { rota: "GET /api/:colecao/:id" }, "nota editada", await central.master("GET", url))
    const p = `/api/projetos/${projeto.id}`
    await caso(G, rota, "projeto invalido", await central.master("PUT", p, { dados: { nome: "" }, forcar: true }))
    await caso(G, rota, "projeto fase de lista invalida", await central.master("PUT", p, { dados: { fase: "FEL 99" }, forcar: true }))
    await caso(G, rota, "projeto valido", await central.master("PUT", p, { dados: { prioridade: "Alta" }, forcar: true }))
    await caso(G, rota, "id novo cria o registro", await central.master("PUT", "/api/notas/n_novopeloput", { dados: { titulo: "Criada pelo PUT" }, forcar: true }))
    await caso(G, rota, "colecao desconhecida", await central.master("PUT", "/api/inexistente/x_1", { dados: {}, forcar: true }))
    await caso(G, rota, "leitor recebe 403", await leitor("PUT", url, { dados: { titulo: "x" }, forcar: true }))
    await caso(G, rota, "anonimo", await central.anonimo("PUT", url, { dados: { titulo: "x" }, forcar: true }))
  })

  // Review Focus da etapa 2: dois salvamentos do mesmo registro ao mesmo tempo, com a mesma versão lida, dão
  // exatamente um 200 e um 409. O Node de hoje NÃO cumpre (lê e grava sem trava: os dois recebem 200 e o primeiro se
  // perde em silêncio), então o caso não tem referência gravada no Node e pula contra ele; contra o Rust é obrigatório.
  it.skipIf((process.env.CENTRAL_SERVIDOR ?? "node") === "node")("PUT /api/:colecao/:id simultaneos com a mesma versao: um grava e o outro recebe 409", async () => {
    const criada = await (await central.master("POST", "/api/notas", { dados: { titulo: "Nota disputada" } })).json()
    const url = `/api/notas/${criada.id}`
    const [a, b] = await Promise.all([
      central.master("PUT", url, { dados: { titulo: "Do PC A" }, versao: criada.atualizadoEm }),
      central.master("PUT", url, { dados: { titulo: "Do PC B" }, versao: criada.atualizadoEm }),
    ])
    const [la, lb] = [await ler(a), await ler(b)]
    expect([la.status, lb.status].sort()).toEqual([200, 409])
    // o que ficou gravado é o do 200; o 409 traz o registro atual (o do vencedor) no corpo
    const vencedor = la.status === 200 ? la : lb
    const perdedor = la.status === 200 ? lb : la
    expect((await ler(await central.master("GET", url))).corpo.titulo).toBe(vencedor.corpo.titulo)
    expect(perdedor.corpo.atual.titulo).toBe(vencedor.corpo.titulo)
  })

  it("escritas do cliente interno (sistema)", async () => {
    // o token interno (scripts do próprio PC) grava nas coleções como um usuário logado
    const criada = await caso(G, { rota: "POST /api/:colecao" }, "interno cria nota", await central.interno("POST", "/api/notas", { dados: { titulo: "Nota do sistema" } }))
    expect(criada.status).toBe(201)
    const url = `/api/notas/${criada.corpo.id}`
    await caso(G, { rota: "PUT /api/:colecao/:id" }, "interno edita nota", await central.interno("PUT", url, { dados: { texto: "Texto do sistema" }, versao: criada.corpo.atualizadoEm }))
    await caso(G, { rota: "GET /api/:colecao/:id" }, "nota editada pelo interno", await central.interno("GET", url))
    await caso(G, { rota: "DELETE /api/:colecao/:id" }, "interno exclui nota", await central.interno("DELETE", url))
    await caso(G, { rota: "GET /api/:colecao/:id" }, "nota excluida pelo interno", await central.master("GET", url))
  })

  it("versoes depois das edicoes", async () => {
    const lista = await (await central.master("GET", `/api/notas/${nota.id}/versoes`)).json()
    expect(lista.length).toBeGreaterThanOrEqual(1)
    // a lista real entra na referência (campos e ordem, da mais nova para a mais antiga); o nome da versão
    // é o atualizadoEm anterior com hifens e a ajuda o troca por <data-arquivo>
    const real = await caso(G, { rota: "GET /api/:colecao/:id/versoes" }, "nota editada", await versoesComTamanhoPositivo(await central.master("GET", `/api/notas/${nota.id}/versoes`)))
    expect(real.corpo).toHaveLength(lista.length)
    const antiga = await central.master("GET", `/api/notas/${nota.id}/versoes/${lista.at(-1).versao}`)
    await caso(G, { rota: "GET /api/:colecao/:id/versoes/:versao" }, "versao mais antiga da nota", antiga)
  })

  it("DELETE /api/:colecao/:id", async () => {
    const rota = { rota: "DELETE /api/:colecao/:id" }
    const url = `/api/notas/${nota.id}`
    await caso(G, rota, "leitor recebe 403", await leitor("DELETE", url))
    await caso(G, rota, "anonimo", await central.anonimo("DELETE", url))
    await caso(G, rota, "exclui nota", await central.master("DELETE", url))
    await caso(G, { rota: "GET /api/:colecao/:id" }, "nota excluida", await central.master("GET", url))
    await caso(G, rota, "excluir de novo e inexistente", await central.master("DELETE", url))
    await caso(G, rota, "id inexistente", await central.master("DELETE", "/api/notas/n_nuncaexistiu"))
    await caso(G, rota, "colecao desconhecida", await central.master("DELETE", "/api/inexistente/x_1"))
    await caso(G, rota, "exclui projeto", await central.master("DELETE", `/api/projetos/${projeto.id}`))
    const l = await caso(G, { rota: "GET /api/:colecao/lixeira" }, "nota na lixeira", await central.master("GET", "/api/notas/lixeira"))
    expect(l.corpo.some(x => x.registro.titulo === "Nota editada")).toBe(true)
  })

  it("POST /api/:colecao/:id/restaurar", async () => {
    const rota = { rota: "POST /api/:colecao/:id/restaurar" }
    await caso(G, rota, "leitor recebe 403", await leitor("POST", `/api/notas/${nota.id}/restaurar`))
    await caso(G, rota, "anonimo", await central.anonimo("POST", `/api/notas/${nota.id}/restaurar`))
    await caso(G, rota, "restaura nota excluida", await central.master("POST", `/api/notas/${nota.id}/restaurar`))
    await caso(G, { rota: "GET /api/:colecao/:id" }, "nota restaurada", await central.master("GET", `/api/notas/${nota.id}`))
    await caso(G, rota, "ja existe, nada a restaurar", await central.master("POST", `/api/notas/${nota.id}/restaurar`))
    await caso(G, rota, "restaura o projeto da semente", await central.master("POST", "/api/projetos/p_excluido1/restaurar"))
    await caso(G, { rota: "GET /api/:colecao/lixeira" }, "lixeira de projetos depois de restaurar", await central.master("GET", "/api/projetos/lixeira"))
    await caso(G, rota, "id que nunca existiu", await central.master("POST", "/api/notas/n_nuncaexistiu/restaurar"))
    await caso(G, rota, "colecao desconhecida", await central.master("POST", "/api/inexistente/x_1/restaurar"))
  })
})
