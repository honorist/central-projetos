// Ponte PC e nuvem, lado do PC: a campainha (assinatura do tópico no ntfy) acorda o laço, que pergunta
// à nuvem a cada 15 s por até 10 min, dispara a coleta local e manda o resultado. Sem campainha, o PC
// só fala com a nuvem para mandar o resultado das próprias rodadas. Tudo com fetch falso e relógio de mentira.
import { describe, expect, it } from "vitest"
import { JANELA_ATIVA_MS, RITMO_ATIVO_MS, criarPontePc, lerCredenciais } from "./ponte-pc.mjs"

const CHAVE = "a".repeat(43)
const TOPICO = "t".repeat(40)
const URL_NUVEM = "https://central.exemplo.test"
const NTFY = "https://ntfy.exemplo.test"
const snapSap = { data: "2026-11-30", ok: true, peps: [] }

/** fetch falso: a nuvem responde pela rota; o ntfy devolve as linhas dadas e fecha. Guarda as chamadas. */
function redeFalsa({ pedidos = [], status = 200, cair = false, linhasNtfy = [], ntfyCai = false, ntfyCorpo } = {}) {
  const chamadas = []
  const fetch = async (url, op = {}) => {
    chamadas.push({ url, metodo: op.method ?? "GET", headers: op.headers ?? {}, redirect: op.redirect, corpo: op.body ? JSON.parse(op.body) : undefined })
    if (url.startsWith(NTFY)) {
      if (ntfyCai) throw new Error("fetch failed")
      return new Response(ntfyCorpo ? ntfyCorpo() : linhasNtfy.map(l => JSON.stringify(l)).join("\n") + "\n")
    }
    if (cair) throw new Error("fetch failed")
    if (status !== 200) return new Response(JSON.stringify({ erro: "x" }), { status })
    if (new URL(url).pathname.endsWith("/api/ponte/pedido")) return Response.json({ pedido: pedidos.shift() ?? null })
    return Response.json({ ok: true })
  }
  const daNuvem = () => chamadas.filter(c => c.url.startsWith(URL_NUVEM))
  return { fetch, chamadas, daNuvem, set cair(v) { cair = v }, set status(v) { status = v }, set ntfyCai(v) { ntfyCai = v } }
}
const relogio = () => {
  let t = Date.parse("2026-11-30T12:00:00Z")
  const agora = () => t
  agora.passar = ms => { t += ms }
  return agora
}
const CRED = { CENTRAL_PONTE_URL: URL_NUVEM, CENTRAL_PONTE_CHAVE: CHAVE, CENTRAL_PONTE_TOPICO: TOPICO }
function montar({ rede = redeFalsa(), credenciais = CRED, iniciar, agora = relogio(), esperar, extra = {} } = {}) {
  const iniciadas = []
  const logs = []
  const agendados = [] // { fn, ms }
  const pc = criarPontePc({
    credenciais: async () => credenciais,
    iniciar: iniciar ?? (t => { iniciadas.push(t) }),
    lerSnapshot: async fonte => (fonte === "sap" ? snapSap : { data: "2026-11-30", fonte }),
    alertasDe: t => [`${t}: alerta`],
    ntfy: NTFY,
    fetch: rede.fetch,
    agora,
    logar: (nivel, origem, msg) => logs.push(`${nivel} ${msg}`),
    agendar: (fn, ms) => { const a = { fn, ms, cancelado: false }; agendados.push(a); return { cancelar: () => { a.cancelado = true } } },
    ...(esperar ? { esperar } : {}),
    ...extra,
  })
  return { pc, rede, iniciadas, logs, agendados, agora }
}

describe("ritmo (só depois da campainha)", () => {
  it("15 s por até 10 min", () => {
    expect(RITMO_ATIVO_MS).toBe(15000)
    expect(JANELA_ATIVA_MS).toBe(600000)
  })
})

