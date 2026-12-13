// Casos do grupo relatorios: report mensal em PPTX, prévia, fotos do report, slide da programação semanal, slide da
// reunião de segunda, slide do organograma e as duas páginas do organograma.
//
// O gerador de PPTX (PPTXGEN_DIR) e a pasta da marca vêm isolados do lançador (pastas inexistentes). O teste planta, nessas
// pastas inexistentes dentro da pasta temporária da rodada, um atalho que carrega o pptxgenjs do próprio repositório e
// imagens mínimas no lugar da arte da marca; assim os PPTX saem de verdade, sem tocar em nada fora da máquina de teste.
// Saídas binárias: só status, tipo de conteúdo, primeiros bytes do zip e tamanho maior que zero, nunca o arquivo inteiro.
//
// A prévia (POST /api/reports/previa) abre o PowerPoint real (COM): só os caminhos que falham antes dele (validação) são
// exercitados e a rota fica "sem caminho feliz". Nenhum caso aqui abre PowerPoint, Excel ou LibreOffice.
import fs from "node:fs"
import path from "node:path"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { subir } from "../lancador.mjs"
import { caso, entrarComo, ler, pularGrupo } from "../ajuda.mjs"

vi.setConfig({ testTimeout: 120000 })
const G = "relatorios"
const PULAR = pularGrupo(G)
const PPTX = "application/vnd.openxmlformats-officedocument.presentationml.presentation"
// PNG de 1 pixel
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64")
let central
let tmp
let leitor

/** Transforma um valor em Response JSON para o caso() conferir (quando só parte da resposta importa). */
const como = (status, corpo) => new Response(JSON.stringify(corpo), { status, headers: { "content-type": "application/json" } })

/** Texto de erro do runtime (módulo não encontrado, arquivo ausente) nunca entra na referência: só se há `erro` em texto. */
async function erroEmTexto(r) {
  const lida = await ler(r)
  return como(lida.status, { erroEmTexto: typeof lida.corpo?.erro === "string" && lida.corpo.erro.length > 0, chaves: lida.corpo && typeof lida.corpo === "object" ? Object.keys(lida.corpo).sort() : null })
}

/** Resposta binária: status, tipo, nome do arquivo, primeiros 4 bytes e se o corpo não é vazio. */
async function binario(r) {
  const buf = Buffer.from(await r.arrayBuffer())
  return como(r.status, {
    tipo: r.headers.get("content-type"),
    disposicao: decodeURIComponent(r.headers.get("content-disposition") ?? ""),
    cache: r.headers.get("cache-control"),
    inicio: buf.subarray(0, 4).toString("hex"),
    maiorQueZero: buf.length > 0,
    temXArquivo: !!r.headers.get("x-arquivo"),
  })
}

/** Página HTML: status, tipo e se tem o marcador pedido (a página inteira muda com o arquivo do app). */
async function pagina(r, marcador) {
  const lida = await ler(r)
  return como(lida.status, { tipo: lida.tipo, temMarcador: typeof lida.corpo === "string" && lida.corpo.includes(marcador), semCache: r.headers.get("cache-control") })
}

function plantarNaPasta(arquivoRelativo, conteudo) {
  const alvo = path.join(tmp, ...arquivoRelativo.split("/"))
  fs.mkdirSync(path.dirname(alvo), { recursive: true })
  fs.writeFileSync(alvo, conteudo)
  return alvo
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
}, 60000)
afterAll(async () => { await central?.descer() })

/** Gerador de PPTX e arte da marca nas pastas isoladas: tudo dentro da pasta temporária da rodada. */
function plantarGerador() {
  const real = path.resolve(import.meta.dirname, "..", "..", "node_modules", "pptxgenjs")
  plantarNaPasta("inexistente/pptxgenjs/index.js", `module.exports = require(${JSON.stringify(real)})\n`)
  for (const nome of ["logo.png", "logo-branco.png", "icone.png", "report-logo.png", "capa-foto.jpg", "folha-contorno.png", "folha-escura.png", "report-selo.png"]) {
    plantarNaPasta(`inexistente/marca/${nome}`, PNG)
  }
}

const REPORT = { cliente: { nome: "Cliente Exemplo" }, mes: "2026-01", itens: [] }

// ------------------------------------------------------------------------------------------------ report mensal

