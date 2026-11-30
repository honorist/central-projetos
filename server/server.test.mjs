// Teste de fumaça do servidor: sobe numa porta livre (PORT=0), com dados, cofre e logs em
// pasta temporária e sem a atualização automática do Outlook. Confere que requisições
// malformadas viram resposta de erro e não derrubam o processo (as quedas de 23/10/2026).
import { spawn } from "node:child_process"
import fs from "node:fs"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { afterAll, beforeAll, describe, expect, it } from "vitest"

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "central-servidor-"))
// dist de teste: o servidor lê tudo para a memória ao subir (CENTRAL_DIST)
const dist = path.join(tmp, "dist")
fs.mkdirSync(path.join(dist, "assets"), { recursive: true })
fs.writeFileSync(path.join(dist, "index.html"), '<!doctype html><html><head><script type="module" src="/assets/index-abc123.js"></script></head><body>central de teste</body></html>')
fs.writeFileSync(path.join(dist, "assets", "index-abc123.js"), "console.log('indice')")
fs.writeFileSync(path.join(dist, "assets", "Aba-def456.js"), "console.log('aba')")
// segredo da sessão e token interno da Central de teste (CENTRAL_LOCAL), fora da pasta de dados
const local = path.join(tmp, "local")
const MASTER = { email: "master@teste.com", nome: "Master", senha: "senha-do-master-1" }
let filho, porta, saida = "", cookieMaster = ""
const esperar = (cond, ms = 20000) => new Promise((ok, falha) => {
  const fim = Date.now() + ms
  const t = setInterval(() => { if (cond()) { clearInterval(t); ok() } else if (Date.now() > fim) { clearInterval(t); falha(new Error(`tempo esgotado. saída: ${saida}`)) } }, 50)
})

beforeAll(async () => {
  filho = spawn(process.execPath, [path.resolve(import.meta.dirname, "server.mjs")], {
    env: { ...process.env, PORT: "0", CENTRAL_DADOS: path.join(tmp, "dados"), CENTRAL_COFRE: path.join(tmp, "cred.json"), CENTRAL_LOGS: path.join(tmp, "logs"), CENTRAL_DIST: dist, CENTRAL_LOCAL: local, CENTRAL_OUTLOOK_AUTO_MIN: "0", TEMP: tmp, TMP: tmp },
    windowsHide: true,
  })
  filho.stdout.on("data", d => { saida += d })
  filho.stderr.on("data", d => { saida += d })
  await esperar(() => /127\.0\.0\.1:(\d+)/.test(saida))
  porta = Number(/127\.0\.0\.1:(\d+)/.exec(saida)[1])
  // primeira vez: cria o master pelo próprio PC e guarda o cookie para os outros testes
  const r = await fetch(`http://127.0.0.1:${porta}/api/acesso/criar-master`, { method: "POST", body: JSON.stringify(MASTER), headers: JSON_CENTRAL })
  if (r.status !== 200) throw new Error(`criar-master deu ${r.status}: ${await r.text()}`)
  cookieMaster = cookieDe(r)
}, 30000)
afterAll(() => { filho?.kill() })

const JSON_CENTRAL = { "Content-Type": "application/json", "X-Central": "1" }
/** "central_sessao=<valor>" do Set-Cookie da resposta (vazio se não veio). */
const cookieDe = r => (r.headers.getSetCookie().find(c => c.startsWith("central_sessao=")) ?? "").split(";")[0]
const pedir = (metodo, rota, corpo, headers = { ...JSON_CENTRAL, Cookie: cookieMaster }) => fetch(`http://127.0.0.1:${porta}${rota}`, { method: metodo, body: corpo, headers })
/** Pedido com outro cookie (ou nenhum). */
const comCookie = (cookie, metodo, rota, corpo, extra = {}) => pedir(metodo, rota, corpo === undefined ? undefined : JSON.stringify(corpo), { ...JSON_CENTRAL, ...(cookie ? { Cookie: cookie } : {}), ...extra })
/** Requisição crua (o cliente HTTP do Node recusa cabeçalhos inválidos). */
const cru = texto => new Promise((ok, falha) => {
  let r = ""
  const s = net.connect(porta, "127.0.0.1", () => s.write(texto))
  s.on("data", d => { r += d })
  s.on("end", () => ok(r))
  s.on("error", falha)
  s.setTimeout(5000, () => { s.destroy(); ok(r) })
})