describe("credenciais da ponte (cofre do PC)", () => {
  it("https, ou http só no próprio PC; chave e tópico com o formato certo", () => {
    expect(lerCredenciais({ ...CRED, CENTRAL_PONTE_URL: `${URL_NUVEM}/`, CENTRAL_PONTE_CHAVE: ` ${CHAVE} ` })).toEqual({ url: URL_NUVEM, chave: CHAVE, topico: TOPICO })
    expect(lerCredenciais({ ...CRED, CENTRAL_PONTE_URL: "http://127.0.0.1:4311" })).toEqual({ url: "http://127.0.0.1:4311", chave: CHAVE, topico: TOPICO })
    expect(lerCredenciais({})).toBeNull()
    expect(lerCredenciais({ CENTRAL_PONTE_URL: URL_NUVEM, CENTRAL_PONTE_CHAVE: CHAVE })).toBeNull()
    expect(lerCredenciais({ ...CRED, CENTRAL_PONTE_URL: "http://central.exemplo.test" }).erro).toMatch(/https/)
    expect(lerCredenciais({ ...CRED, CENTRAL_PONTE_URL: "não é endereço" }).erro).toMatch(/endereço/i)
    expect(lerCredenciais({ ...CRED, CENTRAL_PONTE_CHAVE: "curta" }).erro).toMatch(/chave/i)
    expect(lerCredenciais({ ...CRED, CENTRAL_PONTE_TOPICO: "curto" }).erro).toMatch(/tópico/i)
    expect(lerCredenciais({ ...CRED, CENTRAL_PONTE_TOPICO: `${TOPICO}/../x` }).erro).toMatch(/tópico/i)
  })
})

