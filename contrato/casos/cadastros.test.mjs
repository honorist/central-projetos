// Casos do grupo cadastros: divisões, paradas, contratos acompanhados, cronogramas da carteira, importação de pessoas,
// quadros (Excalidraw), anexos das orientações, pedido de visita no Zeev, materiais e as ações de notas que dependem de fora.
//
// Fontes de fora (Claude, Outlook, Zeev) nunca são chamadas: as rotas só são exercitadas até o ponto em que o servidor
// responde sem sair da máquina (validação, registro inexistente, ponte sem chave). Os motivos estão em cada caso.
import ExcelJS from "exceljs"
import fs from "node:fs"
import path from "node:path"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { subir } from "../lancador.mjs"
import { caso, casoComTipo, comMensagemGenerica, entrarComo, ler, pularGrupo } from "../ajuda.mjs"

vi.setConfig({ testTimeout: 60000 })
const G = "cadastros"
const PULAR = pularGrupo(G)
let central
let leitor

const dormir = ms => new Promise(ok => setTimeout(ok, ms))
/** Transforma um valor em Response JSON para o caso() conferir (quando só parte da resposta importa). */
const como = (status, corpo) => new Response(JSON.stringify(corpo), { status, headers: { "content-type": "application/json" } })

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

/** Regrava o projeto inteiro com os campos novos (forcar: o servidor não pede a versão). */
async function ajustarProjeto(id, campos) {
  const atual = await (await central.master("GET", `/api/projetos/${id}`)).json()
  const { id: _i, criadoEm: _c, atualizadoEm: _a, ...resto } = atual
  const r = await central.master("PUT", `/api/projetos/${id}`, { dados: { ...resto, ...campos }, forcar: true })
  expect(r.status).toBe(200)
}

/** Resumo de uma resposta de arquivo: status, tipo, cabeçalhos que importam e o texto (os arquivos de teste são texto curto). */
async function arquivo(r) {
  const lida = await ler(r)
  const h = n => r.headers.get(n)
  return new Response(JSON.stringify({ tipo: lida.tipo, disposicao: h("content-disposition"), cache: h("cache-control"), nosniff: h("x-content-type-options"), corpo: lida.corpo }), { status: r.status, headers: { "content-type": "application/json" } })
}

/** CPF válido montado na hora (a varredura do repositório barra CPF com dígito verificador certo escrito no arquivo). */
function cpfDeTeste(base) {
  const dv = digitos => {
    const soma = digitos.reduce((t, d, i) => t + d * (digitos.length + 1 - i), 0)
    const r = (soma * 10) % 11
    return r === 10 ? 0 : r
  }
  const d = base.split("").map(Number)
  d.push(dv(d))
  d.push(dv(d))
  return d.join("")
}

/** Modelo de planilha do técnico de materiais: título na linha 7 a partir da coluna C, exemplo na linha 8. */
async function modeloXlsx() {
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet("Aba1")
  ws.getCell("C7").value = "TAG PAI"
  ws.getCell("D7").value = "Descricao"
  ws.getCell("E7").value = "Solicitante"
  ws.getCell("C8").value = "EXEMPLO"
  ws.getCell("D8").value = "exemplo"
  return Buffer.from(await wb.xlsx.writeBuffer()).toString("base64")
}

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

// ------------------------------------------------------------------------------------------------ divisões

describe.skipIf(PULAR)("divisoes", () => {
  it("GET /api/divisoes", async () => {
    const rota = { rota: "GET /api/divisoes" }
    await caso(G, rota, "lista da semente", await central.master("GET", "/api/divisoes"))
    await caso(G, rota, "comum", await central.comum("GET", "/api/divisoes"))
    await caso(G, rota, "anonimo", await central.anonimo("GET", "/api/divisoes"))
  })

  it("PUT /api/divisoes", async () => {
    const rota = { rota: "PUT /api/divisoes" }
    // o hífen entre a sigla da empresa e o nome vira o traço longo; repetidas (sem acento e caixa) e vazias saem
    await caso(G, rota, "normaliza a lista", await central.master("PUT", "/api/divisoes", { lista: ["Engenharia", "  Implantação ", "EMPX - Suprimentos", "empx-área", "ENGENHARIA", "", "   ", "x".repeat(61)] }))
    await caso(G, { rota: "GET /api/divisoes" }, "lista depois de gravar", await central.master("GET", "/api/divisoes"))
    await caso(G, rota, "comum grava", await central.comum("PUT", "/api/divisoes", { lista: ["Engenharia", "Implantação"] }))
    await caso(G, rota, "lista vazia", await central.master("PUT", "/api/divisoes", { lista: [] }))
    await caso(G, rota, "so itens vazios", await central.master("PUT", "/api/divisoes", { lista: ["", "  "] }))
    await caso(G, rota, "lista nao e lista", await central.master("PUT", "/api/divisoes", { lista: "Engenharia" }))
    await caso(G, rota, "sem lista", await central.master("PUT", "/api/divisoes", {}))
    await caso(G, rota, "corpo que nao e JSON", await comMensagemGenerica(await central.master("PUT", "/api/divisoes", "{ruim")))
    await caso(G, { rota: "GET /api/divisoes" }, "lista depois das recusas", await central.master("GET", "/api/divisoes"))
    await caso(G, rota, "leitor recebe 403", await leitor("PUT", "/api/divisoes", { lista: ["A"] }))
    await caso(G, rota, "anonimo", await central.anonimo("PUT", "/api/divisoes", { lista: ["A"] }))
  })
})

