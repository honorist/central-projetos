import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { blocoFinal, cortar40, criarPadroesCompra, criarZeevCompra, lerTextos, lerValorBR, montarRc, pepCompleto, precoZeev, textoModelo } from "./zeev-compra.mjs"

const PEP = "504-E.99.9.00001.703.03"
const projeto = { nome: "Projeto Teste", pep: PEP }
const CHAVES = ["gestor_tecnico", "conta_contabil", "grupo_mercadoria", "gestor_contrato", "orgao", "atividade", "processo_area", "codigo_servico", "contrato_sap", "projeto", "organizacao_compra"]
const padroes = {
  servicos: [{ nome: "Empresa A", final: "01", gestor_tecnico: "Fulano", conta_contabil: "Conta X", grupo_mercadoria: "GM1", gestor_contrato: "123", orgao: "Eng", atividade: "A1", processo_area: "P1", codigo_servico: "S1", contrato_sap: "x - Outro", projeto: "Proj Zeev" }],
  equipamento: { gestor_tecnico: "Fulano", conta_contabil: "Conta Y", organizacao_compra: "CR60", projeto: "Proj Zeev" },
}

describe("lerValorBR", () => {
  it("aceita os jeitos comuns de escrever valor", () => {
    expect(lerValorBR("1.500,50")).toBe(1500.5)
    expect(lerValorBR("1500.5")).toBe(1500.5)
    expect(lerValorBR("1.500")).toBe(1500)
    expect(lerValorBR("1500")).toBe(1500)
    expect(lerValorBR("R$ 2.000,00")).toBe(2000)
    expect(lerValorBR(1234.5)).toBe(1234.5)
  })
  it("recusa texto, zero e negativo", () => {
    expect(lerValorBR("abc")).toBeNull()
    expect(lerValorBR("0")).toBeNull()
    expect(lerValorBR("-3")).toBeNull()
    expect(lerValorBR("")).toBeNull()
  })
})

describe("formatos do Zeev", () => {
  it("precoZeev", () => {
    expect(precoZeev(500000)).toBe("500.000,00")
    expect(precoZeev(1234.5)).toBe("1.234,50")
    expect(precoZeev(0.5)).toBe("0,50")
  })
  it("cortar40 corta na palavra inteira e tira quebras", () => {
    const c = cortar40("Fabricação, solda e montagem interligação GN")
    expect(c.length).toBeLessThanOrEqual(40)
    expect("Fabricação, solda e montagem interligação GN".startsWith(c)).toBe(true)
    expect(c.endsWith(" ")).toBe(false)
    expect(cortar40("curta\ncom quebra")).toBe("curta com quebra")
    expect(cortar40("a".repeat(50))).toHaveLength(40)
  })
  it("blocoFinal no padrão combinado", () => {
    expect(blocoFinal({ projeto: "Projeto Teste", pep: PEP, consultor: "Ana" })).toBe(`Projeto : Projeto Teste\nPEP : ${PEP}\nConsultor : Ana`)
  })
  it("pepCompleto exige o último nível", () => {
    expect(pepCompleto("504-E.99.9.00001.703")).toBe(false)
    expect(pepCompleto("504-E.99.9.00001.703.03")).toBe(true)
    expect(pepCompleto("")).toBe(false)
  })
})

