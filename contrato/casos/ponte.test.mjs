// Casos do grupo ponte: a ponte entre a Central da nuvem e a Central do PC (chave, fila de pedidos, andamento, snapshot).
//
// O servidor de teste é o da nuvem (CENTRAL_PONTE_NUVEM=1) e a campainha ntfy é a falsa do lançador (central.toques).
// O "PC" aqui é o próprio teste: gera a chave pela rota do master e usa essa chave como o PC usaria. Os pedidos de
// coleta são enfileirados pelo botão (POST /api/atualizar/:tarefa), que na nuvem com chave só vira pedido: nenhum
// processo filho é iniciado em nenhum caso.
//
// A ordem importa: o limite de tentativas erradas (10 em 15 min por endereço) é contado no servidor, então o contador
// `erradas` acompanha cada pedido sem a chave certa e o último caso do arquivo encosta no limite de propósito.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { subir } from "../lancador.mjs"
import { caso, comMensagemGenerica, ler, pularGrupo, requerEtapa } from "../ajuda.mjs"

vi.setConfig({ testTimeout: 60000 })
const G = "ponte"
const PULAR = pularGrupo(G)
let central
let chave
let topico
let erradas = 0
// ids dos pedidos que o PC pegou (guardados de um caso para o seguinte)
const guardado = {}

const CABECALHOS = { "Content-Type": "application/json", "X-Central": "1" }
const dormir = ms => new Promise(ok => setTimeout(ok, ms))

/** Transforma um valor em Response JSON para o caso() conferir (quando só parte da resposta importa). */
const como = (status, corpo) => new Response(JSON.stringify(corpo), { status, headers: { "content-type": "application/json" } })

/** Pedido do PC: só a chave no Authorization, nunca a sessão. `bearer: false` = sem cabeçalho nenhum. */
function doPc(metodo, rota, corpo, { bearer = chave } = {}) {
  return fetch(central.url + rota, {
    method: metodo,
    body: corpo === undefined ? undefined : (typeof corpo === "string" ? corpo : JSON.stringify(corpo)),
    headers: { ...CABECALHOS, ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) },
  })
}
/** Pedido que NÃO leva a chave certa: conta no limite de tentativas erradas do servidor. */
function errado(metodo, rota, corpo, opcoes) {
  erradas++
  return doPc(metodo, rota, corpo, opcoes)
}

// ids dos pedidos (16 hexadecimais sorteados) viram <pedidoN> pela ordem em que aparecem no arquivo
const ids = new Map()
const marcador = id => (ids.has(id) ? ids.get(id) : ids.set(id, `<pedido${ids.size + 1}>`).get(id))
const semIds = valor => JSON.parse(JSON.stringify(valor).replace(/\b[0-9a-f]{16}\b/g, marcador))

/** Lê a resposta e a devolve com os ids dos pedidos trocados pelos marcadores; guarda o original em `.bruto`. */
async function lidaSemIds(r) {
  const lida = await ler(r)
  return { ...lida, bruto: lida.corpo, resposta: como(lida.status, lida.corpo === null ? null : semIds(lida.corpo)) }
}

// Dia do teste, calculado uma vez: o servidor aceita de 2 dias atrás a amanhã, então virar a meia-noite no meio da rodada não muda o resultado.
const DIA = (() => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10) })()
const hoje = () => DIA
const ontem = () => new Date(Date.parse(DIA) - 86400000).toISOString().slice(0, 10)

/** Espera a campainha falsa receber ao menos `n` toques no total (sem pausa fixa). */
async function esperarToques(n) {
  for (let i = 0; i < 100 && central.toques.length < n; i++) await dormir(50)
  expect(central.toques.length).toBeGreaterThanOrEqual(n)
}

beforeAll(async () => { if (!PULAR) central = await subir() }, 60000)
afterAll(async () => { await central?.descer() })

// ------------------------------------------------------------------------------------------------ estado e chave

