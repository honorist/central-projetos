// Casos do grupo acesso: estado, criar-master (já feito pelo lançador), entrar, sair, eu, minha-senha, sair-de-todos e usuários.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { subir } from "../lancador.mjs"
import { caso, entrarComo, etapaDaRota, pularGrupo, requerEtapa } from "../ajuda.mjs"

vi.setConfig({ testTimeout: 60000 })
const G = "acesso"
const PULAR = pularGrupo(G)
// O grupo tem rotas de duas etapas: o login mínimo que o lançador usa (etapa 2) e o resto do acesso (etapa 3).
// Os casos da etapa 2 vêm primeiro e não dependem de nada que os da etapa 3 deixam, para CONTRATO_ETAPA=2 bater com a referência.
const PULAR_ETAPA_3 = PULAR || requerEtapa(etapaDaRota("GET /api/acesso/estado"))
const JSON_CENTRAL = { "Content-Type": "application/json", "X-Central": "1" }
const MASTER = { email: "master@teste.com", senha: "senha-do-master-1" }
let central
beforeAll(async () => { if (!PULAR) central = await subir() }, 60000)
afterAll(async () => { await central?.descer() })

/** Pedido cru ao servidor (sem cookie), com cabeçalhos extras. */
const cru = (metodo, rota, corpo, extra = {}) => fetch(central.url + rota, {
  method: metodo,
  body: corpo === undefined ? undefined : (typeof corpo === "string" ? corpo : JSON.stringify(corpo)),
  headers: { ...JSON_CENTRAL, ...extra },
})

// Os casos dependem da ordem fixa em que aparecem: o servidor é um só e cada um deixa usuários e sessões para os seguintes.

// ------------------------------------------------------------------------------------------------ etapa 2: login mínimo

describe.skipIf(PULAR)("criar-master", () => {
  it("POST /api/acesso/criar-master", async () => {
    const rota = { rota: "POST /api/acesso/criar-master" }
    const corpo = { email: "outro@teste.com", nome: "Outro", senha: "senha-do-outro-1" }
    // o lançador já criou o master: a segunda chamada é recusada
    await caso(G, rota, "segundo master recusado", await central.anonimo("POST", "/api/acesso/criar-master", corpo))
    await caso(G, rota, "de fora do PC", await cru("POST", "/api/acesso/criar-master", corpo, { "X-Forwarded-For": "203.0.113.9" }))
    await caso(G, rota, "corpo nao e objeto", await central.anonimo("POST", "/api/acesso/criar-master", []))
    await caso(G, rota, "sem cabecalho da Central", await fetch(`${central.url}/api/acesso/criar-master`, { method: "POST", body: JSON.stringify(corpo) }))
  })
})