// ------------------------------------------------------------------------------------------------ paradas

describe.skipIf(PULAR)("paradas", () => {
  it("GET /api/paradas", async () => {
    const rota = { rota: "GET /api/paradas" }
    await caso(G, rota, "paradas da semente", await central.master("GET", "/api/paradas"))
    await caso(G, rota, "anonimo", await central.anonimo("GET", "/api/paradas"))
  })

  it("PUT /api/paradas", async () => {
    const rota = { rota: "PUT /api/paradas" }
    const lida = await (await central.master("GET", "/api/paradas")).json()
    const g1 = { inicio: "2026-03-01", duracaoDias: 10, janelaInicio: "2026-03-02", janelaFim: "2026-03-05", projetoIds: ["p_exemplo1", "p_exemplo1", " p_exemplo2 ", ""], obs: "  parada de exemplo  ", lixo: 1 }
    await caso(G, rota, "sem a versao lida", await central.master("PUT", "/api/paradas", { paradas: { G1: g1, G2: {} } }))
    const ok = await caso(G, rota, "com a versao lida", await central.master("PUT", "/api/paradas", { paradas: { G1: g1, G2: { inicio: "2026-06-01", duracaoDias: 400 }, G3: { inicio: "2026-01-01" } }, versao: lida.atualizadoEm }))
    expect(ok.status).toBe(200)
    await caso(G, { rota: "GET /api/paradas" }, "depois de gravar", await central.master("GET", "/api/paradas"))
    await caso(G, rota, "versao velha", await central.master("PUT", "/api/paradas", { paradas: { G1: g1, G2: {} }, versao: lida.atualizadoEm }))
    const nova = await (await central.master("GET", "/api/paradas")).json()
    const v = { versao: nova.atualizadoEm }
    await caso(G, rota, "janela fora da parada", await central.master("PUT", "/api/paradas", { paradas: { G1: { ...g1, janelaFim: "2026-04-01" }, G2: {} }, ...v }))
    await caso(G, rota, "janela termina antes de comecar", await central.master("PUT", "/api/paradas", { paradas: { G1: { ...g1, janelaInicio: "2026-03-05", janelaFim: "2026-03-02" }, G2: {} }, ...v }))
    await caso(G, rota, "janela sem inicio e duracao", await central.master("PUT", "/api/paradas", { paradas: { G1: { janelaInicio: "2026-03-02" }, G2: {} }, ...v }))
    await caso(G, rota, "paradas nao e objeto", await central.master("PUT", "/api/paradas", { paradas: "G1", ...v }))
    await caso(G, rota, "sem paradas", await central.master("PUT", "/api/paradas", { ...v }))
    await caso(G, rota, "dia 31 de fevereiro passa (o Date do V8 aceita)", await central.master("PUT", "/api/paradas", { paradas: { G1: { inicio: "2026-02-31", duracaoDias: 3 }, G2: {} }, ...v }))
    await caso(G, { rota: "GET /api/paradas" }, "depois das recusas", await central.master("GET", "/api/paradas"))
    await caso(G, rota, "corpo que nao e JSON", await comMensagemGenerica(await central.master("PUT", "/api/paradas", "{ruim")))
    await caso(G, rota, "leitor recebe 403", await leitor("PUT", "/api/paradas", { paradas: { G1: {}, G2: {} }, ...v }))
    await caso(G, rota, "anonimo", await central.anonimo("PUT", "/api/paradas", { paradas: { G1: {}, G2: {} }, ...v }))
  })
})

// ------------------------------------------------------------------------------------------------ contratos acompanhados

describe.skipIf(PULAR)("contratos-acompanhados", () => {
  it("GET /api/contratos-acompanhados", async () => {
    const rota = { rota: "GET /api/contratos-acompanhados" }
    await caso(G, rota, "lista da semente", await central.master("GET", "/api/contratos-acompanhados"))
    await caso(G, rota, "anonimo", await central.anonimo("GET", "/api/contratos-acompanhados"))
  })

  it("PUT /api/contratos-acompanhados", async () => {
    const rota = { rota: "PUT /api/contratos-acompanhados" }
    const url = "/api/contratos-acompanhados"
    // só dígitos no número e no código; valor só se for positivo; sem repetidos nem linhas vazias
    await caso(G, rota, "normaliza a lista", await central.master("PUT", url, [
      { contrato: "4000-000.003", valor: "2500.5", fornecedorCodigo: "A200002", fornecedor: "  Fornecedor C  " },
      { contrato: "4000000003", valor: 9 },
      { contrato: "4000000004", valor: -1, fornecedorCodigo: "", fornecedor: "" },
      { contrato: "" },
      { contrato: "sem digitos" },
      null,
    ]))
    await caso(G, { rota: "GET /api/contratos-acompanhados" }, "depois de gravar", await central.master("GET", url))
    await caso(G, rota, "corpo e objeto e nao lista", await central.master("PUT", url, { contrato: "4000000009" }))
    await caso(G, rota, "corpo que nao e JSON", await comMensagemGenerica(await central.master("PUT", url, "{ruim")))
    await caso(G, rota, "lista vazia mostra nada", await central.master("PUT", url, []))
    await caso(G, { rota: "GET /api/contratos-acompanhados" }, "depois de esvaziar", await central.master("GET", url))
    await caso(G, rota, "leitor recebe 403", await leitor("PUT", url, []))
    await caso(G, rota, "anonimo", await central.anonimo("PUT", url, []))
  })
})