describe.skipIf(PULAR)("estado e chave da ponte", () => {
  it("GET /api/ponte/estado", async () => {
    const rota = { rota: "GET /api/ponte/estado" }
    await caso(G, rota, "sem chave gerada, master", await central.master("GET", "/api/ponte/estado"))
    await caso(G, rota, "sem chave gerada, usuario comum", await central.comum("GET", "/api/ponte/estado"))
    await caso(G, rota, "anonimo", await central.anonimo("GET", "/api/ponte/estado"))
  })

  it("POST /api/ponte/chave", async () => {
    const rota = { rota: "POST /api/ponte/chave" }
    await caso(G, rota, "anonimo", await central.anonimo("POST", "/api/ponte/chave"))
    await caso(G, rota, "usuario comum nao e master", await central.comum("POST", "/api/ponte/chave"))
    const r = await central.master("POST", "/api/ponte/chave")
    const lida = await ler(r)
    expect(lida.status).toBe(200)
    // a chave e o tópico são sorteados: ficam só o formato (43 caracteres base64url) e as chaves da resposta
    const forma = { chaves: Object.keys(lida.corpo).sort(), chaveFormato: /^[A-Za-z0-9_-]{43}$/.test(lida.corpo.chave), topicoFormato: /^[A-Za-z0-9_-]{43}$/.test(lida.corpo.topico), diferentes: lida.corpo.chave !== lida.corpo.topico }
    await caso(G, rota, "master gera a chave (so o formato)", como(200, forma))
    const primeira = lida.corpo.chave
    // gerar outra invalida a anterior
    const r2 = await ler(await central.master("POST", "/api/ponte/chave"))
    expect(r2.status).toBe(200)
    expect(r2.corpo.chave).not.toBe(primeira)
    chave = r2.corpo.chave
    topico = r2.corpo.topico
    const velha = await errado("GET", "/api/ponte/pedido", undefined, { bearer: primeira })
    await caso(G, rota, "a chave anterior deixa de valer", velha)
    const est = await ler(await central.master("GET", "/api/ponte/estado"))
    await caso(G, rota, "estado confirma a chave configurada", como(est.status, { ...est.corpo, chaveCriadaEm: est.corpo.chaveCriadaEm ? "<data>" : null }))
  })
})

// ------------------------------------------------------------------------------------------------ fila de pedidos (lado do PC)