describe("consulta e atendimento", () => {
  it("fila vazia: pergunta com a chave no cabeçalho, sem seguir redirecionamento, e nada roda", async () => {
    const { pc, rede, iniciadas } = montar()
    expect(await pc.consultar()).toBe(false)
    expect(rede.chamadas).toHaveLength(1)
    expect(rede.chamadas[0]).toMatchObject({ url: `${URL_NUVEM}/api/ponte/pedido?rodando=`, metodo: "GET", redirect: "error", headers: { Authorization: `Bearer ${CHAVE}` } })
    expect(iniciadas).toEqual([])
    expect(pc.estado()).toMatchObject({ configurada: true, situacao: "conectada", url: URL_NUVEM })
    expect(JSON.stringify(pc.estado())).not.toContain(CHAVE)
    expect(JSON.stringify(pc.estado())).not.toContain(TOPICO)
  })

  it("pedido: roda a coleta local; ao terminar manda o snapshot com os alertas e conclui o pedido", async () => {
    const rede = redeFalsa({ pedidos: [{ id: "p1", tarefa: "sap" }] })
    const { pc, iniciadas } = montar({ rede })
    expect(await pc.consultar()).toBe(true)
    expect(iniciadas).toEqual(["sap"])
    await pc.aoTerminar("sap", { estado: "ok", alertas: [] })
    const [, envio, conclusao] = rede.chamadas
    expect(envio).toMatchObject({ url: `${URL_NUVEM}/api/ponte/snapshot/sap`, metodo: "POST", redirect: "error", corpo: { snapshot: snapSap, alertas: ["sap: alerta"] } })
    expect(envio.headers).toMatchObject({ Authorization: `Bearer ${CHAVE}`, "Content-Type": "application/json", "X-Central": "1" })
    expect(conclusao).toMatchObject({ url: `${URL_NUVEM}/api/ponte/pedido/p1`, metodo: "POST", redirect: "error", corpo: { ok: true } })
    expect(pc.estado().ultimoEnvio).toMatchObject({ fonte: "sap", ok: true })
  })

  it("parte do SAP manda o snapshot do SAP, sem mexer nos alertas da fonte", async () => {
    const rede = redeFalsa({ pedidos: [{ id: "p2", tarefa: "sap-rcs" }] })
    const { pc } = montar({ rede })
    await pc.consultar()
    await pc.aoTerminar("sap-rcs", { estado: "ok", alertas: [] })
    expect(rede.chamadas[1]).toMatchObject({ url: `${URL_NUVEM}/api/ponte/snapshot/sap`, corpo: { snapshot: snapSap } })
    expect(rede.chamadas[1].corpo.alertas).toBeUndefined()
    expect(rede.chamadas[2]).toMatchObject({ url: `${URL_NUVEM}/api/ponte/pedido/p2`, corpo: { ok: true } })
  })

  it("pedido de tarefa fora da ponte ou de rodada: não roda nada e conclui com 'tarefa fora da ponte'", async () => {
    // Zeev e Rainbow rodam direto na nuvem: um pedido deles também é recusado no PC
    for (const tarefa of ["tudo", "rapido", "web", "sap-rodada", "greendocs", "status", "zeev", "rainbow", "qualquer"]) {
      const rede = redeFalsa({ pedidos: [{ id: "px", tarefa }] })
      const { pc, iniciadas } = montar({ rede })
      await pc.consultar()
      expect(iniciadas, tarefa).toEqual([])
      expect(rede.chamadas[1], tarefa).toMatchObject({ url: `${URL_NUVEM}/api/ponte/pedido/px`, corpo: { ok: false, erro: "tarefa fora da ponte" } })
    }
  })

  it("coleta que falha ou é pulada: não manda snapshot e conclui com a mensagem", async () => {
    const rede = redeFalsa({ pedidos: [{ id: "p3", tarefa: "demandas" }, { id: "p4", tarefa: "sap" }] })
    const { pc } = montar({ rede })
    await pc.consultar()
    await pc.aoTerminar("demandas", { estado: "erro", alertas: ["sessão vencida", "sem login"] })
    expect(rede.chamadas.map(c => c.url)).toEqual([`${URL_NUVEM}/api/ponte/pedido?rodando=`, `${URL_NUVEM}/api/ponte/pedido/p3`])
    expect(rede.chamadas[1].corpo).toEqual({ ok: false, erro: "sem login" })
    await pc.consultar()
    await pc.aoTerminar("sap", { estado: "pulado", alertas: [], motivo: "SAP GUI não encontrado" })
    expect(rede.chamadas.at(-1)).toMatchObject({ url: `${URL_NUVEM}/api/ponte/pedido/p4`, corpo: { ok: false, erro: "SAP GUI não encontrado" } })
  })

  it("coleta que nem começa: conclui com erro na hora", async () => {
    const rede = redeFalsa({ pedidos: [{ id: "p5", tarefa: "sap-novo" }] })
    const { pc } = montar({ rede, iniciar: () => { throw new Error("Tarefa desconhecida: sap-novo") } })
    await pc.consultar()
    expect(rede.chamadas[1]).toMatchObject({ url: `${URL_NUVEM}/api/ponte/pedido/p5`, corpo: { ok: false, erro: "Tarefa desconhecida: sap-novo" } })
  })

  it("rodada local (sem pedido): manda o snapshot das fontes da lista e não fica perguntando à nuvem", async () => {
    const { pc, rede, agendados } = montar()
    await pc.aoTerminar("outlook", { estado: "ok", alertas: [] })
    await pc.aoTerminar("greendocs", { estado: "ok", alertas: [] })
    // Zeev e Rainbow a nuvem coleta sozinha: o PC não manda os dele
    await pc.aoTerminar("zeev", { estado: "ok", alertas: [] })
    await pc.aoTerminar("rainbow", { estado: "ok", alertas: [] })
    expect(rede.chamadas.map(c => c.url)).toEqual([`${URL_NUVEM}/api/ponte/snapshot/outlook`])
    expect(agendados).toEqual([])
  })

  it("nuvem fora do ar: uma linha de log por mudança de estado", async () => {
    const rede = redeFalsa({ cair: true })
    const { pc, logs } = montar({ rede })
    for (let i = 0; i < 5; i++) expect(await pc.consultar()).toBe(false)
    expect(pc.estado().situacao).toBe("fora-do-ar")
    expect(logs).toHaveLength(1)
    rede.cair = false
    await pc.consultar()
    await pc.consultar()
    expect(pc.estado().situacao).toBe("conectada")
    expect(logs).toHaveLength(2)
    rede.status = 503
    await pc.consultar()
    expect(pc.estado().situacao).toBe("fora-do-ar")
    expect(logs).toHaveLength(3)
    expect(logs.join("\n")).not.toContain(CHAVE)
  })

  it("chave recusada (401): avisa uma vez", async () => {
    const { pc, logs, iniciadas } = montar({ rede: redeFalsa({ status: 401 }) })
    await pc.consultar()
    await pc.consultar()
    expect(pc.estado().situacao).toBe("chave-recusada")
    expect(logs).toHaveLength(1)
    expect(iniciadas).toEqual([])
  })

  it("sem url, chave e tópico no cofre: nada assina, nada consulta, nada envia", async () => {
    const { pc, rede } = montar({ credenciais: {} })
    expect(await pc.consultar()).toBeNull()
    await pc.aoTerminar("sap", { estado: "ok", alertas: [] })
    await pc.ligar()
    expect(rede.chamadas).toEqual([])
    expect(pc.estado()).toMatchObject({ configurada: false, situacao: "sem-chave" })
  })
})