describe("servidor (fumaça)", () => {
  it("responde na porta escolhida e lista as versões", async () => {
    const r = await pedir("GET", "/api/versoes")
    expect(r.status).toBe(200)
    expect(await r.json()).toHaveProperty("projetos")
  })
  it("projeto: esquema no POST/PUT, histórico em /versoes, lixeira e restaurar, tudo auditado", async () => {
    expect((await pedir("POST", "/api/projetos", JSON.stringify({ dados: { nome: "X", foo: 1 } }))).status).toBe(400)
    expect((await pedir("POST", "/api/projetos", JSON.stringify({ dados: { nome: "X", budget: "mil" } }))).status).toBe(400)
    const criado = await (await pedir("POST", "/api/projetos", JSON.stringify({ dados: { nome: "X", area: "Geral" } }))).json()
    expect(criado.id).toMatch(/^p_/)
    expect((await pedir("PUT", `/api/projetos/${criado.id}`, JSON.stringify({ dados: { ...criado, fase: "FEL 9" }, versao: criado.atualizadoEm }))).status).toBe(400)
    const editado = await (await pedir("PUT", `/api/projetos/${criado.id}`, JSON.stringify({ dados: { ...criado, nome: "Y", area: null }, versao: criado.atualizadoEm }))).json()
    expect(editado.nome).toBe("Y")
    expect("area" in editado).toBe(false) // null apagou o campo
    const versoes = await (await pedir("GET", `/api/projetos/${criado.id}/versoes`)).json()
    // lista só com o nome da cópia e o tamanho; o registro vem sob pedido em /versoes/<versao>
    expect(versoes.length).toBe(1)
    expect(versoes[0]).not.toHaveProperty("registro")
    const umaVersao = await pedir("GET", `/api/projetos/${criado.id}/versoes/${encodeURIComponent(versoes[0].versao)}`)
    expect(umaVersao.status).toBe(200)
    expect((await umaVersao.json()).nome).toBe("X")
    expect((await pedir("GET", `/api/projetos/${criado.id}/versoes/2020-01-01T00-00-00-000Z`)).status).toBe(404)
    expect((await pedir("DELETE", `/api/projetos/${criado.id}`)).status).toBe(204)
    const lixeira = await (await pedir("GET", "/api/projetos/lixeira")).json()
    expect(lixeira.map(x => x.id)).toContain(criado.id)
    expect((await pedir("POST", `/api/projetos/${criado.id}/restaurar`)).status).toBe(200)
    const auditoria = await (await pedir("GET", "/api/auditoria")).json()
    const acoes = auditoria.filter(x => x.id === criado.id).map(x => x.acao).sort()
    expect(acoes).toEqual(["projeto-criado", "projeto-editado", "projeto-excluido", "projeto-restaurado"])
    expect(auditoria.find(x => x.acao === "projeto-editado" && x.id === criado.id).campos.sort()).toEqual(["area", "nome"])
  })
  it("Host inválido vira 400 e o servidor continua no ar", async () => {
    const r = await cru("GET /api/versoes HTTP/1.1\r\nHost: a b\r\nConnection: close\r\n\r\n")
    expect(r).toMatch(/^HTTP\/1\.1 400/)
    expect((await pedir("GET", "/api/versoes")).status).toBe(200)
  })
  it("corpo que não é JSON vira 400; arquivo inexistente vira 404; e o processo segue vivo", async () => {
    expect((await pedir("POST", "/api/tarefas", "{isso não é json")).status).toBe(400)
    expect((await pedir("GET", "/api/status-engenharia/slide")).status).toBe(404)
    expect((await pedir("GET", "/assets/sumiu-abc123.js")).status).toBe(404) // chunk de build antigo: 404, não index.html
    expect((await pedir("GET", "/api/integracoes/status")).status).toBe(200)
    expect(filho.exitCode).toBeNull()
  })
  it("dist inteiro em memória na subida: o chunk responde mesmo depois de sumir do disco", async () => {
    const log = () => fs.readdirSync(path.join(tmp, "logs")).filter(n => n.endsWith(".jsonl")).map(n => fs.readFileSync(path.join(tmp, "logs", n), "utf8")).join("")
    await esperar(() => fs.existsSync(path.join(tmp, "logs")) && /dist em memória: 3 arquivo/.test(log()))
    fs.rmSync(path.join(dist, "assets", "Aba-def456.js"))
    const r = await pedir("GET", "/assets/Aba-def456.js")
    expect(r.status).toBe(200)
    expect(await r.text()).toBe("console.log('aba')")
    expect(r.headers.get("cache-control")).toContain("immutable")
    expect(await (await pedir("GET", "/qualquer/rota/do/front")).text()).toContain("central de teste") // SPA cai no index.html
  })
  it("escrita só com Content-Type JSON e X-Central; Host ou Origin de fora são recusados", async () => {
    const corpo = JSON.stringify({ dados: { titulo: "teste" } })
    // o que um site de fora consegue mandar sem preflight: POST text/plain, sem o cabeçalho
    expect((await pedir("POST", "/api/tarefas", corpo, { "Content-Type": "text/plain" })).status).toBe(403)
    expect((await pedir("POST", "/api/tarefas", corpo, { "Content-Type": "application/json" })).status).toBe(403)
    expect((await pedir("DELETE", "/api/atualizar/zeev", undefined, {})).status).toBe(403)
    // DNS rebinding: Host de fora
    const r = await cru("GET /api/versoes HTTP/1.1\r\nHost: evil.example\r\nConnection: close\r\n\r\n")
    expect(r).toMatch(/^HTTP\/1\.1 403/)
    expect((await pedir("GET", "/api/versoes", undefined, { Origin: "http://evil.example" })).status).toBe(403)
    // a Central de verdade continua gravando
    const ok = await pedir("POST", "/api/tarefas", corpo)
    expect(ok.status).toBe(201)
    expect((await ok.json()).titulo).toBe("teste")
  })
})