describe.skipIf(PULAR)("entrar e eu", () => {
  it("POST /api/acesso/entrar", async () => {
    const rota = { rota: "POST /api/acesso/entrar" }
    const ok = await cru("POST", "/api/acesso/entrar", { email: MASTER.email, senha: MASTER.senha })
    expect(ok.headers.getSetCookie().some(c => /^central_sessao=.+; HttpOnly; SameSite=Lax; Path=\/$/.test(c))).toBe(true)
    await caso(G, rota, "master entra", ok)
    const continuar = await cru("POST", "/api/acesso/entrar", { email: MASTER.email, senha: MASTER.senha, continuar: true })
    expect(continuar.headers.getSetCookie().some(c => c.includes("Max-Age=2592000"))).toBe(true)
    await caso(G, rota, "continuar conectado", continuar)
    await caso(G, rota, "email em maiusculas e com espacos", await cru("POST", "/api/acesso/entrar", { email: "  MASTER@teste.com ", senha: MASTER.senha }))
    await caso(G, rota, "senha errada", await cru("POST", "/api/acesso/entrar", { email: MASTER.email, senha: "errada-errada" }))
    await caso(G, rota, "usuario inexistente", await cru("POST", "/api/acesso/entrar", { email: "ninguem@teste.com", senha: "qualquer-coisa" }))
    await caso(G, rota, "sem campos", await cru("POST", "/api/acesso/entrar", {}))
    await caso(G, rota, "corpo nao e objeto", await cru("POST", "/api/acesso/entrar", "[1]"))
    // a mensagem do JSON.parse é do V8 (muda de motor para motor): só o status e o formato { erro } entram no contrato
    const ruim = await cru("POST", "/api/acesso/entrar", "isto nao e json")
    expect(ruim.status).toBe(400)
    expect(typeof (await ruim.json()).erro).toBe("string")
    await caso(G, rota, "sem cabecalho da Central", await fetch(`${central.url}/api/acesso/entrar`, { method: "POST", body: JSON.stringify(MASTER) }))
  })

  it("POST /api/acesso/entrar bloqueia depois de 5 erros", async () => {
    const rota = { rota: "POST /api/acesso/entrar" }
    await central.master("POST", "/api/acesso/usuarios", { email: "tentador@teste.com", nome: "Tentador", senha: "senha-do-tentador-1", papel: "editor" })
    for (let i = 0; i < 5; i++) await cru("POST", "/api/acesso/entrar", { email: "tentador@teste.com", senha: "errada-errada" })
    await caso(G, rota, "bloqueado mesmo com a senha certa", await cru("POST", "/api/acesso/entrar", { email: "tentador@teste.com", senha: "senha-do-tentador-1" }))
  })

  it("GET /api/acesso/eu", async () => {
    const rota = { rota: "GET /api/acesso/eu" }
    await caso(G, rota, "master", await central.master("GET", "/api/acesso/eu"))
    await caso(G, rota, "comum", await central.comum("GET", "/api/acesso/eu"))
    await caso(G, rota, "interno (sistema)", await central.interno("GET", "/api/acesso/eu"))
    await caso(G, rota, "anonimo", await central.anonimo("GET", "/api/acesso/eu"))
    await caso(G, rota, "cookie sem sentido", await cru("GET", "/api/acesso/eu", undefined, { Cookie: "central_sessao=lixo.lixo" }))
  })
})

describe.skipIf(PULAR)("usuarios: listar e criar (so o master)", () => {
  it("GET /api/acesso/usuarios", async () => {
    const rota = { rota: "GET /api/acesso/usuarios" }
    const lista = await caso(G, rota, "master lista", await central.master("GET", "/api/acesso/usuarios"))
    expect(lista.corpo.some(u => u.hash || u.sal)).toBe(false)
    await caso(G, rota, "comum recebe 403", await central.comum("GET", "/api/acesso/usuarios"))
    await caso(G, rota, "anonimo recebe 401", await central.anonimo("GET", "/api/acesso/usuarios"))
  })

  it("POST /api/acesso/usuarios", async () => {
    const rota = { rota: "POST /api/acesso/usuarios" }
    const criado = await caso(G, rota, "cria editor", await central.master("POST", "/api/acesso/usuarios", { email: "novo@teste.com", nome: "Novo Usuario", senha: "senha-do-novo-1", papel: "editor" }))
    expect(criado.status).toBe(201)
    await caso(G, rota, "cria leitor com telas e Zeev", await central.master("POST", "/api/acesso/usuarios", { email: "leitor2@teste.com", nome: "Leitor Dois", senha: "senha-do-leitor-1", papel: "leitor", abas: ["projetos", "hoje"], podeComprarZeev: true }))
    await caso(G, rota, "sem papel vira editor", await central.master("POST", "/api/acesso/usuarios", { email: "semppapel@teste.com", senha: "senha-sem-papel-1" }))
    await caso(G, rota, "email repetido", await central.master("POST", "/api/acesso/usuarios", { email: "NOVO@teste.com", senha: "senha-do-novo-1" }))
    await caso(G, rota, "senha curta", await central.master("POST", "/api/acesso/usuarios", { email: "curta@teste.com", senha: "1234567" }))
    await caso(G, rota, "sem email", await central.master("POST", "/api/acesso/usuarios", { senha: "senha-do-novo-1" }))
    await caso(G, rota, "papel master nao se cria", await central.master("POST", "/api/acesso/usuarios", { email: "m2@teste.com", senha: "senha-do-novo-1", papel: "master" }))
    await caso(G, rota, "tela desconhecida", await central.master("POST", "/api/acesso/usuarios", { email: "t@teste.com", senha: "senha-do-novo-1", abas: ["nao-existe"] }))
    await caso(G, rota, "lista de telas vazia", await central.master("POST", "/api/acesso/usuarios", { email: "t2@teste.com", senha: "senha-do-novo-1", abas: [] }))
    await caso(G, rota, "comum recebe 403", await central.comum("POST", "/api/acesso/usuarios", { email: "x@teste.com", senha: "senha-do-novo-1" }))
    await caso(G, rota, "anonimo recebe 401", await central.anonimo("POST", "/api/acesso/usuarios", { email: "x@teste.com", senha: "senha-do-novo-1" }))
    // o usuário novo nasce com a senha a trocar: o portão barra tudo menos a conta dele
    const novo = await entrarComo(central, "novo@teste.com", "senha-do-novo-1")
    await caso(G, rota, "usuario novo precisa trocar a senha antes de usar a Central", await novo.pedir("GET", "/api/projetos"))
    await caso(G, { rota: "GET /api/acesso/eu" }, "usuario novo ainda enxerga a propria conta", await novo.pedir("GET", "/api/acesso/eu"))
    await caso(G, { rota: "GET /api/acesso/usuarios" }, "lista depois de criar", await central.master("GET", "/api/acesso/usuarios"))
  })
})