describe("campainha", () => {
  it("assina <ntfy>/<tópico>/json sem a chave; mensagem dispara a consulta na hora e a cada 15 s por 10 min", async () => {
    const agora = relogio()
    const rede = redeFalsa({ linhasNtfy: [{ event: "open" }, { event: "keepalive" }, { event: "message", message: "pedido" }] })
    const { pc, agendados } = montar({ rede, agora })
    await pc.ouvirUmaVez()
    const assinatura = rede.chamadas[0]
    expect(assinatura).toMatchObject({ url: `${NTFY}/${TOPICO}/json`, metodo: "GET", redirect: "error" })
    expect(JSON.stringify(assinatura.headers)).not.toContain(CHAVE)
    // tocou: uma consulta já, e a próxima em 15 s
    await new Promise(r => setTimeout(r, 10))
    expect(rede.daNuvem()).toHaveLength(1)
    expect(agendados.at(-1).ms).toBe(RITMO_ATIVO_MS)
    // a cada 15 s até 10 min
    let n = 1
    while (agendados.length && !agendados.at(-1).cancelado && n < 100) {
      const a = agendados.at(-1)
      const total = agendados.length
      agora.passar(a.ms)
      await a.fn()
      n++
      if (agendados.length === total) break
    }
    expect(rede.daNuvem().length).toBeGreaterThanOrEqual(40)
    expect(rede.daNuvem().length).toBeLessThanOrEqual(42)
    const depois = rede.daNuvem().length
    agora.passar(60 * 60000)
    expect(rede.daNuvem()).toHaveLength(depois) // depois da janela, nada mais
  })

  it("sem mensagem (só open e keepalive) o PC não fala com a nuvem", async () => {
    const rede = redeFalsa({ linhasNtfy: [{ event: "open" }, { event: "keepalive" }, { event: "keepalive" }] })
    const { pc, agendados } = montar({ rede })
    await pc.ouvirUmaVez()
    expect(rede.daNuvem()).toEqual([])
    expect(agendados).toEqual([])
    expect(pc.estado().campainha).toBe("ouvindo")
  })

  it("uma campainha pega todos os pedidos da fila de uma vez (cada um na hora, não um a cada 15 s)", async () => {
    const rede = redeFalsa({ pedidos: [{ id: "a", tarefa: "sap" }, { id: "b", tarefa: "demandas" }, { id: "c", tarefa: "outlook" }], linhasNtfy: [{ event: "message", message: "pedido" }] })
    const { pc, iniciadas } = montar({ rede })
    await pc.ouvirUmaVez()
    await new Promise(r => setTimeout(r, 20))
    expect(iniciadas).toEqual(["sap", "demandas", "outlook"])
  })

  it("assinatura que cai: reconecta com espera crescente e uma linha de log por mudança", async () => {
    const rede = redeFalsa({ ntfyCai: true })
    const esperas = []
    let pc
    const m = montar({ rede, esperar: async ms => { esperas.push(ms); if (esperas.length === 5) rede.ntfyCai = false; if (esperas.length >= 6) pc.desligar() } })
    pc = m.pc
    await pc.ligar()
    await pc.parado()
    expect(esperas.slice(0, 4)).toEqual([5000, 10000, 20000, 40000])
    expect(m.logs.filter(l => /campainha/.test(l))).toHaveLength(2) // caiu, depois ouvindo
    expect(m.logs.join("\n")).not.toContain(TOPICO)
    // só a pergunta de quando liga (07/12/2026); a campainha caída não gera outras
    expect(rede.daNuvem().every(c => c.url.includes("/api/ponte/pedido"))).toBe(true)
  })

  it("ao ligar, pergunta à nuvem na hora dizendo que não roda nada (derruba a coleta que morreu no reinício)", async () => {
    const rede = redeFalsa()
    let pc
    const m = montar({ rede, esperar: async () => { pc.desligar() } })
    pc = m.pc
    await pc.ligar()
    await new Promise(r => setTimeout(r, 20))
    const pergunta = rede.daNuvem().find(c => c.url.includes("/api/ponte/pedido"))
    expect(pergunta?.url).toMatch(/rodando=$/)
    pc.desligar()
  })

  it("recarregar lê o cofre de novo", async () => {
    let cred = {}
    const rede = redeFalsa()
    const pc = criarPontePc({
      credenciais: async () => cred, iniciar: () => {}, lerSnapshot: async () => null, alertasDe: () => [], ntfy: NTFY,
      fetch: rede.fetch, logar: () => {}, agendar: () => ({ cancelar: () => {} }), esperar: async () => { pc.desligar() },
    })
    await pc.ligar()
    expect(rede.chamadas).toEqual([])
    cred = CRED
    await pc.recarregar()
    await pc.parado()
    expect(rede.chamadas[0].url).toBe(`${NTFY}/${TOPICO}/json`)
  })
})

