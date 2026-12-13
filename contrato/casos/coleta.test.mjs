// Casos do grupo coleta: estado e disparo das coletas (/api/atualizar) e leitura dos snapshots (/api/integracoes).
//
// Nenhum coletor roda de verdade: o servidor de teste é o da nuvem (CENTRAL_PONTE_NUVEM=1) e, depois de gerar a chave da
// ponte, as fontes do PC (sap, outlook...) viram pedido na fila da ponte em vez de processo filho. Os outros caminhos
// só usam tarefa desconhecida (409 antes de qualquer processo) ou parar o que não roda. Nenhum caso inicia processo filho.
import fs from "node:fs"
import path from "node:path"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { subir } from "../lancador.mjs"
import { caso, entrarComo, ler, pularGrupo } from "../ajuda.mjs"

vi.setConfig({ testTimeout: 60000 })
const G = "coleta"
const PULAR = pularGrupo(G)
let central
let leitor

const dormir = ms => new Promise(ok => setTimeout(ok, ms))

function plantar(arquivoRelativo, dados) {
  const alvo = path.join(central.dados, ...arquivoRelativo.split("/"))
  fs.mkdirSync(path.dirname(alvo), { recursive: true })
  fs.writeFileSync(alvo, JSON.stringify(dados, null, 2) + "\n", "utf8")
}

async function esperarAte(pedir, serve) {
  for (let i = 0; i < 100; i++) {
    if (serve(await ler(await pedir()))) return
    await dormir(100)
  }
  throw new Error("o servidor não enxergou o arquivo plantado")
}

/** Espera a campainha falsa receber ao menos `n` toques no total (sem pausa fixa). */
async function esperarToques(n) {
  for (let i = 0; i < 100 && central.toques.length < n; i++) await dormir(50)
  expect(central.toques.length).toBeGreaterThanOrEqual(n)
}

/** Transforma um valor em Response JSON para o caso() conferir (quando só parte da resposta importa). */
const como = (status, corpo) => new Response(JSON.stringify(corpo), { status, headers: { "content-type": "application/json" } })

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

// ------------------------------------------------------------------------------------------------ leitura do estado

describe.skipIf(PULAR)("estado das coletas", () => {
  it("GET /api/atualizar", async () => {
    const rota = { rota: "GET /api/atualizar" }
    // só a forma do estado de cada fonte e os rótulos: nada rodou, então tudo está parado
    const r = await central.master("GET", "/api/atualizar")
    const lida = await ler(r)
    expect(lida.status).toBe(200)
    const resumo = Object.fromEntries(Object.entries(lida.corpo).map(([k, v]) => [k, { rotulo: v.rotulo, trava: v.trava, estado: v.estado, chaves: Object.keys(v).sort() }]))
    await caso(G, rota, "master, nada rodando", como(200, resumo))
    await caso(G, rota, "leitor ve o estado", como((await leitor("GET", "/api/atualizar")).status, null))
    await caso(G, rota, "anonimo", await central.anonimo("GET", "/api/atualizar"))
  })
})

// ------------------------------------------------------------------------------------------------ leitura dos snapshots

describe.skipIf(PULAR)("integracoes", () => {
  it("GET /api/integracoes/status", async () => {
    const rota = { rota: "GET /api/integracoes/status" }
    const r = await central.master("GET", "/api/integracoes/status")
    const lida = await ler(r)
    expect(lida.status).toBe(200)
    // as datas e o estado do disco mudam a cada rodada: fica a forma (fontes e chaves de cada uma)
    const forma = Object.fromEntries(Object.entries(lida.corpo).map(([k, v]) => [k, v && typeof v === "object" && !Array.isArray(v) ? Object.keys(v).sort() : typeof v]))
    await caso(G, rota, "master, forma do status", como(200, forma))
    await caso(G, rota, "anonimo", await central.anonimo("GET", "/api/integracoes/status"))
    await caso(G, rota, "leitor", como((await leitor("GET", "/api/integracoes/status")).status, null))
  })

  it("GET /api/integracoes/:fonte", async () => {
    const rota = { rota: "GET /api/integracoes/:fonte" }
    await caso(G, rota, "cronogramas semeado", await central.master("GET", "/api/integracoes/cronogramas"))
    await caso(G, rota, "fonte sem dado guardado", await central.master("GET", "/api/integracoes/sap"))
    await caso(G, rota, "fonte desconhecida", await central.master("GET", "/api/integracoes/naoexiste"))
    await caso(G, rota, "data valida sem arquivo", await central.master("GET", "/api/integracoes/cronogramas?data=2020-01-01"))
    await caso(G, rota, "data mal formada", await central.master("GET", "/api/integracoes/cronogramas?data=ontem"))
    await caso(G, rota, "leitor", await leitor("GET", "/api/integracoes/cronogramas"))
    await caso(G, rota, "anonimo", await central.anonimo("GET", "/api/integracoes/cronogramas"))
    // snapshot plantado de um dia antigo: lido pela data
    plantar("integracoes/rainbow/2020-02-02.json", { data: "2020-02-02", pc: "PC-EXEMPLO", contratos: [] })
    await esperarAte(() => central.master("GET", "/api/integracoes/rainbow/historico"), l => Array.isArray(l.corpo) && l.corpo.includes("2020-02-02"))
    await caso(G, rota, "snapshot de uma data plantada", await central.master("GET", "/api/integracoes/rainbow?data=2020-02-02"))
  })

  it("GET /api/integracoes/:fonte/historico", async () => {
    const rota = { rota: "GET /api/integracoes/:fonte/historico" }
    await caso(G, rota, "fonte sem datas", await central.master("GET", "/api/integracoes/sap/historico"))
    await caso(G, rota, "fonte com uma data", await central.master("GET", "/api/integracoes/rainbow/historico"))
    await caso(G, rota, "fonte desconhecida", await central.master("GET", "/api/integracoes/naoexiste/historico"))
    await caso(G, rota, "leitor", await leitor("GET", "/api/integracoes/rainbow/historico"))
    await caso(G, rota, "anonimo", await central.anonimo("GET", "/api/integracoes/rainbow/historico"))
  })
})