describe.skipIf(PULAR)("minha senha", () => {
  it("POST /api/acesso/minha-senha", async () => {
    const rota = { rota: "POST /api/acesso/minha-senha" }
    await central.master("POST", "/api/acesso/usuarios", { email: "trocador@teste.com", nome: "Trocador", senha: "senha-do-trocador-1", papel: "editor" })
    const s = await entrarComo(central, "trocador@teste.com", "senha-do-trocador-1", { continuar: true })
    await caso(G, rota, "senha atual errada", await s.pedir("POST", "/api/acesso/minha-senha", { atual: "errada-errada", nova: "senha-do-trocador-2" }))
    await caso(G, rota, "senha nova curta", await s.pedir("POST", "/api/acesso/minha-senha", { atual: "senha-do-trocador-1", nova: "curta" }))
    await caso(G, rota, "corpo nao e objeto", await s.pedir("POST", "/api/acesso/minha-senha", []))
    const ok = await s.pedir("POST", "/api/acesso/minha-senha", { atual: "senha-do-trocador-1", nova: "senha-do-trocador-2" })
    // o cookie novo repete o "continuar conectado" do login
    expect(ok.headers.getSetCookie().some(c => c.startsWith("central_sessao=") && c.includes("Max-Age=2592000"))).toBe(true)
    await caso(G, rota, "troca a senha", ok)
    await caso(G, { rota: "GET /api/acesso/eu" }, "cookie antigo cai depois da troca", await s.pedir("GET", "/api/acesso/eu"))
    await caso(G, { rota: "POST /api/acesso/entrar" }, "senha antiga nao vale", await cru("POST", "/api/acesso/entrar", { email: "trocador@teste.com", senha: "senha-do-trocador-1" }))
    await caso(G, { rota: "POST /api/acesso/entrar" }, "senha nova vale", await cru("POST", "/api/acesso/entrar", { email: "trocador@teste.com", senha: "senha-do-trocador-2" }))
    await caso(G, rota, "anonimo", await central.anonimo("POST", "/api/acesso/minha-senha", { atual: "a", nova: "b" }))
    await caso(G, rota, "interno (sistema) nao tem senha", await central.interno("POST", "/api/acesso/minha-senha", { atual: "a", nova: "b" }))
  })
})

// ------------------------------------------------------------------------------------------------ etapa 3: o resto do acesso