// ------------------------------------------------------------------------------------------------ cronogramas da carteira

describe.skipIf(PULAR)("cronogramas", () => {
  it("GET /api/cronogramas/arquivos", async () => {
    const rota = { rota: "GET /api/cronogramas/arquivos" }
    // a pasta de rede não existe nos testes: vale a última coleta do PC
    await caso(G, rota, "lista da ultima coleta", await central.master("GET", "/api/cronogramas/arquivos"))
    await caso(G, rota, "anonimo", await central.anonimo("GET", "/api/cronogramas/arquivos"))
  })

  it("GET /api/cronogramas/resumos", async () => {
    const rota = { rota: "GET /api/cronogramas/resumos" }
    await caso(G, rota, "nenhum projeto com cronograma ligado", await central.master("GET", "/api/cronogramas/resumos"))
    await ajustarProjeto("p_exemplo1", { cronograma: "Cronograma Exemplo A.mpp" })
    await ajustarProjeto("p_exemplo2", { cronograma: "Cronograma Exemplo B.mpp" })
    await ajustarProjeto("p_exemplo3", { status: "Concluído", cronograma: "Cronograma Exemplo A.mpp" })
    plantar("integracoes/cronogramas/ultimo.json", {
      data: "2026-01-11",
      coletadoEm: "2026-01-11T12:00:00.000Z",
      pc: "PC-EXEMPLO",
      pasta: "Cronogramas Exemplo",
      arquivos: ["Cronograma Exemplo A.mpp", "Cronograma Exemplo B.mpp"],
      resumos: { "Cronograma Exemplo A.mpp": { previsto: 0.5, realizado: 0.4, desvio: -0.1, dataStatus: "2026-01-11", curvaPrevista: [0, 0.5], curvaRealizada: [0, 0.4], extra: "fica de fora" } },
      erros: { "Cronograma Exemplo B.mpp": "O cronograma não abriu (arquivo de exemplo)" },
    })
    await esperarAte(() => central.master("GET", "/api/cronogramas/resumos"), r => r.corpo?.p_exemplo1?.previsto === 0.5)
    // o projeto concluído fica de fora; o do cronograma com erro volta com o erro
    await caso(G, rota, "resumo e erro da ultima coleta", await central.master("GET", "/api/cronogramas/resumos"))
    await caso(G, rota, "anonimo", await central.anonimo("GET", "/api/cronogramas/resumos"))
  })
})

// ------------------------------------------------------------------------------------------------ importação de pessoas

describe.skipIf(PULAR)("pessoas-importar", () => {
  /** As fontes trazem o caminho do arquivo e a mensagem de erro de leitura: ficam só o nome do arquivo e um marcador. */
  async function semCaminhos(r) {
    const lida = await ler(r)
    const corpo = lida.corpo?.fontes
      ? { ...lida.corpo, fontes: lida.corpo.fontes.map(f => ({ ...f, fonte: path.basename(String(f.fonte).replace(/\\/g, "/")), ...(f.erro ? { erro: "<erro de leitura>" } : {}) })) }
      : lida.corpo
    return new Response(JSON.stringify(corpo), { status: lida.status, headers: { "content-type": "application/json" } })
  }

  it("GET /api/pessoas/importar", async () => {
    const rota = { rota: "GET /api/pessoas/importar" }
    await caso(G, rota, "sem nenhuma fonte", await semCaminhos(await central.master("GET", "/api/pessoas/importar")))
    plantar("equipe-status.json", [
      { nome: "Pessoa Teste 1", cargo: "Analista Exemplo", nomesGreenDocs: ["Pessoa T. Um"] },
      { nome: "Pessoa Teste 9", cargo: "Técnico Exemplo", nomesGreenDocs: [] },
      { cargo: "sem nome" },
    ])
    plantar("pre-cadastro-orgchart.json", [
      { nome: "Pessoa Pre Um", cargo: "Coordenador Exemplo", empresa: "Empresa Exemplo", divisao: "Engenharia" },
      { cargo: "sem nome" },
    ])
    await caso(G, rota, "com equipe da Status Engenharia e pre-cadastro", await semCaminhos(await central.master("GET", "/api/pessoas/importar")))
    await caso(G, rota, "comum", await semCaminhos(await central.comum("GET", "/api/pessoas/importar")))
    await caso(G, rota, "anonimo", await central.anonimo("GET", "/api/pessoas/importar"))
  })
})

// ------------------------------------------------------------------------------------------------ quadros

