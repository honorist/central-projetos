import { EventEmitter } from "node:events"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { describe, expect, it } from "vitest"
import { SISTEMAS_COFRE } from "./cofre.mjs"
import { criarDemandas } from "./demandas.mjs"
import { CAMINHO_PADRAO, lerConfig } from "./config.mjs"

// os testes com o módulo real do MCP de demandas só rodam onde a configuração real (mcps.demandas) aponta para ele;
// os testes usam a configuração de exemplo, que não tem MCP nenhum
const DIR_MCP_DEMANDAS = (() => { try { return lerConfig(CAMINHO_PADRAO).mcps.demandas } catch { return "" } })()
const semMcpReal = !DIR_MCP_DEMANDAS || !fs.existsSync(path.join(DIR_MCP_DEMANDAS, "demandas.mjs"))

class ErroSessaoCloudflare extends Error {}
class ErroLogin extends Error {}

/** módulo do cliente falso: devolve o que cada teste preparar */
const modulo = ({ sessao = { cookies: [] }, cliente = {} } = {}) => async () => ({
  ErroSessaoCloudflare, ErroLogin,
  lerSessaoArquivo: () => sessao,
  criarCliente: () => ({ sessao: async () => ({ usuario: { id: 5 } }), dados: async () => ({ itens: [], tipos: ["Outro"], projetos: [], usuarios: {} }), ...cliente }),
})

