// Casos do grupo sistema: configuração pública, versões, auditoria, PCs, diagnóstico, saúde, sessões, séries, abrir o SAP,
// cofre de credenciais, arquivos da marca e os arquivos do front (página inicial, assets e caminhos do front).
//
// Cofre: só se lê, se valida e se testa o acesso (master, comum, anônimo). A única gravação é a do sistema "sap" com
// campos que NÃO são segredo (usuário e mandante, textos inventados). Nenhuma senha ou chave é guardada: GROQ_API_KEY,
// EngV10, Zeev, Rainbow e GreenDocs nunca recebem valor, então "Testar" para na checagem de campo faltando, antes de qualquer
// rede (e o proxy morto do lançador barraria a saída de qualquer jeito). O campo "usuario" do SAP só entra no ambiente do
// coletor do SAP, que não roda aqui, e o campo guardado em texto evita o PowerShell que cifra segredos no Windows.
//
// Processos filho: GET /api/diagnostico (reg, tasklist, schtasks: só leitura do PC) e POST /api/sessoes/zeev/entrar (tenta
// subir o login manual do Zeev numa pasta que não existe: o spawn falha na hora, sem processo e sem janela).
// Sem caminho feliz: POST /api/sap/abrir (o servidor de teste é o da nuvem e a ponte não está configurada: 409).
// Fora do grupo: PTAX e o que busca em olinda.bcb.gov.br nunca é chamado.
import fs from "node:fs"
import path from "node:path"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { subir } from "../lancador.mjs"
import { SISTEMAS_SO_PC } from "../listas.mjs"
import { caso, casoComTipo, comMensagemGenerica, entrarComo, ler, pularGrupo } from "../ajuda.mjs"

vi.setConfig({ testTimeout: 120000 })
const G = "sistema"
const PULAR = pularGrupo(G)
// PNG de 1 pixel
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64")
let central
let tmp
let leitor

const dormir = ms => new Promise(ok => setTimeout(ok, ms))
/** Transforma um valor em Response JSON para o caso() conferir (quando só parte da resposta importa). */
const como = (status, corpo) => new Response(JSON.stringify(corpo), { status, headers: { "content-type": "application/json" } })

/** Erro do runtime (módulo não encontrado) nunca entra na referência: só se há `erro` em texto. */
async function erroEmTexto(r) {
  const lida = await ler(r)
  return como(lida.status, { erroEmTexto: typeof lida.corpo?.erro === "string" && lida.corpo.erro.length > 0, chaves: lida.corpo && typeof lida.corpo === "object" ? Object.keys(lida.corpo).sort() : null })
}

/** Espera por sondagem (sem pausa fixa): repete `ler` até `serve` aceitar o valor. */
async function esperarAte(ler_, serve, aviso) {
  for (let i = 0; i < 100; i++) {
    const v = await ler_()
    if (serve(v)) return v
    await dormir(100)
  }
  throw new Error(aviso)
}

function plantar(arquivoRelativo, dados) {
  const alvo = path.join(central.dados, ...arquivoRelativo.split("/"))
  fs.mkdirSync(path.dirname(alvo), { recursive: true })
  fs.writeFileSync(alvo, JSON.stringify(dados, null, 2) + "\n", "utf8")
}

// Sistemas que só existem no cofre do PC (Windows): ficam fora do contrato comum e têm casos próprios por plataforma.
const SO_PC = SISTEMAS_SO_PC

/**
 * O resumo do cofre sem o caminho do arquivo (muda a cada rodada) e sem a cifra (só existe fora do Windows). Neutro de plataforma:
 * a dica do backup muda entre Windows e Linux, então dela fica só "é texto". Os sistemas viram um mapa por id (o campo id seria
 * mascarado pela normalização e os nomes dos sistemas ficariam fora do contrato).
 */