describe.skipIf(PULAR)("quadro", () => {
  it("GET /api/quadro/:id", async () => {
    const rota = { rota: "GET /api/quadro/:id" }
    await caso(G, rota, "quadro da semente", await central.master("GET", "/api/quadro/p_exemplo1"))
    await caso(G, rota, "comum", await central.comum("GET", "/api/quadro/p_exemplo2"))
    await caso(G, rota, "projeto ainda sem quadro", await central.master("GET", "/api/quadro/p_exemplo3"))
    await caso(G, rota, "id que nao tem a forma de projeto", await central.master("GET", "/api/quadro/x_1"))
    await caso(G, rota, "metodo que nao existe", await central.master("DELETE", "/api/quadro/p_exemplo1"))
    await caso(G, rota, "anonimo", await central.anonimo("GET", "/api/quadro/p_exemplo1"))
  })

  it("GET /api/quadro/:id/imagens", async () => {
    const rota = { rota: "GET /api/quadro/:id/imagens" }
    await caso(G, rota, "projeto com imagem colada", await central.master("GET", "/api/quadro/p_exemplo1/imagens"))
    await caso(G, rota, "projeto sem imagens", await central.master("GET", "/api/quadro/p_exemplo3/imagens"))
    await caso(G, rota, "id que nao tem a forma de projeto", await central.master("GET", "/api/quadro/x_1/imagens"))
    await caso(G, rota, "anonimo", await central.anonimo("GET", "/api/quadro/p_exemplo1/imagens"))
  })

  it("GET /api/quadro/:id/versoes", async () => {
    const rota = { rota: "GET /api/quadro/:id/versoes" }
    await caso(G, rota, "ainda sem copias", await central.master("GET", "/api/quadro/p_exemplo1/versoes"))
    await caso(G, rota, "id que nao tem a forma de projeto", await central.master("GET", "/api/quadro/x_1/versoes"))
    await caso(G, rota, "anonimo", await central.anonimo("GET", "/api/quadro/p_exemplo1/versoes"))
  })

  it("PUT /api/quadro/:id", async () => {
    const rota = { rota: "PUT /api/quadro/:id" }
    const url = "/api/quadro/p_exemplo1"
    const lido = await (await central.master("GET", url)).json()
    const elementos = [{ id: "e1", type: "rectangle" }, { id: "e2", type: "ellipse" }]
    await caso(G, rota, "sem a versao lida", await central.master("PUT", url, { elementos }))
    const ok = await caso(G, rota, "com a versao lida", await central.master("PUT", url, { elementos, fundo: { grade: true }, versao: lido.atualizadoEm }))
    expect(ok.status).toBe(200)
    await caso(G, { rota: "GET /api/quadro/:id" }, "quadro editado", await central.master("GET", url))
    await caso(G, rota, "versao velha", await central.master("PUT", url, { elementos: [], versao: lido.atualizadoEm }))
    await caso(G, rota, "forcar passa por cima", await central.master("PUT", url, { elementos: [{ id: "e3", type: "line" }], forcar: true }))
    await caso(G, rota, "primeiro desenho de um projeto", await central.master("PUT", "/api/quadro/p_exemplo3", { elementos }))
    await caso(G, { rota: "GET /api/quadro/:id" }, "quadro criado", await central.master("GET", "/api/quadro/p_exemplo3"))
    // o servidor não confere se o projeto existe: só a forma do id
    await caso(G, rota, "projeto que nao existe mas tem id valido", await central.master("PUT", "/api/quadro/p_naoexiste", { elementos }))
    await caso(G, rota, "elementos nao e lista", await central.master("PUT", url, { elementos: "x", forcar: true }))
    await caso(G, rota, "sem elementos", await central.master("PUT", url, { forcar: true }))
    await caso(G, rota, "id que nao tem a forma de projeto", await central.master("PUT", "/api/quadro/x_1", { elementos, forcar: true }))
    await caso(G, rota, "corpo que nao e JSON", await comMensagemGenerica(await central.master("PUT", url, "{ruim")))
    await caso(G, rota, "leitor recebe 403", await leitor("PUT", url, { elementos, forcar: true }))
    await caso(G, rota, "anonimo", await central.anonimo("PUT", url, { elementos, forcar: true }))
    // a primeira gravação por cima do desenho da semente guardou a cópia dele. A próxima cópia só sai depois do marco das
    // 11h ou 16h (hora do PC): se a rodada cruzar um marco, aparece mais uma. Para não depender do relógio, fica só que há
    // ao menos uma cópia e qual é a mais antiga (a do desenho da semente).
    const copias = await ler(await central.master("GET", url + "/versoes"))
    await caso(G, { rota: "GET /api/quadro/:id/versoes" }, "copia do desenho da semente", como(copias.status, {
      aoMenosUma: Array.isArray(copias.corpo) && copias.corpo.length >= 1,
      maisAntiga: Array.isArray(copias.corpo) ? copias.corpo.at(-1) : copias.corpo,
    }))
  })

  it("POST /api/quadro/:id/imagem", async () => {
    const rota = { rota: "POST /api/quadro/:id/imagem" }
    const url = "/api/quadro/p_exemplo1/imagem"
    const img = { id: "img_novo1", mimeType: "image/png", dataURL: "data:image/png;base64,iVBORw0KGgo=", created: 1768000000001 }
    await caso(G, rota, "imagem nova", await central.master("POST", url, img))
    await caso(G, rota, "mesma imagem de novo nao regrava", await central.master("POST", url, { ...img, dataURL: "data:image/png;base64,AAAA" }))
    await caso(G, { rota: "GET /api/quadro/:id/imagens" }, "depois de colar", await central.master("GET", "/api/quadro/p_exemplo1/imagens"))
    await caso(G, rota, "so imagens podem ser coladas", await central.master("POST", url, { ...img, id: "img_novo2", dataURL: "data:text/html;base64,AAAA" }))
    await caso(G, rota, "sem dataURL", await central.master("POST", url, { id: "img_novo3" }))
    await caso(G, rota, "id de imagem invalido", await central.master("POST", url, { ...img, id: "../fora" }))
    await caso(G, rota, "id de projeto invalido", await central.master("POST", "/api/quadro/x_1/imagem", img))
    await caso(G, rota, "corpo que nao e JSON", await comMensagemGenerica(await central.master("POST", url, "{ruim")))
    await caso(G, rota, "leitor recebe 403", await leitor("POST", url, { ...img, id: "img_novo4" }))
    await caso(G, rota, "anonimo", await central.anonimo("POST", url, { ...img, id: "img_novo5" }))
  })
})