describe("Sistema de demandas na Central", () => {
  it("cofre tem usuário e senha com as variáveis do MCP", () => {
    const s = SISTEMAS_COFRE.demandas
    expect(s.rotulo).toBe("Fornecedor A")
    expect(s.campos.map(c => [c.chave, c.env, !!c.secreto])).toEqual([["usuario", "DEMANDAS_USER", false], ["senha", "DEMANDAS_PASS", true]])
  })

  it("Entrar no sistema de demandas: segundo clique com a janela aberta não abre outra", () => {
    const abertos = []
    const spawnar = () => { const p = new EventEmitter(); abertos.push(p); return p }
    const s = criarDemandas({ spawnar, importar: modulo() })
    expect(s.entrar()).toEqual({ iniciado: true })
    expect(s.entrar()).toEqual({ jaAberto: true })
    abertos[0].emit("exit", 0)
    expect(s.entrar()).toEqual({ iniciado: true })
    expect(abertos).toHaveLength(2)
  })

  it("estado da sessão: sem arquivo, vencida, sem senha, recusada e ok", async () => {
    expect(await criarDemandas({ importar: modulo({ sessao: null }) }).sessao({})).toEqual({ cloudflare: "sem", sistema: "sem-senha" })
    const vencida = modulo({ cliente: { sessao: async () => { throw new ErroSessaoCloudflare("x") } } })
    expect((await criarDemandas({ importar: vencida }).sessao({})).cloudflare).toBe("vencida")
    const semSenha = modulo({ cliente: { sessao: async () => { throw new ErroLogin("Sem a senha do sistema") } } })
    expect(await criarDemandas({ importar: semSenha }).sessao({})).toEqual({ cloudflare: "ok", sistema: "sem-senha" })
    const recusada = modulo({ cliente: { sessao: async () => { throw new ErroLogin("A senha do cofre foi recusada") } } })
    expect(await criarDemandas({ importar: recusada }).sessao({ DEMANDAS_USER: "u", DEMANDAS_PASS: "p" })).toEqual({ cloudflare: "ok", sistema: "recusada" })
    expect(await criarDemandas({ importar: modulo() }).sessao({ DEMANDAS_USER: "u", DEMANDAS_PASS: "p" })).toEqual({ cloudflare: "ok", sistema: "ok" })
  })

  it("testar a senha sem sessão da Cloudflare pede para entrar primeiro", async () => {
    const r = await criarDemandas({ importar: modulo({ sessao: null }) }).testar({ DEMANDAS_USER: "u", DEMANDAS_PASS: "p" })
    expect(r).toEqual({ ok: null, mensagem: "Entre na Fornecedor A primeiro (código por e-mail)." })
  })

  it("vínculo demanda -> projeto: grava, lê e desfaz", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "central-demandas-"))
    const s = criarDemandas({ dados: dir, importar: modulo() })
    expect(await s.lerVinculos()).toEqual({})
    await s.gravarVinculo(2, "termopares")
    expect(await s.lerVinculos()).toEqual({ 2: "termopares" })
    await s.gravarVinculo(2, "")
    expect(await s.lerVinculos()).toEqual({})
  })

  it.skipIf(semMcpReal)("criar demanda duplicada (mesmo título meu, há pouco) não grava sem forcar", async () => {
    let gravou = 0
    const dados = { tipos: ["Outro"], projetos: [], usuarios: {}, itens: [{ id: 9, codigo: "D-0009", titulo: "Igual", solicitanteId: 5, criadoEm: new Date().toISOString(), historico: [] }] }
    const imp = async () => ({
      ...(await modulo({ cliente: { dados: async () => dados, criarDemanda: async () => { gravou++ } } })()),
      ...(await import(pathToFileURL(path.join(DIR_MCP_DEMANDAS, "demandas.mjs")).href)),
    })
    const s = criarDemandas({ importar: imp })
    const r = await s.criarDemanda({}, { titulo: "igual", tipo: "Outro" })
    expect(r.criada).toBe(false)
    expect(r.duplicada.codigo).toBe("D-0009")
    expect(gravou).toBe(0)
    expect((await s.criarDemanda({}, { titulo: "  ", tipo: "Outro" })).erro).toBe("Título obrigatório.")
  })

  it.skipIf(semMcpReal)("duas criações iguais ao mesmo tempo: só uma grava", async () => {
    let gravou = 0
    let liberar
    const espera = new Promise(r => { liberar = r })
    const dados = { tipos: ["Outro"], projetos: [], usuarios: {}, itens: [] }
    const imp = async () => ({
      ...(await modulo({ cliente: { dados: async () => dados, criarDemanda: async () => { gravou++; await espera } } })()),
      ...(await import(pathToFileURL(path.join(DIR_MCP_DEMANDAS, "demandas.mjs")).href)),
    })
    const s = criarDemandas({ importar: imp })
    const a = s.criarDemanda({}, { titulo: "Nova X", tipo: "Outro" })
    await new Promise(r => setTimeout(r, 20))
    const b = await s.criarDemanda({}, { titulo: "nova  x", tipo: "Outro" })
    expect(b.criada).toBe(false)
    expect(b.erro).toMatch(/já está sendo criada/)
    liberar()
    await a
    expect(gravou).toBe(1)
  })

  it("sessão recusada logo depois do login aparece como recusada", async () => {
    const recusou = modulo({ cliente: { sessao: async () => { throw new ErroLogin("O sistema recusou a sessão logo depois do login.") } } })
    expect((await criarDemandas({ importar: recusou }).sessao({ DEMANDAS_USER: "u", DEMANDAS_PASS: "p" })).sistema).toBe("recusada")
  })

  it("vínculo sem id da demanda é recusado", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "central-demandas-"))
    await expect(criarDemandas({ dados: dir, importar: modulo() }).gravarVinculo(undefined, "x")).rejects.toThrow(/demanda/)
  })

  it("testar a senha faz o login de verdade", async () => {
    let logou = 0
    const r = await criarDemandas({ importar: modulo({ cliente: { testarLogin: async () => { logou++ } } }) }).testar({ DEMANDAS_USER: "u", DEMANDAS_PASS: "p" })
    expect(r.ok).toBe(true)
    expect(logou).toBe(1)
  })
})

