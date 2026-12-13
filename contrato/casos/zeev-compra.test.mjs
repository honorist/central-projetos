// Casos do grupo zeev-compra: padrões da compra, geração da RC, validação e preenchimento no Zeev.
//
// O servidor de teste sobe com a ponte da nuvem ligada (CENTRAL_PONTE_NUVEM=1) e sem a chave dela: validar e preencher
// vão pela ponte e a resposta é o erro "A ponte com o PC não está configurada". Assim o MCP do Zeev e o Chrome nunca
// são tocados (o preencher.mjs do MCP nunca é importado). A IA não tem chave e o Claude não existe: o texto da RC cai no
// texto modelo, com o aviso de que a IA não respondeu (a mensagem do runtime não entra na referência).
// A pasta do MCP do Zeev é isolada: o teste planta nela só o processos/rc-capex.json inventado, que lista as chaves
// que a tela de padrões aceita.
import fs from "node:fs"
import path from "node:path"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { subir } from "../lancador.mjs"
import { caso, entrarComo, ler, pularGrupo } from "../ajuda.mjs"

vi.setConfig({ testTimeout: 120000 })
const G = "zeev-compra"
const PULAR = pularGrupo(G)
let central
let tmp
let leitor

/** Transforma um valor em Response JSON para o caso() conferir (quando só parte da resposta importa). */
const como = (status, corpo) => new Response(JSON.stringify(corpo), { status, headers: { "content-type": "application/json" } })

/** Texto de erro do runtime nunca entra na referência: só se há `erro` em texto. */
async function erroEmTexto(r) {
  const lida = await ler(r)
  return como(lida.status, { erroEmTexto: typeof lida.corpo?.erro === "string" && lida.corpo.erro.length > 0, chaves: lida.corpo && typeof lida.corpo === "object" ? Object.keys(lida.corpo).sort() : null })
}

/** Resposta de gerar: o aviso do texto modelo traz a mensagem do runtime (Claude ausente); fica só o início fixo. */
async function geracao(r) {
  const lida = await ler(r)
  const { avisoTexto, ...resto } = lida.corpo ?? {}
  return { lida, resposta: como(lida.status, avisoTexto === undefined ? resto : { ...resto, avisoTexto: String(avisoTexto).startsWith("Texto modelo: a IA não respondeu (") ? "<aviso: a IA não respondeu>" : avisoTexto }) }
}

function plantar(arquivoRelativo, dados) {
  const alvo = path.join(central.dados, ...arquivoRelativo.split("/"))
  fs.mkdirSync(path.dirname(alvo), { recursive: true })
  fs.writeFileSync(alvo, JSON.stringify(dados, null, 2) + "\n", "utf8")
}

async function esperarAte(pedir, serve) {
  for (let i = 0; i < 100; i++) {
    if (serve(await ler(await pedir()))) return
    await new Promise(ok => setTimeout(ok, 100))
  }
  throw new Error("o servidor não enxergou o arquivo plantado")
}

// datas fixas: sem elas a RC usa hoje + 30 dias e a referência mudaria a cada dia
const DATAS = { data_remessa: "01/03/2026", inicio_servico: "02/03/2026", termino_servico: "30/05/2026" }
const PEP = "999-X.00.0.00001.000.04"
const ITEM_EQUIPAMENTO = { descricao: "Valvula de teste", quantidade: "2", valor: "1.500,50", codigoMaterial: "MAT-001" }
const ITEM_SERVICO = { descricao: "Montagem de uma estrutura de teste com descricao bem comprida para cortar", quantidade: "1", valor: "10.000,00" }