// ------------------------------------------------------------------------------------------------ anexos das orientações

describe.skipIf(PULAR)("anexos das orientacoes", () => {
  const pdf = Buffer.from("%PDF-1.4 anexo inventado").toString("base64")
  const base = "/api/orientacoes/ori_cracha"

  it("GET /api/orientacoes/:pagina/anexos", async () => {
    const rota = { rota: "GET /api/orientacoes/:pagina/anexos" }
    await caso(G, rota, "pagina sem anexos", await central.master("GET", `${base}/anexos`))
    await caso(G, rota, "anonimo", await central.anonimo("GET", `${base}/anexos`))
  })

  it("POST /api/orientacoes/:pagina/anexo", async () => {
    const rota = { rota: "POST /api/orientacoes/:pagina/anexo" }
    await caso(G, rota, "pdf", await central.master("POST", `${base}/anexo`, { nome: "Guia de Teste.pdf", base64: pdf }))
    await caso(G, rota, "mesmo nome de novo ganha (2)", await central.master("POST", `${base}/anexo`, { nome: "Guia de Teste.pdf", base64: pdf }))
    await caso(G, rota, "pagina de visita", await central.master("POST", "/api/orientacoes/ori_visita/anexo", { nome: "foto.png", base64: Buffer.from("png inventado").toString("base64") }))
    await caso(G, rota, "nome com pasta fica so o nome", await central.master("POST", `${base}/anexo`, { nome: "pasta/Outro Guia.pdf", base64: pdf }))
    await caso(G, { rota: "GET /api/orientacoes/:pagina/anexos" }, "depois de enviar", await central.master("GET", `${base}/anexos`))
    await caso(G, rota, "programa nao e aceito", await central.master("POST", `${base}/anexo`, { nome: "programa.exe", base64: pdf }))
    await caso(G, rota, "tipo fora da lista", await central.master("POST", `${base}/anexo`, { nome: "pagina.html", base64: pdf }))
    await caso(G, rota, "sem nome", await central.master("POST", `${base}/anexo`, { base64: pdf }))
    await caso(G, rota, "arquivo vazio", await central.master("POST", `${base}/anexo`, { nome: "vazio.pdf", base64: "" }))
    await caso(G, rota, "pagina que nao tem anexos", await central.master("POST", "/api/orientacoes/ori_zeev/anexo", { nome: "x.pdf", base64: pdf }))
    await caso(G, rota, "leitor recebe 403", await leitor("POST", `${base}/anexo`, { nome: "x.pdf", base64: pdf }))
    await caso(G, rota, "anonimo", await central.anonimo("POST", `${base}/anexo`, { nome: "x.pdf", base64: pdf }))
  })

  it("GET /api/orientacoes/:pagina/anexo/:nome", async () => {
    const rota = { rota: "GET /api/orientacoes/:pagina/anexo/:nome" }
    await caso(G, rota, "pdf abre no navegador", await arquivo(await central.master("GET", `${base}/anexo/${encodeURIComponent("Guia de Teste.pdf")}`)))
    await caso(G, rota, "copia com (2)", await arquivo(await central.master("GET", `${base}/anexo/${encodeURIComponent("Guia de Teste (2).pdf")}`)))
    await caso(G, rota, "anexo inexistente", await central.master("GET", `${base}/anexo/nada.pdf`))
    await caso(G, rota, "tipo fora da lista", await central.master("GET", `${base}/anexo/nada.html`))
    await caso(G, rota, "nome com pasta", await central.master("GET", `${base}/anexo/${encodeURIComponent("../ori_visita/foto.png")}`))
    await caso(G, rota, "anonimo", await central.anonimo("GET", `${base}/anexo/${encodeURIComponent("Guia de Teste.pdf")}`))
  })

  it("DELETE /api/orientacoes/:pagina/anexo/:nome", async () => {
    const rota = { rota: "DELETE /api/orientacoes/:pagina/anexo/:nome" }
    await caso(G, rota, "remove o anexo", await central.master("DELETE", `${base}/anexo/${encodeURIComponent("Guia de Teste (2).pdf")}`))
    await caso(G, { rota: "GET /api/orientacoes/:pagina/anexo/:nome" }, "anexo removido some", await central.master("GET", `${base}/anexo/${encodeURIComponent("Guia de Teste (2).pdf")}`))
    await caso(G, rota, "remover de novo", await central.master("DELETE", `${base}/anexo/${encodeURIComponent("Guia de Teste (2).pdf")}`))
    await caso(G, rota, "nome com pasta", await central.master("DELETE", `${base}/anexo/${encodeURIComponent("../ori_visita/foto.png")}`))
    await caso(G, { rota: "GET /api/orientacoes/:pagina/anexos" }, "depois de remover", await central.master("GET", `${base}/anexos`))
    await caso(G, rota, "leitor recebe 403", await leitor("DELETE", `${base}/anexo/${encodeURIComponent("Guia de Teste.pdf")}`))
    await caso(G, rota, "anonimo", await central.anonimo("DELETE", `${base}/anexo/${encodeURIComponent("Guia de Teste.pdf")}`))
  })
})

