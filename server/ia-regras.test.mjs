// Regras de IA por tarefa (reformulação, 04/12/2026): quem responde cada coisa, num lugar só.
import { describe, expect, it, vi } from "vitest"
import { criarIa } from "./ia.mjs"
import { REGRAS_IA, regraDaTarefa } from "./ia-regras.mjs"
import { argsClaude } from "./resposta.mjs"

const amb = cofre => async id => cofre[id] ?? {}
const resposta = corpo => ({ ok: true, status: 200, headers: null, json: async () => corpo })
const groqOk = () => vi.fn(async () => resposta({ choices: [{ message: { content: "do groq" } }] }))

describe("tabela de regras", () => {
  it("texto que vai para outras pessoas sai pelo Claude; o interno, pelo Groq", () => {
    expect(REGRAS_IA.cobranca).toEqual({ motor: "claude", modelo: "claude-sonnet-5-5" })
    expect(REGRAS_IA["resposta-email"]).toEqual({ motor: "claude", modelo: "claude-sonnet-5-5" })
    expect(REGRAS_IA.diretoria).toEqual({ motor: "claude", modelo: "claude-opus-5-5" })
    expect(REGRAS_IA.demandas).toEqual({ motor: "claude", modelo: "claude-haiku-5-5" })
    expect(REGRAS_IA.riscos).toEqual({ motor: "claude", modelo: "claude-fable-5-2", esforco: "low" })
    expect(REGRAS_IA["resumo-fast"]).toEqual({ motor: "groq" })
    expect(REGRAS_IA.notas).toEqual({ motor: "groq" })
    expect(REGRAS_IA["zeev-compra"]).toEqual({ motor: "groq", soGroq: true })
  })
  it("tarefa desconhecida vale como interna (Groq)", () => expect(regraDaTarefa("nao-existe")).toEqual({ motor: "groq" }))
})

describe("perguntarTarefa", () => {
  it("tarefa do Claude: chama o Claude com o modelo da regra, mesmo com a chave do Groq", async () => {
    const claude = vi.fn(async () => "do claude"), fetch = vi.fn()
    const ia = criarIa({ ambiente: amb({ groq: { GROQ_API_KEY: "g" } }), claude, fetch })
    expect(await ia.perguntarTarefa("cobranca", "oi", 5000)).toEqual({ texto: "do claude", motor: "claude" })
    expect(claude).toHaveBeenCalledWith("oi", 5000, { modelo: "claude-sonnet-5-5", esforco: undefined })
    expect(fetch).not.toHaveBeenCalled()
  })
  it("riscos: Fable com esforço baixo", async () => {
    const claude = vi.fn(async () => "x")
    await criarIa({ ambiente: amb({}), claude, fetch: vi.fn() }).perguntarTarefa("riscos", "oi", 5000)
    expect(claude).toHaveBeenCalledWith("oi", 5000, { modelo: "claude-fable-5-2", esforco: "low" })
  })
  it("tarefa do Claude sem o Claude (nuvem): cai no Groq e diz que foi o Groq", async () => {
    const fetch = groqOk()
    const ia = criarIa({ ambiente: amb({ groq: { GROQ_API_KEY: "g" } }), claude: async () => { throw new Error("spawn claude ENOENT") }, fetch })
    expect(await ia.perguntarTarefa("diretoria", "oi", 5000, { temperatura: 0.9 })).toEqual({ texto: "do groq", motor: "groq" })
    expect(JSON.parse(fetch.mock.calls[0][1].body).temperature).toBe(0.9)
  })
  it("tarefa do Claude sem Claude e sem Groq: o erro do Claude aparece", async () => {
    const ia = criarIa({ ambiente: amb({}), claude: async () => { throw new Error("spawn claude ENOENT") }, fetch: vi.fn() })
    await expect(ia.perguntarTarefa("cobranca", "oi")).rejects.toThrow("ENOENT")
  })
  it("tarefa interna: Groq quando há chave; se o Groq falhar, o erro aparece (não cai escondido no Claude)", async () => {
    const claude = vi.fn()
    const ia = criarIa({ ambiente: amb({ groq: { GROQ_API_KEY: "g" } }), claude, fetch: groqOk() })
    expect(await ia.perguntarTarefa("notas", "oi", 5000)).toEqual({ texto: "do groq", motor: "groq" })
    const quebrado = criarIa({ ambiente: amb({ groq: { GROQ_API_KEY: "g" } }), claude, fetch: vi.fn(async () => ({ ok: false, status: 500, headers: null, json: async () => ({}) })) })
    await expect(quebrado.perguntarTarefa("notas", "oi", 5000)).rejects.toThrow("Groq recusou")
    expect(claude).not.toHaveBeenCalled()
  })
  it("tarefa interna sem a chave do Groq: o Claude deste PC, no modelo padrão dele", async () => {
    const claude = vi.fn(async () => "do claude")
    expect(await criarIa({ ambiente: amb({}), claude, fetch: vi.fn() }).perguntarTarefa("resumo-fast", "oi", 5000)).toEqual({ texto: "do claude", motor: "claude" })
    expect(claude).toHaveBeenCalledWith("oi", 5000)
  })
  it("nova compra do Zeev: só o Groq; sem a chave, erro claro", async () => {
    const claude = vi.fn()
    await expect(criarIa({ ambiente: amb({}), claude, fetch: vi.fn() }).perguntarTarefa("zeev-compra", "oi")).rejects.toThrow("a chave do Groq não está gravada em Configurar")
    expect(claude).not.toHaveBeenCalled()
  })
})

describe("linha de comando do Claude", () => {
  it("sem regra, os argumentos de sempre", () => expect(argsClaude()).toEqual(["-p", "--output-format", "text", "--tools", ""]))
  it("com modelo e esforço", () =>
    expect(argsClaude({ modelo: "claude-fable-5-2", esforco: "low" })).toEqual(["-p", "--output-format", "text", "--tools", "", "--model", "claude-fable-5-2", "--effort", "low"]))
  it("recusa valor que não seja nome simples (nada de opção injetada)", () =>
    expect(argsClaude({ modelo: "--dangerously x", esforco: "low; rm" })).toEqual(["-p", "--output-format", "text", "--tools", ""]))
})

describe("o Groq só entra no lugar do Claude quando o Claude não está instalado (revisão final, 04/12/2026)", () => {
  it("Claude instalado que falha (tempo, limite, modelo recusado): o erro aparece e o Groq não é chamado", async () => {
    const fetch = groqOk()
    const ia = criarIa({ ambiente: amb({ groq: { GROQ_API_KEY: "g" } }), claude: async () => { throw new Error("O Claude demorou demais para responder.") }, fetch })
    await expect(ia.perguntarTarefa("cobranca", "oi", 5000)).rejects.toThrow("demorou demais")
    expect(fetch).not.toHaveBeenCalled()
  })
  it("erro do sistema com code ENOENT também conta como não instalado", async () => {
    const ia = criarIa({ ambiente: amb({ groq: { GROQ_API_KEY: "g" } }), claude: async () => { throw Object.assign(new Error("spawn falhou"), { code: "ENOENT" }) }, fetch: groqOk() })
    expect((await ia.perguntarTarefa("riscos", "oi", 5000)).motor).toBe("groq")
  })
})