beforeAll(async () => {
  if (PULAR) return
  central = await subir()
  tmp = path.dirname(central.dados)
  const r = await central.master("POST", "/api/acesso/usuarios", { email: "leitor@teste.com", nome: "Leitor", senha: "senha-do-leitor-1", papel: "leitor" })
  expect(r.status).toBe(201)
  const e = await entrarComo(central, "leitor@teste.com", "senha-do-leitor-1")
  expect((await e.pedir("POST", "/api/acesso/minha-senha", { atual: "senha-do-leitor-1", nova: "senha-do-leitor-2" })).status).toBe(200)
  leitor = (await entrarComo(central, "leitor@teste.com", "senha-do-leitor-2")).pedir
  // projeto com PEP raiz (a compra vai num PEP folha debaixo dele)
  // registro de coleção nasce pela API (PUT com forcar cria com o id fixo), nunca plantado no disco
  const criado = await central.master("PUT", "/api/projetos/p_zeev1", { dados: { nome: "Projeto Zeev Exemplo", area: "Geral", fase: "FEL 1", status: "Em andamento", pep: "999-X.00.0.00001" }, forcar: true })
  expect(criado.status).toBe(200)
}, 60000)
afterAll(async () => { await central?.descer() })

// ------------------------------------------------------------------------------------------------ padrões

describe.skipIf(PULAR)("padroes da compra", () => {
  it("GET /api/zeev/compra/padroes", async () => {
    const rota = { rota: "GET /api/zeev/compra/padroes" }
    const url = "/api/zeev/compra/padroes"
    await caso(G, rota, "sem padroes gravados", await central.master("GET", url))
    // arquivo do formato antigo (um servico so): vira uma empresa chamada Servico
    plantar("zeev/padroes-compra.json", { servico: { gestor_tecnico: "Gestor de Teste" }, equipamento: { conta_contabil: "12345" } })
    await esperarAte(() => central.master("GET", url), l => l.corpo?.servicos?.length === 1)
    await caso(G, rota, "arquivo do formato antigo", await central.master("GET", url))
    await caso(G, rota, "editor sem a permissao recebe 403", await central.comum("GET", url))
    await caso(G, rota, "leitor sem a permissao recebe 403", await leitor("GET", url))
    await caso(G, rota, "anonimo", await central.anonimo("GET", url))
  })

  it("PUT /api/zeev/compra/padroes", async () => {
    const rota = { rota: "PUT /api/zeev/compra/padroes" }
    const url = "/api/zeev/compra/padroes"
    // a pasta do MCP do Zeev nao existe: a lista de chaves aceitas nao pode ser lida
    await caso(G, rota, "sem o formulario do MCP neste PC", await erroEmTexto(await central.master("PUT", url, { servicos: [], equipamento: {} })))
    plantar("../inexistente/mcps/zeev/processos/rc-capex.json", {
      campos: [{ chave: "gestor_tecnico" }, { chave: "conta_contabil" }, { chave: "organizacao_compra" }, { chave: "grupo_mercadoria" }],
      tabelas: [{ campos: [{ chave: "codigo_servico" }, { chave: "contrato_sap" }, { chave: "projeto" }] }],
    })
    await caso(G, rota, "campo desconhecido", await central.master("PUT", url, { servicos: [], equipamento: { campo_que_nao_existe: "x" } }))
    await caso(G, rota, "empresa sem nome", await central.master("PUT", url, { servicos: [{ final: "04" }], equipamento: {} }))
    await caso(G, rota, "final do PEP invalido", await central.master("PUT", url, { servicos: [{ nome: "Empresa Teste", final: "09" }], equipamento: {} }))
    await caso(G, rota, "empresa repetida", await central.master("PUT", url, { servicos: [{ nome: "Empresa Teste", final: "04" }, { nome: "EMPRESA teste", final: "01" }], equipamento: {} }))
    await caso(G, rota, "campo desconhecido dentro da empresa", await central.master("PUT", url, { servicos: [{ nome: "Empresa Teste", final: "04", campo_x: "1" }], equipamento: {} }))
    await caso(G, rota, "grava os padroes (campos vazios saem)", await central.master("PUT", url, {
      servicos: [{ nome: " Empresa Teste ", final: "04", gestor_tecnico: " Gestor de Teste ", conta_contabil: "", codigo_servico: "SRV-1", contrato_sap: "4000000001", projeto: "PRJ", organizacao_compra: "CR11" }],
      equipamento: { gestor_tecnico: "Gestor de Teste", conta_contabil: "12345", organizacao_compra: "CR11" },
    }))
    await caso(G, rota, "o GET confirma", await central.master("GET", url))
    await caso(G, rota, "corpo que nao e objeto grava vazio", await central.master("PUT", url, "[]"))
    await caso(G, rota, "o GET depois do vazio", await central.master("GET", url))
    await caso(G, rota, "editor sem a permissao recebe 403", await central.comum("PUT", url, { servicos: [], equipamento: {} }))
    await caso(G, rota, "leitor recebe 403", await leitor("PUT", url, { servicos: [], equipamento: {} }))
    await caso(G, rota, "anonimo", await central.anonimo("PUT", url, { servicos: [], equipamento: {} }))
    // deixa os padroes prontos para a geracao
    expect((await central.master("PUT", url, {
      servicos: [{ nome: "Empresa Teste", final: "04", gestor_tecnico: "Gestor de Teste", codigo_servico: "SRV-1", contrato_sap: "4000000001", projeto: "PRJ" }],
      equipamento: { gestor_tecnico: "Gestor de Teste", conta_contabil: "12345", organizacao_compra: "CR11" },
    })).status).toBe(200)
  })
})