describe.skipIf(PULAR_ETAPA_3)("estado", () => {
  it("GET /api/acesso/estado", async () => {
    const rota = { rota: "GET /api/acesso/estado" }
    await caso(G, rota, "anonimo do proprio PC", await central.anonimo("GET", "/api/acesso/estado"))
    await caso(G, rota, "atras de proxy", await cru("GET", "/api/acesso/estado", undefined, { "X-Forwarded-For": "203.0.113.9" }))
    await caso(G, rota, "master logado", await central.master("GET", "/api/acesso/estado"))
    // as tentativas de criar outro master (etapa 2, mais acima) não mudaram nada: continua sem poder criar
    await caso(G, rota, "depois da tentativa", await central.anonimo("GET", "/api/acesso/estado"))
  })
})

describe.skipIf(PULAR_ETAPA_3)("entrar desativado e sair", () => {
  it("POST /api/acesso/entrar com usuario desativado (depende de PUT /api/acesso/usuarios/:id)", async () => {
    const rota = { rota: "POST /api/acesso/entrar" }
    // usuário desativado não entra (mesma mensagem da senha errada)
    const criado = await (await central.master("POST", "/api/acesso/usuarios", { email: "inativo@teste.com", nome: "Inativo", senha: "senha-do-inativo-1", papel: "editor" })).json()
    await central.master("PUT", `/api/acesso/usuarios/${criado.usuario.id}`, { ativo: false })
    await caso(G, rota, "usuario desativado", await cru("POST", "/api/acesso/entrar", { email: "inativo@teste.com", senha: "senha-do-inativo-1" }))
  })

  it("POST /api/acesso/sair", async () => {
    const rota = { rota: "POST /api/acesso/sair" }
    const sessao = await entrarComo(central, MASTER.email, MASTER.senha)
    const r = await sessao.pedir("POST", "/api/acesso/sair")
    expect(r.headers.getSetCookie().some(c => c.startsWith("central_sessao=;") && c.includes("Max-Age=0"))).toBe(true)
    await caso(G, rota, "com sessao", r)
    await caso(G, rota, "anonimo tambem recebe 204", await central.anonimo("POST", "/api/acesso/sair"))
    // sair só apaga o cookie do navegador: a sessão antiga continua valendo no servidor (só sair-de-todos a derruba)
    await caso(G, { rota: "GET /api/acesso/eu" }, "cookie antigo depois de sair", await sessao.pedir("GET", "/api/acesso/eu"))
  })
})