describe.skipIf(PULAR)("pedidos da ponte", () => {
  it("GET /api/ponte/pedido", async () => {
    const rota = { rota: "GET /api/ponte/pedido" }
    await caso(G, rota, "sem a chave", await errado("GET", "/api/ponte/pedido", undefined, { bearer: false }))
    await caso(G, rota, "chave com formato errado", await errado("GET", "/api/ponte/pedido", undefined, { bearer: "curta" }))
    await caso(G, rota, "chave com formato certo mas errada", await errado("GET", "/api/ponte/pedido", undefined, { bearer: "A".repeat(43) }))
    // a sessão do master nunca vale no lugar da chave
    erradas++
    await caso(G, rota, "sessao de master no lugar da chave", await central.master("GET", "/api/ponte/pedido"))
    await caso(G, rota, "fila vazia", await doPc("GET", "/api/ponte/pedido"))
    // o PC foi visto: o estado mostra o horário
    const est = await ler(await central.master("GET", "/api/ponte/estado"))
    await caso(G, rota, "estado marca o PC como visto", como(est.status, { visto: typeof est.corpo.pcVistoEm === "string", pedidos: est.corpo.pedidos.length }))

    // dois botões da Central viram dois pedidos e tocam a campainha duas vezes
    const antes = central.toques.length
    expect((await central.interno("POST", "/api/atualizar/sap")).status).toBe(202)
    expect((await central.interno("POST", "/api/atualizar/outlook")).status).toBe(202)
    await esperarToques(antes + 2)
    const toques = central.toques.slice(antes).map(t => ({ metodo: t.metodo, topicoCerto: t.url === `/${topico}`, corpo: t.corpo }))
    await caso(G, rota, "cada pedido toca a campainha", como(200, toques))

    // o PC pega o mais antigo primeiro; "rodando" com ids que nao tem formato de pedido e ignorado
    const p1 = await lidaSemIds(await doPc("GET", "/api/ponte/pedido?rodando=abc,naoeopedido"))
    await caso(G, rota, "entrega o pedido mais antigo (sap)", p1.resposta)
    guardado.sap = p1.bruto.pedido.id
    const p2 = await lidaSemIds(await doPc("GET", "/api/ponte/pedido"))
    await caso(G, rota, "entrega o seguinte (outlook)", p2.resposta)
    guardado.outlook = p2.bruto.pedido.id
    await caso(G, rota, "fila vazia de novo", await doPc("GET", "/api/ponte/pedido"))
    const est2 = await lidaSemIds(await central.master("GET", "/api/ponte/estado"))
    await caso(G, rota, "estado mostra os dois rodando", como(est2.status, est2.corpo === null ? null : { pedidos: semIds(est2.bruto.pedidos).map(p => ({ ...p, pedidoEm: "<data>", iniciadoEm: p.iniciadoEm ? "<data>" : undefined })) }))
  })

  it("POST /api/ponte/pedido/:id", async () => {
    const rota = { rota: "POST /api/ponte/pedido/:id" }
    await caso(G, rota, "sem a chave", await errado("POST", `/api/ponte/pedido/${guardado.sap}`, { ok: true }, { bearer: false }))
    await caso(G, rota, "pedido inexistente", await doPc("POST", "/api/ponte/pedido/0123456789abcdef", { ok: true }))
    await caso(G, rota, "corpo que nao e JSON", await comMensagemGenerica(await doPc("POST", `/api/ponte/pedido/${guardado.sap}`, "{ruim")))
    const ok = await lidaSemIds(await doPc("POST", `/api/ponte/pedido/${guardado.sap}`, { ok: true }))
    await caso(G, rota, "PC conclui o sap com sucesso", ok.resposta)
    await caso(G, rota, "concluir de novo", await doPc("POST", `/api/ponte/pedido/${guardado.sap}`, { ok: true }))
    const falha = await lidaSemIds(await doPc("POST", `/api/ponte/pedido/${guardado.outlook}`, { ok: false, erro: "falha inventada do teste" }))
    await caso(G, rota, "PC conclui o outlook com erro", falha.resposta)
    // o botao reflete o resultado: sap ok, outlook com o erro do PC
    const est = await ler(await central.master("GET", "/api/atualizar"))
    await caso(G, rota, "estado das coletas confirma", como(est.status, { sap: { estado: est.corpo.sap?.estado, alertas: est.corpo.sap?.alertas }, outlook: { estado: est.corpo.outlook?.estado, motivo: est.corpo.outlook?.motivo, alertas: est.corpo.outlook?.alertas } }))
    // o erro do outlook foi gravado como falha da fonte
    // a falha é gravada em segundo plano, logo depois da resposta: espera aparecer
    let hist = await ler(await central.master("GET", "/api/integracoes/status"))
    for (let i = 0; i < 50 && !JSON.stringify(hist.corpo).includes("falha inventada do teste"); i++) {
      await dormir(100)
      hist = await ler(await central.master("GET", "/api/integracoes/status"))
    }
    await caso(G, rota, "status das fontes registra o erro", como(hist.status, { outlookTemFalha: JSON.stringify(hist.corpo).includes("falha inventada do teste") }))
  })

  it("POST /api/ponte/progresso/:id", async () => {
    const rota = { rota: "POST /api/ponte/progresso/:id" }
    await caso(G, rota, "sem a chave", await errado("POST", "/api/ponte/progresso/0123456789abcdef", { feitos: 1, total: 2 }, { bearer: false }))
    await caso(G, rota, "pedido inexistente", await doPc("POST", "/api/ponte/progresso/0123456789abcdef", { feitos: 1, total: 2 }))
    // pedido de coleta (nao e acao) ja concluido: nao aceita andamento
    await caso(G, rota, "pedido que nao esta rodando", await doPc("POST", `/api/ponte/progresso/${guardado.sap}`, { feitos: 1, total: 2 }))

  })

  // O andamento só tem caminho feliz com uma ação da ponte, e as ações nascem em rotas da etapa 9 (aqui GET /api/demandas/sessao).
  // O contrato supõe que o servidor da nuvem espera o PC responder (padrão 200 s) antes de desistir da tela.
  it.skipIf(requerEtapa(9))("POST /api/ponte/progresso/:id com uma acao do PC (depende de GET /api/demandas/sessao)", async () => {
    const rota = { rota: "POST /api/ponte/progresso/:id" }
    // acao com resposta: a tela de demandas pede a sessao e espera o PC; o teste faz o papel do PC
    const espera = central.master("GET", "/api/demandas/sessao")
    let acao = null
    for (let i = 0; i < 100 && !acao; i++) {
      acao = (await (await doPc("GET", "/api/ponte/pedido")).json()).pedido
      if (!acao) await dormir(100)
    }
    expect(acao?.tarefa).toBe("demandas:sessao")
    await caso(G, rota, "a acao pedida chega com a carga", como(200, { tarefa: acao.tarefa, carga: acao.carga, chaves: Object.keys(acao).sort() }))
    await caso(G, rota, "andamento de uma acao rodando", await doPc("POST", `/api/ponte/progresso/${acao.id}`, { feitos: 3, falhas: 1, total: 10 }))
    await caso(G, rota, "andamento com lixo vira zero", await doPc("POST", `/api/ponte/progresso/${acao.id}`, { feitos: "x", falhas: -4, total: null }))
    const fim = await lidaSemIds(await doPc("POST", `/api/ponte/pedido/${acao.id}`, { ok: true, resultado: { cloudflare: "ok", sistema: "ok", origem: "pc de teste" } }))
    await caso(G, rota, "PC devolve o resultado da acao", fim.resposta)
    const tela = await ler(await espera)
    await caso(G, rota, "a tela que esperava recebe o resultado do PC", como(tela.status, tela.corpo))
    await caso(G, rota, "acao concluida nao aceita mais andamento", await doPc("POST", `/api/ponte/progresso/${acao.id}`, { feitos: 4, total: 10 }))
  })
})