// ------------------------------------------------------------------------------------------------ gerar

describe.skipIf(PULAR)("gerar a RC", () => {
  const corpo = extra => ({ projetoId: "p_zeev1", pep: PEP, tipo: "equipamento", itens: [ITEM_EQUIPAMENTO], datas: DATAS, ...extra })

  it("POST /api/zeev/compra/gerar", async () => {
    const rota = { rota: "POST /api/zeev/compra/gerar" }
    const url = "/api/zeev/compra/gerar"
    await caso(G, rota, "projeto que nao existe", await central.master("POST", url, corpo({ projetoId: "p_naoexiste" })))
    await caso(G, rota, "sem projeto", await central.master("POST", url, {}))
    await caso(G, rota, "PEP incompleto", await central.master("POST", url, corpo({ pep: "999-X.00" })))
    await caso(G, rota, "PEP de outro projeto", await central.master("POST", url, corpo({ pep: "888-Y.00.0.00001.000.04" })))
    await caso(G, rota, "tipo invalido", await central.master("POST", url, corpo({ tipo: "obra" })))
    await caso(G, rota, "sem itens", await central.master("POST", url, corpo({ itens: [] })))
    await caso(G, rota, "item sem descricao", await central.master("POST", url, corpo({ itens: [{ ...ITEM_EQUIPAMENTO, descricao: " " }] })))
    await caso(G, rota, "quantidade invalida", await central.master("POST", url, corpo({ itens: [{ ...ITEM_EQUIPAMENTO, quantidade: "muitas" }] })))
    await caso(G, rota, "valor invalido", await central.master("POST", url, corpo({ itens: [{ ...ITEM_EQUIPAMENTO, valor: "caro" }] })))
    await caso(G, rota, "equipamento sem codigo do material", await central.master("POST", url, corpo({ itens: [{ ...ITEM_EQUIPAMENTO, codigoMaterial: "" }] })))
    await caso(G, rota, "data desconhecida", await central.master("POST", url, corpo({ datas: { data_qualquer: "01/03/2026" } })))
    await caso(G, rota, "data fora do formato", await central.master("POST", url, corpo({ datas: { data_remessa: "2026-03-01" } })))
    await caso(G, rota, "servico sem escolher a empresa (ha uma so, vale)", (await geracao(await central.master("POST", url, corpo({ tipo: "servico", itens: [ITEM_SERVICO], pep: "999-X.00.0.00001.000.04" })))).resposta)
    await caso(G, rota, "servico com empresa que nao existe", await central.master("POST", url, corpo({ tipo: "servico", contrato: "Outra", itens: [ITEM_SERVICO] })))
    await caso(G, rota, "equipamento: RC montada com o texto modelo", (await geracao(await central.master("POST", url, corpo()))).resposta)
    await caso(G, rota, "servico pela empresa escolhida", (await geracao(await central.master("POST", url, corpo({ tipo: "servico", contrato: "empresa teste", itens: [ITEM_SERVICO, { descricao: "Segundo servico", quantidade: "1,5", valor: "500" }], observacao: "Observacao de teste" })))).resposta)
    await caso(G, rota, "editor sem a permissao recebe 403", await central.comum("POST", url, corpo()))
    await caso(G, rota, "leitor recebe 403", await leitor("POST", url, corpo()))
    await caso(G, rota, "anonimo", await central.anonimo("POST", url, corpo()))
  })
})