// ------------------------------------------------------------------------------------------------ disparo (sem processo filho)

describe.skipIf(PULAR)("disparo das coletas", () => {
  it("POST /api/atualizar/:tarefa", async () => {
    const rota = { rota: "POST /api/atualizar/:tarefa" }
    await caso(G, rota, "anonimo", await central.anonimo("POST", "/api/atualizar/sap"))
    await caso(G, rota, "tarefa desconhecida", await central.interno("POST", "/api/atualizar/naoexiste"))
    await caso(G, rota, "tarefa desconhecida, master", await central.master("POST", "/api/atualizar/naoexiste"))
    await caso(G, rota, "leitor", await leitor("POST", "/api/atualizar/naoexiste"))
    // com a chave da ponte gerada, o SAP vira pedido para o PC (campainha tocada) e nenhum coletor sobe aqui
    const k = await central.master("POST", "/api/ponte/chave")
    expect(k.status).toBe(200)
    const { topico } = await k.json()
    const antes = central.toques.length
    const r1 = await central.interno("POST", "/api/atualizar/sap")
    const l1 = await ler(r1)
    await caso(G, rota, "sap vira pedido da ponte", como(l1.status, l1.corpo))
    await esperarToques(antes + 1)
    const novos = central.toques.slice(antes).map(t => ({ metodo: t.metodo, topicoCerto: t.url === `/${topico}`, corpo: t.corpo }))
    await caso(G, rota, "campainha tocada uma vez pelo pedido", como(200, novos))
    // segundo clique: o mesmo pedido, sem outra campainha
    const r2 = await central.interno("POST", "/api/atualizar/sap")
    const l2 = await ler(r2)
    expect(l2.corpo.ponte?.pedidoEm).toBe(l1.corpo.ponte?.pedidoEm)
    await caso(G, rota, "segundo clique devolve o mesmo pedido", como(l2.status, l2.corpo))
    // folga curta só depois do toque positivo: o segundo clique não pode tocar de novo
    await dormir(300)
    expect(central.toques.length - antes).toBe(novos.length)
    // o outlook tambem e fonte do PC
    await caso(G, rota, "outlook vira pedido da ponte", await central.master("POST", "/api/atualizar/outlook"))
    const est = await ler(await central.master("GET", "/api/atualizar"))
    await caso(G, rota, "estado depois dos pedidos", como(est.status, { sap: est.corpo.sap?.estado, outlook: est.corpo.outlook?.estado, zeev: est.corpo.zeev?.estado }))
  })

  it("DELETE /api/atualizar/:tarefa", async () => {
    const rota = { rota: "DELETE /api/atualizar/:tarefa" }
    await caso(G, rota, "anonimo", await central.anonimo("DELETE", "/api/atualizar/sap"))
    await caso(G, rota, "nada rodando nem na fila", await central.master("DELETE", "/api/atualizar/zeev"))
    await caso(G, rota, "tarefa desconhecida", await central.master("DELETE", "/api/atualizar/naoexiste"))
    await caso(G, rota, "leitor", await leitor("DELETE", "/api/atualizar/zeev"))
    // pedido da ponte que o PC ainda nao pegou: sai da fila
    const r = await ler(await central.master("DELETE", "/api/atualizar/sap"))
    await caso(G, rota, "cancela o pedido do sap na ponte", como(r.status, { sap: r.corpo?.sap, outlook: r.corpo?.outlook?.estado }))
    await caso(G, rota, "cancelar de novo", await central.master("DELETE", "/api/atualizar/sap"))
    const est = await ler(await central.master("GET", "/api/atualizar"))
    await caso(G, rota, "estado confirma", como(est.status, { sap: est.corpo.sap?.estado, outlook: est.corpo.outlook?.estado }))
    await caso(G, rota, "cancela o outlook", await central.master("DELETE", "/api/atualizar/outlook"))
  })
})