// ------------------------------------------------------------------------------------------------ snapshot do PC

describe.skipIf(PULAR)("snapshot da ponte", () => {
  it("POST /api/ponte/snapshot/:fonte", async () => {
    const rota = { rota: "POST /api/ponte/snapshot/:fonte" }
    const fonte = "/api/ponte/snapshot/outlook"
    await caso(G, rota, "sem a chave", await errado("POST", fonte, { snapshot: { data: hoje() } }, { bearer: false }))
    await caso(G, rota, "fonte fora da ponte", await doPc("POST", "/api/ponte/snapshot/zeev", { snapshot: { data: hoje() } }))
    await caso(G, rota, "fonte desconhecida", await doPc("POST", "/api/ponte/snapshot/naoexiste", { snapshot: { data: hoje() } }))
    await caso(G, rota, "corpo sem snapshot", await doPc("POST", fonte, {}))
    await caso(G, rota, "snapshot que nao e objeto", await doPc("POST", fonte, { snapshot: "texto" }))
    await caso(G, rota, "snapshot sem data", await doPc("POST", fonte, { snapshot: { emails: [] } }))
    await caso(G, rota, "data que nao existe no calendario", await doPc("POST", fonte, { snapshot: { data: "2026-02-30" } }))
    await caso(G, rota, "data longe de hoje", await doPc("POST", fonte, { snapshot: { data: "2020-01-01" } }))
    await caso(G, rota, "alertas que nao sao lista", await doPc("POST", fonte, { snapshot: { data: hoje() }, alertas: "x" }))
    await caso(G, rota, "alerta que nao e texto", await doPc("POST", fonte, { snapshot: { data: hoje() }, alertas: [1] }))
    await caso(G, rota, "corpo que nao e JSON", await comMensagemGenerica(await doPc("POST", fonte, "{ruim")))

    const snap = { data: hoje(), pc: "PC-EXEMPLO", coletadoEm: "2026-01-11T10:00:00.000Z", emails: [{ id: "m1", assunto: "Assunto inventado" }], agenda: [] }
    await caso(G, rota, "PC entrega o snapshot", await doPc("POST", fonte, { snapshot: snap, alertas: ["Outlook: aviso inventado"] }))
    const lido = await ler(await central.master("GET", "/api/integracoes/outlook"))
    await caso(G, rota, "o snapshot ficou gravado", como(lido.status, { ...lido.corpo, data: lido.corpo?.data === hoje() ? "<hoje>" : lido.corpo?.data }))
    const hist = await ler(await central.master("GET", "/api/integracoes/outlook/historico"))
    await caso(G, rota, "o historico tem o dia de hoje", como(hist.status, hist.corpo.map(d => (d === hoje() ? "<hoje>" : d))))
    await caso(G, rota, "o mesmo conteudo nao e regravado", await doPc("POST", fonte, { snapshot: snap }))
    await caso(G, rota, "snapshot mais velho que o atual", await doPc("POST", fonte, { snapshot: { ...snap, data: ontem() } }))
  })
})

