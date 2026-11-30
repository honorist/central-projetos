import { describe, expect, it, vi } from "vitest"
import { criarIa, mesmaEstrutura, pedidoMelhorar, semTravessao, testarGroq } from "./ia.mjs"

const resposta = (corpo, ok = true, status = 200) => ({ ok, status, json: async () => corpo })
const amb = env => async id => env[id] ?? {}

describe("IA dos textos: Groq quando a chave está gravada, senão o Claude (29/11/2026)", () => {
  it("com a chave do Groq: chama o Groq (formato OpenAI) com o modelo padrão gpt-oss-120b", async () => {
    const fetch = vi.fn(async () => resposta({ choices: [{ message: { content: " Feito. " } }] }))
    const claude = vi.fn()
    const ia = criarIa({ ambiente: amb({ groq: { GROQ_API_KEY: "g1" } }), claude, fetch })
    expect(await ia.perguntar("oi")).toBe("Feito.")
    const [url, op] = fetch.mock.calls[0]
    expect(url).toBe("https://api.groq.com/openai/v1/chat/completions")
    expect(op.headers.Authorization).toBe("Bearer g1")
    expect(JSON.parse(op.body)).toEqual({ model: "openai/gpt-oss-120b", messages: [{ role: "user", content: "oi" }] })
    expect(claude).not.toHaveBeenCalled()
    expect(await ia.qual()).toEqual({ motor: "groq", modelo: "openai/gpt-oss-120b" })
  })
  it("sem a chave do Groq: usa o Claude deste PC", async () => {
    const claude = vi.fn(async () => "do claude")
    const ia = criarIa({ ambiente: amb({}), claude, fetch: vi.fn() })
    expect(await ia.perguntar("oi", 5000)).toBe("do claude")
    expect(claude).toHaveBeenCalledWith("oi", 5000)
    expect(await ia.qual()).toEqual({ motor: "claude" })
  })
  it("modelo gravado vale no lugar do padrão; erro do Groq aparece com o motivo, sem cair escondido no Claude", async () => {
    const fetch = vi.fn(async () => resposta({ error: { message: "rate limit" } }, false, 429))
    const claude = vi.fn()
    const ia = criarIa({ ambiente: amb({ groq: { GROQ_API_KEY: "g1", GROQ_MODEL: "x" } }), claude, fetch })
    await expect(ia.perguntar("oi")).rejects.toThrow("Groq recusou: rate limit")
    expect(JSON.parse(fetch.mock.calls[0][1].body).model).toBe("x")
    expect(claude).not.toHaveBeenCalled()
  })
})

describe("Melhorar texto do e-mail", () => {
  it("o pedido manda manter fatos, números e o HTML, e devolver só o HTML", () => {
    const p = pedidoMelhorar("<p>oi</p>")
    expect(p).toContain("<p>oi</p>")
    expect(p).toMatch(/não invente/i)
    expect(p).toMatch(/números, datas, nomes/i)
    expect(p).toMatch(/travessão/i)
  })
  it("mesmaEstrutura: mesmas tabelas, linhas e células; texto mudado vale", () => {
    const a = "<p>Bom dia</p><table><tr><td>1</td><td>2</td></tr></table>"
    expect(mesmaEstrutura(a, "<p>Olá, bom dia.</p><table><tr><td>1</td><td>2</td></tr></table>")).toBe(true)
    expect(mesmaEstrutura(a, "<p>Olá</p><table><tr><td>1</td></tr></table>")).toBe(false)
    expect(mesmaEstrutura(a, "Olá, sem tabela")).toBe(false)
  })
  it("semTravessao: troca travessão por vírgula e tira cercas de código", () => {
    expect(semTravessao("```html\n<p>A — B – C</p>\n```")).toBe("<p>A, B, C</p>")
  })
})

describe("Melhorar texto varia a cada vez, para não soar artificial, mas sempre ético e cortês (29/11/2026)", () => {
  it("cada pedido sorteia um jeito de escrever e pede texto natural e cortês", () => {
    const jeitos = new Set(Array.from({ length: 40 }, () => pedidoMelhorar("<p>x</p>").split("\n").find(l => l.startsWith("Jeito desta vez:"))))
    expect(jeitos.size).toBeGreaterThan(2)
    expect(pedidoMelhorar("<p>x</p>", 0)).toMatch(/natural/i)
    expect(pedidoMelhorar("<p>x</p>", 0)).toMatch(/ético, cortês e respeitoso/i)
    expect(pedidoMelhorar("<p>x</p>", 0)).not.toBe(pedidoMelhorar("<p>x</p>", 1))
  })
  it("a temperatura vai para o Groq quando pedida (e não vai quando não pedida)", async () => {
    const fetch = vi.fn(async () => resposta({ choices: [{ message: { content: "a" } }] }))
    const ia = criarIa({ ambiente: amb({ groq: { GROQ_API_KEY: "g" } }), claude: vi.fn(), fetch })
    await ia.perguntar("oi", 1000, { temperatura: 0.9 })
    await ia.perguntar("oi", 1000)
    expect(JSON.parse(fetch.mock.calls[0][1].body).temperature).toBe(0.9)
    expect(JSON.parse(fetch.mock.calls[1][1].body).temperature).toBeUndefined()
  })
})