describe("montarRc", () => {
  const itens = [{ descricao: "Montagem de suporte", quantidade: 2, valor: 1500.5 }, { descricao: "Pintura", quantidade: 1, valor: 800 }]
  const textos = { justificativa: "Texto da IA.", descricoes: ["Montagem de suporte", "Pintura"] }
  it("serviço: ZRSV, CR11 e os fixos", () => {
    const rc = montarRc({ tipo: "servico", itens, projeto, padroes, textos, consultor: "Ana", hoje: "2026-12-03" })
    expect(rc.processo).toBe("rc-capex")
    expect(rc.valores).toMatchObject({ tipo_requisicao: "ZRSV", organizacao_compra: "CR11", centro: "4901", grupo_compradores: "G31", tipo_projeto: "Carteira de engenharia", gestor_tecnico: "Fulano", grupo_mercadoria: "GM1", orgao: "Eng" })
    expect(rc.valores.justificativa).toBe(`Texto da IA.\n\n${blocoFinal({ projeto: projeto.nome, pep: PEP, consultor: "Ana" })}`)
    expect(rc.linhas).toEqual([
      { codigo_servico: "S1", descricao: "Montagem de suporte", quantidade: "2", preco: "1.500,50", moeda: "BRL", contrato_sap: "x - Outro", projeto: "Proj Zeev", elemento_pep: PEP },
      { codigo_servico: "S1", descricao: "Pintura", quantidade: "1", preco: "800,00", moeda: "BRL", contrato_sap: "x - Outro", projeto: "Proj Zeev", elemento_pep: PEP },
    ])
  })
  it("equipamento: ZRDT, organização dos padrões, código do material e sem descrição", () => {
    const rc = montarRc({ tipo: "equipamento", itens: [{ descricao: "Válvula 8 pol", quantidade: 1, valor: 9000, codigoMaterial: "100200" }], projeto, padroes, textos: { justificativa: "J.", descricoes: ["Válvula 8 pol"] }, consultor: "Ana", hoje: "2026-12-03" })
    expect(rc.valores).toMatchObject({ tipo_requisicao: "ZRDT", organizacao_compra: "CR60" })
    expect(rc.valores.grupo_mercadoria).toBeUndefined()
    expect(rc.linhas).toEqual([{ codigo_material: "100200", quantidade: "1", preco: "9.000,00", moeda: "BRL", projeto: "Proj Zeev", elemento_pep: PEP }])
  })
  it("datas: remessa e início em hoje + 30, término em início + 90", () => {
    const rc = montarRc({ tipo: "servico", itens, projeto, padroes, textos, consultor: "Ana", hoje: "2026-12-03" })
    expect(rc.valores).toMatchObject({ data_remessa: "02/01/2027", inicio_servico: "02/01/2027", termino_servico: "02/04/2027" })
  })
  it("datas escolhidas na conferência valem", () => {
    const rc = montarRc({ tipo: "servico", itens, projeto, padroes, textos, consultor: "Ana", hoje: "2026-12-03", datas: { data_remessa: "10/01/2027", inicio_servico: "11/01/2027", termino_servico: "12/05/2027" } })
    expect(rc.valores).toMatchObject({ data_remessa: "10/01/2027", inicio_servico: "11/01/2027", termino_servico: "12/05/2027" })
  })
})

describe("textos", () => {
  const itens = [{ descricao: "Montagem de suporte metálico para a nova linha de vapor", quantidade: 1, valor: 10 }, { descricao: "Pintura", quantidade: 1, valor: 5 }]
  it("lerTextos limpa cercas, travessão e corta as descrições", () => {
    const resposta = "```json\n{\"justificativa\":\"Serviço necessário — para a obra.\",\"descricoes\":[\"Montagem de suporte metálico para a nova linha de vapor\"]}\n```"
    const t = lerTextos(resposta, itens)
    expect(t.justificativa).toBe("Serviço necessário, para a obra.")
    expect(t.descricoes[0].length).toBeLessThanOrEqual(40)
    expect(t.descricoes[1]).toBe("Pintura") // faltou na resposta: a digitada, cortada
  })
  it("lerTextos com JSON inválido lança", () => {
    expect(() => lerTextos("não é json", itens)).toThrow()
    expect(() => lerTextos("{\"descricoes\":[]}", itens)).toThrow()
  })
  it("textoModelo", () => {
    expect(textoModelo("servico", itens, projeto).justificativa).toBe("Contratação de Montagem de suporte metálico para a nova linha de vapor, Pintura para o projeto Projeto Teste.")
    expect(textoModelo("equipamento", [itens[1]], projeto).justificativa).toBe("Aquisição de Pintura para o projeto Projeto Teste.")
    expect(textoModelo("servico", itens, projeto).descricoes[0].length).toBeLessThanOrEqual(40)
  })
})