// ---- rodada 3 (revisão): vigia de silêncio, ids rodando, espera que acorda, since=, teto do buffer
const enc = s => new TextEncoder().encode(s)
/** Corpo que manda o "open" e depois fica mudo para sempre. */
const corpoMudo = () => new ReadableStream({ start(c) { c.enqueue(enc(`${JSON.stringify({ event: "open" })}\n`)) } })
const comPrazo = (p, ms = 1500) => Promise.race([p, new Promise((_, falha) => setTimeout(() => falha(new Error("passou do prazo")), ms))])

describe("rodada 3: assinatura", () => {
  it("vigia de silêncio: sem nenhum byte (nem keepalive) pelo tempo dado, derruba a assinatura e reconecta pelo caminho normal", async () => {
    const rede = redeFalsa({ ntfyCorpo: corpoMudo })
    const { pc } = montar({ rede, extra: { silencioMs: 50 } })
    await expect(comPrazo(pc.ouvirUmaVez())).rejects.toThrow(/silêncio/)
    // no laço: cai, espera e assina de novo
    const esperas = []
    let pc2
    const m = montar({ rede, extra: { silencioMs: 50 }, esperar: async ms => { esperas.push(ms); if (esperas.length >= 2) pc2.desligar() } })
    pc2 = m.pc
    await pc2.ligar()
    await comPrazo(pc2.parado())
    expect(rede.chamadas.filter(c => c.url.startsWith(NTFY)).length).toBeGreaterThanOrEqual(3)
    // cada reconexão abre (ouvindo) e cai de novo no silêncio: uma linha por mudança, nunca duas iguais seguidas
    const linhas = m.logs.filter(l => /campainha/.test(l))
    expect(linhas.slice(0, 2)).toEqual(["info campainha da ponte ouvindo", "aviso campainha da ponte caiu (sem internet ou serviço fora); tentando de novo"])
    expect(linhas.every((l, i) => i === 0 || l !== linhas[i - 1])).toBe(true)
  })

  it("o padrão do vigia é 2 min", async () => {
    const { SILENCIO_MAX_MS } = await import("./ponte-pc.mjs")
    expect(SILENCIO_MAX_MS).toBe(120000)
  })

  it("resto sem quebra de linha passando de 64 KB: derruba e reconecta", async () => {
    const rede = redeFalsa({ ntfyCorpo: () => "x".repeat(70 * 1024) })
    const { pc } = montar({ rede })
    await expect(comPrazo(pc.ouvirUmaVez())).rejects.toThrow(/64 KB/)
  })

  it("desligar acorda a espera da reconexão na hora", async () => {
    const rede = redeFalsa({ ntfyCai: true })
    const { pc } = montar({ rede, esperar: () => new Promise(() => {}) }) // espera que nunca acaba sozinha
    await pc.ligar()
    await new Promise(r => setTimeout(r, 20))
    pc.desligar()
    await comPrazo(pc.parado(), 500)
  })

  it("recarregar acorda a espera e assina de novo na hora", async () => {
    const rede = redeFalsa({ ntfyCai: true })
    const { pc } = montar({ rede, esperar: () => new Promise(() => {}) })
    await pc.ligar()
    await new Promise(r => setTimeout(r, 20))
    rede.ntfyCai = false
    const antes = rede.chamadas.length
    await pc.recarregar()
    await new Promise(r => setTimeout(r, 50))
    expect(rede.chamadas.length).toBeGreaterThan(antes)
    pc.desligar()
    await comPrazo(pc.parado(), 500)
  })

  it("reassinatura usa since= (a última conexão boa, no máximo 2 min para trás); a primeira não", async () => {
    const agora = relogio()
    const t0 = agora()
    const rede = redeFalsa({ linhasNtfy: [{ event: "open" }] })
    const { pc } = montar({ rede, agora })
    await pc.ouvirUmaVez() // conectou em t0 e fechou
    agora.passar(30000)
    await pc.ouvirUmaVez()
    agora.passar(10 * 60000)
    await pc.ouvirUmaVez()
    const urls = rede.chamadas.map(c => c.url)
    expect(urls[0]).toBe(`${NTFY}/${TOPICO}/json`)
    expect(urls[1]).toBe(`${NTFY}/${TOPICO}/json?since=${Math.floor(t0 / 1000)}`)
    expect(urls[2]).toBe(`${NTFY}/${TOPICO}/json?since=${Math.floor((agora() - 120000) / 1000)}`)
  })

  it("toque repetido (o since= devolve o mesmo) só abre ou estende a janela: uma consulta na hora, não duas", async () => {
    const agora = relogio()
    const rede = redeFalsa({ pedidos: [{ id: "a", tarefa: "sap" }], linhasNtfy: [{ event: "message", id: "m1" }, { event: "message", id: "m1" }] })
    const { pc, iniciadas } = montar({ rede, agora })
    await pc.ouvirUmaVez()
    await new Promise(r => setTimeout(r, 20))
    expect(iniciadas).toEqual(["sap"])
    // pegou o "a" e a consulta seguinte (fila vazia) encerrou a leva: 2 consultas, nenhuma duplicada
    expect(rede.daNuvem()).toHaveLength(2)
    expect(pc.estado().atentoAte).toBe(new Date(agora() + JANELA_ATIVA_MS).toISOString())
  })
})