describe("Testar do Groq: lista os modelos e faz uma pergunta curta de verdade", () => {
  it("ok quando o modelo existe e a pergunta responde", async () => {
    const fetch = vi.fn(async url => (url.endsWith("/models") ? resposta({ data: [{ id: "openai/gpt-oss-120b" }] }) : resposta({ choices: [{ message: { content: "ok" } }] })))
    const r = await testarGroq({ GROQ_API_KEY: "g" }, fetch)
    expect(r.ok).toBe(true)
    expect(r.mensagem).toContain("openai/gpt-oss-120b")
  })
  it("chave aceita mas a pergunta recusada: não diz que está ok", async () => {
    const fetch = async url => (url.endsWith("/models") ? resposta({ data: [{ id: "openai/gpt-oss-120b" }] }) : resposta({ error: { message: "sem cota" } }, false, 429))
    expect(await testarGroq({ GROQ_API_KEY: "g" }, fetch)).toEqual({ ok: false, mensagem: "Chave ok, mas o Groq recusou responder: sem cota" })
  })
  it("modelo que não existe: lista os disponíveis; sem chave: avisa", async () => {
    const r = await testarGroq({ GROQ_API_KEY: "g", GROQ_MODEL: "nao" }, async () => resposta({ data: [{ id: "a" }, { id: "b" }] }))
    expect(r).toEqual({ ok: false, mensagem: "Chave ok, mas o modelo \"nao\" não existe. Disponíveis: a, b" })
    expect((await testarGroq({}, vi.fn())).ok).toBe(false)
  })
})

describe("cada resposta do Groq conta no limite (29/11/2026)", () => {
  const h = o => ({ get: n => o[n.toLowerCase()] ?? null })
  it("registra os tokens da resposta e o aviso de limite do Groq", async () => {
    const registrar = vi.fn(async () => {})
    const fetch = vi.fn(async () => ({ ok: true, status: 200, headers: h({ "x-ratelimit-remaining-requests": "999" }), json: async () => ({ choices: [{ message: { content: "a" } }], usage: { total_tokens: 321 } }) }))
    const ia = criarIa({ ambiente: amb({ groq: { GROQ_API_KEY: "g" } }), claude: vi.fn(), fetch, uso: { registrar, mensagemLimite: vi.fn() } })
    await ia.perguntar("oi")
    expect(registrar).toHaveBeenCalledWith({ tokens: 321, groq: expect.objectContaining({ restantesDia: 999 }) })
  })
  it("429: a mensagem diz qual limite acabou e quando volta", async () => {
    const fetch = async () => ({ ok: false, status: 429, headers: h({ "retry-after": "60" }), json: async () => ({ error: { message: "Rate limit reached for tokens per day" } }) })
    const mensagemLimite = vi.fn(() => "Limite grátis do Groq atingido (tokens por dia). Volta por volta das 10:01.")
    const ia = criarIa({ ambiente: amb({ groq: { GROQ_API_KEY: "g" } }), claude: vi.fn(), fetch, uso: { registrar: vi.fn(async () => {}), mensagemLimite } })
    await expect(ia.perguntar("oi")).rejects.toThrow("Limite grátis do Groq atingido (tokens por dia). Volta por volta das 10:01.")
  })
})

describe("APP prefere o Claude (29/11/2026: \"é mais inteligente nas respostas\")", () => {
  it("com Claude: responde o Claude, mesmo com a chave do Groq gravada", async () => {
    const claude = vi.fn(async () => "do claude")
    const fetch = vi.fn()
    const ia = criarIa({ ambiente: amb({ groq: { GROQ_API_KEY: "g" } }), claude, fetch })
    expect(await ia.perguntarPreferindoClaude("oi", 5000)).toEqual({ texto: "do claude", motor: "claude" })
    expect(fetch).not.toHaveBeenCalled()
  })
  it("sem o Claude neste PC: cai no Groq e diz que foi o Groq", async () => {
    const claude = vi.fn(async () => { throw new Error("spawn claude ENOENT") })
    const fetch = vi.fn(async () => resposta({ choices: [{ message: { content: "do groq" } }] }))
    const ia = criarIa({ ambiente: amb({ groq: { GROQ_API_KEY: "g" } }), claude, fetch })
    expect(await ia.perguntarPreferindoClaude("oi", 5000)).toEqual({ texto: "do groq", motor: "groq" })
  })
  it("sem Claude e sem Groq: o erro do Claude aparece", async () => {
    const ia = criarIa({ ambiente: amb({}), claude: async () => { throw new Error("spawn claude ENOENT") }, fetch: vi.fn() })
    await expect(ia.perguntarPreferindoClaude("oi")).rejects.toThrow("ENOENT")
  })
})