async function resumoDoCofre(r) {
  const lida = await ler(r)
  if (lida.status !== 200) return como(lida.status, lida.corpo)
  const { arquivo, cifra: _cifra, sistemas, ...resto } = lida.corpo
  const mapa = Object.fromEntries(sistemas.filter(x => !SO_PC.includes(x.id)).map(({ id, dica, ...s }) => [id, id === "backup" ? { ...s, dicaEmTexto: typeof dica === "string" && dica.length > 0 } : { ...s, dica }]))
  return como(lida.status, { arquivoEmTexto: typeof arquivo === "string" && arquivo.length > 0, ...resto, sistemas: mapa })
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

// ------------------------------------------------------------------------------------------------ leitura do estado

describe.skipIf(PULAR)("estado do sistema", () => {
  it("GET /api/config", async () => {
    const rota = { rota: "GET /api/config" }
    await caso(G, rota, "master", await central.master("GET", "/api/config"))
    await caso(G, rota, "comum", await central.comum("GET", "/api/config"))
    await caso(G, rota, "leitor", await leitor("GET", "/api/config"))
    await caso(G, rota, "anonimo", await central.anonimo("GET", "/api/config"))
  })

  it("GET /api/saude", async () => {
    const rota = { rota: "GET /api/saude" }
    // nenhuma coleta rodou e não há snapshot: tudo vazio, uma entrada por fonte
    await caso(G, rota, "master, nada coletado", await central.master("GET", "/api/saude"))
    await caso(G, rota, "leitor", como((await leitor("GET", "/api/saude")).status, null))
    await caso(G, rota, "anonimo", await central.anonimo("GET", "/api/saude"))
  })

  it("GET /api/versoes", async () => {
    const rota = { rota: "GET /api/versoes" }
    const lida = await ler(await central.master("GET", "/api/versoes"))
    // os carimbos mudam a cada rodada: ficam os nomes das coleções e fontes e o tipo do valor
    await caso(G, rota, "master, forma", como(lida.status, { chaves: Object.keys(lida.corpo).sort(), todosNumeros: Object.values(lida.corpo).every(v => typeof v === "number") }))
    await caso(G, rota, "leitor", como((await leitor("GET", "/api/versoes")).status, null))
    await caso(G, rota, "anonimo", await central.anonimo("GET", "/api/versoes"))
  })

  it("GET /api/sessoes", async () => {
    const rota = { rota: "GET /api/sessoes" }
    // o vigia do Zeev só liga fora da nuvem e sem sessão salva não há aviso: lista vazia
    await caso(G, rota, "master", await central.master("GET", "/api/sessoes"))
    await caso(G, rota, "leitor", como((await leitor("GET", "/api/sessoes")).status, null))
    await caso(G, rota, "anonimo", await central.anonimo("GET", "/api/sessoes"))
  })

  it("GET /api/pcs", async () => {
    const rota = { rota: "GET /api/pcs" }
    // o servidor grava o estado deste PC logo depois de subir
    const lista = await esperarAte(async () => (await ler(await central.master("GET", "/api/pcs"))).corpo, l => Array.isArray(l) && l.length > 0, "o PC não apareceu em /api/pcs")
    // nome do PC, horários e memória mudam: fica a forma do registro e quem é "este" PC
    await caso(G, rota, "master, forma", como(200, { quantos: lista.length, chaves: Object.keys(lista[0]).sort(), primeiroEhEste: lista[0].este === true, nomeEmTexto: typeof lista[0].pc === "string" && lista[0].pc.length > 0 }))
    await caso(G, rota, "leitor", como((await leitor("GET", "/api/pcs")).status, null))
    await caso(G, rota, "anonimo", await central.anonimo("GET", "/api/pcs"))
  })

  it("GET /api/series/sap e /api/series/greendocs", async () => {
    const sap = { rota: "GET /api/series/sap" }
    const gd = { rota: "GET /api/series/greendocs" }
    await caso(G, sap, "master, sem snapshot", await central.master("GET", "/api/series/sap"))
    await caso(G, gd, "master, sem snapshot", await central.master("GET", "/api/series/greendocs"))
    await caso(G, sap, "anonimo", await central.anonimo("GET", "/api/series/sap"))
    await caso(G, gd, "anonimo", await central.anonimo("GET", "/api/series/greendocs"))
    await caso(G, sap, "leitor", await leitor("GET", "/api/series/sap"))
    await caso(G, gd, "leitor", await leitor("GET", "/api/series/greendocs"))

    // um snapshot de cada fonte, plantado numa data antiga (dado inventado); a série só lê o que está no disco, sem câmbio da rede
    plantar("integracoes/sap/2026-01-05.json", {
      data: "2026-01-05", cambio: 5.5,
      peps: [{ pep: "PEP-EXEMPLO-1", budget: 1000, real: 100, compromisso: 50, saldo: 850, moeda: "BRL" }],
      rcs: [{ rc: "1000001", item: "10", pep: "PEP-EXEMPLO-1", descricao: "RC de exemplo", valorUsd: 10, pendentes: 1, aguardando: 0, pedido: "", eliminada: false, statusMe5a: "Lib 2" }],
      contratos: [{ contrato: "4600000001", valorFixado: 1500, totalPedidos: 2, aFornecer: 700, validadeFim: "2027-01-01" }],
    })
    plantar("integracoes/greendocs/2026-01-05.json", { data: "2026-01-05", itens: [] })
    await esperarAte(async () => (await ler(await central.master("GET", "/api/integracoes/sap/historico"))).corpo, l => Array.isArray(l) && l.includes("2026-01-05"), "o snapshot do SAP não foi visto")
    await esperarAte(async () => (await ler(await central.master("GET", "/api/integracoes/greendocs/historico"))).corpo, l => Array.isArray(l) && l.includes("2026-01-05"), "o snapshot do GreenDocs não foi visto")
    await caso(G, sap, "master, um dia plantado", await central.master("GET", "/api/series/sap"))
    // a série do GreenDocs tem um ponto por semana até hoje, mas todas caem no mesmo snapshot: um ponto só
    await caso(G, gd, "master, um dia plantado", await central.master("GET", "/api/series/greendocs"))
  })
})

// ------------------------------------------------------------------------------------------------ ações sem efeito fora da máquina

describe.skipIf(PULAR)("ações do menu", () => {
  it("POST /api/sap/abrir", async () => {
    const rota = { rota: "POST /api/sap/abrir" }
    // o servidor de teste é o da nuvem (CENTRAL_PONTE_NUVEM=1) e a chave da ponte não foi gerada: o SAP só abriria no PC pela ponte
    await caso(G, rota, "master, sem ponte", await central.master("POST", "/api/sap/abrir", {}))
    await caso(G, rota, "comum, sem ponte", await central.comum("POST", "/api/sap/abrir", {}))
    await caso(G, rota, "leitor", await leitor("POST", "/api/sap/abrir", {}))
    await caso(G, rota, "anonimo", await central.anonimo("POST", "/api/sap/abrir", {}))
  })

  it("POST /api/sessoes/zeev/entrar", async () => {
    const rota = { rota: "POST /api/sessoes/zeev/entrar" }
    // tenta subir o login manual do Zeev na pasta do MCP (inexistente aqui): o erro do spawn é engolido e a rota responde "iniciado"
    await caso(G, rota, "master", await central.master("POST", "/api/sessoes/zeev/entrar", {}))
    await caso(G, rota, "leitor", await leitor("POST", "/api/sessoes/zeev/entrar", {}))
    await caso(G, rota, "anonimo", await central.anonimo("POST", "/api/sessoes/zeev/entrar", {}))
  })
})

// ------------------------------------------------------------------------------------------------ cofre de credenciais

describe.skipIf(PULAR)("credenciais", () => {
  it("GET /api/credenciais", async () => {
    const rota = { rota: "GET /api/credenciais" }
    // ver o resumo é de todos; nenhum valor secreto aparece nele
    await caso(G, rota, "master, cofre vazio", await resumoDoCofre(await central.master("GET", "/api/credenciais")))
    await caso(G, rota, "comum", como((await central.comum("GET", "/api/credenciais")).status, null))
    await caso(G, rota, "leitor", como((await leitor("GET", "/api/credenciais")).status, null))
    await caso(G, rota, "anonimo", await central.anonimo("GET", "/api/credenciais"))
  })

  it.skipIf(process.platform !== "win32")("sistemas so do PC aparecem no cofre no Windows", async () => {
    expect(SO_PC.length).toBeGreaterThan(0)
    const ids = (await ler(await central.master("GET", "/api/credenciais"))).corpo.sistemas.map(x => x.id)
    for (const id of SO_PC) expect(ids).toContain(id)
  })

  it.skipIf(process.platform === "win32")("sistemas so do PC nao aparecem no cofre fora do Windows", async () => {
    const ids = (await ler(await central.master("GET", "/api/credenciais"))).corpo.sistemas.map(x => x.id)
    for (const id of SO_PC) expect(ids).not.toContain(id)
  })

  it("PUT /api/credenciais/:id", async () => {
    const rota = { rota: "PUT /api/credenciais/:id" }
    // só o master grava
    await caso(G, rota, "comum", await central.comum("PUT", "/api/credenciais/sap", { valores: { usuario: "usuario-exemplo" } }))
    await caso(G, rota, "leitor", await leitor("PUT", "/api/credenciais/sap", { valores: { usuario: "usuario-exemplo" } }))
    await caso(G, rota, "anonimo", await central.anonimo("PUT", "/api/credenciais/sap", { valores: { usuario: "usuario-exemplo" } }))
    // validação
    await caso(G, rota, "sistema desconhecido", await central.master("PUT", "/api/credenciais/naoexiste", { valores: {} }))
    await caso(G, rota, "nome herdado do objeto nao vale", await central.master("PUT", "/api/credenciais/constructor", { valores: {} }))
    await caso(G, rota, "valores que nao e objeto", await central.master("PUT", "/api/credenciais/sap", { valores: ["usuario-exemplo"] }))
    await caso(G, rota, "corpo que nao e JSON", await comMensagemGenerica(await central.master("PUT", "/api/credenciais/sap", "{ isto nao e json")))
    // grava campos que não são segredo (nenhuma senha, nenhuma chave): o resumo mostra o valor de campo comum
    await caso(G, rota, "master grava usuario e mandante do SAP", await resumoDoCofre(await central.master("PUT", "/api/credenciais/sap", { valores: { usuario: "usuario-exemplo", mandante: "100" } })))
    await caso(G, { rota: "GET /api/credenciais" }, "master, depois de gravar o SAP", await resumoDoCofre(await central.master("GET", "/api/credenciais")))
    // campo de texto vazio apaga só ele; sem `valores` nada muda
    await caso(G, rota, "master apaga so o mandante", await resumoDoCofre(await central.master("PUT", "/api/credenciais/sap", { valores: { mandante: "" } })))
    await caso(G, rota, "master sem valores nao muda nada", await resumoDoCofre(await central.master("PUT", "/api/credenciais/sap", {})))
    // um valor que não é texto é ignorado
    await caso(G, rota, "master com valor que nao e texto", await resumoDoCofre(await central.master("PUT", "/api/credenciais/sap", { valores: { sistema: 123 } })))
  })

  it("POST /api/credenciais/:id/testar", async () => {
    const rota = { rota: "POST /api/credenciais/:id/testar" }
    await caso(G, rota, "comum", await central.comum("POST", "/api/credenciais/sap/testar", {}))
    await caso(G, rota, "leitor", await leitor("POST", "/api/credenciais/sap/testar", {}))
    await caso(G, rota, "anonimo", await central.anonimo("POST", "/api/credenciais/sap/testar", {}))
    // com o que está gravado (usuário do SAP, sem senha): o SAP só se testa na coleta
    await caso(G, rota, "master, sap", await central.master("POST", "/api/credenciais/sap/testar", {}))
    // sem credencial gravada: para na checagem de campo faltando, antes de qualquer rede
    await caso(G, rota, "master, engv10 sem credencial", await central.master("POST", "/api/credenciais/engv10/testar", {}))
    await caso(G, rota, "master, greendocs sem credencial", await central.master("POST", "/api/credenciais/greendocs/testar", {}))
    await caso(G, rota, "master, demandas sem credencial", await central.master("POST", "/api/credenciais/demandas/testar", {}))
    await caso(G, rota, "master, groq sem chave", await central.master("POST", "/api/credenciais/groq/testar", {}))
    await caso(G, rota, "master, backup sem senha", await central.master("POST", "/api/credenciais/backup/testar", {}))
    await caso(G, rota, "master, ponte", await central.master("POST", "/api/credenciais/ponte/testar", {}))
    // nome que não é de sistema nenhum recebe a resposta genérica, sem erro
    await caso(G, rota, "master, sistema desconhecido", await central.master("POST", "/api/credenciais/naoexiste/testar", {}))
    // o Zeev importa o módulo de sessão do MCP (pasta isolada, inexistente): erro 400 com texto do runtime, fora da referência
    await caso(G, rota, "master, zeev sem o MCP", await erroEmTexto(await central.master("POST", "/api/credenciais/zeev/testar", {})))
  })

  it("POST /api/credenciais/exportar e importar", async () => {
    const exportar = { rota: "POST /api/credenciais/exportar" }
    const importar = { rota: "POST /api/credenciais/importar" }
    await caso(G, exportar, "comum", await central.comum("POST", "/api/credenciais/exportar", { senha: "senha-do-backup-1" }))
    await caso(G, exportar, "leitor", await leitor("POST", "/api/credenciais/exportar", { senha: "senha-do-backup-1" }))
    await caso(G, exportar, "anonimo", await central.anonimo("POST", "/api/credenciais/exportar", { senha: "senha-do-backup-1" }))
    await caso(G, exportar, "senha curta", await central.master("POST", "/api/credenciais/exportar", { senha: "curta" }))
    await caso(G, exportar, "sem senha", await central.master("POST", "/api/credenciais/exportar", {}))
    // o arquivo cifrado muda a cada vez (sal, iv): fica a forma
    const r = await central.master("POST", "/api/credenciais/exportar", { senha: "senha-do-backup-1" })
    const lida = await ler(r)
    expect(lida.status).toBe(200)
    const a = lida.corpo.arquivo
    await caso(G, exportar, "master exporta", como(lida.status, {
      chaves: Object.keys(lida.corpo).sort(), chavesDoArquivo: Object.keys(a).sort(), tipo: a.tipo, versao: a.versao,
      cifradoEmTexto: ["sal", "iv", "tag", "dados"].every(k => typeof a[k] === "string" && a[k].length > 0),
    }))

    await caso(G, importar, "comum", await central.comum("POST", "/api/credenciais/importar", { senha: "senha-do-backup-1", arquivo: a }))
    await caso(G, importar, "leitor", await leitor("POST", "/api/credenciais/importar", { senha: "senha-do-backup-1", arquivo: a }))
    await caso(G, importar, "anonimo", await central.anonimo("POST", "/api/credenciais/importar", { senha: "senha-do-backup-1", arquivo: a }))
    await caso(G, importar, "arquivo que nao e backup", await central.master("POST", "/api/credenciais/importar", { senha: "senha-do-backup-1", arquivo: { tipo: "outro" } }))
    await caso(G, importar, "sem arquivo", await central.master("POST", "/api/credenciais/importar", { senha: "senha-do-backup-1" }))
    await caso(G, importar, "senha errada", await central.master("POST", "/api/credenciais/importar", { senha: "senha-errada-9", arquivo: a }))
    await caso(G, importar, "arquivo adulterado", await central.master("POST", "/api/credenciais/importar", { senha: "senha-do-backup-1", arquivo: { ...a, dados: Buffer.from("adulterado").toString("base64") } }))
    // ida e volta: o backup leva o usuário do SAP; apagado o sistema, restaurar traz de volta
    const guardado = await central.master("POST", "/api/credenciais/exportar", { senha: "senha-do-backup-1" })
    const arquivoComSap = (await ler(guardado)).corpo.arquivo
    await caso(G, { rota: "DELETE /api/credenciais/:id" }, "master apaga o SAP", await resumoDoCofre(await central.master("DELETE", "/api/credenciais/sap")))
    await caso(G, importar, "master restaura o backup", await resumoDoCofre(await central.master("POST", "/api/credenciais/importar", { senha: "senha-do-backup-1", arquivo: arquivoComSap })))
    await caso(G, { rota: "GET /api/credenciais" }, "master, depois de restaurar", await resumoDoCofre(await central.master("GET", "/api/credenciais")))
  })

  it("DELETE /api/credenciais/:id", async () => {
    const rota = { rota: "DELETE /api/credenciais/:id" }
    await caso(G, rota, "comum", await central.comum("DELETE", "/api/credenciais/sap"))
    await caso(G, rota, "leitor", await leitor("DELETE", "/api/credenciais/sap"))
    await caso(G, rota, "anonimo", await central.anonimo("DELETE", "/api/credenciais/sap"))
    await caso(G, rota, "sistema desconhecido", await central.master("DELETE", "/api/credenciais/naoexiste"))
    await caso(G, rota, "master apaga o SAP restaurado", await resumoDoCofre(await central.master("DELETE", "/api/credenciais/sap")))
    // sistema sem nada gravado: apagar de novo não dá erro
    await caso(G, rota, "master apaga de novo", await resumoDoCofre(await central.master("DELETE", "/api/credenciais/sap")))
    await caso(G, { rota: "GET /api/credenciais" }, "master, cofre vazio de novo", await resumoDoCofre(await central.master("GET", "/api/credenciais")))
  })

  it("GET /api/auditoria", async () => {
    const rota = { rota: "GET /api/auditoria" }
    // o que o cofre deixou na trilha (sem a hora). O servidor grava a trilha sem esperar, e as duas linhas de um mesmo pedido
    // ("escrita" e a ação) podem entrar em qualquer ordem: espera a trilha parar de crescer e compara em ordem canônica.
    const deCofre = e => e.acao?.startsWith("credencial-") || e.acao?.startsWith("cofre-") || (e.acao === "escrita" && e.rota?.startsWith("/api/credenciais"))
    let anterior = -1
    const lista = await esperarAte(async () => (await ler(await central.master("GET", "/api/auditoria"))).corpo, l => {
      const n = Array.isArray(l) ? l.filter(deCofre).length : -1
      const pronto = n === anterior && l.filter(e => e.acao === "credencial-apagada").length >= 3
      anterior = n
      return pronto
    }, "a trilha do cofre não chegou ao fim")
    const trilha = lista.filter(deCofre).map(({ quando: _q, ...resto }) => JSON.stringify(Object.fromEntries(Object.entries(resto).sort()))).sort().map(j => JSON.parse(j))
    await caso(G, rota, "master, trilha do cofre", como(200, trilha))
    // cada entrada tem a hora
    await caso(G, rota, "master, forma das entradas", como(200, { todasComHora: lista.every(e => typeof e.quando === "string"), todasComAcao: lista.every(e => typeof e.acao === "string") }))
    await caso(G, rota, "leitor", como((await leitor("GET", "/api/auditoria")).status, null))
    await caso(G, rota, "anonimo", await central.anonimo("GET", "/api/auditoria"))
  })

  it("GET /api/diagnostico", async () => {
    const rota = { rota: "GET /api/diagnostico" }
    // lê este PC (reg, tasklist, schtasks: processos filho só de leitura) e grava o resultado em dados/_pcs: demora alguns segundos
    const r = await central.master("GET", "/api/diagnostico")
    const lida = await ler(r)
    expect(lida.status).toBe(200)
    const itens = lida.corpo.itens
    // nome do PC, horário, caminhos e quais itens falham dependem da máquina: fica a forma
    await caso(G, rota, "master, forma", como(lida.status, {
      chaves: Object.keys(lida.corpo).sort(),
      okEFalhasCoerentes: typeof lida.corpo.ok === "boolean" && lida.corpo.falhas === itens.filter(i => i.ok === false).length && lida.corpo.ok === (lida.corpo.falhas === 0),
      itensComNomeEDetalhe: itens.length > 0 && itens.every(i => typeof i.nome === "string" && typeof i.detalhe === "string" && [true, false, null].includes(i.ok)),
      // as chaves extras de cada item mudam com a máquina (o que falha traz dica, o que é do Windows some no Linux): fica
      // só que nome, detalhe e ok estão em todos
      itensComChavesMinimas: itens.every(i => ["nome", "detalhe", "ok"].every(k => k in i)),
      primeirosNomes: itens.slice(0, 2).map(i => i.nome),
      pastaDeDadosOk: itens[1]?.ok === true,
    }))
    // a lista inteira dos itens, na ordem. Os nomes não trazem caminho nem nome do PC (esses ficam no detalhe). Fora da
    // lista só o que depende da máquina: os dois itens que só existem com o SAP GUI instalado e a senha dos sistemas que
    // só existem no cofre do PC Windows.
    const cofre = await (await central.master("GET", "/api/credenciais")).json()
    const soPc = new Set(cofre.sistemas.filter(x => SO_PC.includes(x.id)).map(x => `Senha no cofre: ${x.rotulo}`))
    const daMaquina = new Set(["SAP GUI Scripting ligado", "SAP Logon aberto agora", ...soPc])
    await caso(G, rota, "master, nomes dos itens em ordem", como(lida.status, itens.map(i => i.nome).filter(n => !daMaquina.has(n))))
    await caso(G, rota, "leitor", como((await leitor("GET", "/api/diagnostico")).status, null))
    await caso(G, rota, "anonimo", await central.anonimo("GET", "/api/diagnostico"))
  })
})

// ------------------------------------------------------------------------------------------------ marca e front

describe.skipIf(PULAR)("marca e arquivos do front", () => {
  it("GET /marca/:chave", async () => {
    const rota = { rota: "GET /marca/:chave" }
    /** Imagem: status, tipo, cache, cabeçalho de segurança, primeiros bytes do PNG e se tem corpo (nunca o arquivo inteiro). */
    const imagem = async r => {
      const buf = Buffer.from(await r.arrayBuffer())
      return como(r.status, { tipo: r.headers.get("content-type"), cache: r.headers.get("cache-control"), nosniff: r.headers.get("x-content-type-options"), inicio: buf.subarray(0, 4).toString("hex"), maiorQueZero: buf.length > 0 })
    }
    // a pasta da marca é isolada (não existe): a chave configurada sem arquivo é 404
    await caso(G, rota, "chave configurada sem o arquivo", await central.master("GET", "/marca/logo"))
    await caso(G, rota, "chave que nao esta na configuracao", await central.master("GET", "/marca/naoexiste"))
    await caso(G, rota, "anonimo", await central.anonimo("GET", "/marca/logo"))
    // o arquivo plantado na pasta (dentro da pasta temporária da rodada) é servido com sessão
    const pasta = path.join(tmp, "inexistente", "marca")
    fs.mkdirSync(pasta, { recursive: true })
    fs.writeFileSync(path.join(pasta, "logo.png"), PNG)
    await caso(G, rota, "master, logo", await imagem(await central.master("GET", "/marca/logo")))
    await caso(G, rota, "leitor, logo", await imagem(await leitor("GET", "/marca/logo")))
    // chave com caractere fora de letras e dígitos não é desta rota: cai no front
    await caso(G, rota, "chave com hifen cai no front", como((await central.master("GET", "/marca/logo-branco")).status, null))
  })

  /** Página ou arquivo de texto: status, tipo, cache e o texto (arquivos pequenos e conhecidos). */
  const texto = async r => {
    const lida = await ler(r)
    return como(lida.status, { tipo: lida.tipo, cache: r.headers.get("cache-control"), corpo: lida.corpo })
  }

  it("GET /", async () => {
    const rota = { rota: "GET /" }
    // pública: abre sem login para a tela de entrada aparecer
    await caso(G, rota, "anonimo", await texto(await central.anonimo("GET", "/")))
    await caso(G, rota, "master", await texto(await central.master("GET", "/")))
    await casoComTipo(G, rota, "index.html pelo nome", await central.anonimo("GET", "/index.html"))
  })

  it("GET /assets/:arquivo", async () => {
    const rota = { rota: "GET /assets/:arquivo" }
    await caso(G, rota, "anonimo, arquivo com hash", await texto(await central.anonimo("GET", "/assets/index-abc123.js")))
    await caso(G, rota, "asset que nao existe mais", await central.anonimo("GET", "/assets/index-velho.js"))
    // sair da pasta pelo caminho: o servidor prende o caminho dentro do dist e não acha o arquivo
    await caso(G, rota, "tentativa de sair da pasta", await central.anonimo("GET", "/assets/%2e%2e%2f%2e%2e%2fsegredo.txt"))
  })

  it("GET /:caminho", async () => {
    const rota = { rota: "GET /:caminho" }
    // caminho do front (SPA): cai no index.html
    await caso(G, rota, "caminho do front", await texto(await central.anonimo("GET", "/projetos/p_exemplo1")))
    // arquivo que existe no dist
    await caso(G, rota, "arquivo do dist", await texto(await central.anonimo("GET", "/orientacoes.html")))
    // fora do dist: o caminho com ../ codificado fica preso na raiz e também cai no index
    await caso(G, rota, "tentativa de sair da pasta", await texto(await central.anonimo("GET", "/%2e%2e%2f%2e%2e%2fsegredo.txt")))
    // escape malformado: 400 antes de qualquer rota
    await caso(G, rota, "escape malformado", await central.anonimo("GET", "/%E0%A4%A"))
  })
})