describe("rodada 3: o PC diz à nuvem o que está rodando", () => {
  it("cada consulta leva os ids dos pedidos que o PC está rodando; ao terminar, o id sai", async () => {
    const rede = redeFalsa({ pedidos: [{ id: "0123456789abcdef", tarefa: "sap" }] })
    const { pc } = montar({ rede })
    await pc.consultar()
    await pc.consultar()
    expect(rede.daNuvem()[1].url).toBe(`${URL_NUVEM}/api/ponte/pedido?rodando=0123456789abcdef`)
    await pc.aoTerminar("sap", { estado: "ok", alertas: [] })
    await pc.consultar()
    expect(rede.daNuvem().at(-1).url).toBe(`${URL_NUVEM}/api/ponte/pedido?rodando=`)
  })
})

describe("ação da nuvem com dados (demanda, 02/12/2026)", () => {
  it("roda a ação com os campos e manda o resultado na conclusão; não dispara coleta", async () => {
    const rede = redeFalsa({ pedidos: [{ id: "abcdef0123456789", tarefa: "demandas:criar", carga: { titulo: "T" } }] })
    const feitas = []
    const { pc, iniciadas } = montar({ rede, extra: { acoes: async (t, carga) => { feitas.push([t, carga]); return { criada: true } } } })
    await pc.consultar()
    for (let i = 0; i < 20 && !rede.daNuvem().some(c => c.metodo === "POST"); i++) await new Promise(r => setTimeout(r, 5))
    expect(feitas).toEqual([["demandas:criar", { titulo: "T" }]])
    expect(iniciadas).toEqual([])
    const fim = rede.daNuvem().find(c => c.metodo === "POST")
    expect(fim.url).toContain("/api/ponte/pedido/abcdef0123456789")
    expect(fim.corpo).toEqual({ ok: true, resultado: { criada: true } })
  })

  it("ação que falha volta como erro; PC sem ações recusa", async () => {
    const rede = redeFalsa({ pedidos: [{ id: "abcdef0123456789", tarefa: "demandas:detalhe", carga: { codigo: "D-1" } }] })
    const { pc } = montar({ rede, extra: { acoes: async () => { throw new Error("Não achei D-1") } } })
    await pc.consultar()
    for (let i = 0; i < 20 && !rede.daNuvem().some(c => c.metodo === "POST"); i++) await new Promise(r => setTimeout(r, 5))
    expect(rede.daNuvem().find(c => c.metodo === "POST").corpo).toEqual({ ok: false, erro: "Não achei D-1" })

    const rede2 = redeFalsa({ pedidos: [{ id: "abcdef0123456789", tarefa: "demandas:criar", carga: {} }] })
    const { pc: pc2 } = montar({ rede: rede2 })
    await pc2.consultar()
    expect(rede2.daNuvem().find(c => c.metodo === "POST").corpo).toEqual({ ok: false, erro: "este PC não atende ações da nuvem" })
  })
})

