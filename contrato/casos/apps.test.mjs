// Casos do grupo apps: Excel da APP, anexos de evidência da APP, anexos da Gestão FEL e as páginas do app Gestão FEL (/fel).
//
// O modelo do Excel (config/marca, fora do repositório) não existe na máquina de teste: o teste monta, na pasta da marca
// isolada (dentro da pasta temporária da rodada), um modelo mínimo com só as células que o servidor reescreve.
// O app Gestão FEL compilado (CENTRAL_FEL_DIST) também é isolado: o teste planta nele uma página e um arquivo de asset.
// Saídas binárias: só status, tipo de conteúdo, primeiros bytes do zip e tamanho maior que zero.
import JSZip from "jszip"
import fs from "node:fs"
import path from "node:path"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { subir } from "../lancador.mjs"
import { caso, entrarComo, ler, pularGrupo } from "../ajuda.mjs"

vi.setConfig({ testTimeout: 120000 })
const G = "apps"
const PULAR = pularGrupo(G)
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
let central
let tmp
let leitor
let mestre

/** Transforma um valor em Response JSON para o caso() conferir (quando só parte da resposta importa). */
const como = (status, corpo) => new Response(JSON.stringify(corpo), { status, headers: { "content-type": "application/json" } })

/** Texto de erro do runtime ou com caminho da máquina nunca entra na referência: só se há `erro` em texto. */
async function erroEmTexto(r) {
  const lida = await ler(r)
  return como(lida.status, { erroEmTexto: typeof lida.corpo?.erro === "string" && lida.corpo.erro.length > 0, chaves: lida.corpo && typeof lida.corpo === "object" ? Object.keys(lida.corpo).sort() : null })
}

/** Resposta binária: status, tipo, cabeçalhos que importam, primeiros 4 bytes e se o corpo não é vazio. */
async function binario(r) {
  const buf = Buffer.from(await r.arrayBuffer())
  return como(r.status, {
    tipo: r.headers.get("content-type"),
    disposicao: decodeURIComponent(r.headers.get("content-disposition") ?? ""),
    cache: r.headers.get("cache-control"),
    nosniff: r.headers.get("x-content-type-options"),
    inicio: buf.subarray(0, 4).toString("hex"),
    maiorQueZero: buf.length > 0,
  })
}

/** Resposta de texto (anexo de teste curto): status, tipo, cabeçalhos que importam e o texto. */
async function texto(r) {
  const lida = await ler(r)
  const h = n => r.headers.get(n)
  return como(r.status, { tipo: lida.tipo, disposicao: h("content-disposition") && decodeURIComponent(h("content-disposition")), cache: h("cache-control"), nosniff: h("x-content-type-options"), corpo: lida.corpo })
}

function plantarNaPasta(arquivoRelativo, conteudo) {
  const alvo = path.join(tmp, ...arquivoRelativo.split("/"))
  fs.mkdirSync(path.dirname(alvo), { recursive: true })
  fs.writeFileSync(alvo, conteudo)
  return alvo
}