describe.skipIf(PULAR)("report mensal em PPTX", () => {
  it("POST /api/reports/pptx", async () => {
    const rota = { rota: "POST /api/reports/pptx" }
    const url = "/api/reports/pptx"
    await caso(G, rota, "sem cliente", await central.master("POST", url, {}))
    await caso(G, rota, "mes invalido", await central.master("POST", url, { cliente: { nome: "Cliente Exemplo" }, mes: "janeiro" }))
    plantarGerador()
    await caso(G, rota, "gera o PPTX", await binario(await central.master("POST", url, REPORT)))
    await caso(G, rota, "editor tambem gera", await binario(await central.comum("POST", url, { ...REPORT, nomeArquivo: "REPORT_DE_TESTE" })))
    await caso(G, rota, "leitor recebe 403", await leitor("POST", url, REPORT))
    await caso(G, rota, "anonimo", await central.anonimo("POST", url, REPORT))
  })

  it("POST /api/reports/previa (sem caminho feliz: abre o PowerPoint real)", async () => {
    const rota = { rota: "POST /api/reports/previa" }
    const url = "/api/reports/previa"
    // so os caminhos que falham antes do COM: a validacao do cliente e do mes acontece ao montar o PPTX
    await caso(G, rota, "sem cliente", await central.master("POST", url, {}))
    await caso(G, rota, "mes invalido", await central.master("POST", url, { cliente: { nome: "Cliente Exemplo" }, mes: "janeiro" }))
    await caso(G, rota, "leitor recebe 403", await leitor("POST", url, REPORT))
    await caso(G, rota, "anonimo", await central.anonimo("POST", url, REPORT))
  })

  it("GET /api/reports/previa/:id/:n", async () => {
    const rota = { rota: "GET /api/reports/previa/:id/:n" }
    await caso(G, rota, "id invalido", await central.master("GET", "/api/reports/previa/zzz/1"))
    await caso(G, rota, "numero invalido", await central.master("GET", "/api/reports/previa/aaaaaaaaaaaa/abc"))
    await caso(G, rota, "previa que nao existe", await central.master("GET", "/api/reports/previa/aaaaaaaaaaaa/1"))
    // uma previa pronta de uma rodada anterior: a pasta de previas fica na pasta temporaria do servidor
    // (central.tmp, a que o lançador passa em TEMP, TMP e TMPDIR)
    const previa = path.join(central.tmp, "central-previa", "bbbbbbbbbbbb", "slide1.png")
    fs.mkdirSync(path.dirname(previa), { recursive: true })
    fs.writeFileSync(previa, PNG)
    await caso(G, rota, "slide da previa", await binario(await central.master("GET", "/api/reports/previa/bbbbbbbbbbbb/1")))
    await caso(G, rota, "slide que nao existe na previa", await central.master("GET", "/api/reports/previa/bbbbbbbbbbbb/2"))
    await caso(G, rota, "anonimo", await central.anonimo("GET", "/api/reports/previa/bbbbbbbbbbbb/1"))
  })
})

// ------------------------------------------------------------------------------------------------ fotos do report

describe.skipIf(PULAR)("fotos do report", () => {
  const foto = { nome: "foto de teste.png", base64: PNG.toString("base64") }

  it("POST /api/reports/fotos/:id", async () => {
    const rota = { rota: "POST /api/reports/fotos/:id" }
    const url = "/api/reports/fotos/r_teste1"
    await caso(G, rota, "foto vazia", await central.master("POST", url, { nome: "a.png", base64: "" }))
    await caso(G, rota, "extensao que nao e foto", await central.master("POST", url, { nome: "a.gif", base64: foto.base64 }))
    await caso(G, rota, "report invalido", await central.master("POST", "/api/reports/fotos/xx", foto))
    await caso(G, rota, "salva a foto", await central.master("POST", url, foto))
    await caso(G, rota, "mesmo nome ganha sufixo", await central.master("POST", url, foto))
    await caso(G, rota, "jpeg vira jpg", await central.master("POST", url, { nome: "Foto Ã.jpeg", base64: foto.base64 }))
    await caso(G, rota, "a foto salva abre pelo GET", await binario(await central.master("GET", "/api/reports/fotos/r_teste1/foto_de_teste.png")))
    await caso(G, rota, "leitor recebe 403", await leitor("POST", url, foto))
    await caso(G, rota, "anonimo", await central.anonimo("POST", url, foto))
  })

  it("GET /api/reports/fotos/:id/:nome", async () => {
    const rota = { rota: "GET /api/reports/fotos/:id/:nome" }
    await caso(G, rota, "foto", await binario(await central.master("GET", "/api/reports/fotos/r_teste1/foto_de_teste_2.png")))
    await caso(G, rota, "foto jpg", await binario(await central.master("GET", "/api/reports/fotos/r_teste1/Foto_A.jpg")))
    await caso(G, rota, "foto que nao existe", await central.master("GET", "/api/reports/fotos/r_teste1/outra.png"))
    await caso(G, rota, "nome que nao e de foto", await central.master("GET", "/api/reports/fotos/r_teste1/outra.txt"))
    await caso(G, rota, "report invalido", await central.master("GET", "/api/reports/fotos/xx/a.png"))
    await caso(G, rota, "leitor ve a foto", await binario(await leitor("GET", "/api/reports/fotos/r_teste1/foto_de_teste.png")))
    await caso(G, rota, "anonimo", await central.anonimo("GET", "/api/reports/fotos/r_teste1/foto_de_teste.png"))
  })

  it("DELETE /api/reports/fotos/:id/:nome", async () => {
    const rota = { rota: "DELETE /api/reports/fotos/:id/:nome" }
    const url = "/api/reports/fotos/r_teste1/foto_de_teste_2.png"
    await caso(G, rota, "nome que nao e de foto", await central.master("DELETE", "/api/reports/fotos/r_teste1/outra.txt"))
    await caso(G, rota, "leitor recebe 403", await leitor("DELETE", url))
    await caso(G, rota, "anonimo", await central.anonimo("DELETE", url))
    await caso(G, rota, "remove a foto", await central.master("DELETE", url))
    await caso(G, rota, "a foto removida sumiu", await central.master("GET", url))
    await caso(G, rota, "remover de novo tambem responde 204", await central.master("DELETE", url))
    await caso(G, rota, "a outra foto continua", await binario(await central.master("GET", "/api/reports/fotos/r_teste1/foto_de_teste.png")))
  })
})