describe("a nuvem recusa a resposta da ação (02/12/2026: HTTP 413 e a tela esperando até o fim)", () => {
  it("o PC avisa o erro logo em seguida, com a resposta pequena", async () => {
    const rede = redeFalsa({ pedidos: [{ id: "abcdef0123456789", tarefa: "greendocs:previa", carga: { projeto: { id: "p_1", pasta: "P" } } }] })
    const fetchOriginal = rede.fetch
    let posts = 0
    const fetch = async (url, op = {}) => {
      if (op.method === "POST" && url.includes("/api/ponte/pedido/") && ++posts === 1) { rede.chamadas.push({ url, metodo: "POST", corpo: JSON.parse(op.body) }); return new Response("{}", { status: 413 }) }
      return fetchOriginal(url, op)
    }
    const { pc } = montar({ rede: { ...rede, fetch }, extra: { acoes: async () => ({ itens: ["muitos"] }) } })
    await pc.consultar()
    for (let i = 0; i < 40 && rede.chamadas.filter(c => c.metodo === "POST").length < 2; i++) await new Promise(r => setTimeout(r, 5))
    const fins = rede.chamadas.filter(c => c.metodo === "POST").map(c => c.corpo)
    expect(fins[0]).toEqual({ ok: true, resultado: { itens: ["muitos"] } })
    expect(fins[1]).toEqual({ ok: false, erro: "a resposta do PC ficou grande demais para a nuvem" })
  })
})

describe("andamento de uma ação longa para a barra da nuvem (02/12/2026)", () => {
  it("manda no máximo a cada 3 s e sempre o último (todos prontos)", async () => {
    const rede = redeFalsa({ pedidos: [{ id: "abcdef0123456789", tarefa: "greendocs:baixar", carga: { projeto: { id: "p_1", pasta: "P" }, docIds: [1, 2, 3] } }] })
    const agora = relogio()
    const acoes = async (t, carga, { progresso }) => {
      progresso({ feitos: 0, falhas: 0, total: 3 })
      progresso({ feitos: 1, falhas: 0, total: 3 }) // menos de 3 s depois: não manda
      agora.passar(3000)
      progresso({ feitos: 2, falhas: 0, total: 3 })
      progresso({ feitos: 2, falhas: 1, total: 3 }) // o último sempre vai
      return { feitos: [{}, {}], falhas: [{}] }
    }
    const { pc } = montar({ rede, agora, extra: { acoes } })
    await pc.consultar()
    for (let i = 0; i < 40 && !rede.chamadas.some(c => c.url.includes("/api/ponte/pedido/")); i++) await new Promise(r => setTimeout(r, 5))
    expect(rede.chamadas.filter(c => c.url.includes("/api/ponte/progresso/")).map(c => c.corpo)).toEqual([
      { feitos: 0, falhas: 0, total: 3 }, { feitos: 2, falhas: 0, total: 3 }, { feitos: 2, falhas: 1, total: 3 },
    ])
  })
})
