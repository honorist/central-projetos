// Casos do grupo projetos: aba Arquivos do projeto (pela lista que o PC mandou, como na nuvem), GreenDocs pela ponte
// sem chave, ata de implantação, organograma, cronograma e as pastas dos projetos.
//
// O servidor sobe sem a pasta "01 - Projetos" do OneDrive (ela não existe em pasta temporária): é o modo nuvem, em que as
// rotas respondem pelo índice que o PC mandou (integracoes/arquivos/ultimo.json). Os casos plantam esse índice e o resumo
// dos cronogramas na pasta de dados do servidor, com valores inventados.
import fs from "node:fs"
import path from "node:path"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { subir } from "../lancador.mjs"
import { caso, comMensagemGenerica, entrarComo, ler, pularGrupo } from "../ajuda.mjs"

vi.setConfig({ testTimeout: 60000 })
const G = "projetos"
const PULAR = pularGrupo(G)
let central
let leitor

const dormir = ms => new Promise(ok => setTimeout(ok, ms))

/** Índice de arquivos que o PC do trabalho mandaria: uma pasta de projeto com subpastas e uma sem link. */
const INDICE = {
  pc: "PC-EXEMPLO",
  coletadoEm: "2026-01-11T12:00:00.000Z",
  pasta: "01 - Projetos",
  pastas: {
    "0001 - Projeto Exemplo A": {
      link: "https://exemplo.sharepoint.exemplo.com/sites/projetos/0001",
      dirs: ["Docs", "Docs\\Antigos", "Vazia"],
      arquivos: [
        ["Docs\\Relatorio.docx", 1200, "2026-01-05T10:00:00.000Z"],
        ["Docs\\Planta.pdf", 500, "2026-01-12T10:00:00.000Z"],
        ["Docs\\Antigos\\Velho.xlsx", 80, "2025-12-01T10:00:00.000Z"],
        ["Leiame.txt", 10, "2026-01-02T10:00:00.000Z"],
      ],
      cortado: false,
    },
    "0002 - Sem Link": { semLink: true, dirs: [], arquivos: [], cortado: false },
  },
}

/** Resumo dos cronogramas que o PC mandaria (o arquivo ligado ao projeto A tem resumo; o do projeto C tem erro). */
const CRONOGRAMAS = {
  data: "2026-01-11",
  coletadoEm: "2026-01-11T12:00:00.000Z",
  pc: "PC-EXEMPLO",
  pasta: "Cronogramas Exemplo",
  arquivos: ["Cronograma Exemplo A.mpp", "Cronograma Exemplo B.mpp"],
  resumos: { "Cronograma Exemplo A.mpp": { previsto: 0.5, realizado: 0.4, desvio: -0.1, dataStatus: "2026-01-11", curvaPrevista: [0, 0.5], curvaRealizada: [0, 0.4] } },
  erros: { "Cronograma Exemplo B.mpp": "O cronograma não abriu (arquivo de exemplo)" },
}

function plantar(arquivoRelativo, dados) {
  const alvo = path.join(central.dados, ...arquivoRelativo.split("/"))
  fs.mkdirSync(path.dirname(alvo), { recursive: true })
  fs.writeFileSync(alvo, JSON.stringify(dados, null, 2) + "\n", "utf8")
}

/** Regrava o projeto inteiro com os campos novos (forcar: o servidor não pede a versão). */
async function ajustarProjeto(id, campos) {
  const atual = await (await central.master("GET", `/api/projetos/${id}`)).json()
  const { id: _i, criadoEm: _c, atualizadoEm: _a, ...resto } = atual
  const r = await central.master("PUT", `/api/projetos/${id}`, { dados: { ...resto, ...campos }, forcar: true })
  expect(r.status).toBe(200)
}

/** Espera o servidor enxergar o arquivo plantado: chama `ler` até a resposta passar no `serve`. */
async function esperarAte(pedir, serve) {
  for (let i = 0; i < 100; i++) {
    const r = await pedir()
    if (serve(await ler(r))) return
    await dormir(100)
  }
  throw new Error("o servidor não enxergou o arquivo plantado")
}

/** Resposta de texto com o caminho da máquina trocado por marcador (o caminho muda de máquina para máquina). */
async function semCaminho(r) {
  const lida = await ler(r)
  const corpo = lida.corpo && typeof lida.corpo === "object" && typeof lida.corpo.erro === "string"
    ? { ...lida.corpo, erro: lida.corpo.erro.replace(/ em .*$/s, " em <pasta>") }
    : lida.corpo
  return new Response(JSON.stringify(corpo), { status: lida.status, headers: { "content-type": "application/json" } })
}