describe("criarPadroesCompra", () => {
  const dados = () => fs.mkdtempSync(path.join(os.tmpdir(), "central-zeev-"))
  it("sem arquivo devolve vazio; gravar e ler devolvem o mesmo", async () => {
    const p = criarPadroesCompra({ dados: dados(), chaves: CHAVES })
    expect(await p.ler()).toEqual({ servicos: [], equipamento: {} })
    await p.gravar(padroes)
    expect(await p.ler()).toEqual(padroes)
  })
  it("chave fora da lista é recusada", async () => {
    const p = criarPadroesCompra({ dados: dados(), chaves: CHAVES })
    await expect(p.gravar({ servicos: [{ nome: "A", final: "01", x: "1" }], equipamento: {} })).rejects.toThrow("Campo desconhecido: x")
  })
})

describe("criarZeevCompra", () => {
  const itens = [{ descricao: "Montagem de suporte", quantidade: 1, valor: 1000 }]
  const relogio = { t: 0 }
  const mcpFalso = (impl = async () => ({ etapa: "resumo", ok: true, erros: [], avisos: [], resumo: [] })) => {
    const chamadas = []
    return { chamadas, importar: async () => ({ prepararOuPreencher: async x => { chamadas.push(x); return impl(x) } }) }
  }
  const novo = ({ perguntar = async () => '{"justificativa":"Texto bom.","descricoes":["Montagem"]}', mcp = mcpFalso() } = {}) =>
    criarZeevCompra({ perguntar, importarMcp: mcp.importar, padroes: { ler: async () => padroes }, consultor: "Ana", agora: () => relogio.t, hoje: () => "2026-12-03" })

  it("gerar com a IA: texto da IA e o bloco final", async () => {
    const r = await novo().gerar({ projeto, tipo: "servico", itens })
    expect(r.motorTexto).toBe("ia")
    expect(r.rc.valores.justificativa).toBe(`Texto bom.\n\n${blocoFinal({ projeto: projeto.nome, pep: PEP, consultor: "Ana" })}`)
    expect(r.textos.descricoes).toEqual(["Montagem"])
  })
  it("gerar com a IA falhando: texto modelo e o motivo", async () => {
    const r = await novo({ perguntar: async () => { throw new Error("Groq recusou: limite") } }).gerar({ projeto, tipo: "servico", itens })
    expect(r.motorTexto).toBe("modelo")
    expect(r.avisoTexto).toContain("limite")
    expect(r.rc.valores.justificativa.startsWith("Contratação de Montagem de suporte para o projeto Projeto Teste.")).toBe(true)
  })
  it("gerar com PEP incompleto: ErroValidacao", async () => {
    await expect(novo().gerar({ projeto: { ...projeto, pep: "504-E.99.9.00001.703" }, tipo: "servico", itens })).rejects.toThrow("Informe o PEP completo da compra")
  })
  it("gerar com item inválido cita a linha", async () => {
    const z = novo()
    await expect(z.gerar({ projeto, tipo: "servico", itens: [itens[0], { descricao: "x", quantidade: 1, valor: null }] })).rejects.toThrow("Item 2: valor inválido")
    await expect(z.gerar({ projeto, tipo: "servico", itens: [{ descricao: "x", quantidade: 0, valor: 5 }] })).rejects.toThrow("Item 1: quantidade inválida")
    await expect(z.gerar({ projeto, tipo: "servico", itens: [{ descricao: " ", quantidade: 1, valor: 5 }] })).rejects.toThrow("Item 1: falta a descrição")
    await expect(z.gerar({ projeto, tipo: "equipamento", itens: [{ descricao: "Válvula", quantidade: 1, valor: 5 }] })).rejects.toThrow("Item 1: falta o código do material SAP")
    await expect(z.gerar({ projeto, tipo: "outro", itens })).rejects.toThrow("Tipo de compra inválido")
    await expect(z.gerar({ projeto, tipo: "servico", itens: [] })).rejects.toThrow("Informe pelo menos um item")
  })
  it("validar chama o MCP sem confirmar", async () => {
    const mcp = mcpFalso()
    const z = novo({ mcp })
    const { rc } = await z.gerar({ projeto, tipo: "servico", itens })
    const v = await z.validar(rc)
    expect(v.ok).toBe(true)
    expect(mcp.chamadas[0]).toMatchObject({ processo: "rc-capex", confirmado: false })
  })
  it("validar com a sessão do Zeev vencida: mensagem de como resolver", async () => {
    const mcp = mcpFalso(async () => { throw new Error("Sessão do Zeev expirou e o novo login não funcionou.") })
    await expect(novo({ mcp }).validar({ processo: "rc-capex", valores: {}, linhas: [] })).rejects.toThrow('A sessão do Zeev venceu: no PC do trabalho rode "node login-manual.mjs" na pasta do MCP do Zeev')
  })
  it("preencher duas vezes seguidas a mesma RC: a segunda é recusada por 2 min", async () => {
    const mcp = mcpFalso(async () => ({ etapa: "preenchido", ok: true, preenchidos: [], vazios: [], aviso_final: "ok" }))
    const z = novo({ mcp })
    const rc = { processo: "rc-capex", valores: { a: "1" }, linhas: [] }
    relogio.t = 0
    await z.preencher(rc)
    await expect(z.preencher(rc)).rejects.toThrow("Esta compra acabou de ser aberta no Zeev")
    relogio.t = 120001
    await z.preencher(rc)
    expect(mcp.chamadas.filter(x => x.confirmado === true)).toHaveLength(2)
  })
  it("preencher recusa processo diferente de rc-capex", async () => {
    await expect(novo().preencher({ processo: "visitantes", valores: {}, linhas: [] })).rejects.toThrow("Só RC-CAPEX")
  })
})

