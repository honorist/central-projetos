import { describe, expect, it } from "vitest"
import { atenderAcaoZeevCompra, criarZeevCompraPelaPonte } from "./zeev-compra-nuvem.mjs"
import { ACOES_PONTE } from "./ponte.mjs"

const rc = { processo: "rc-capex", valores: { justificativa: "x" }, linhas: [] }
const ponteFalsa = ({ chave = true, resposta = { situacao: "ok", resultado: { ok: true } } } = {}) => {
  const pedidos = []
  return { pedidos, temChave: () => chave, pedirAcao: (tarefa, carga) => { pedidos.push({ tarefa, carga }); return { id: "1" } }, aguardar: async () => resposta }
}
const local = { gerar: async () => ({ rc, motorTexto: "ia" }) }

describe("criarZeevCompraPelaPonte", () => {
  it("as ações novas estão na ponte", () => {
    // 14/12/2026: validar roda na nuvem; só o preencher (Chrome visível) vai ao PC
    expect(ACOES_PONTE).toContain("zeev:preencher")
    expect(ACOES_PONTE).not.toContain("zeev:validar")
  })
  it("gerar roda aqui; validar e preencher vão ao PC", async () => {
    const ponte = ponteFalsa()
    const z = criarZeevCompraPelaPonte({ ponte, local })
    expect((await z.gerar({})).motorTexto).toBe("ia")
    expect(await z.validar(rc)).toEqual({ ok: true })
    await z.preencher(rc)
    expect(ponte.pedidos.map(p => p.tarefa)).toEqual(["zeev:validar", "zeev:preencher"])
    expect(ponte.pedidos[0].carga).toEqual({ rc })
  })
  it("sem chave da ponte: avisa que só abre pelo PC", async () => {
    await expect(criarZeevCompraPelaPonte({ ponte: ponteFalsa({ chave: false }), local }).validar(rc)).rejects.toThrow("A ponte com o PC não está configurada: a compra no Zeev só abre pela Central do PC do trabalho")
  })
  it("PC pegou a compra e não terminou a tempo: pode estar abrindo, conferir antes de repetir", async () => {
    await expect(criarZeevCompraPelaPonte({ ponte: ponteFalsa({ resposta: null }), local }).preencher(rc)).rejects.toThrow("O PC do trabalho ainda está abrindo o Zeev: confira o Chrome do PC antes de tentar de novo")
    await expect(criarZeevCompraPelaPonte({ ponte: ponteFalsa({ resposta: null }), local }).validar(rc)).rejects.toThrow("O PC do trabalho não respondeu a tempo. Nada foi aberto no Zeev.")
  })
  it("conferir roda aqui, com o cadastro desta Central", () => {
    const z = criarZeevCompraPelaPonte({ ponte: ponteFalsa(), local: { ...local, conferir: (r, ctx) => ({ conferiu: ctx }) } })
    expect(z.conferir(rc, { pep: "x" })).toEqual({ conferiu: { pep: "x" } })
  })
  it("erro no PC volta com a mensagem dele", async () => {
    await expect(criarZeevCompraPelaPonte({ ponte: ponteFalsa({ resposta: { situacao: "erro", erro: "A sessão do Zeev venceu" } }), local }).validar(rc)).rejects.toThrow("A sessão do Zeev venceu")
  })
  it("compra grande demais para a ponte é recusada antes", async () => {
    const grande = { ...rc, valores: { justificativa: "x".repeat(70 * 1024) } }
    const ponte = ponteFalsa()
    await expect(criarZeevCompraPelaPonte({ ponte, local }).preencher(grande)).rejects.toThrow("A compra ficou grande demais para a ponte")
    expect(ponte.pedidos).toHaveLength(0)
  })
})

describe("atenderAcaoZeevCompra", () => {
  const zeevCompra = { validar: async r => ({ validou: r }), preencher: async r => ({ preencheu: r }) }
  it("roda validar e preencher no PC", async () => {
    const atender = atenderAcaoZeevCompra({ zeevCompra })
    expect(await atender("zeev:validar", { rc })).toEqual({ validou: rc })
    expect(await atender("zeev:preencher", { rc })).toEqual({ preencheu: rc })
  })
  it("ação desconhecida", async () => {
    await expect(atenderAcaoZeevCompra({ zeevCompra })("zeev:outra", {})).rejects.toThrow("ação desconhecida: zeev:outra")
  })
})