beforeAll(async () => {
  if (PULAR) return
  central = await subir()
  // um leitor (só lê) para provar o 403 das escritas
  const r = await central.master("POST", "/api/acesso/usuarios", { email: "leitor@teste.com", nome: "Leitor", senha: "senha-do-leitor-1", papel: "leitor" })
  expect(r.status).toBe(201)
  const e = await entrarComo(central, "leitor@teste.com", "senha-do-leitor-1")
  expect((await e.pedir("POST", "/api/acesso/minha-senha", { atual: "senha-do-leitor-1", nova: "senha-do-leitor-2" })).status).toBe(200)
  leitor = (await entrarComo(central, "leitor@teste.com", "senha-do-leitor-2")).pedir

  // pastas e cronogramas ligados: A tem pasta com link e cronograma com resumo; C tem pasta sem link e cronograma com erro;
  // B não tem pasta nem cronograma; "p_foralista" tem uma pasta que não está no índice
  await ajustarProjeto("p_exemplo1", { pasta: "0001 - Projeto Exemplo A", cronograma: "Cronograma Exemplo A.mpp" })
  await ajustarProjeto("p_exemplo3", { pasta: "0002 - Sem Link", cronograma: "Cronograma Exemplo B.mpp" })
  const nova = await central.master("PUT", "/api/projetos/p_foralista", { dados: { nome: "Projeto Exemplo Fora da Lista", area: "Geral", fase: "FEL 1", pasta: "9999 - Fora da Lista" }, forcar: true })
  expect(nova.status).toBe(200)
}, 60000)
afterAll(async () => { await central?.descer() })

describe.skipIf(PULAR)("sem lista de arquivos do PC", () => {
  it("GET /api/projetos-pastas", async () => {
    const rota = { rota: "GET /api/projetos-pastas" }
    await caso(G, rota, "sem lista enviada pelo PC", await central.master("GET", "/api/projetos-pastas"))
    await caso(G, rota, "anonimo", await central.anonimo("GET", "/api/projetos-pastas"))
  })

  it("GET /api/projetos/:id/arquivos", async () => {
    const rota = { rota: "GET /api/projetos/:id/arquivos" }
    await caso(G, rota, "sem lista enviada pelo PC", await central.master("GET", "/api/projetos/p_exemplo1/arquivos"))
  })
})