describe("correções da revisão (03/12/2026)", () => {
  const RAIZ = { id: "p_teste", nome: "Projeto Teste", pep: "504-E.99.9.00001" }
  const itens = [{ descricao: "Montagem de suporte", quantidade: 1, valor: 1000 }]
  const mcp = () => { const chamadas = []; return { chamadas, importar: async () => ({ prepararOuPreencher: async x => { chamadas.push(x); return x.confirmado ? { etapa: "preenchido", ok: true, preenchidos: [], vazios: [] } : { ok: true } } }) } }
  const novo = (m = mcp(), relogio = { t: 0 }) => criarZeevCompra({ perguntar: async () => '{"justificativa":"Texto.","descricoes":["Montagem"]}', importarMcp: m.importar, padroes: { ler: async () => padroes }, consultor: "Ana", agora: () => relogio.t, hoje: () => "2026-12-03" })

  it("projeto cadastrado com o PEP raiz: a compra usa o PEP folha escolhido", async () => {
    const r = await novo().gerar({ projeto: RAIZ, pep: "504-E.99.9.00001.703.03", tipo: "servico", itens })
    expect(r.rc.linhas[0].elemento_pep).toBe("504-E.99.9.00001.703.03")
    expect(r.rc.valores.justificativa.endsWith("PEP : 504-E.99.9.00001.703.03\nConsultor : Ana")).toBe(true)
  })
  it("PEP da compra incompleto ou de outro projeto é recusado", async () => {
    await expect(novo().gerar({ projeto: RAIZ, tipo: "servico", itens })).rejects.toThrow("Informe o PEP completo da compra")
    await expect(novo().gerar({ projeto: RAIZ, pep: "504-E.11.1.00002.703.03", tipo: "servico", itens })).rejects.toThrow("O PEP 504-E.11.1.00002.703.03 não é deste projeto")
  })
  it("datas: só as três datas, no formato dd/mm/aaaa", async () => {
    await expect(novo().gerar({ projeto: RAIZ, pep: "504-E.99.9.00001.703.03", tipo: "servico", itens, datas: { tipo_requisicao: "ZRDT" } })).rejects.toThrow("Data desconhecida: tipo_requisicao")
    await expect(novo().gerar({ projeto: RAIZ, pep: "504-E.99.9.00001.703.03", tipo: "servico", itens, datas: { data_remessa: "2027-01-10" } })).rejects.toThrow("Data inválida")
  })
  it("conferir: aceita a RC gerada e recusa RC mexida (PEP, bloco final, campos fixos)", async () => {
    const z = novo()
    const ctx = { projeto: RAIZ, pep: "504-E.99.9.00001.703.03" }
    const { rc } = await z.gerar({ ...ctx, tipo: "servico", itens })
    expect(() => z.conferir(rc, ctx)).not.toThrow()
    expect(() => z.conferir({ ...rc, linhas: [{ ...rc.linhas[0], elemento_pep: "504-E.11.1.00002.703.03" }] }, ctx)).toThrow("PEP da linha")
    expect(() => z.conferir({ ...rc, valores: { ...rc.valores, justificativa: "Outro texto." } }, ctx)).toThrow("bloco final")
    expect(() => z.conferir({ ...rc, valores: { ...rc.valores, centro: "1000" } }, ctx)).toThrow("centro")
  })
  it("quantidade vai no formato do Zeev (vírgula)", async () => {
    const r = await novo().gerar({ projeto: RAIZ, pep: "504-E.99.9.00001.703.03", tipo: "servico", itens: [{ descricao: "Cabo", quantidade: 1.5, valor: 10 }] })
    expect(r.rc.linhas[0].quantidade).toBe("1,5")
  })
  it("preencher em andamento ou concluído há menos de 2 min recusa outra janela", async () => {
    let soltar
    const m = { importar: async () => ({ prepararOuPreencher: () => new Promise(r => { soltar = () => r({ etapa: "preenchido", ok: true, preenchidos: [], vazios: [] }) }) }) }
    const relogio = { t: 0 }
    const z = novo(m, relogio)
    const rc = { processo: "rc-capex", valores: { a: "1" }, linhas: [] }
    const primeira = z.preencher(rc)
    await new Promise(r => setTimeout(r, 0))
    relogio.t = 10 * 60000 // o Chrome demorou: ainda em andamento
    await expect(z.preencher(rc)).rejects.toThrow("Esta compra acabou de ser aberta")
    soltar(); await primeira
    relogio.t += 60000
    await expect(z.preencher(rc)).rejects.toThrow("Esta compra acabou de ser aberta")
  })
})

