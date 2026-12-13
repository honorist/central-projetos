// Casos do grupo ia: qual IA responde e o uso, "melhorar texto", texto para a diretoria, sugestão de resposta de e-mail,
// resumo de FAST e as ajudas de IA da APP.
//
// Não há chave de IA no cofre (nunca se grava uma) e a saída para a internet está bloqueada. Sem chave, a regra de
// cada tarefa cai no Claude Code deste PC, e o CLAUDE_EXE do teste aponta para um arquivo inexistente: o servidor
// responde 502 com `erro` em texto. A mensagem em si não entra no contrato. A sugestão de resposta lê o e-mail pelo Outlook
// (motor ausente) antes de chegar à IA: a mensagem vem do cscript e fica só o fato de haver texto de erro.
// Nenhum caso tem caminho feliz de IA: só validação, erro de IA ausente e o resumo de FAST já guardado.
import fs from "node:fs"
import path from "node:path"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { subir } from "../lancador.mjs"
import { caso, entrarComo, ler, pularGrupo } from "../ajuda.mjs"

vi.setConfig({ testTimeout: 120000 })
const G = "ia"
const PULAR = pularGrupo(G)
let central
let leitor

const dormir = ms => new Promise(ok => setTimeout(ok, ms))

/** Transforma um valor em Response JSON para o caso() conferir (quando só parte da resposta importa). */
const como = (status, corpo) => new Response(JSON.stringify(corpo), { status, headers: { "content-type": "application/json" } })

/**
 * Erro de IA ausente: o texto da mensagem vem do sistema operacional e do runtime (não entra no contrato), então ficam
 * o status, se `erro` veio como texto não vazio e as chaves da resposta (como em agenda.test.mjs).
 */
async function erroDaIa(r) {
  const lida = await ler(r)
  return como(lida.status, { erroEmTexto: typeof lida.corpo?.erro === "string" && lida.corpo.erro.length > 0, chaves: lida.corpo && typeof lida.corpo === "object" ? Object.keys(lida.corpo).sort() : null })
}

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

// ------------------------------------------------------------------------------------------------ qual IA e uso

describe.skipIf(PULAR)("qual IA responde", () => {
  it("GET /api/ia/qual", async () => {
    const rota = { rota: "GET /api/ia/qual" }
    await caso(G, rota, "sem chave no cofre, responde o Claude", await central.master("GET", "/api/ia/qual"))
    await caso(G, rota, "leitor", await leitor("GET", "/api/ia/qual"))
    await caso(G, rota, "anonimo", await central.anonimo("GET", "/api/ia/qual"))
  })

  it("GET /api/ia/uso", async () => {
    const rota = { rota: "GET /api/ia/uso" }
    await caso(G, rota, "sem uso registrado", await central.master("GET", "/api/ia/uso"))
    await caso(G, rota, "anonimo", await central.anonimo("GET", "/api/ia/uso"))
  })
})

// ------------------------------------------------------------------------------------------------ textos

describe.skipIf(PULAR)("melhorar texto e diretoria", () => {
  it("POST /api/ia/melhorar", async () => {
    const rota = { rota: "POST /api/ia/melhorar" }
    const url = "/api/ia/melhorar"
    await caso(G, rota, "sem html", await central.master("POST", url, {}))
    await caso(G, rota, "html so com espacos", await central.master("POST", url, { html: "   " }))
    await caso(G, rota, "html que nao e texto", await central.master("POST", url, { html: 42 }))
    await caso(G, rota, "html longo demais", await central.master("POST", url, { html: "a".repeat(60001) }))
    await caso(G, rota, "Claude ausente neste PC", await erroDaIa(await central.master("POST", url, { html: "<p>Texto de teste</p>" })))
    await caso(G, rota, "leitor recebe 403", await leitor("POST", url, { html: "<p>x</p>" }))
    await caso(G, rota, "anonimo", await central.anonimo("POST", url, { html: "<p>x</p>" }))
  })

  it("POST /api/texto/diretoria", async () => {
    const rota = { rota: "POST /api/texto/diretoria" }
    const url = "/api/texto/diretoria"
    await caso(G, rota, "campo invalido", await central.master("POST", url, { campo: "naoexiste", texto: "x" }))
    await caso(G, rota, "sem campo", await central.master("POST", url, { texto: "x" }))
    await caso(G, rota, "sem texto", await central.master("POST", url, { campo: "destaque" }))
    await caso(G, rota, "texto longo demais", await central.master("POST", url, { campo: "destaque", texto: "a".repeat(4001) }))
    await caso(G, rota, "Claude ausente neste PC", await erroDaIa(await central.master("POST", url, { campo: "entregas", texto: "Entrega de teste" })))
    await caso(G, rota, "leitor recebe 403", await leitor("POST", url, { campo: "destaque", texto: "x" }))
    await caso(G, rota, "anonimo", await central.anonimo("POST", url, { campo: "destaque", texto: "x" }))
  })
})