// ------------------------------------------------------------------------------------------------ limite de tentativas (sempre por último)

// renovação da Cloudflare das demandas pela tarefa do Outlook na nuvem (etapa 10): sem o cliente do MCP no volume (o
// lançador aponta DEMANDAS_MCP_DIR para uma pasta inexistente) nenhum navegador abre
describe.skipIf(PULAR || requerEtapa(10))("renovação da Cloudflare", () => {
  it("POST /api/ponte/cloudflare/pedir", async () => {
    const rota = { rota: "POST /api/ponte/cloudflare/pedir" }
    await caso(G, rota, "sem a chave", await errado("POST", "/api/ponte/cloudflare/pedir", {}, { bearer: false }))
    await caso(G, rota, "sem o cliente do MCP no volume", await doPc("POST", "/api/ponte/cloudflare/pedir", { email: "pessoa@exemplo.com" }))
  })

  it("POST /api/ponte/cloudflare/codigo", async () => {
    const rota = { rota: "POST /api/ponte/cloudflare/codigo" }
    await caso(G, rota, "codigo com 5 digitos", await doPc("POST", "/api/ponte/cloudflare/codigo", { codigo: "12345" }))
    await caso(G, rota, "sem corpo", await doPc("POST", "/api/ponte/cloudflare/codigo"))
    await caso(G, rota, "sem renovacao esperando", await doPc("POST", "/api/ponte/cloudflare/codigo", { codigo: "123456" }))
  })
})

describe.skipIf(PULAR)("limite de tentativas erradas", () => {
  it("GET /api/ponte/pedido bloqueia o endereço depois de 10 erros e a chave certa ainda passa", async () => {
    const rota = { rota: "GET /api/ponte/pedido" }
    // o servidor conta 10 erros em 15 minutos por endereço; completa até 10 e confere que a 11ª é barrada
    expect(erradas).toBeLessThanOrEqual(10)
    while (erradas < 10) await errado("GET", "/api/ponte/pedido", undefined, { bearer: "B".repeat(43) })
    await caso(G, rota, "decima primeira tentativa errada", await errado("GET", "/api/ponte/pedido", undefined, { bearer: "C".repeat(43) }))
    await caso(G, rota, "chave certa passa mesmo bloqueado", await doPc("GET", "/api/ponte/pedido"))
  })
})