describe("Sistema de demandas: editar demanda", () => {
  const item = { id: 2, codigo: "D-0002", status: "demanda", titulo: "Projeto Termopares", tipo: "Levantamento de dados", sistema: "SDCD G2", descricao: "velha", projetoId: null, solicitanteId: 5, consultorId: 5, informacoes: [{ texto: "Recebidos os dados" }] }
  const dadosDe = it => ({ itens: [it], tipos: ["Levantamento de dados", "Configuração"], projetos: [], usuarios: {} })
  const sessaoEu = { usuario: { id: 5, perfil: "consultor" }, permissoes: ["editar_demanda"] }
  const comMcpReal = async extra => {
    const reais = await import(pathToFileURL(path.join(DIR_MCP_DEMANDAS, "demandas.mjs")).href)
    return { ErroSessaoCloudflare, ErroLogin, lerSessaoArquivo: () => ({ cookies: [] }), ...reais, ...extra }
  }

  it.skipIf(semMcpReal)("sem confirmado só devolve o antes x depois e não grava", async () => {
    const gravados = []
    const importar = () => comMcpReal({ criarCliente: () => ({ dados: async () => dadosDe(item), sessao: async () => sessaoEu, editarDemanda: async (...a) => gravados.push(a) }) })
    const r = await criarDemandas({ importar }).editarDemanda({}, "D-0002", { descricao: "nova", tipo: "Configuração" })
    expect(r).toMatchObject({ editada: false, previa: true })
    expect(r.mudancas.map(m => m.campo)).toEqual(["tipo", "descricao"])
    expect(gravados).toHaveLength(0)
  })

  it.skipIf(semMcpReal)("confirmado grava o corpo completo e confere relendo", async () => {
    let atual = item
    const gravados = []
    const importar = () => comMcpReal({ criarCliente: () => ({
      dados: async () => dadosDe(atual), sessao: async () => sessaoEu,
      editarDemanda: async (id, corpo) => { gravados.push([id, corpo]); atual = { ...atual, ...corpo } },
    }) })
    const r = await criarDemandas({ importar }).editarDemanda({}, "D-0002", { descricao: "nova", confirmado: true })
    expect(gravados).toEqual([[2, { titulo: "Projeto Termopares", tipo: "Levantamento de dados", projetoId: "", sistema: "SDCD G2", descricao: "nova" }]])
    expect(r).toMatchObject({ editada: true, conferido: true })
  })

  it.skipIf(semMcpReal)("demanda de outro consultor: recusa com o motivo, sem gravar", async () => {
    const outro = { ...item, solicitanteId: 9, consultorId: 9 }
    const importar = () => comMcpReal({ criarCliente: () => ({ dados: async () => dadosDe(outro), sessao: async () => sessaoEu, editarDemanda: async () => { throw new Error("não devia gravar") } }) })
    const r = await criarDemandas({ importar }).editarDemanda({}, "D-0002", { descricao: "x", confirmado: true })
    expect(r.editada).toBe(false)
    expect(r.erro).toMatch(/Só quem abriu/)
  })

  it.skipIf(semMcpReal)("detalhe traz motivo nulo quando posso editar e as informações do fornecedor", async () => {
    const importar = () => comMcpReal({ criarCliente: () => ({ dados: async () => dadosDe(item), sessao: async () => sessaoEu }) })
    const d = await criarDemandas({ importar }).detalhe({}, "2")
    expect(d.motivoNaoEditar).toBeNull()
    expect(d.informacoes).toHaveLength(1)
    expect(d.limites.descricao).toBe(8000)
  })

  it("melhorar manda o pedido ao Claude, tira travessão e não grava nada", async () => {
    const pedidos = []
    const s = criarDemandas({ importar: modulo(), perguntar: async p => { pedidos.push(p); return "OBJETIVO — teste" } })
    const r = await s.melhorar({ titulo: "Termopares", descricao: "rascunho", informacoes: [{ texto: "Recebidos os dados" }], projeto: "Termopares CR2" })
    expect(r.descricao).toBe("OBJETIVO - teste")
    expect(pedidos[0]).toMatch(/a informar pela Empresa Exemplo/)
    expect(pedidos[0]).toMatch(/Recebidos os dados/)
    expect(pedidos[0]).toMatch(/Projeto na Empresa Exemplo: Termopares CR2/)
    await expect(criarDemandas({ importar: modulo() }).melhorar({ titulo: "x" })).rejects.toThrow(/indisponível/)
  })
})

describe("pasta do cliente do MCP (14/12/2026)", () => {
  it("DEMANDAS_MCP_DIR vence; na nuvem, sem ela, a pasta local; no PC, a da configuração", async () => {
    const { pastaMcpDemandas } = await import("./demandas.mjs")
    expect(pastaMcpDemandas({ DEMANDAS_MCP_DIR: "/vol/mcps/demandas", CENTRAL_LOCAL: "/vol/local" }, "linux")).toBe("/vol/mcps/demandas")
    expect(pastaMcpDemandas({ CENTRAL_LOCAL: "/vol/local" }, "linux").replace(/\\/g, "/")).toBe("/vol/local/mcp-demandas")
    expect(pastaMcpDemandas({ CENTRAL_LOCAL: "/pc/local" }, "win32")).not.toMatch(/mcp-demandas$/)
  })
})