// ------------------------------------------------------------------------------------------------ pedido de visita no Zeev

describe.skipIf(PULAR)("visitas no Zeev", () => {
  let visita

  it("POST /api/visitas/:id/zeev", async () => {
    const rota = { rota: "POST /api/visitas/:id/zeev" }
    // um pedido de visita nasce do formulário público (a página precisa estar com o formulário aberto)
    expect((await central.master("PUT", "/api/orientacoes/ori_visita", { dados: { titulo: "Visita de exemplo", formularioVisita: true }, forcar: true })).status).toBe(200)
    const pedido = await central.anonimo("POST", "/api/publico/visita", {
      empresa: "Empresa Exemplo Ltda", dataInicio: "2099-01-10", dataFim: "2099-01-10", horarioEntrada: "08:00", horarioSaida: "17:00", motivo: "Reunião inventada.",
      visitantes: [{ nome: "Pessoa Visitante Um", nascimento: "1990-01-01", documento: cpfDeTeste("123456789"), email: "visitante1@exemplo.com" }],
    })
    expect(pedido.status).toBe(201)
    visita = (await (await central.master("GET", "/api/visitas")).json()).registros[0].id
    const url = `/api/visitas/${visita}/zeev`

    await caso(G, rota, "pedido inexistente", await central.master("POST", "/api/visitas/vis_naoexiste/zeev", {}))
    await caso(G, rota, "id mal formado", await central.master("POST", "/api/visitas/ID%20RUIM/zeev", {}))
    // sem os padrões do Zeev (nome, matrícula, aprovador, EPI) o pedido nem monta o formulário
    await caso(G, rota, "faltam os padroes do Zeev", await central.master("POST", url, {}))
    expect((await central.master("PUT", "/api/orientacoes/ori_zeev", { dados: { nomeSolicitante: "Pessoa Teste 1", matricula: "12345", aprovador1: "Pessoa Teste 2", tipoEpi: "Visitante" }, forcar: true })).status).toBe(200)
    // a ponte da nuvem não tem chave nos testes: o pedido ao PC falha na hora, sem abrir o Zeev nem sair da máquina
    await caso(G, rota, "validar com a ponte sem chave", await central.master("POST", url, { validar: true }))
    await caso(G, rota, "preencher com a ponte sem chave", await central.master("POST", url, {}))
    await caso(G, { rota: "GET /api/:colecao/:id" }, "pedido continua novo", await central.master("GET", `/api/visitas/${visita}`))
    await caso(G, rota, "o token do proprio PC nao prepara", await central.interno("POST", url, { validar: true }))
    await caso(G, rota, "corpo que nao e JSON", await comMensagemGenerica(await central.master("POST", url, "{ruim")))
    await caso(G, rota, "leitor recebe 403", await leitor("POST", url, {}))
    await caso(G, rota, "anonimo", await central.anonimo("POST", url, {}))
  })
})

// ------------------------------------------------------------------------------------------------ materiais