// ------------------------------------------------------------------------------------------------ sugestão de resposta

describe.skipIf(PULAR)("sugestao de resposta de e-mail", () => {
  it("GET /api/resposta/:id", async () => {
    const rota = { rota: "GET /api/resposta/:id" }
    await caso(G, rota, "sem pedido anterior", await central.master("GET", "/api/resposta/email-de-teste"))
    await caso(G, rota, "anonimo", await central.anonimo("GET", "/api/resposta/email-de-teste"))
    // depois do POST (abaixo) o estado guardado em memoria aparece aqui: coberto no caso do POST
  })

  it("POST /api/resposta/:id", async () => {
    const rota = { rota: "POST /api/resposta/:id" }
    // o servidor le o e-mail no Outlook (ausente): a sugestao nasce em erro e a rota responde 202 com esse estado
    const r = await ler(await central.master("POST", "/api/resposta/email-de-teste"))
    await caso(G, rota, "Outlook ausente (202 com a sugestao em erro)", como(r.status, { estado: r.corpo?.estado, texto: r.corpo?.texto, erroEmTexto: typeof r.corpo?.erro === "string" && r.corpo.erro.length > 0, inicioEmTexto: typeof r.corpo?.inicio === "string", chaves: Object.keys(r.corpo ?? {}).sort() }))
    const g = await ler(await central.master("GET", "/api/resposta/email-de-teste"))
    await caso(G, rota, "o GET guarda o estado da sugestao", como(g.status, { estado: g.corpo?.estado, texto: g.corpo?.texto, erroEmTexto: typeof g.corpo?.erro === "string" && g.corpo.erro.length > 0 }))
    await caso(G, rota, "outro id continua parado", await central.master("GET", "/api/resposta/outro-email"))
    await caso(G, rota, "leitor recebe 403", await leitor("POST", "/api/resposta/email-de-teste"))
    await caso(G, rota, "anonimo", await central.anonimo("POST", "/api/resposta/email-de-teste"))
  })
})

// ------------------------------------------------------------------------------------------------ resumo de FAST