describe.skipIf(PULAR)("com a lista de arquivos do PC", () => {
  beforeAll(async () => {
    plantar("integracoes/arquivos/ultimo.json", INDICE)
    plantar("integracoes/cronogramas/ultimo.json", CRONOGRAMAS)
    await esperarAte(() => central.master("GET", "/api/projetos/p_exemplo1/arquivos"), r => r.status === 200)
    await esperarAte(() => central.master("GET", "/api/projetos/p_exemplo1/cronograma"), r => r.status === 200)
  }, 60000)

  it("GET /api/projetos-pastas (com lista)", async () => {
    const rota = { rota: "GET /api/projetos-pastas" }
    await caso(G, rota, "com lista enviada pelo PC", await central.master("GET", "/api/projetos-pastas"))
    await caso(G, rota, "comum", await central.comum("GET", "/api/projetos-pastas"))
  })

  it("GET /api/projetos/:id/arquivos", async () => {
    const rota = { rota: "GET /api/projetos/:id/arquivos" }
    await caso(G, rota, "projeto com pasta no indice", await central.master("GET", "/api/projetos/p_exemplo1/arquivos"))
    await caso(G, rota, "comum", await central.comum("GET", "/api/projetos/p_exemplo1/arquivos"))
    await caso(G, rota, "projeto sem pasta ligada", await central.master("GET", "/api/projetos/p_exemplo2/arquivos"))
    await caso(G, rota, "pasta que nao esta no indice", await central.master("GET", "/api/projetos/p_foralista/arquivos"))
    await caso(G, rota, "projeto inexistente", await central.master("GET", "/api/projetos/p_naoexiste/arquivos"))
    await caso(G, rota, "anonimo", await central.anonimo("GET", "/api/projetos/p_exemplo1/arquivos"))
  })

  it("GET /api/projetos/:id/pasta", async () => {
    const rota = { rota: "GET /api/projetos/:id/pasta" }
    await caso(G, rota, "raiz da pasta", await central.master("GET", "/api/projetos/p_exemplo1/pasta"))
    await caso(G, rota, "subpasta", await central.master("GET", "/api/projetos/p_exemplo1/pasta?rel=Docs"))
    await caso(G, rota, "subpasta com barra normal", await central.master("GET", "/api/projetos/p_exemplo1/pasta?rel=Docs/Antigos"))
    await caso(G, rota, "novidades desde uma data", await central.master("GET", "/api/projetos/p_exemplo1/pasta?desde=2026-01-03T00:00:00.000Z"))
    await caso(G, rota, "subpasta inexistente", await central.master("GET", "/api/projetos/p_exemplo1/pasta?rel=Nada"))
    await caso(G, rota, "subpasta que sai da pasta", await central.master("GET", "/api/projetos/p_exemplo1/pasta?rel=../Outra"))
    await caso(G, rota, "projeto sem pasta ligada", await central.master("GET", "/api/projetos/p_exemplo2/pasta"))
    await caso(G, rota, "projeto inexistente", await central.master("GET", "/api/projetos/p_naoexiste/pasta"))
    await caso(G, rota, "anonimo", await central.anonimo("GET", "/api/projetos/p_exemplo1/pasta"))
  })

  it("GET /api/projetos/:id/novidades", async () => {
    const rota = { rota: "GET /api/projetos/:id/novidades" }
    await caso(G, rota, "desde uma data", await central.master("GET", "/api/projetos/p_exemplo1/novidades?desde=2026-01-03T00:00:00.000Z"))
    await caso(G, rota, "sem data", await central.master("GET", "/api/projetos/p_exemplo1/novidades"))
    await caso(G, rota, "pasta que nao esta no indice", await central.master("GET", "/api/projetos/p_foralista/novidades"))
    await caso(G, rota, "projeto inexistente", await central.master("GET", "/api/projetos/p_naoexiste/novidades"))
    await caso(G, rota, "anonimo", await central.anonimo("GET", "/api/projetos/p_exemplo1/novidades"))
  })

  it("GET /api/projetos/:id/sharepoint", async () => {
    const rota = { rota: "GET /api/projetos/:id/sharepoint" }
    await caso(G, rota, "link da pasta do projeto", await central.master("GET", "/api/projetos/p_exemplo1/sharepoint"))
    await caso(G, rota, "arquivo de texto", await central.master("GET", "/api/projetos/p_exemplo1/sharepoint?rel=Leiame.txt"))
    await caso(G, rota, "arquivo do Office abre no navegador", await central.master("GET", "/api/projetos/p_exemplo1/sharepoint?rel=Docs%5CRelatorio.docx"))
    await caso(G, rota, "caminho com ponto ponto", await central.master("GET", "/api/projetos/p_exemplo1/sharepoint?rel=..%5CX"))
    await caso(G, rota, "pasta sem link do SharePoint", await central.master("GET", "/api/projetos/p_exemplo3/sharepoint"))
    await caso(G, rota, "projeto sem pasta ligada", await central.master("GET", "/api/projetos/p_exemplo2/sharepoint"))
    await caso(G, rota, "anonimo", await central.anonimo("GET", "/api/projetos/p_exemplo1/sharepoint"))
  })

  it("GET /api/projetos/:id/status-onedrive", async () => {
    const rota = { rota: "GET /api/projetos/:id/status-onedrive" }
    await caso(G, rota, "na nuvem nao ha estado do OneDrive", await central.master("GET", "/api/projetos/p_exemplo1/status-onedrive"))
    await caso(G, rota, "projeto sem pasta ligada", await central.master("GET", "/api/projetos/p_exemplo2/status-onedrive"))
    await caso(G, rota, "anonimo", await central.anonimo("GET", "/api/projetos/p_exemplo1/status-onedrive"))
  })

  it("GET /api/projetos/:id/conteudo", async () => {
    const rota = { rota: "GET /api/projetos/:id/conteudo" }
    await caso(G, rota, "busca so existe no PC", await central.master("GET", "/api/projetos/p_exemplo1/conteudo?q=relatorio"))
    await caso(G, rota, "projeto sem pasta ligada", await central.master("GET", "/api/projetos/p_exemplo2/conteudo?q=x"))
    await caso(G, rota, "anonimo", await central.anonimo("GET", "/api/projetos/p_exemplo1/conteudo?q=x"))
  })

  it("POST /api/projetos/:id/abrir", async () => {
    const rota = { rota: "POST /api/projetos/:id/abrir" }
    const url = "/api/projetos/p_exemplo1/abrir"
    // na nuvem "abrir" devolve o link do SharePoint (o Explorer só abre no PC)
    await caso(G, rota, "sem arquivo abre a pasta", await central.master("POST", url, {}))
    await caso(G, rota, "arquivo do Office", await central.master("POST", url, { rel: "Docs\\Relatorio.docx" }))
    await caso(G, rota, "arquivo marcado na pasta", await central.master("POST", url, { rel: "Leiame.txt", mostrar: true }))
    await caso(G, rota, "caminho que sai da pasta", await central.master("POST", url, { rel: "..\\X" }))
    await caso(G, rota, "pasta sem link do SharePoint", await central.master("POST", "/api/projetos/p_exemplo3/abrir", {}))
    await caso(G, rota, "projeto sem pasta ligada", await central.master("POST", "/api/projetos/p_exemplo2/abrir", {}))
    await caso(G, rota, "projeto inexistente", await central.master("POST", "/api/projetos/p_naoexiste/abrir", {}))
    await caso(G, rota, "corpo que nao e JSON", await comMensagemGenerica(await central.master("POST", url, "{ruim")))
    await caso(G, rota, "leitor recebe 403", await leitor("POST", url, {}))
    await caso(G, rota, "anonimo", await central.anonimo("POST", url, {}))
  })

  it("GET /api/projetos/:id/cronograma", async () => {
    const rota = { rota: "GET /api/projetos/:id/cronograma" }
    await caso(G, rota, "resumo da ultima coleta", await central.master("GET", "/api/projetos/p_exemplo1/cronograma"))
    await caso(G, rota, "coleta com erro para o arquivo", await central.master("GET", "/api/projetos/p_exemplo3/cronograma"))
    await caso(G, rota, "projeto sem cronograma ligado", await central.master("GET", "/api/projetos/p_exemplo2/cronograma"))
    await caso(G, rota, "projeto inexistente", await central.master("GET", "/api/projetos/p_naoexiste/cronograma"))
    await caso(G, rota, "anonimo", await central.anonimo("GET", "/api/projetos/p_exemplo1/cronograma"))
  })
})