describe("login e portão", () => {
  const EDITOR = { email: "editor@teste.com", nome: "Editor", senha: "senha-inicial-1" }
  let editorId, cookieEditor

  it("sem cookie: API dá 401 com login, organograma e FEL redirecionam, o front abre", async () => {
    const r = await comCookie("", "GET", "/api/projetos")
    expect(r.status).toBe(401)
    expect(await r.json()).toEqual({ erro: "Entre com seu usuário", login: true })
    for (const rota of ["/organograma/projeto/x", "/organograma/geral", "/fel/", "/fel-anexos/a/b.pdf"]) {
      const p = await fetch(`http://127.0.0.1:${porta}${rota}`, { redirect: "manual" })
      expect(p.status, rota).toBe(302)
      expect(p.headers.get("location")).toBe("/")
    }
    const front = await fetch(`http://127.0.0.1:${porta}/`)
    expect(front.status).toBe(200)
    expect(await front.text()).toContain("central de teste")
  })

  it("estado público; o segundo master e o master de fora são recusados", async () => {
    const r = await comCookie("", "GET", "/api/acesso/estado")
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({ temMaster: true, podeCriarMaster: false })
    expect((await comCookie("", "POST", "/api/acesso/criar-master", { email: "outro@teste.com", nome: "Outro", senha: "senha-outra-1" })).status).toBe(403)
    expect((await comCookie("", "POST", "/api/acesso/criar-master", { email: "outro@teste.com", nome: "Outro", senha: "senha-outra-1" }, { "X-Forwarded-For": "1.2.3.4" })).status).toBe(403)
  })

  it("login errado dá 401 com a mensagem de sempre; a resposta nunca traz hash nem sal", async () => {
    const errado = await comCookie("", "POST", "/api/acesso/entrar", { email: MASTER.email, senha: "errada-123", continuar: false })
    expect(errado.status).toBe(401)
    expect((await errado.json()).erro).toBe("E-mail ou senha não conferem")
    const certo = await comCookie("", "POST", "/api/acesso/entrar", { email: MASTER.email, senha: MASTER.senha, continuar: false })
    expect(certo.status).toBe(200)
    const texto = await certo.text()
    expect(texto).not.toMatch(/"hash"|"sal"/)
    expect(JSON.parse(texto).usuario.email).toBe(MASTER.email)
    const sc = certo.headers.getSetCookie().find(c => c.startsWith("central_sessao="))
    expect(sc).toMatch(/HttpOnly/i)
    expect(sc).toMatch(/SameSite=Lax/i)
    expect(sc).toMatch(/Path=\//)
    expect(sc).not.toMatch(/Max-Age/i) // sem "continuar": cookie da sessão do navegador
    expect(sc).not.toMatch(/Secure/i)
    const eu = await comCookie(cookieDe(certo), "GET", "/api/acesso/eu")
    expect((await eu.json()).usuario.email).toBe(MASTER.email)
  })

  it("master cria editor; editor entra, troca a senha e só então usa a Central", async () => {
    const criado = await comCookie(cookieMaster, "POST", "/api/acesso/usuarios", EDITOR)
    expect(criado.status).toBe(201)
    editorId = (await criado.json()).usuario.id
    const lista = await comCookie(cookieMaster, "GET", "/api/acesso/usuarios")
    const textoLista = await lista.text()
    expect(textoLista).not.toMatch(/"hash"|"sal"/)
    expect(JSON.parse(textoLista).map(u => u.email).sort()).toEqual([EDITOR.email, MASTER.email])

    const entrou = await comCookie("", "POST", "/api/acesso/entrar", { email: EDITOR.email, senha: EDITOR.senha, continuar: true })
    expect(entrou.status).toBe(200)
    expect((await entrou.json()).usuario.trocarSenha).toBe(true)
    expect(entrou.headers.getSetCookie().find(c => c.startsWith("central_sessao="))).toMatch(/Max-Age=2592000/)
    cookieEditor = cookieDe(entrou)

    const barrado = await comCookie(cookieEditor, "GET", "/api/projetos")
    expect(barrado.status).toBe(403)
    expect(await barrado.json()).toEqual({ erro: "Troque a senha antes de continuar", trocarSenha: true })

    const trocou = await comCookie(cookieEditor, "POST", "/api/acesso/minha-senha", { atual: EDITOR.senha, nova: "senha-nova-do-editor" })
    expect(trocou.status).toBe(200)
    expect((await trocou.json()).usuario.trocarSenha).toBe(false)
    const antigo = cookieEditor
    cookieEditor = cookieDe(trocou)
    expect(cookieEditor).not.toBe(antigo)
    expect((await comCookie(antigo, "GET", "/api/projetos")).status).toBe(401) // a troca derruba a sessão velha
    expect((await comCookie(cookieEditor, "GET", "/api/projetos")).status).toBe(200)
  })

  it("editor não mexe em usuários nem grava senha dos sistemas, mas vê o resumo do cofre", async () => {
    expect((await comCookie(cookieEditor, "GET", "/api/acesso/usuarios")).status).toBe(403)
    expect((await comCookie(cookieEditor, "POST", "/api/acesso/usuarios", { email: "x@teste.com", nome: "X", senha: "senha-do-x-123" })).status).toBe(403)
    expect((await comCookie(cookieEditor, "PUT", `/api/acesso/usuarios/${editorId}`, { ativo: true })).status).toBe(403)
    expect((await comCookie(cookieEditor, "PUT", "/api/credenciais/greendocs", { valores: { GD_EMAIL: "a" } })).status).toBe(403)
    expect((await comCookie(cookieEditor, "DELETE", "/api/credenciais/greendocs")).status).toBe(403)
    expect((await comCookie(cookieEditor, "GET", "/api/credenciais")).status).toBe(200)
  })

  it("master desativa o editor e o cookie dele para de valer", async () => {
    const r = await comCookie(cookieMaster, "PUT", `/api/acesso/usuarios/${editorId}`, { ativo: false })
    expect(r.status).toBe(200)
    expect((await r.json()).usuario.ativo).toBe(false)
    expect((await comCookie(cookieEditor, "GET", "/api/projetos")).status).toBe(401)
  })

  it("token interno vale só do próprio PC (sem X-Forwarded-For)", async () => {
    const token = fs.readFileSync(path.join(local, "token-interno"), "utf8").trim()
    expect((await comCookie("", "GET", "/api/projetos", undefined, { "X-Central-Interno": token })).status).toBe(200)
    expect((await comCookie("", "GET", "/api/projetos", undefined, { "X-Central-Interno": token, "X-Forwarded-For": "1.2.3.4" })).status).toBe(401)
    expect((await comCookie("", "GET", "/api/projetos", undefined, { "X-Central-Interno": "token-errado" })).status).toBe(401)
  })

  it("escrita do master vira linha 'escrita' na auditoria com por = e-mail dele", async () => {
    expect((await comCookie(cookieMaster, "POST", "/api/tarefas", { dados: { titulo: "auditada" } })).status).toBe(201)
    const auditoria = await (await comCookie(cookieMaster, "GET", "/api/auditoria")).json()
    const linha = auditoria.find(x => x.acao === "escrita" && x.rota === "/api/tarefas" && x.metodo === "POST")
    expect(linha).toBeTruthy()
    expect(linha.por).toBe(MASTER.email)
    expect(JSON.stringify(auditoria)).not.toContain("auditada") // sem o corpo
    expect(JSON.stringify(auditoria)).not.toContain(MASTER.senha)
  })

  it("corpo grande demais nas rotas de acesso dá 413", async () => {
    const enorme = JSON.stringify({ email: "a@teste.com", senha: "x".repeat(100 * 1024), continuar: false })
    const r = await pedir("POST", "/api/acesso/entrar", enorme, JSON_CENTRAL)
    expect(r.status).toBe(413)
    expect(await r.json()).toEqual({ erro: "Pedido grande demais" })
    expect((await pedir("GET", "/api/versoes")).status).toBe(200) // segue no ar
  })

  it("corpo null ou que não é objeto nas rotas de acesso dá 400", async () => {
    for (const corpo of ["null", "[]", "42", '"texto"']) {
      const r = await pedir("POST", "/api/acesso/entrar", corpo, JSON_CENTRAL)
      expect(r.status, corpo).toBe(400)
      expect(await r.json()).toEqual({ erro: "Pedido inválido" })
    }
    const r = await pedir("POST", "/api/acesso/usuarios", "null")
    expect(r.status).toBe(400)
    expect(await r.json()).toEqual({ erro: "Pedido inválido" })
  })

  it("minha-senha mantém a escolha de continuar do login e ignora a do corpo", async () => {
    const U = { email: "continuar@teste.com", nome: "Continuar", senha: "senha-inicial-2" }
    expect((await comCookie(cookieMaster, "POST", "/api/acesso/usuarios", U)).status).toBe(201)
    const setCookie = r => r.headers.getSetCookie().find(c => c.startsWith("central_sessao="))
    // entrou sem continuar: a troca de senha devolve cookie de sessão do navegador, mesmo pedindo continuar
    const curto = await comCookie("", "POST", "/api/acesso/entrar", { email: U.email, senha: U.senha, continuar: false })
    const t1 = await comCookie(cookieDe(curto), "POST", "/api/acesso/minha-senha", { atual: U.senha, nova: "senha-nova-2a", continuar: true })
    expect(t1.status).toBe(200)
    expect(setCookie(t1)).not.toMatch(/Max-Age/i)
    // entrou com continuar: a troca mantém os 30 dias, mesmo com continuar false no corpo
    const longo = await comCookie("", "POST", "/api/acesso/entrar", { email: U.email, senha: "senha-nova-2a", continuar: true })
    const t2 = await comCookie(cookieDe(longo), "POST", "/api/acesso/minha-senha", { atual: "senha-nova-2a", nova: "senha-nova-2b", continuar: false })
    expect(t2.status).toBe(200)
    expect(setCookie(t2)).toMatch(/Max-Age=2592000/)
  })

  it("sair apaga o cookie", async () => {
    const r = await comCookie("", "POST", "/api/acesso/sair")
    expect(r.status).toBe(204)
    expect(r.headers.getSetCookie().find(c => c.startsWith("central_sessao="))).toMatch(/Max-Age=0/)
  })
})
