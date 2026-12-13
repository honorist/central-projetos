import { describe, expect, it } from "vitest"
import { criarMedicao, lerLinhaMedicao, rotuloDaUrl, timerDoNode } from "./medir.mjs"

/** Relógio de mentira: avança quando o teste manda. */
function relogio() {
  let t = 0
  return { agora: () => t, andar: ms => { t += ms } }
}

describe("medição por etapa das coletas", () => {
  it("etapa soma o tempo e conta as vezes; devolve o resultado e deixa o erro subir", async () => {
    const r = relogio()
    const m = criarMedicao({ agora: r.agora })
    expect(await m.etapa("lista", async () => { r.andar(100); return 7 })).toBe(7)
    await m.etapa("lista", () => { r.andar(50) })
    await expect(m.etapa("falha", () => { r.andar(10); throw new Error("x") })).rejects.toThrow("x")
    const fim = m.inicio("manual")
    r.andar(5)
    fim()
    fim() // fechar de novo não soma
    m.marcar("de_fora", 30)
    const s = m.resumo()
    expect(s.etapas.lista).toEqual({ ms: 150, n: 2 })
    expect(s.etapas.falha).toEqual({ ms: 10, n: 1 })
    expect(s.etapas.manual).toEqual({ ms: 5, n: 1 })
    expect(s.etapas.de_fora).toEqual({ ms: 30, n: 1 })
    expect(s.totalMs).toBe(165)
  })

  it("pedidos em paralelo: a soma passa do relógio, o tempo no ar não", async () => {
    const r = relogio()
    const m = criarMedicao({ agora: r.agora })
    let soltar
    const portao = new Promise(ok => { soltar = ok })
    const a = m.pedido("GET /a", () => portao)
    const b = m.pedido("GET /a", () => portao)
    r.andar(200)
    soltar()
    await Promise.all([a, b])
    r.andar(100) // sem pedido no ar
    await m.pedido("POST /b", async () => { r.andar(50) })
    await expect(m.pedido("POST /b", async () => { r.andar(10); throw new Error("rede") })).rejects.toThrow("rede")
    const s = m.resumo().rede
    expect(s.pedidos).toBe(4)
    expect(s.somaMs).toBe(460)
    expect(s.emVooMs).toBe(260)
    expect(s.porTipo["GET /a"]).toEqual({ ms: 400, n: 2 })
    expect(s.porTipo["POST /b"]).toEqual({ ms: 60, n: 2 })
  })

  it("envolverFetch conta cada chamada com método e caminho, sem endereço e sem parâmetros, e desfaz", async () => {
    const m = criarMedicao()
    const alvo = { fetch: async (url, op) => ({ url, metodo: op?.method ?? "GET" }) }
    const original = alvo.fetch
    const desfazer = m.envolverFetch(alvo)
    expect(await alvo.fetch("https://sistema.exemplo/api/itens/123?nome=fulano", { method: "post" })).toEqual({ url: "https://sistema.exemplo/api/itens/123?nome=fulano", metodo: "post" })
    await alvo.fetch(new URL("https://sistema.exemplo/api/itens/9"))
    await alvo.fetch({ url: "https://sistema.exemplo/x", method: "PUT" })
    expect(Object.keys(m.resumo().rede.porTipo).sort()).toEqual(["GET /api/itens/:n", "POST /api/itens/:n", "PUT /x"])
    desfazer()
    expect(alvo.fetch).toBe(original)
  })

  it("rotuloDaUrl: id cifrado vira :id, caminho relativo fica sem a consulta", () => {
    expect(rotuloDaUrl("get", "https://h.exemplo/2.0/audit?c=abc")).toBe("GET /2.0/audit")
    expect(rotuloDaUrl(undefined, "https://h.exemplo/doc/ABCDEF0123456789ABCDEF0123/ver")).toBe("GET /doc/:id/ver")
    expect(rotuloDaUrl("POST", "operation?CG=1")).toBe("POST operation")
  })

  it("envolverTimers conta só os timers longos que dispararam; o cancelado e o curto não", async () => {
    const m = criarMedicao()
    const disparos = []
    const alvo = { setTimeout: (fn, ms, ...a) => { disparos.push({ fn, ms, a }); return disparos.length } }
    alvo.setTimeout.marca = "fica"
    const desfazer = m.envolverTimers(alvo, 1000)
    expect(alvo.setTimeout.marca).toBe("fica")
    let recebido
    expect(alvo.setTimeout(x => { recebido = x }, 2000, "arg")).toBe(1)
    alvo.setTimeout(() => {}, 1500) // cancelado: nunca dispara
    alvo.setTimeout(() => {}, 10) // curto
    disparos[0].fn(...disparos[0].a)
    disparos[2].fn()
    expect(recebido).toBe("arg")
    expect(m.resumo().esperas).toEqual({ n: 1, ms: 2000, porTipo: { timer: { ms: 2000, n: 1 } } })
    desfazer()
    expect(alvo.setTimeout(() => {}, 5000)).toBe(4)
  })

  it("timer armado por dentro do Node (fechar a conexão parada do fetch) não é espera da coleta", () => {
    const pilha = n => `Error\n    at novo (file:///x/medir.mjs:1:1)\n    at ${n}`
    expect(timerDoNode(pilha("Parser.setTimeout (node:internal/deps/undici/undici:1:1)"))).toBe(true)
    expect(timerDoNode(pilha("node:internal/timers:1:1"))).toBe(true)
    expect(timerDoNode(pilha("comRetentativa (file:///mcp/http.mjs:1:1)"))).toBe(false)
    const m = criarMedicao()
    const disparos = []
    const alvo = { setTimeout: (fn, ms) => { disparos.push(fn); return disparos.length } }
    m.envolverTimers(alvo, 1000, "timer", { doNode: () => true })
    alvo.setTimeout(() => {}, 4000)
    disparos[0]()
    expect(m.resumo().esperas.n).toBe(0)
  })

  it("envolverMetodo mede pedido ou espera de um objeto (página do navegador) e repassa this e argumentos", async () => {
    const r = relogio()
    const m = criarMedicao({ agora: r.agora })
    const pagina = {
      nome: "p",
      async post(url) { r.andar(40); return `${this.nome}:${url}` },
      async waitForLoadState(estado) { r.andar(300); return estado },
    }
    m.envolverMetodo(pagina, "post", { tipo: url => rotuloDaUrl("POST", url) })
    m.envolverMetodo(pagina, "waitForLoadState", { tipo: e => `aguardar_${e}`, comoEspera: true })
    m.envolverMetodo(pagina, "naoExiste")
    expect(await pagina.post("https://h.exemplo/svc/Metodo")).toBe("p:https://h.exemplo/svc/Metodo")
    expect(await pagina.waitForLoadState("networkidle")).toBe("networkidle")
    const s = m.resumo()
    expect(s.rede.porTipo["POST /svc/Metodo"]).toEqual({ ms: 40, n: 1 })
    expect(s.esperas.porTipo.aguardar_networkidle).toEqual({ ms: 300, n: 1 })
    m.desfazer()
    expect(await pagina.post("u")).toBe("p:u")
    expect(m.resumo().rede.pedidos).toBe(1)
  })

  it("dormir espera de verdade e conta como espera; contagens somam e anotar sobrescreve", async () => {
    const m = criarMedicao()
    await m.dormir("nova_tentativa", 5)
    m.contar("historicos")
    m.contar("historicos", 2)
    m.anotar("logins", 1)
    m.anotar("logins", 0)
    const s = m.resumo()
    expect(s.esperas.porTipo.nova_tentativa).toEqual({ ms: 5, n: 1 })
    expect(s.contagens).toEqual({ historicos: 3, logins: 0 })
  })

  it("linha MEDICAO vai e volta pelo lerLinhaMedicao; outras linhas dão null", () => {
    const m = criarMedicao()
    m.contar("x")
    const linha = m.linha()
    expect(linha.startsWith("MEDICAO {")).toBe(true)
    expect(lerLinhaMedicao(linha).contagens).toEqual({ x: 1 })
    expect(lerLinhaMedicao("ETAPA lista 10")).toBeNull()
    expect(lerLinhaMedicao("MEDICAO {quebrado")).toBeNull()
  })

  it("tipos demais: ficam os maiores e o resto vira 'outros'", async () => {
    const r = relogio()
    const m = criarMedicao({ agora: r.agora })
    for (let i = 1; i <= 30; i++) await m.pedido(`GET /r${i}`, async () => { r.andar(i) })
    const porTipo = m.resumo().rede.porTipo
    expect(Object.keys(porTipo)).toHaveLength(26)
    expect(porTipo["GET /r30"]).toEqual({ ms: 30, n: 1 })
    expect(porTipo.outros).toEqual({ ms: 15, n: 5 })
  })
})