// ------------------------------------------------------------------------------------------------ slides

const CONTAGEM = { concluidos: 1, parciais: 0, semana: 1, backlog: 0, pendencias: 0 }
const PROGRAMACAO = {
  inicio: "2026-01-05", fim: "2026-01-09", contagem: CONTAGEM,
  realizado: [{ os: "OS-1", nome: "Projeto Exemplo A", consultor: "Pessoa Teste 1", projetista: "Pessoa Teste 2", prioridade: false, situacao: "Concluído" }],
  semana: [{ os: "OS-2", nome: "Projeto Exemplo B", consultor: "Pessoa Teste 1", projetista: "Pessoa Teste 3", prioridade: true, situacao: "Em andamento" }],
  backlog: [], pendencias: [],
}

describe.skipIf(PULAR)("slides", () => {
  it("POST /api/programacao/slide", async () => {
    const rota = { rota: "POST /api/programacao/slide" }
    const url = "/api/programacao/slide"
    await caso(G, rota, "semana invalida", await central.master("POST", url, { inicio: "amanha", contagem: CONTAGEM }))
    await caso(G, rota, "gera o slide", await binario(await central.master("POST", url, PROGRAMACAO)))
    await caso(G, rota, "leitor recebe 403", await leitor("POST", url, PROGRAMACAO))
    await caso(G, rota, "anonimo", await central.anonimo("POST", url, PROGRAMACAO))
  })

  it("GET /api/status-engenharia/slide", async () => {
    const rota = { rota: "GET /api/status-engenharia/slide" }
    const url = "/api/status-engenharia/slide"
    await caso(G, rota, "nenhum slide gerado ainda", await central.master("GET", url))
    // a ultima coleta do GreenDocs aponta para um slide que nao e pptx
    fs.mkdirSync(path.join(central.dados, "integracoes", "greendocs"), { recursive: true })
    const gravarColeta = arquivoSlide => fs.writeFileSync(path.join(central.dados, "integracoes", "greendocs", "ultimo.json"), JSON.stringify({ data: "2026-01-11", statusEquipe: { arquivos: { slide: arquivoSlide } } }))
    gravarColeta(plantarNaPasta("slides/status.txt", "texto"))
    await esperarOEstado(() => central.master("GET", url), l => l.status === 404 && l.corpo?.erro === "Nenhum slide gerado ainda")
    gravarColeta(path.join(tmp, "slides", "que-nao-existe.pptx"))
    await esperarOEstado(() => central.master("GET", url), l => l.status === 404 && l.corpo?.erro !== "Nenhum slide gerado ainda")
    await caso(G, rota, "slide que nao esta mais no disco", await erroEmTexto(await central.master("GET", url)))
    gravarColeta(plantarNaPasta("slides/status.pptx", Buffer.from("PK\x03\x04 slide de teste", "latin1")))
    await esperarOEstado(() => central.master("GET", url), l => l.status === 200)
    await caso(G, rota, "slide da ultima coleta", await binario(await central.master("GET", url)))
    await caso(G, rota, "leitor ve o slide", await binario(await leitor("GET", url)))
    await caso(G, rota, "anonimo", await central.anonimo("GET", url))
  })

  it("POST /api/organograma/pptx", async () => {
    const rota = { rota: "POST /api/organograma/pptx" }
    const url = "/api/organograma/pptx"
    const layout = {
      largura: 600, altura: 200,
      colunas: [{ x: 0, w: 280, area: "Engenharia" }, { x: 300, w: 280, area: "Implantacao" }],
      linhas: [{ x1: 140, y1: 60, x2: 140, y2: 100 }],
      caixas: [{ x: 10, y: 50, w: 260, h: 60, funcao: "Consultor", nome: "Pessoa Teste 1", empresa: "Empresa Teste", cor: { forte: "#16874A", suave: "#E8F3EC" } }],
    }
    await caso(G, rota, "sem layout", await central.master("POST", url, { titulo: "Equipe de teste" }))
    await caso(G, rota, "layout sem colunas", await central.master("POST", url, { titulo: "Equipe de teste", layout: { colunas: [] } }))
    await caso(G, rota, "gera o slide", await binario(await central.master("POST", url, { titulo: "Equipe de teste", layout })))
    await caso(G, rota, "leitor recebe 403", await leitor("POST", url, { titulo: "x", layout }))
    await caso(G, rota, "anonimo", await central.anonimo("POST", url, { titulo: "x", layout }))
  })
})