// ------------------------------------------------------------------------------------------------ validar e preencher

describe.skipIf(PULAR)("validar e preencher", () => {
  /** A RC que a Central monta para o projeto (as rotas de validar e preencher só aceitam esta). */
  async function rcMontada(extra = {}) {
    const g = await geracao(await central.master("POST", "/api/zeev/compra/gerar", { projetoId: "p_zeev1", pep: PEP, tipo: "equipamento", itens: [ITEM_EQUIPAMENTO], datas: DATAS, ...extra }))
    expect(g.lida.status).toBe(200)
    return g.lida.corpo.rc
  }
  const pedido = (rc, extra = {}) => ({ rc, projetoId: "p_zeev1", pep: PEP, ...extra })

  /** Os mesmos casos para as duas rotas (a cobertura procura o texto da rota literal, por isso cada `it` declara a sua). */
  async function casosDe(rota, acao) {
    const url = `/api/zeev/compra/${acao}`
    const rc = await rcMontada()
    await caso(G, rota, "projeto que nao existe", await central.master("POST", url, pedido(rc, { projetoId: "p_naoexiste" })))
    await caso(G, rota, "sem RC", await central.master("POST", url, { projetoId: "p_zeev1", pep: PEP }))
    await caso(G, rota, "RC de outro processo", await central.master("POST", url, pedido({ ...rc, processo: "outro" })))
    await caso(G, rota, "PEP que nao e do projeto", await central.master("POST", url, pedido(rc, { pep: "888-Y.00.0.00001.000.04" })))
    await caso(G, rota, "tipo de requisicao desconhecido", await central.master("POST", url, pedido({ ...rc, valores: { ...rc.valores, tipo_requisicao: "XXXX" } })))
    await caso(G, rota, "campo fixo alterado", await central.master("POST", url, pedido({ ...rc, valores: { ...rc.valores, centro: "9999" } })))
    await caso(G, rota, "justificativa sem o bloco final", await central.master("POST", url, pedido({ ...rc, valores: { ...rc.valores, justificativa: "Texto sem o bloco." } })))
    await caso(G, rota, "linha com outro PEP", await central.master("POST", url, pedido({ ...rc, linhas: [{ ...rc.linhas[0], elemento_pep: "999-X.00.0.00001.000.01" }] })))
    await caso(G, rota, "RC sem linhas", await central.master("POST", url, pedido({ ...rc, linhas: [] })))
    // a RC confere e vai ao Zeev pela ponte: sem a chave da ponte (e sem o PC do trabalho) nada abre
    await caso(G, rota, "RC conferida, ponte sem chave", await central.master("POST", url, pedido(rc)))
    await caso(G, rota, "editor sem a permissao recebe 403", await central.comum("POST", url, pedido(rc)))
    await caso(G, rota, "leitor recebe 403", await leitor("POST", url, pedido(rc)))
    await caso(G, rota, "anonimo", await central.anonimo("POST", url, pedido(rc)))
  }

  it("POST /api/zeev/compra/validar", async () => {
    await casosDe({ rota: "POST /api/zeev/compra/validar" }, "validar")
  })

  it("POST /api/zeev/compra/preencher", async () => {
    await casosDe({ rota: "POST /api/zeev/compra/preencher" }, "preencher")
  })
})