describe.skipIf(PULAR)("GreenDocs pela ponte sem chave", () => {
  // a ponte da nuvem não tem chave nos testes: o pedido ao PC falha na hora, sem rede
  it("GET /api/projetos/:id/greendocs-desenhos", async () => {
    const rota = { rota: "GET /api/projetos/:id/greendocs-desenhos" }
    await caso(G, rota, "ponte sem chave", await central.master("GET", "/api/projetos/p_exemplo1/greendocs-desenhos"))
    await caso(G, rota, "projeto sem pasta ligada", await central.master("GET", "/api/projetos/p_exemplo2/greendocs-desenhos"))
    await caso(G, rota, "projeto inexistente", await central.master("GET", "/api/projetos/p_naoexiste/greendocs-desenhos"))
    await caso(G, rota, "anonimo", await central.anonimo("GET", "/api/projetos/p_exemplo1/greendocs-desenhos"))
  })

  it("POST /api/projetos/:id/greendocs-desenhos", async () => {
    const rota = { rota: "POST /api/projetos/:id/greendocs-desenhos" }
    const url = "/api/projetos/p_exemplo1/greendocs-desenhos"
    await caso(G, rota, "ponte sem chave", await central.master("POST", url, { docIds: [101, 102] }))
    await caso(G, rota, "sem documentos", await central.master("POST", url, { docIds: [] }))
    await caso(G, rota, "docIds nao e lista", await central.master("POST", url, { docIds: "101" }))
    await caso(G, rota, "projeto sem pasta ligada", await central.master("POST", "/api/projetos/p_exemplo2/greendocs-desenhos", { docIds: [101] }))
    await caso(G, rota, "projeto inexistente", await central.master("POST", "/api/projetos/p_naoexiste/greendocs-desenhos", { docIds: [101] }))
    await caso(G, rota, "leitor recebe 403", await leitor("POST", url, { docIds: [101] }))
    await caso(G, rota, "anonimo", await central.anonimo("POST", url, { docIds: [101] }))
  })

  it("GET /api/projetos/:id/greendocs-andamento", async () => {
    const rota = { rota: "GET /api/projetos/:id/greendocs-andamento" }
    await caso(G, rota, "sem download em andamento", await central.master("GET", "/api/projetos/p_exemplo1/greendocs-andamento"))
    await caso(G, rota, "projeto sem pasta ligada", await central.master("GET", "/api/projetos/p_exemplo2/greendocs-andamento"))
    await caso(G, rota, "projeto inexistente", await central.master("GET", "/api/projetos/p_naoexiste/greendocs-andamento"))
    await caso(G, rota, "anonimo", await central.anonimo("GET", "/api/projetos/p_exemplo1/greendocs-andamento"))
  })
})