/** Espera (por sondagem) o servidor enxergar o arquivo que o teste acabou de plantar. */
async function esperarOEstado(pedir, serve) {
  for (let i = 0; i < 100; i++) {
    if (serve(await ler(await pedir()))) return
    await new Promise(ok => setTimeout(ok, 100))
  }
  throw new Error("o servidor não enxergou o arquivo plantado")
}

// ------------------------------------------------------------------------------------------------ páginas do organograma

// Um organograma.html mínimo, só com o que o servidor procura para ajustar a página
const ORGANOGRAMA_HTML = `<!doctype html><html><head><title>Organograma de teste</title></head><body>
<button id="btn-ajustar">Ajustar</button>
<script>
const GRUPOS_VISUAIS = [
  { nome: "x" },
];
function rotuloCabecalho(pessoa) {
  return pessoa.grupo || ROTULOS_PAPEL[pessoa.papel] || pessoa.papel;
}
</script></body></html>
`

describe.skipIf(PULAR)("paginas do organograma", () => {
  it("GET /organograma/projeto/:id", async () => {
    const rota = { rota: "GET /organograma/projeto/:id" }
    await caso(G, rota, "id invalido", await central.master("GET", "/organograma/projeto/nao"))
    await caso(G, rota, "projeto que nao existe", await central.master("GET", "/organograma/projeto/p_naoexiste"))
    await caso(G, rota, "sem o arquivo do organograma", await erroEmTexto(await central.master("GET", "/organograma/projeto/p_exemplo1")))
    plantarNaPasta("inexistente/organograma/organograma.html", ORGANOGRAMA_HTML)
    await caso(G, rota, "pagina do projeto", await pagina(await central.master("GET", "/organograma/projeto/p_exemplo1"), "a equipe do projeto p_exemplo1"))
    await caso(G, rota, "o cargo vai na faixa do cartao", await pagina(await central.master("GET", "/organograma/projeto/p_exemplo2"), "pessoa.cargo || pessoa.grupo"))
    await caso(G, rota, "leitor ve a pagina", await pagina(await leitor("GET", "/organograma/projeto/p_exemplo1"), "a equipe do projeto p_exemplo1"))
    await caso(G, rota, "anonimo recebe o front (login)", await pagina(await central.anonimo("GET", "/organograma/projeto/p_exemplo1"), "central de teste"))
  })

  it("GET /organograma/geral", async () => {
    // sem o arquivo do organograma o Node nao responde: a conexao cai (a leitura falha fora do tratador de erros); fica no relatorio
    const rota = { rota: "GET /organograma/geral" }
    await caso(G, rota, "organograma geral", await pagina(await central.master("GET", "/organograma/geral"), "Organograma de teste"))
    await caso(G, rota, "so a hierarquia", await pagina(await central.master("GET", "/organograma/geral"), "pessoa.cargo || pessoa.grupo"))
    await caso(G, rota, "leitor ve a pagina", await pagina(await leitor("GET", "/organograma/geral"), "Organograma de teste"))
    await caso(G, rota, "anonimo recebe o front (login)", await pagina(await central.anonimo("GET", "/organograma/geral"), "central de teste"))
  })
})