describe.skipIf(PULAR_ETAPA_3)("usuarios: alterar (so o master)", () => {
  let idAlvo

  it("PUT /api/acesso/usuarios/:id", async () => {
    const rota = { rota: "PUT /api/acesso/usuarios/:id" }
    // um usuário só para os testes de alteração: mexer em papel e senha derruba as sessões de quem é alterado
    const alvo = await (await central.master("POST", "/api/acesso/usuarios", { email: "alvo@teste.com", nome: "Alvo", senha: "senha-do-alvo-1", papel: "editor" })).json()
    idAlvo = alvo.usuario.id
    const url = `/api/acesso/usuarios/${idAlvo}`
    // quem não é master é barrado antes de qualquer alteração
    await caso(G, rota, "comum recebe 403", await central.comum("PUT", url, { nome: "x" }))
    await caso(G, rota, "anonimo recebe 401", await central.anonimo("PUT", url, { nome: "x" }))
    await caso(G, rota, "muda o nome", await central.master("PUT", url, { nome: "Comum Renomeado" }))
    await caso(G, rota, "papel invalido", await central.master("PUT", url, { papel: "master" }))
    await caso(G, rota, "troca papel e telas", await central.master("PUT", url, { papel: "leitor", abas: ["projetos"], podeComprarZeev: true }))
    await caso(G, rota, "tela desconhecida", await central.master("PUT", url, { abas: ["nao-existe"] }))
    await caso(G, rota, "ativo nao booleano", await central.master("PUT", url, { ativo: "sim" }))
    await caso(G, rota, "podeComprarZeev nao booleano", await central.master("PUT", url, { podeComprarZeev: "sim" }))
    await caso(G, rota, "senha nova curta", await central.master("PUT", url, { senhaNova: "curta" }))
    await caso(G, rota, "volta para editor e todas as telas", await central.master("PUT", url, { papel: "editor", abas: null, podeComprarZeev: false }))
    const lista = await (await central.master("GET", "/api/acesso/usuarios")).json()
    const masterId = lista.find(u => u.papel === "master").id
    await caso(G, rota, "master nao muda de papel", await central.master("PUT", `/api/acesso/usuarios/${masterId}`, { papel: "editor" }))
    await caso(G, rota, "master nao se desativa", await central.master("PUT", `/api/acesso/usuarios/${masterId}`, { ativo: false }))
    await caso(G, rota, "usuario inexistente", await central.master("PUT", "/api/acesso/usuarios/nao-existe", { nome: "x" }))
    // redefinir a senha derruba as sessões do usuário e o obriga a trocar de novo
    const antes = await entrarComo(central, "novo@teste.com", "senha-do-novo-1")
    const lista2 = await (await central.master("GET", "/api/acesso/usuarios")).json()
    const idNovo = lista2.find(u => u.email === "novo@teste.com").id
    await caso(G, rota, "redefine a senha", await central.master("PUT", `/api/acesso/usuarios/${idNovo}`, { senhaNova: "senha-redefinida-1" }))
    await caso(G, { rota: "GET /api/acesso/eu" }, "sessao antiga cai depois da redefinicao", await antes.pedir("GET", "/api/acesso/eu"))
    await caso(G, { rota: "POST /api/acesso/entrar" }, "senha antiga nao vale mais", await cru("POST", "/api/acesso/entrar", { email: "novo@teste.com", senha: "senha-do-novo-1" }))
    await caso(G, { rota: "POST /api/acesso/entrar" }, "senha redefinida vale", await cru("POST", "/api/acesso/entrar", { email: "novo@teste.com", senha: "senha-redefinida-1" }))
    await caso(G, { rota: "GET /api/acesso/usuarios" }, "lista depois de alterar", await central.master("GET", "/api/acesso/usuarios"))
  })
})

describe.skipIf(PULAR_ETAPA_3)("sair de todos", () => {
  it("POST /api/acesso/sair-de-todos", async () => {
    const rota = { rota: "POST /api/acesso/sair-de-todos" }
    await central.master("POST", "/api/acesso/usuarios", { email: "sessoes@teste.com", nome: "Sessoes", senha: "senha-das-sessoes-1", papel: "editor" })
    const a = await entrarComo(central, "sessoes@teste.com", "senha-das-sessoes-1")
    const trocada = await a.pedir("POST", "/api/acesso/minha-senha", { atual: "senha-das-sessoes-1", nova: "senha-das-sessoes-2" })
    expect(trocada.status).toBe(200)
    const b = await entrarComo(central, "sessoes@teste.com", "senha-das-sessoes-2")
    const c = await entrarComo(central, "sessoes@teste.com", "senha-das-sessoes-2")
    await caso(G, { rota: "GET /api/acesso/eu" }, "duas sessoes abertas, a primeira vale", await b.pedir("GET", "/api/acesso/eu"))
    const r = await b.pedir("POST", "/api/acesso/sair-de-todos")
    expect(r.headers.getSetCookie().some(c2 => c2.startsWith("central_sessao=;") && c2.includes("Max-Age=0"))).toBe(true)
    await caso(G, rota, "derruba todas as sessoes", r)
    await caso(G, { rota: "GET /api/acesso/eu" }, "sessao da propria chamada caiu", await b.pedir("GET", "/api/acesso/eu"))
    await caso(G, { rota: "GET /api/acesso/eu" }, "sessao de outro aparelho caiu", await c.pedir("GET", "/api/acesso/eu"))
    await caso(G, rota, "anonimo", await central.anonimo("POST", "/api/acesso/sair-de-todos"))
    await caso(G, rota, "interno (sistema) nao tem sessoes", await central.interno("POST", "/api/acesso/sair-de-todos"))
  })

  it("rota inexistente dentro de /api/acesso", async () => {
    await caso(G, { rota: "GET /api/acesso/eu" }, "caminho desconhecido com sessao", await central.master("GET", "/api/acesso/nao-existe"))
  })
})