describe("MCP do Zeev em ZEEV_MCP_DIR", () => {
  it("os padrões leem as chaves do rc-capex.json da pasta do ambiente", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-zeev-"))
    fs.mkdirSync(path.join(dir, "processos"))
    fs.writeFileSync(path.join(dir, "processos", "rc-capex.json"), JSON.stringify({ campos: [{ chave: "so_daqui" }] }))
    const antes = process.env.ZEEV_MCP_DIR
    process.env.ZEEV_MCP_DIR = dir
    try {
      const p = criarPadroesCompra({ dados: fs.mkdtempSync(path.join(os.tmpdir(), "dados-")) })
      expect(await p.gravar({ equipamento: { so_daqui: "1" } })).toEqual({ servicos: [], equipamento: { so_daqui: "1" } })
    } finally { if (antes === undefined) delete process.env.ZEEV_MCP_DIR; else process.env.ZEEV_MCP_DIR = antes }
  })
})

describe("pedidoTextos", () => {
  it("proíbe inventar motivo (falha, substituição, indisponibilidade, risco) que não veio do usuário", async () => {
    const { pedidoTextos } = await import("./zeev-compra.mjs")
    const t = pedidoTextos({ tipo: "equipamento", itens: [{ descricao: "Cabo" }], projeto: { nome: "Projeto Teste" } })
    expect(t).toContain("Não invente motivo")
    expect(t).toContain("Se não houver observação, diga apenas o que é e para que serve no projeto")
  })
})