describe.skipIf(PULAR)("materiais", () => {
  /** A resposta da planilha: o nome leva a data de hoje e o conteúdo é um .xlsx; ficam o nome com marcador e o começo do zip. */
  async function resumoPlanilha(r) {
    const lida = await ler(r)
    const c = lida.corpo
    const corpo = c && typeof c.base64 === "string"
      ? { nome: c.nome.replace(/\d{4}-\d{2}-\d{2}\.xlsx$/, "<hoje>.xlsx"), zip: Buffer.from(c.base64, "base64").subarray(0, 2).toString("latin1"), grande: c.base64.length > 1000 }
      : c
    return new Response(JSON.stringify(corpo), { status: lida.status, headers: { "content-type": "application/json" } })
  }

  it("GET /api/materiais", async () => {
    const rota = { rota: "GET /api/materiais" }
    // o campo outlook diz se a máquina é Windows: fica de fora da referência (ela vale em qualquer sistema)
    const lida = await ler(await central.master("GET", "/api/materiais"))
    expect(typeof lida.corpo.outlook).toBe("boolean")
    const { outlook: _o, ...resto } = lida.corpo
    await caso(G, rota, "sem modelos nem configuracao", new Response(JSON.stringify(resto), { status: lida.status, headers: { "content-type": "application/json" } }))
    await caso(G, rota, "anonimo", await central.anonimo("GET", "/api/materiais"))
  })

  it("PUT /api/materiais/modelos/:tipo", async () => {
    const rota = { rota: "PUT /api/materiais/modelos/:tipo" }
    const base64 = await modeloXlsx()
    await caso(G, rota, "tipo desconhecido", await central.master("PUT", "/api/materiais/modelos/outro", { base64 }))
    await caso(G, rota, "sem arquivo", await central.master("PUT", "/api/materiais/modelos/tag", {}))
    await caso(G, rota, "nao e planilha", await central.master("PUT", "/api/materiais/modelos/tag", { base64: Buffer.from("texto solto").toString("base64") }))
    await caso(G, rota, "sem o cabecalho do modelo", await central.master("PUT", "/api/materiais/modelos/tag", { base64: await (async () => { const wb = new ExcelJS.Workbook(); wb.addWorksheet("Vazia").getCell("A1").value = "x"; return Buffer.from(await wb.xlsx.writeBuffer()).toString("base64") })() }))
    await caso(G, rota, "modelo de TAG", await central.master("PUT", "/api/materiais/modelos/tag", { base64 }))
    await caso(G, rota, "sem o tipo no caminho", await central.master("PUT", "/api/materiais/modelos", { base64 }))
    await caso(G, rota, "corpo que nao e JSON", await comMensagemGenerica(await central.master("PUT", "/api/materiais/modelos/tag", "{ruim")))
    await caso(G, rota, "leitor recebe 403", await leitor("PUT", "/api/materiais/modelos/tag", { base64 }))
    await caso(G, rota, "anonimo", await central.anonimo("PUT", "/api/materiais/modelos/tag", { base64 }))
  })

  it("POST /api/materiais/rascunho", async () => {
    const rota = { rota: "POST /api/materiais/rascunho" }
    const itens = [
      { id: "m_tag1", tipo: "tag", aba: "Aba1", tagPai: "TAG-001", campos: { Descricao: "Item de teste" } },
      { id: "m_cod1", tipo: "codigo", aba: "Aba1", tagPai: "TAG-002", campos: {} },
    ]
    await ajustarProjeto("p_exemplo1", { materiais: { itens } })
    // o rascunho cria um e-mail no Outlook do PC: aqui só os pedidos que o servidor recusa antes de chegar lá.
    // A semente já grava um destinatario na configuracao; zera, senao o pedido valido chegaria ao Outlook.
    expect((await central.master("PUT", "/api/materiais/config", {})).status).toBe(200)
    await caso(G, rota, "projeto inexistente", await central.master("POST", "/api/materiais/rascunho", { projetoId: "p_naoexiste", tipo: "tag", ids: ["m_tag1"] }))
    await caso(G, rota, "sem itens escolhidos", await central.master("POST", "/api/materiais/rascunho", { projetoId: "p_exemplo1", tipo: "tag", ids: [] }))
    await caso(G, rota, "sem o modelo do tipo", await central.master("POST", "/api/materiais/rascunho", { projetoId: "p_exemplo1", tipo: "codigo", ids: ["m_cod1"] }))
    await caso(G, rota, "leitor recebe 403", await leitor("POST", "/api/materiais/rascunho", { projetoId: "p_exemplo1", tipo: "tag", ids: ["m_tag1"] }))
    await caso(G, rota, "anonimo", await central.anonimo("POST", "/api/materiais/rascunho", { projetoId: "p_exemplo1", tipo: "tag", ids: ["m_tag1"] }))
  })

  // Só no Windows: sem o e-mail do técnico gravado, o servidor para antes do Outlook. Fora do Windows a recusa é
  // outra (409, o rascunho só existe no PC) e não há referência gravada para ela: o caso pula de propósito.
  it.skipIf(process.platform !== "win32")("POST /api/materiais/rascunho sem destinatario (so no Windows)", async () => {
    const rota = { rota: "POST /api/materiais/rascunho" }
    await caso(G, rota, "sem destinatario gravado", await central.master("POST", "/api/materiais/rascunho", { projetoId: "p_exemplo1", tipo: "tag", ids: ["m_tag1"] }))
  })

  it("POST /api/materiais/planilha", async () => {
    const rota = { rota: "POST /api/materiais/planilha" }
    const url = "/api/materiais/planilha"
    await ajustarProjeto("p_exemplo1", {
      materiais: {
        itens: [
          { id: "m_tag1", tipo: "tag", aba: "Aba1", tagPai: "TAG-001", campos: { Descricao: "Item de teste" } },
          { id: "m_tag2", tipo: "tag", aba: "Aba1", tagPai: "TAG-001", campos: { Descricao: "Outro item" } },
          { id: "m_semtag", tipo: "tag", aba: "Aba1", tagPai: " ", campos: {} },
          { id: "m_outra", tipo: "tag", aba: "Outra", tagPai: "TAG-003", campos: {} },
          { id: "m_cod1", tipo: "codigo", aba: "Aba1", tagPai: "TAG-002", campos: {} },
        ],
      },
    })
    await caso(G, rota, "planilha de TAG", await resumoPlanilha(await central.master("POST", url, { projetoId: "p_exemplo1", tipo: "tag", ids: ["m_tag1", "m_tag2"] })))
    await caso(G, rota, "comum", await resumoPlanilha(await central.comum("POST", url, { projetoId: "p_exemplo1", tipo: "tag", ids: ["m_tag1"] })))
    await caso(G, rota, "projeto inexistente", await central.master("POST", url, { projetoId: "p_naoexiste", tipo: "tag", ids: ["m_tag1"] }))
    await caso(G, rota, "sem projeto", await central.master("POST", url, { tipo: "tag", ids: ["m_tag1"] }))
    await caso(G, rota, "tipo desconhecido", await central.master("POST", url, { projetoId: "p_exemplo1", tipo: "outro", ids: ["m_tag1"] }))
    await caso(G, rota, "ids que nao existem", await central.master("POST", url, { projetoId: "p_exemplo1", tipo: "tag", ids: ["m_nada"] }))
    await caso(G, rota, "ids nao e lista", await central.master("POST", url, { projetoId: "p_exemplo1", tipo: "tag", ids: "m_tag1" }))
    await caso(G, rota, "item sem TAG-PAI", await central.master("POST", url, { projetoId: "p_exemplo1", tipo: "tag", ids: ["m_semtag"] }))
    await caso(G, rota, "aba que o modelo nao tem", await central.master("POST", url, { projetoId: "p_exemplo1", tipo: "tag", ids: ["m_outra"] }))
    await caso(G, rota, "tipo sem modelo", await central.master("POST", url, { projetoId: "p_exemplo1", tipo: "codigo", ids: ["m_cod1"] }))
    await caso(G, rota, "corpo que nao e JSON", await comMensagemGenerica(await central.master("POST", url, "{ruim")))
    await caso(G, rota, "leitor recebe 403", await leitor("POST", url, { projetoId: "p_exemplo1", tipo: "tag", ids: ["m_tag1"] }))
    await caso(G, rota, "anonimo", await central.anonimo("POST", url, { projetoId: "p_exemplo1", tipo: "tag", ids: ["m_tag1"] }))
  })

  it("PUT /api/materiais/config", async () => {
    const rota = { rota: "PUT /api/materiais/config" }
    await caso(G, rota, "grava e limpa os campos", await central.master("PUT", "/api/materiais/config", { solicitante: "  Pessoa Teste 1 ", consultor: "Pessoa Teste 2", para: "tecnico@exemplo.com", cc: "x".repeat(400), lixo: "fora" }))
    await caso(G, { rota: "GET /api/materiais" }, "configuracao e modelo gravados", await (async () => {
      const lida = await ler(await central.master("GET", "/api/materiais"))
      const { outlook: _o, ...resto } = lida.corpo
      return new Response(JSON.stringify(resto), { status: lida.status, headers: { "content-type": "application/json" } })
    })())
    await caso(G, rota, "corpo vazio zera os campos", await central.master("PUT", "/api/materiais/config", {}))
    await caso(G, rota, "corpo que nao e JSON", await comMensagemGenerica(await central.master("PUT", "/api/materiais/config", "{ruim")))
    await caso(G, rota, "leitor recebe 403", await leitor("PUT", "/api/materiais/config", { para: "x@exemplo.com" }))
    await caso(G, rota, "anonimo", await central.anonimo("PUT", "/api/materiais/config", { para: "x@exemplo.com" }))
  })
})