describe.skipIf(PULAR)("resumo de FAST", () => {
  it("GET /api/resumo-fast/:numero", async () => {
    const rota = { rota: "GET /api/resumo-fast/:numero" }
    await caso(G, rota, "nada guardado", await central.master("GET", "/api/resumo-fast/901"))
    await caso(G, rota, "numero que nao e numero", await central.master("GET", "/api/resumo-fast/abc"))
    await caso(G, rota, "anonimo", await central.anonimo("GET", "/api/resumo-fast/901"))
    // resumo guardado de uma rodada anterior: o GET devolve o arquivo como esta
    plantar("resumos-fast/902.json", { texto: "Resumo inventado do estudo.", geradoEm: "2026-01-11T10:00:00.000Z" })
    await esperarAte(() => central.master("GET", "/api/resumo-fast/902"), l => l.corpo?.texto)
    await caso(G, rota, "resumo guardado", await central.master("GET", "/api/resumo-fast/902"))
    await caso(G, rota, "leitor ve o resumo guardado", await leitor("GET", "/api/resumo-fast/902"))
  })

  it("POST /api/resumo-fast/:numero", async () => {
    const rota = { rota: "POST /api/resumo-fast/:numero" }
    await caso(G, rota, "FAST fora da ultima coleta", await central.master("POST", "/api/resumo-fast/901"))
    // coleta do EngV10 inventada com tres FASTs: um sem texto nenhum e um com descricao, e o 902 ja resumido
    plantar("integracoes/engv10/ultimo.json", {
      data: "2026-01-11", coletadoEm: "2026-01-11T10:00:00.000Z",
      fasts: [
        { numero: 903, titulo: "Estudo sem texto" },
        { numero: 904, titulo: "Estudo com escopo", descricao: "Escopo inventado para o teste.", businessCase: { secoes: [] } },
        { numero: 902, titulo: "Estudo ja resumido", descricao: "Escopo inventado." },
      ],
    })
    await esperarAte(() => central.master("GET", "/api/integracoes/engv10"), l => l.corpo?.fasts?.length === 3)
    await caso(G, rota, "FAST sem business case nem descricao", await central.master("POST", "/api/resumo-fast/903"))
    await caso(G, rota, "Claude ausente neste PC", await erroDaIa(await central.master("POST", "/api/resumo-fast/904")))
    await caso(G, rota, "refazer tambem pede a IA", await erroDaIa(await central.master("POST", "/api/resumo-fast/902?refazer=1")))
    // sem refazer, o resumo guardado volta sem chamar a IA (caminho que funciona sem fonte externa)
    await caso(G, rota, "devolve o resumo guardado", await central.master("POST", "/api/resumo-fast/902"))
    await caso(G, rota, "numero que nao e numero", await central.master("POST", "/api/resumo-fast/abc"))
    await caso(G, rota, "leitor recebe 403", await leitor("POST", "/api/resumo-fast/902"))
    await caso(G, rota, "anonimo", await central.anonimo("POST", "/api/resumo-fast/902"))
    // nada novo foi guardado pelos pedidos que falharam
    await caso(G, rota, "resumo do 904 continua sem existir", await central.master("GET", "/api/resumo-fast/904"))
  })
})

// ------------------------------------------------------------------------------------------------ APP com IA

describe.skipIf(PULAR)("APP com IA", () => {
  it("POST /api/apps/ia/riscos", async () => {
    const rota = { rota: "POST /api/apps/ia/riscos" }
    const url = "/api/apps/ia/riscos"
    await caso(G, rota, "sem atividade", await central.master("POST", url, {}))
    await caso(G, rota, "atividade so com espacos", await central.master("POST", url, { atividade: "   " }))
    await caso(G, rota, "atividade longa demais", await central.master("POST", url, { atividade: "a".repeat(12001) }))
    await caso(G, rota, "corpo que nao e objeto", await central.master("POST", url, "42"))
    await caso(G, rota, "corpo que nao e JSON", await central.master("POST", url, "{ruim"))
    await caso(G, rota, "Claude ausente neste PC", await erroDaIa(await central.master("POST", url, { atividade: "Trocar uma valvula de teste" })))
    await caso(G, rota, "APP inexistente nao muda o resultado", await erroDaIa(await central.master("POST", url, { appId: "app_naoexiste", atividade: "Trocar uma valvula de teste" })))
    await caso(G, rota, "leitor recebe 403", await leitor("POST", url, { atividade: "x" }))
    await caso(G, rota, "anonimo", await central.anonimo("POST", url, { atividade: "x" }))
  })

  it("POST /api/apps/ia/melhorar", async () => {
    const rota = { rota: "POST /api/apps/ia/melhorar" }
    const url = "/api/apps/ia/melhorar"
    await caso(G, rota, "sem linha", await central.master("POST", url, {}))
    await caso(G, rota, "linha sem problema", await central.master("POST", url, { linha: { etapa: "Etapa de teste" } }))
    await caso(G, rota, "problema so com espacos", await central.master("POST", url, { linha: { problema: "  " } }))
    await caso(G, rota, "corpo que nao e objeto", await central.master("POST", url, "42"))
    await caso(G, rota, "Claude ausente neste PC", await erroDaIa(await central.master("POST", url, { linha: { etapa: "Etapa de teste", problema: "Queda de material", causa: "", acao: "" } })))
    await caso(G, rota, "leitor recebe 403", await leitor("POST", url, { linha: { problema: "x" } }))
    await caso(G, rota, "anonimo", await central.anonimo("POST", url, { linha: { problema: "x" } }))
  })
})