/** Modelo mínimo do FR-PC-0309: as células que o servidor reescreve, 60 estilos e as duas abas. */
async function modeloMinimo() {
  const zip = new JSZip()
  const celulas = (...refs) => refs.map(r => `<c r="${r}" s="1"/>`).join("")
  const folha1 = `<?xml version="1.0" encoding="UTF-8"?><worksheet><sheetData><row r="1">${celulas("B1")}</row><row r="2">${celulas("B2", "F2")}</row><row r="3">${celulas("B3")}</row><row r="5">${celulas("B5")}</row><row r="6">${celulas("B6", "C6")}</row></sheetData></worksheet>`
  const folha2 = `<?xml version="1.0" encoding="UTF-8"?><worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Area</t></is></c></row></sheetData><autoFilter ref="A1:K7"/></worksheet>`
  const estilos = `<?xml version="1.0" encoding="UTF-8"?><styleSheet><cellXfs count="60">${'<xf numFmtId="0"/>'.repeat(60)}</cellXfs></styleSheet>`
  zip.file("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8"?><Types><Override PartName="/xl/calcChain.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.calcChain+xml"/></Types>`)
  zip.file("xl/_rels/workbook.xml.rels", `<?xml version="1.0" encoding="UTF-8"?><Relationships><Relationship Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/calcChain" Target="calcChain.xml"/></Relationships>`)
  zip.file("xl/calcChain.xml", `<calcChain/>`)
  zip.file("xl/workbook.xml", `<workbook><sheets/></workbook>`)
  zip.file("xl/styles.xml", estilos)
  zip.file("xl/worksheets/sheet1.xml", folha1)
  zip.file("xl/worksheets/sheet2.xml", folha2)
  return zip.generateAsync({ type: "nodebuffer" })
}

const APP = {
  id: "app_exemplo1", projetoId: "p_exemplo1", numero: "12", servico: "Serviço de teste", local: "Local de teste", quando: "Janeiro", responsavel: "Pessoa Teste 1",
  data: "2026-01-11", depto: "Engenharia", area: "Área de teste",
  linhas: [
    { idTexto: "1", etapa: "Etapa de teste", fase: "Execução", problema: "Problema de teste", causa: "Causa de teste", acao: "Ação de teste", p: 2, g: 3, prevencao: true, responsavel: "Pessoa Teste 2", prazo: "2026-02-01", status: "Aberto", evidencia: "Foto", anexos: ["foto.png"] },
    { idTexto: "1.1", etapa: "Etapa de teste", fase: "Execução", problema: "", p: 1, g: 1 },
  ],
  assinaturas: [{ nome: "Pessoa Teste 1", cargo: "Analista Exemplo" }],
  criadoEm: "2026-01-10T12:00:00.000Z", atualizadoEm: "2026-01-11T12:00:00.000Z",
}

beforeAll(async () => {
  if (PULAR) return
  central = await subir()
  tmp = path.dirname(central.dados)
  const r = await central.master("POST", "/api/acesso/usuarios", { email: "leitor@teste.com", nome: "Leitor", senha: "senha-do-leitor-1", papel: "leitor" })
  expect(r.status).toBe(201)
  const e = await entrarComo(central, "leitor@teste.com", "senha-do-leitor-1")
  expect((await e.pedir("POST", "/api/acesso/minha-senha", { atual: "senha-do-leitor-1", nova: "senha-do-leitor-2" })).status).toBe(200)
  leitor = (await entrarComo(central, "leitor@teste.com", "senha-do-leitor-2")).pedir
  mestre = await entrarComo(central, "master@teste.com", "senha-do-master-1")
  expect(mestre.status).toBe(200)
}, 60000)
afterAll(async () => { await central?.descer() })

/** GET sem seguir o redirecionamento, com o cookie do master. */
const pegar = (rota, extra = {}) => fetch(central.url + rota, { redirect: "manual", headers: { Cookie: mestre.cookie, ...extra } })

// ------------------------------------------------------------------------------------------------ Excel da APP

describe.skipIf(PULAR)("Excel da APP", () => {
  it("GET /api/apps/:id/xlsx", async () => {
    const rota = { rota: "GET /api/apps/:id/xlsx" }
    await caso(G, rota, "APP que nao existe", await central.master("GET", "/api/apps/app_naoexiste/xlsx"))
    // registro de coleção nasce pela API (PUT com forcar cria com o id fixo), nunca plantado no disco
    const { id: _id, criadoEm: _c, atualizadoEm: _a, ...dadosDaApp } = APP
    expect((await central.master("PUT", "/api/apps/app_exemplo1", { dados: dadosDaApp, forcar: true })).status).toBe(200)
    await caso(G, rota, "formato desconhecido", await central.master("GET", "/api/apps/app_exemplo1/xlsx?formato=outro"))
    await caso(G, rota, "sem o modelo da marca neste PC", await erroEmTexto(await central.master("GET", "/api/apps/app_exemplo1/xlsx")))
    plantarNaPasta("inexistente/marca/modelo-app-oficial.xlsx", await modeloMinimo())
    await caso(G, rota, "Excel no formato oficial (padrao)", await binario(await central.master("GET", "/api/apps/app_exemplo1/xlsx")))
    await caso(G, rota, "Excel pedindo o formato oficial", await binario(await central.master("GET", "/api/apps/app_exemplo1/xlsx?formato=oficial")))
    await caso(G, rota, "leitor baixa o Excel", await binario(await leitor("GET", "/api/apps/app_exemplo1/xlsx")))
    await caso(G, rota, "anonimo", await central.anonimo("GET", "/api/apps/app_exemplo1/xlsx"))
  })
})

// ------------------------------------------------------------------------------------------------ anexos da APP

describe.skipIf(PULAR)("anexos da APP", () => {
  const anexo = { nome: "evidencia.txt", base64: Buffer.from("texto da evidencia").toString("base64") }

  it("POST /api/apps/:id/anexo", async () => {
    const rota = { rota: "POST /api/apps/:id/anexo" }
    const url = "/api/apps/app_exemplo1/anexo"
    await caso(G, rota, "APP que nao existe", await central.master("POST", "/api/apps/app_naoexiste/anexo", anexo))
    await caso(G, rota, "arquivo vazio", await central.master("POST", url, { nome: "vazio.txt", base64: "" }))
    await caso(G, rota, "programa nao e aceito", await central.master("POST", url, { nome: "programa.exe", base64: anexo.base64 }))
    await caso(G, rota, "salva o anexo", await central.master("POST", url, anexo))
    await caso(G, rota, "mesmo nome ganha numero", await central.master("POST", url, anexo))
    await caso(G, rota, "nome com pasta fica so com o nome", await central.master("POST", url, { ...anexo, nome: "pasta/de/fora/outro.txt" }))
    await caso(G, rota, "leitor recebe 403", await leitor("POST", url, anexo))
    await caso(G, rota, "anonimo", await central.anonimo("POST", url, anexo))
  })

  it("GET /api/apps/:id/anexo/:nome", async () => {
    const rota = { rota: "GET /api/apps/:id/anexo/:nome" }
    await caso(G, rota, "anexo texto", await texto(await central.master("GET", "/api/apps/app_exemplo1/anexo/evidencia.txt")))
    await caso(G, rota, "segundo anexo de mesmo nome", await texto(await central.master("GET", "/api/apps/app_exemplo1/anexo/evidencia%20(2).txt")))
    await caso(G, rota, "anexo que nao existe", await central.master("GET", "/api/apps/app_exemplo1/anexo/nao-existe.txt"))
    await caso(G, rota, "nome com pasta", await central.master("GET", "/api/apps/app_exemplo1/anexo/a%2Fb.txt"))
    await caso(G, rota, "APP com id invalido", await central.master("GET", "/api/apps/xx/anexo/evidencia.txt"))
    await caso(G, rota, "leitor ve o anexo", await texto(await leitor("GET", "/api/apps/app_exemplo1/anexo/evidencia.txt")))
    await caso(G, rota, "anonimo", await central.anonimo("GET", "/api/apps/app_exemplo1/anexo/evidencia.txt"))
  })

  it("DELETE /api/apps/:id/anexo/:nome", async () => {
    const rota = { rota: "DELETE /api/apps/:id/anexo/:nome" }
    const url = "/api/apps/app_exemplo1/anexo/outro.txt"
    await caso(G, rota, "leitor recebe 403", await leitor("DELETE", url))
    await caso(G, rota, "anonimo", await central.anonimo("DELETE", url))
    await caso(G, rota, "anexo que nao existe", await central.master("DELETE", "/api/apps/app_exemplo1/anexo/nao-existe.txt"))
    await caso(G, rota, "remove o anexo", await central.master("DELETE", url))
    await caso(G, rota, "o anexo removido sumiu", await central.master("GET", url))
    await caso(G, rota, "o outro anexo continua", await texto(await central.master("GET", "/api/apps/app_exemplo1/anexo/evidencia.txt")))
  })
})

// ------------------------------------------------------------------------------------------------ anexos da Gestão FEL

describe.skipIf(PULAR)("anexos da Gestao FEL", () => {
  const anexo = { nome: "proposta.pdf", base64: Buffer.from("%PDF-1.4 proposta de teste").toString("base64") }

  it("GET /api/gestaofel/:id/anexos", async () => {
    const rota = { rota: "GET /api/gestaofel/:id/anexos" }
    await caso(G, rota, "estudo sem anexos", await central.master("GET", "/api/gestaofel/fel_f1/anexos"))
    await caso(G, rota, "id invalido", await central.master("GET", "/api/gestaofel/xx/anexos"))
    await caso(G, rota, "anonimo", await central.anonimo("GET", "/api/gestaofel/fel_f1/anexos"))
    // depois do POST (abaixo) a lista traz o anexo: coberto no caso do POST
  })

  it("POST /api/gestaofel/:id/anexo", async () => {
    const rota = { rota: "POST /api/gestaofel/:id/anexo" }
    const url = "/api/gestaofel/fel_f1/anexo"
    await caso(G, rota, "estudo invalido", await central.master("POST", "/api/gestaofel/xx/anexo", anexo))
    await caso(G, rota, "arquivo vazio", await central.master("POST", url, { nome: "vazio.pdf", base64: "" }))
    await caso(G, rota, "programa nao e aceito", await central.master("POST", url, { nome: "programa.bat", base64: anexo.base64 }))
    await caso(G, rota, "salva o anexo", await central.master("POST", url, anexo))
    await caso(G, rota, "mesmo nome ganha numero", await central.master("POST", url, anexo))
    await caso(G, rota, "a lista traz os dois anexos", await central.master("GET", "/api/gestaofel/fel_f1/anexos"))
    await caso(G, rota, "o outro estudo continua sem anexos", await central.master("GET", "/api/gestaofel/fel_f2/anexos"))
    await caso(G, rota, "leitor recebe 403", await leitor("POST", url, anexo))
    await caso(G, rota, "anonimo", await central.anonimo("POST", url, anexo))
  })

  it("GET /fel-anexos/:id/:nome", async () => {
    const rota = { rota: "GET /fel-anexos/:id/:nome" }
    await caso(G, rota, "anexo PDF abre no navegador", await texto(await central.master("GET", "/fel-anexos/fel_f1/proposta.pdf")))
    await caso(G, rota, "segundo anexo", await texto(await central.master("GET", "/fel-anexos/fel_f1/proposta%20(2).pdf")))
    await caso(G, rota, "anexo que nao existe", await central.master("GET", "/fel-anexos/fel_f1/nao-existe.pdf"))
    await caso(G, rota, "estudo invalido", await central.master("GET", "/fel-anexos/xx/proposta.pdf"))
    await caso(G, rota, "leitor ve o anexo", await texto(await leitor("GET", "/fel-anexos/fel_f1/proposta.pdf")))
    const anonimo = await ler(await central.anonimo("GET", "/fel-anexos/fel_f1/proposta.pdf"))
    await caso(G, rota, "anonimo recebe o front (login)", como(anonimo.status, { tipo: anonimo.tipo, ehOFront: String(anonimo.corpo).includes("central de teste") }))
  })

  it("DELETE /api/gestaofel/:id/anexo/:nome", async () => {
    const rota = { rota: "DELETE /api/gestaofel/:id/anexo/:nome" }
    const url = "/api/gestaofel/fel_f1/anexo/proposta%20(2).pdf"
    await caso(G, rota, "leitor recebe 403", await leitor("DELETE", url))
    await caso(G, rota, "anonimo", await central.anonimo("DELETE", url))
    // a mensagem do erro traz o caminho da pasta temporaria e o texto do sistema operacional: so o fato de ter erro
    await caso(G, rota, "anexo que nao existe", await erroEmTexto(await central.master("DELETE", "/api/gestaofel/fel_f1/anexo/nao-existe.pdf")))
    await caso(G, rota, "estudo invalido", await central.master("DELETE", "/api/gestaofel/xx/anexo/proposta.pdf"))
    await caso(G, rota, "remove o anexo (vai para a lixeira)", await central.master("DELETE", url))
    await caso(G, rota, "a lista ficou so com o primeiro", await central.master("GET", "/api/gestaofel/fel_f1/anexos"))
    await caso(G, rota, "o anexo removido nao abre mais", await central.master("GET", "/fel-anexos/fel_f1/proposta%20(2).pdf"))
  })
})

// ------------------------------------------------------------------------------------------------ app Gestão FEL

describe.skipIf(PULAR)("app Gestao FEL (/fel)", () => {
  it("GET /fel", async () => {
    const rota = { rota: "GET /fel" }
    const r = await pegar("/fel?estudo=123")
    await caso(G, rota, "redireciona para /fel/ mantendo a busca", como(r.status, { location: r.headers.get("location") }))
    const r2 = await pegar("/fel")
    await caso(G, rota, "redireciona sem busca", como(r2.status, { location: r2.headers.get("location") }))
    const anonimo = await fetch(`${central.url}/fel`, { redirect: "manual" })
    await caso(G, rota, "anonimo e levado a tela de login", como(anonimo.status, { location: anonimo.headers.get("location") }))
  })

  it("GET /fel/:caminho", async () => {
    const rota = { rota: "GET /fel/:caminho" }
    const sem = await ler(await pegar("/fel/"))
    await caso(G, rota, "app Gestao FEL nao compilado", como(sem.status, { tipo: sem.tipo, corpo: sem.corpo }))
    plantarNaPasta("inexistente/dist-fel/index.html", "<!doctype html><html><body>gestao fel de teste</body></html>")
    plantarNaPasta("inexistente/dist-fel/assets/app-123.js", "console.log('fel')")
    const pagina = async r => { const l = await ler(r); return como(l.status, { tipo: l.tipo, cache: r.headers.get("cache-control"), corpo: l.corpo }) }
    await caso(G, rota, "pagina inicial", await pagina(await pegar("/fel/?estudo=123")))
    await caso(G, rota, "asset com hash", await pagina(await pegar("/fel/assets/app-123.js")))
    await caso(G, rota, "rota do app cai na pagina inicial", await pagina(await pegar("/fel/estudo/123")))
    await caso(G, rota, "asset que nao existe mais", await pagina(await pegar("/fel/assets/velho-999.js")))
    await caso(G, rota, "leitor abre o app", await pagina(await leitor("GET", "/fel/")))
    const anonimo = await ler(await central.anonimo("GET", "/fel/"))
    await caso(G, rota, "anonimo recebe o front (login)", como(anonimo.status, { tipo: anonimo.tipo, ehOFront: String(anonimo.corpo).includes("central de teste") }))
  })
})