// ------------------------------------------------------------------------------------------------ ações de notas que dependem de fora

// organizar usa a IA (Groq ou o Claude do PC), rascunho usa o Outlook e etiquetar usa a IA: nenhum deles roda aqui.
// Ficam as recusas de validação e de nota inexistente, que o servidor devolve antes de chamar qualquer fonte.
describe.skipIf(PULAR)("notas com IA e Outlook", () => {
  it("POST /api/notas/organizar", async () => {
    const rota = { rota: "POST /api/notas/organizar" }
    const url = "/api/notas/organizar"
    await caso(G, rota, "sem texto", await central.master("POST", url, {}))
    await caso(G, rota, "texto so com espacos", await central.master("POST", url, { texto: "   " }))
    await caso(G, rota, "texto nao e texto", await central.master("POST", url, { texto: 42 }))
    await caso(G, rota, "texto longo demais", await central.master("POST", url, { texto: "a".repeat(20001) }))
    await caso(G, rota, "corpo que nao e JSON", await comMensagemGenerica(await central.master("POST", url, "{ruim")))
    await caso(G, rota, "leitor recebe 403", await leitor("POST", url, { texto: "x" }))
    await caso(G, rota, "anonimo", await central.anonimo("POST", url, { texto: "x" }))
  })

  it("POST /api/notas/:id/rascunho", async () => {
    const rota = { rota: "POST /api/notas/:id/rascunho" }
    await caso(G, rota, "nota inexistente", await central.master("POST", "/api/notas/n_naoexiste/rascunho", {}))
    await caso(G, rota, "id mal formado", await central.master("POST", "/api/notas/ID%20RUIM/rascunho", {}))
    await caso(G, rota, "leitor recebe 403", await leitor("POST", "/api/notas/n_exemplo1/rascunho", {}))
    await caso(G, rota, "anonimo", await central.anonimo("POST", "/api/notas/n_exemplo1/rascunho", {}))
  })

  it("POST /api/notas/:id/etiquetar", async () => {
    const rota = { rota: "POST /api/notas/:id/etiquetar" }
    await caso(G, rota, "nota inexistente", await central.master("POST", "/api/notas/n_naoexiste/etiquetar", {}))
    await caso(G, rota, "id mal formado", await central.master("POST", "/api/notas/ID%20RUIM/etiquetar", {}))
    await caso(G, rota, "leitor recebe 403", await leitor("POST", "/api/notas/n_exemplo1/etiquetar", {}))
    await caso(G, rota, "anonimo", await central.anonimo("POST", "/api/notas/n_exemplo1/etiquetar", {}))
  })
})