describe.skipIf(PULAR)("gravações do projeto", () => {
  it("POST /api/projetos/:id/arquivo", async () => {
    const rota = { rota: "POST /api/projetos/:id/arquivo" }
    const url = "/api/projetos/p_exemplo1/arquivo"
    const corpo = { nome: "Anotacao.txt", base64: Buffer.from("texto de teste").toString("base64") }
    // na nuvem não há pasta para gravar
    await caso(G, rota, "na nuvem nao ha onde gravar", await central.master("POST", url, corpo))
    await caso(G, rota, "projeto sem pasta ligada", await central.master("POST", "/api/projetos/p_exemplo2/arquivo", corpo))
    await caso(G, rota, "projeto inexistente", await central.master("POST", "/api/projetos/p_naoexiste/arquivo", corpo))
    await caso(G, rota, "leitor recebe 403", await leitor("POST", url, corpo))
    await caso(G, rota, "anonimo", await central.anonimo("POST", url, corpo))
  })

  it("POST /api/projetos/:id/ata-implantacao", async () => {
    const rota = { rota: "POST /api/projetos/:id/ata-implantacao" }
    const url = "/api/projetos/p_exemplo1/ata-implantacao"
    // o modelo da ata fica na pasta da marca (fora do repositório): sem ele a geração falha, e a mensagem leva o caminho da máquina
    await caso(G, rota, "sem o modelo da ata", await semCaminho(await central.master("POST", url, { celulas: {}, hoje: "2026-01-12" })))
    await caso(G, rota, "projeto sem pasta ligada", await central.master("POST", "/api/projetos/p_exemplo2/ata-implantacao", { celulas: {} }))
    await caso(G, rota, "projeto inexistente", await central.master("POST", "/api/projetos/p_naoexiste/ata-implantacao", { celulas: {} }))
    await caso(G, rota, "leitor recebe 403", await leitor("POST", url, { celulas: {} }))
    await caso(G, rota, "anonimo", await central.anonimo("POST", url, { celulas: {} }))
  })

  it("PUT /api/projetos/:id/organograma", async () => {
    const rota = { rota: "PUT /api/projetos/:id/organograma" }
    const url = "/api/projetos/p_exemplo1/organograma"
    const organograma = {
      pessoas: [
        { id: "u_exemplo2", nome: "Pessoa Teste 2", cargo: "Consultor de Projeto" },
        { id: "u_exemplo1", nome: "Pessoa Teste 1", cargo: "Projetista", reportaA: "u_exemplo2", ajuste: { dx: 8, dy: 16 } },
        { id: "tmp_nova", nome: "Pessoa Nova do Organograma", cargo: "Projetista", empresa: "Empresa Exemplo", reportaA: "u_exemplo2" },
      ],
    }
    const antes = await (await central.master("GET", "/api/pessoas")).json()
    const ok = await caso(G, rota, "equipe vinda do organograma", await central.master("PUT", url, organograma))
    expect(ok.status).toBe(200)
    await caso(G, { rota: "GET /api/:colecao/:id" }, "projeto com a equipe nova", await central.master("GET", "/api/projetos/p_exemplo1"))
    const depois = await (await central.master("GET", "/api/pessoas")).json()
    expect(depois.registros.length).toBe(antes.registros.length + 1)
    const nova = depois.registros.find(p => p.nome === "Pessoa Nova do Organograma")
    expect(nova.origem).toBe("organograma")
    await caso(G, rota, "mesma equipe de novo nao duplica pessoa", await central.master("PUT", url, organograma))
    expect((await (await central.master("GET", "/api/pessoas")).json()).registros.length).toBe(depois.registros.length)
    await caso(G, rota, "sem pessoas esvazia a equipe", await central.master("PUT", url, {}))
    await caso(G, rota, "projeto inexistente", await central.master("PUT", "/api/projetos/p_naoexiste/organograma", organograma))
    await caso(G, rota, "corpo que nao e JSON", await comMensagemGenerica(await central.master("PUT", url, "{ruim")))
    await caso(G, rota, "leitor recebe 403", await leitor("PUT", url, organograma))
    await caso(G, rota, "anonimo", await central.anonimo("PUT", url, organograma))
  })
})