describe("serviço por empresa (contrato) — 03/12/2026", () => {
  const dois = { ...padroes, servicos: [padroes.servicos[0], { nome: "Empresa B", final: "04", organizacao_compra: "CR60", conta_contabil: "Conta M", codigo_servico: "S2", contrato_sap: "y" }] }
  const itens = [{ descricao: "Montagem", quantidade: 1, valor: 100 }]
  const textos = { justificativa: "J.", descricoes: ["Montagem"] }
  it("a empresa escolhida define organização, conta, código do serviço e contrato", () => {
    const rc = montarRc({ tipo: "servico", contrato: "Empresa B", itens, projeto, padroes: dois, textos, consultor: "Ana", hoje: "2026-12-03" })
    expect(rc.valores).toMatchObject({ organizacao_compra: "CR60", conta_contabil: "Conta M" })
    expect(rc.linhas[0]).toMatchObject({ codigo_servico: "S2", contrato_sap: "y" })
  })
  it("com várias empresas e nenhuma escolhida: pede a empresa", () => {
    expect(() => montarRc({ tipo: "servico", itens, projeto, padroes: dois, textos, consultor: "Ana", hoje: "2026-12-03" })).toThrow("Escolha a empresa do serviço")
  })
  it("sem organização na empresa: CR11", () => {
    const rc = montarRc({ tipo: "servico", contrato: "Empresa A", itens, projeto, padroes: dois, textos, consultor: "Ana", hoje: "2026-12-03" })
    expect(rc.valores.organizacao_compra).toBe("CR11")
  })
  it("padrões: o arquivo antigo (um serviço só) vira uma empresa; gravar confere nome e final", async () => {
    const dados = fs.mkdtempSync(path.join(os.tmpdir(), "padroes-"))
    fs.mkdirSync(path.join(dados, "zeev"))
    fs.writeFileSync(path.join(dados, "zeev", "padroes-compra.json"), JSON.stringify({ servico: { conta_contabil: "C" }, equipamento: {} }))
    const p = criarPadroesCompra({ dados, chaves: CHAVES })
    expect(await p.ler()).toEqual({ servicos: [{ nome: "Serviço", final: "04", conta_contabil: "C" }], equipamento: {} })
    await expect(p.gravar({ servicos: [{ nome: " ", final: "01" }], equipamento: {} })).rejects.toThrow("Dê um nome à empresa 1")
    await expect(p.gravar({ servicos: [{ nome: "A", final: "09" }], equipamento: {} })).rejects.toThrow("Final do PEP inválido em A")
    await expect(p.gravar({ servicos: [{ nome: "A", final: "01" }, { nome: "a", final: "04" }], equipamento: {} })).rejects.toThrow("Empresa repetida: a")
    expect(await p.gravar({ servicos: [{ nome: "A", final: "01", conta_contabil: "C" }], equipamento: { projeto: "P" } })).toEqual({ servicos: [{ nome: "A", final: "01", conta_contabil: "C" }], equipamento: { projeto: "P" } })
  })
  it("conferir aceita organização de compra da empresa (não é mais fixa CR11)", async () => {
    const RAIZ = { id: "p_teste", nome: "Projeto Teste", pep: "504-E.99.9.00001" }
    const z = criarZeevCompra({ perguntar: async () => '{"justificativa":"T.","descricoes":["M"]}', importarMcp: async () => ({}), padroes: { ler: async () => dois }, consultor: "Ana", hoje: () => "2026-12-03" })
    const ctx = { projeto: RAIZ, pep: "504-E.99.9.00001.771.04" }
    const { rc } = await z.gerar({ ...ctx, tipo: "servico", contrato: "Empresa B", itens })
    expect(() => z.conferir(rc, ctx)).not.toThrow()
  })
})

describe("padrões iniciais pela variável ZEEV_PADROES_COMPRA (nuvem)", () => {
  it("sem arquivo, usa a variável; depois de gravar, vale o arquivo", async () => {
    const dados = fs.mkdtempSync(path.join(os.tmpdir(), "padroes-env-"))
    const inicial = JSON.stringify({ servicos: [{ nome: "A", final: "01", conta_contabil: "C" }], equipamento: { projeto: "P" } })
    const p = criarPadroesCompra({ dados, chaves: CHAVES, inicial })
    expect(await p.ler()).toEqual({ servicos: [{ nome: "A", final: "01", conta_contabil: "C" }], equipamento: { projeto: "P" } })
    await p.gravar({ servicos: [], equipamento: { projeto: "Q" } })
    expect(await p.ler()).toEqual({ servicos: [], equipamento: { projeto: "Q" } })
  })
  it("variável com JSON quebrado: vazio, sem derrubar", async () => {
    const p = criarPadroesCompra({ dados: fs.mkdtempSync(path.join(os.tmpdir(), "padroes-env-")), chaves: CHAVES, inicial: "{x" })
    expect(await p.ler()).toEqual({ servicos: [], equipamento: {} })
  })
})
