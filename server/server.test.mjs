// Teste de fumaça do servidor: sobe numa porta livre (PORT=0), com dados, cofre e logs em
// pasta temporária e sem a atualização automática do Outlook. Confere que requisições
// malformadas viram resposta de erro e não derrubam o processo (as quedas de 23/10/2026).
import { spawn } from "node:child_process"
import fs from "node:fs"
import http from "node:http"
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
// a página pública de orientação (bundle próprio, sem o app)
fs.writeFileSync(path.join(dist, "orientacoes.html"), "<!doctype html><html><body>orientacao publica</body></html>")
// segredo da sessão e token interno da Central de teste (CENTRAL_LOCAL), fora da pasta de dados
const local = path.join(tmp, "local")
const MASTER = { email: "master@teste.com", nome: "Master", senha: "senha-do-master-1" }
let filho, porta, saida = "", cookieMaster = ""
const esperar = (cond, ms = 20000) => new Promise((ok, falha) => {
  const fim = Date.now() + ms
  const t = setInterval(() => { if (cond()) { clearInterval(t); ok() } else if (Date.now() > fim) { clearInterval(t); falha(new Error(`tempo esgotado. saída: ${saida}`)) } }, 50)
})

// campainha da ponte de mentira (no lugar do ntfy): guarda o que a nuvem manda tocar
const toques = []
let ntfyFalso

beforeAll(async () => {
  ntfyFalso = http.createServer((req, res) => {
    let corpo = ""
    req.on("data", d => { corpo += d })
    req.on("end", () => { toques.push({ metodo: req.method, url: req.url, corpo }); res.end("{}") })
  })
  await new Promise(ok => ntfyFalso.listen(0, "127.0.0.1", ok))
  // a configuração de sempre, com a campainha apontando para o falso
  const cfg = JSON.parse(fs.readFileSync(process.env.CENTRAL_CONFIG ?? path.resolve(import.meta.dirname, "..", "config", "central.json"), "utf8").replace(/^﻿/, ""))
  const arqCfg = path.join(tmp, "central.json")
  fs.writeFileSync(arqCfg, JSON.stringify({ ...cfg, ponte: { ntfy: `http://127.0.0.1:${ntfyFalso.address().port}` } }))
  filho = spawn(process.execPath, [path.resolve(import.meta.dirname, "server.mjs")], {
    env: { ...process.env, PORT: "0", CENTRAL_DADOS: path.join(tmp, "dados"), CENTRAL_COFRE: path.join(tmp, "cred.json"), CENTRAL_LOGS: path.join(tmp, "logs"), CENTRAL_DIST: dist, CENTRAL_LOCAL: local, CENTRAL_OUTLOOK_AUTO_MIN: "0", TEMP: tmp, TMP: tmp, CENTRAL_PONTE_NUVEM: "1", CENTRAL_CONFIG: arqCfg },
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
afterAll(() => { filho?.kill(); ntfyFalso?.close() })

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
    await esperar(() => fs.existsSync(path.join(tmp, "logs")) && /dist em memória: 4 arquivo/.test(log()))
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

describe("ponte com o PC (nuvem: CENTRAL_PONTE_NUVEM=1)", () => {
  let chave = ""
  let topico = ""
  const hoje = (() => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10) })()
  const comChave = (metodo, rota, corpo, valor = `Bearer ${chave}`, extra = {}) => fetch(`http://127.0.0.1:${porta}${rota}`, {
    method: metodo, body: corpo === undefined ? undefined : typeof corpo === "string" ? corpo : JSON.stringify(corpo),
    headers: { ...JSON_CENTRAL, ...(valor === null ? {} : { Authorization: valor }), ...extra },
  })
  const snapshotSap = { data: hoje, coletadoEm: new Date().toISOString(), ok: true, erro: null, peps: [], rcs: [], pedidos: [] }
  const integracoes = path.join(tmp, "dados", "integracoes")
  const esperarAte = async (cond, ms = 8000) => { const fim = Date.now() + ms; while (Date.now() < fim) { if (await cond()) return true; await new Promise(r => setTimeout(r, 100)) } return false }
  const textoDosLogs = () => (fs.existsSync(path.join(tmp, "logs")) ? fs.readdirSync(path.join(tmp, "logs")).map(n => fs.readFileSync(path.join(tmp, "logs", n), "utf8")).join("") : "")

  it("rotas da chave sem chave dão 401, antes mesmo de existir uma chave", async () => {
    // endereço próprio (X-Forwarded-For): as tentativas erradas daqui não bloqueiam os outros testes
    const de = { "X-Forwarded-For": "198.51.100.1" }
    expect((await comChave("GET", "/api/ponte/pedido", undefined, null, de)).status).toBe(401)
    expect((await comChave("POST", "/api/ponte/snapshot/sap", { snapshot: snapshotSap }, null, de)).status).toBe(401)
    expect((await comChave("GET", "/api/ponte/pedido", undefined, "Bearer qualquer-coisa", de)).status).toBe(401)
  })

  it("só o master gera a chave e o tópico; voltam uma vez e não ficam no estado, na auditoria nem no log", async () => {
    expect((await comCookie("", "POST", "/api/ponte/chave")).status).toBe(401)
    const r = await comCookie(cookieMaster, "POST", "/api/ponte/chave")
    expect(r.status).toBe(200)
    expect(r.headers.get("cache-control")).toBe("no-store")
    ;({ chave, topico } = await r.json())
    expect(chave).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(topico).toMatch(/^[A-Za-z0-9_-]{32,}$/)
    const estado = await (await comCookie(cookieMaster, "GET", "/api/ponte/estado")).text()
    expect(JSON.parse(estado)).toMatchObject({ modo: "nuvem", configurada: true, pcVistoEm: null })
    expect(estado).not.toContain(chave)
    expect(estado).not.toContain(topico)
    const auditoria = await (await comCookie(cookieMaster, "GET", "/api/auditoria")).text()
    expect(auditoria).toContain("ponte-chave-gerada")
    expect(auditoria).not.toContain(chave)
    expect(auditoria).not.toContain(topico)
    expect(textoDosLogs()).not.toContain(chave)
    expect(textoDosLogs()).not.toContain(topico)
    // no disco, fora o hash, nada
    const local = path.join(tmp, "local")
    for (const n of fs.readdirSync(local)) expect(fs.readFileSync(path.join(local, n), "utf8"), n).not.toContain(chave)
  })

  it("editor não gera chave", async () => {
    const U = { email: "editor-ponte@teste.com", nome: "Editor da ponte", senha: "senha-inicial-3" }
    expect((await comCookie(cookieMaster, "POST", "/api/acesso/usuarios", U)).status).toBe(201)
    const entrou = await comCookie("", "POST", "/api/acesso/entrar", { email: U.email, senha: U.senha, continuar: false })
    const trocou = await comCookie(cookieDe(entrou), "POST", "/api/acesso/minha-senha", { atual: U.senha, nova: "senha-nova-3a" })
    const cookieEditor = cookieDe(trocou)
    expect((await comCookie(cookieEditor, "POST", "/api/ponte/chave")).status).toBe(403)
    expect((await comCookie(cookieEditor, "GET", "/api/ponte/estado")).status).toBe(200)
  })

  it("chave errada, com espaço, de outro esquema ou sessão no lugar da chave: 401 igual, com ou sem pedido na fila", async () => {
    const de = { "X-Forwarded-For": "198.51.100.2" }
    const ruins = [`Bearer ${chave.slice(1)}`, `Bearer  ${chave}`, `Bearer ${chave} x`, `Basic ${chave}`, chave, "Bearer ", ""]
    const respostas = []
    for (const v of ruins) {
      const r = await comChave("GET", "/api/ponte/pedido", undefined, v, de)
      respostas.push([r.status, await r.text()])
    }
    // sessão do master não abre as rotas da ponte
    const comSessao = await comChave("GET", "/api/ponte/pedido", undefined, null, { ...de, Cookie: cookieMaster })
    respostas.push([comSessao.status, await comSessao.text()])
    expect((await comCookie(cookieMaster, "POST", "/api/atualizar/outlook")).status).toBe(202) // agora há pedido na fila
    const depois = await comChave("GET", "/api/ponte/pedido", undefined, `Bearer ${chave.slice(1)}`, de)
    respostas.push([depois.status, await depois.text()])
    for (const [status, texto] of respostas) {
      expect(status).toBe(401)
      expect(texto).toBe(respostas[0][1])
    }
    expect((await comCookie(cookieMaster, "DELETE", "/api/atualizar/outlook")).status).toBe(200) // tira o pedido de volta
  })

  it("a chave não abre as rotas de usuário", async () => {
    expect((await comChave("GET", "/api/projetos")).status).toBe(401)
    expect((await comChave("GET", "/api/ponte/estado")).status).toBe(401)
    expect((await comChave("POST", "/api/ponte/chave")).status).toBe(401)
  })

  it("'Atualizar SAP' na nuvem: um pedido só, toca a campainha uma vez, o PC pega, manda o snapshot e conclui", async () => {
    toques.length = 0
    const a = await (await comCookie(cookieMaster, "POST", "/api/atualizar/sap")).json()
    expect(a).toMatchObject({ estado: "ponte", ponte: { situacao: "pendente" } })
    expect((await (await comCookie(cookieMaster, "POST", "/api/atualizar/sap")).json()).estado).toBe("ponte")
    expect(await esperarAte(async () => toques.length > 0)).toBe(true)
    await new Promise(r => setTimeout(r, 200))
    expect(toques).toEqual([{ metodo: "POST", url: `/${topico}`, corpo: "pedido" }])
    const p = await comChave("GET", "/api/ponte/pedido")
    expect(p.status).toBe(200)
    const { pedido } = await p.json()
    expect(pedido).toMatchObject({ tarefa: "sap" })
    expect((await (await comChave("GET", "/api/ponte/pedido")).json()).pedido).toBeNull() // o segundo clique não criou outro
    const s = await comChave("POST", "/api/ponte/snapshot/sap", { snapshot: snapshotSap, alertas: ["SAP: RC sem PEP"] })
    expect(s.status).toBe(200)
    expect(await (await comCookie(cookieMaster, "GET", "/api/integracoes/sap")).json()).toMatchObject({ data: hoje, peps: [] })
    expect((await comChave("POST", `/api/ponte/pedido/${pedido.id}`, { ok: true })).status).toBe(200)
    expect((await comChave("POST", "/api/ponte/pedido/nao-existe", { ok: true })).status).toBe(404)
    expect((await (await comCookie(cookieMaster, "GET", "/api/atualizar")).json()).sap.estado).toBe("ok")
    const estado = await (await comCookie(cookieMaster, "GET", "/api/ponte/estado")).json()
    expect(estado.pcVistoEm).toEqual(expect.any(String))
    expect(estado.pedidos[0]).toMatchObject({ tarefa: "sap", situacao: "ok" })
  })

  it("upload fora da lista, com .., JSON inválido ou enorme: recusado sem gravar nada", async () => {
    const antes = fs.readdirSync(integracoes).sort()
    expect((await comChave("POST", "/api/ponte/snapshot/greendocs", { snapshot: snapshotSap })).status).toBe(404)
    expect((await comChave("POST", "/api/ponte/snapshot/..%2Fsap", { snapshot: snapshotSap })).status).toBe(404)
    // Zeev e Rainbow rodam direto na nuvem: snapshot deles pela ponte também é recusado
    expect((await comChave("POST", "/api/ponte/snapshot/zeev", { snapshot: snapshotSap })).status).toBe(404)
    expect((await comChave("POST", "/api/ponte/snapshot/rainbow", { snapshot: snapshotSap })).status).toBe(404)
    expect((await comChave("POST", "/api/ponte/snapshot/demandas", "{isso não é json")).status).toBe(400)
    expect((await comChave("POST", "/api/ponte/snapshot/demandas", { snapshot: { ...snapshotSap, data: "ontem" } })).status).toBe(400)
    expect((await comChave("POST", "/api/ponte/snapshot/demandas", { snapshot: { ...snapshotSap, data: "2099-12-31" } })).status).toBe(400)
    const enorme = await comChave("POST", "/api/ponte/snapshot/demandas", JSON.stringify({ snapshot: { ...snapshotSap, lixo: "x".repeat(26 * 1024 * 1024) } }))
    expect(enorme.status).toBe(413)
    expect(fs.readdirSync(integracoes).sort()).toEqual(antes)
    expect((await pedir("GET", "/api/versoes")).status).toBe(200) // segue no ar
  }, 30000)

  it("o laço do PC (fetch de verdade) atende o pedido de ponta a ponta", async () => {
    const { criarPontePc } = await import("./ponte-pc.mjs")
    const snapDemandas = { data: hoje, coletadoEm: new Date().toISOString(), ok: true, erro: null, demandas: [], tipos: [], projetos: [], consultores: [] }
    const pc = criarPontePc({
      credenciais: async () => ({ CENTRAL_PONTE_URL: `http://127.0.0.1:${porta}`, CENTRAL_PONTE_CHAVE: chave, CENTRAL_PONTE_TOPICO: topico }),
      // a coleta "roda" e termina bem
      iniciar: tarefa => { setTimeout(() => pc.aoTerminar(tarefa, { estado: "ok", alertas: [] }), 10) },
      lerSnapshot: async () => snapDemandas, alertasDe: () => ["Demandas: 1 bloqueada"], logar: () => {}, agendar: () => ({ cancelar: () => {} }),
    })
    expect((await comCookie(cookieMaster, "POST", "/api/atualizar/demandas")).status).toBe(202)
    await pc.consultar()
    expect(await esperarAte(async () => (await (await comCookie(cookieMaster, "GET", "/api/atualizar")).json()).demandas?.estado === "ok")).toBe(true)
    expect(await (await comCookie(cookieMaster, "GET", "/api/integracoes/demandas")).json()).toMatchObject({ demandas: [], tipos: [] })
    const rotina = JSON.parse(fs.readFileSync(path.join(integracoes, "rotina.json"), "utf8"))
    expect(rotina.porFonte.demandas).toEqual(["Demandas: 1 bloqueada"])
    expect(pc.estado()).toMatchObject({ situacao: "conectada", ultimoEnvio: { fonte: "demandas", ok: true } })
  })

  it("fila da ponte com 30 pedidos vivos: o próximo clique dá 429 'Muitos pedidos na fila'", async () => {
    for (let i = 0; i < 30; i++) expect((await comCookie(cookieMaster, "POST", `/api/atualizar/rc:30000000${String(i).padStart(2, "0")}`)).status).toBe(202)
    const r = await comCookie(cookieMaster, "POST", "/api/atualizar/outlook")
    expect(r.status).toBe(429)
    expect((await r.json()).erro).toBe("Muitos pedidos na fila")
    expect((await comCookie(cookieMaster, "DELETE", "/api/atualizar/tudo")).status).toBe(200) // tira todos de volta
  })

  it("muitas tentativas erradas do mesmo endereço: 429 para a chave errada, mas a certa passa; outro endereço segue", async () => {
    const de = { "X-Forwarded-For": "203.0.113.9" }
    for (let i = 0; i < 10; i++) expect((await comChave("GET", "/api/ponte/pedido", undefined, "Bearer errada", de)).status).toBe(401)
    expect((await comChave("GET", "/api/ponte/pedido", undefined, "Bearer errada", de)).status).toBe(429)
    expect((await comChave("GET", "/api/ponte/pedido", undefined, `Bearer ${chave}`, de)).status).toBe(200)
    expect((await comChave("GET", "/api/ponte/pedido", undefined, "Bearer errada", de)).status).toBe(429)
    expect((await comChave("GET", "/api/ponte/pedido")).status).toBe(200)
  })
})

describe("usuário só de leitura (03/12/2026)", () => {
  it("o leitor troca a senha e lê, mas não grava (403 soLeitura)", async () => {
    const criar = await pedir("POST", "/api/acesso/usuarios", JSON.stringify({ email: "leitor@teste.com", nome: "Leitor", senha: "senha-inicial-1", papel: "leitor" }))
    expect(criar.status).toBe(201)
    const entrou = await comCookie(null, "POST", "/api/acesso/entrar", { email: "leitor@teste.com", senha: "senha-inicial-1" })
    expect(entrou.status).toBe(200)
    const troca = await comCookie(cookieDe(entrou), "POST", "/api/acesso/minha-senha", { atual: "senha-inicial-1", nova: "senha-do-leitor-1" })
    expect(troca.status).toBe(200)
    const cookie = cookieDe(troca)
    expect((await comCookie(cookie, "GET", "/api/projetos")).status).toBe(200)
    const gravar = await comCookie(cookie, "POST", "/api/projetos", { dados: { nome: "Não pode" } })
    expect(gravar.status).toBe(403)
    expect(await gravar.json()).toEqual({ erro: "Seu usuário é só de leitura", soLeitura: true })
  })
})

describe("compra no Zeev: quem pode (03/12/2026)", () => {
  it("o master lê os padrões; editor sem a marca recebe 403", async () => {
    expect((await pedir("GET", "/api/zeev/compra/padroes")).status).toBe(200)
    await pedir("POST", "/api/acesso/usuarios", JSON.stringify({ email: "editor-zeev@teste.com", nome: "Ed", senha: "senha-inicial-1" }))
    const entrou = await comCookie(null, "POST", "/api/acesso/entrar", { email: "editor-zeev@teste.com", senha: "senha-inicial-1" })
    const troca = await comCookie(cookieDe(entrou), "POST", "/api/acesso/minha-senha", { atual: "senha-inicial-1", nova: "senha-do-editor-1" })
    const r = await comCookie(cookieDe(troca), "GET", "/api/zeev/compra/padroes")
    expect(r.status).toBe(403)
    expect((await r.json()).erro).toBe("Seu usuário não monta compras no Zeev")
  })
  it("validar e preencher recusam RC que não é a do projeto (PEP de fora)", async () => {
    const p = await (await pedir("POST", "/api/projetos", JSON.stringify({ dados: { nome: "Compra Teste", area: "Geral", pep: "504-E.99.9.00001" } }))).json()
    const rc = { processo: "rc-capex", valores: { tipo_requisicao: "ZRSV", justificativa: "x" }, linhas: [{ elemento_pep: "504-E.11.1.00002.703.03" }] }
    for (const rota of ["validar", "preencher"]) {
      const r = await pedir("POST", `/api/zeev/compra/${rota}`, JSON.stringify({ rc, projetoId: p.id, pep: "504-E.99.9.00001.703.03" }))
      expect(r.status).toBe(400)
    }
    const semProjeto = await pedir("POST", "/api/zeev/compra/preencher", JSON.stringify({ rc, projetoId: "p_naoexiste", pep: "504-E.99.9.00001.703.03" }))
    expect(semProjeto.status).toBe(404)
  })
  it("gerar sem projeto conhecido: 404", async () => {
    const r = await pedir("POST", "/api/zeev/compra/gerar", JSON.stringify({ projetoId: "p_naoexiste", tipo: "servico", itens: [] }))
    expect(r.status).toBe(404)
  })
})

describe("orientações públicas (crachá e visita)", () => {
  const PNG = Buffer.from("89504e470d0a1a0a", "hex").toString("base64")
  const amanha = new Date(Date.now() + 86400000 * 3).toISOString().slice(0, 10)
  const pedido = { empresa: "Empresa X", dataInicio: amanha, horarioEntrada: "08:00", horarioSaida: "17:00", refeicao: true, motivo: "Visita técnica", visitantes: [{ nome: "Ana Souza", nascimento: "1990-05-01", estrangeiro: false, documento: [1, 2, 3, 4, 5, 6, 7, 8, 9, 0, 9].join(""), email: "ana@x.com" }] }

  it("antes de publicar: a página abre (bundle próprio) e o conteúdo dá 404; slug inválido dá 404", async () => {
    const pag = await fetch(`http://127.0.0.1:${porta}/orientacoes/cracha`)
    expect(pag.status).toBe(200)
    expect(await pag.text()).toContain("orientacao publica")
    expect((await fetch(`http://127.0.0.1:${porta}/orientacoes/outra`)).status).toBe(404)
    expect((await comCookie("", "GET", "/api/publico/orientacoes/cracha")).status).toBe(404)
    expect((await comCookie("", "GET", "/api/publico/orientacoes/ori_zeev")).status).toBe(404)
  })

  it("orientações só se editam com login e com o esquema; não se criam por POST", async () => {
    expect((await comCookie("", "PUT", "/api/orientacoes/ori_cracha", { dados: { titulo: "x" }, forcar: true })).status).toBe(401)
    expect((await comCookie(cookieMaster, "POST", "/api/orientacoes", { dados: { titulo: "x" } })).status).toBe(400)
    expect((await comCookie(cookieMaster, "PUT", "/api/orientacoes/ori_outra", { dados: { titulo: "x" }, forcar: true })).status).toBe(400)
    expect((await comCookie(cookieMaster, "PUT", "/api/orientacoes/ori_cracha", { dados: { titulo: "x", campoNovo: 1 }, forcar: true })).status).toBe(400)
    const ok = await comCookie(cookieMaster, "PUT", "/api/orientacoes/ori_cracha", { dados: { titulo: "Crachá", etapas: [{ titulo: "Credenciamento", prazo: "antes" }], secoes: [], anexos: [{ nome: "foto.png" }] }, forcar: true })
    expect(ok.status).toBe(200)
    await comCookie(cookieMaster, "PUT", "/api/orientacoes/ori_zeev", { dados: { matricula: "123", nomeSolicitante: "Fulano", aprovador1: "Chefe", tipoEpi: "Completa" }, forcar: true })
    await comCookie(cookieMaster, "PUT", "/api/orientacoes/ori_visita", { dados: { titulo: "Visita", formularioVisita: true }, forcar: true })
  })

  it("publicada: sem login lê o conteúdo e os anexos permitidos, nunca os padrões do Zeev", async () => {
    const r = await comCookie("", "GET", "/api/publico/orientacoes/cracha")
    expect(r.status).toBe(200)
    const p = await r.json()
    expect(p.titulo).toBe("Crachá")
    expect(p.id).toBeUndefined()
    expect(JSON.stringify(p)).not.toContain("123")
    // anexo: só a página do anexo, só tipo de documento ou imagem, sem caminho livre
    expect((await comCookie(cookieMaster, "POST", "/api/orientacoes/ori_cracha/anexo", { nome: "foto.png", base64: PNG })).status).toBe(201)
    expect((await comCookie(cookieMaster, "POST", "/api/orientacoes/ori_cracha/anexo", { nome: "pagina.html", base64: PNG })).status).toBe(400)
    expect((await comCookie("", "POST", "/api/orientacoes/ori_cracha/anexo", { nome: "foto.png", base64: PNG })).status).toBe(401)
    const img = await comCookie("", "GET", "/api/publico/orientacoes/cracha/anexo/foto.png")
    expect(img.status).toBe(200)
    expect(img.headers.get("content-type")).toBe("image/png")
    expect((await comCookie("", "GET", "/api/publico/orientacoes/visita/anexo/foto.png")).status).toBe(404)
    expect((await comCookie("", "GET", "/api/publico/orientacoes/cracha/anexo/..%2F..%2Fusuarios.json")).status).toBe(404)
    expect((await comCookie("", "GET", "/api/publico/orientacoes/cracha/anexo/foto.png/x")).status).toBe(404)
  })

  it("sem login, nada além das rotas públicas: API, lista de pedidos e Zeev continuam fechados", async () => {
    for (const rota of ["/api/projetos", "/api/orientacoes", "/api/orientacoes/ori_zeev", "/api/visitas", "/api/orientacoes/ori_cracha/anexos", "/api/config"]) {
      expect((await comCookie("", "GET", rota)).status, rota).toBe(401)
    }
    expect((await comCookie("", "POST", "/api/visitas/vis_x/zeev", { validar: true })).status).toBe(401)
    expect((await comCookie("", "GET", "/api/publico/projetos")).status).toBe(404)
    expect((await comCookie("", "GET", "/api/publico/")).status).toBe(404)
    expect((await comCookie("", "POST", "/api/publico/orientacoes/cracha", {})).status).toBe(404)
  })

  it("página de visita expõe só as opções do tipo da EPI e o pedido valida contra elas", async () => {
    await comCookie(cookieMaster, "PUT", "/api/orientacoes/ori_zeev", { dados: { matricula: "123", nomeSolicitante: "Fulano", aprovador1: "Chefe", tipoEpi: "Completa", opcoesEpi: ["Básica", "Completa"] }, forcar: true })
    const pub = await (await comCookie("", "GET", "/api/publico/orientacoes/visita")).json()
    expect(pub.opcoesEpi).toEqual(["Básica", "Completa"])
    expect(JSON.stringify(pub)).not.toContain("Fulano")
    expect(JSON.stringify(pub)).not.toContain("Chefe")
    expect(JSON.stringify(pub)).not.toContain("123")
    const outro = { ...pedido, empresa: "Empresa EPI" }
    expect((await comCookie("", "POST", "/api/publico/visita", outro)).status).toBe(400)
    expect((await comCookie("", "POST", "/api/publico/visita", { ...outro, tipoEpi: "Outra" })).status).toBe(400)
    // volta ao padrão sem opções: o pedido seguinte não pede o tipo da EPI
    await comCookie(cookieMaster, "PUT", "/api/orientacoes/ori_zeev", { dados: { matricula: "123", nomeSolicitante: "Fulano", aprovador1: "Chefe", tipoEpi: "Completa", opcoesEpi: [] }, forcar: true })
    expect((await comCookie("", "GET", "/api/publico/orientacoes/visita").then(r => r.json())).opcoesEpi).toEqual([])
  })

  it("pedido de visita: valida, grava como novo, isca grava como suspeito e o limite por IP dá 429", async () => {
    expect((await comCookie("", "POST", "/api/publico/visita", { ...pedido, visitantes: [] })).status).toBe(400)
    expect((await comCookie("", "POST", "/api/publico/visita", { ...pedido, dataInicio: "2020-01-01" })).status).toBe(400)
    // sem X-Central: recusado como qualquer escrita de fora
    expect((await fetch(`http://127.0.0.1:${porta}/api/publico/visita`, { method: "POST", body: JSON.stringify(pedido), headers: { "Content-Type": "text/plain" } })).status).toBe(403)
    // isca preenchida (autofill ou robô): nunca perde o pedido, grava marcado como suspeito
    expect((await comCookie("", "POST", "/api/publico/visita", { ...pedido, empresa: "Empresa Isca", site: "spam" })).status).toBe(201)
    expect((await comCookie("", "POST", "/api/publico/visita", pedido)).status).toBe(201)
    const lista = await (await comCookie(cookieMaster, "GET", "/api/visitas")).json()
    expect(lista.registros).toHaveLength(2)
    expect(lista.registros.find(r => r.empresa === "Empresa Isca")).toMatchObject({ estado: "novo", suspeito: true })
    expect(lista.registros.find(r => r.empresa === "Empresa X")).toMatchObject({ estado: "novo" })
    expect(lista.registros.find(r => r.empresa === "Empresa X").suspeito).toBeUndefined()
    expect(lista.registros.find(r => r.empresa === "Empresa X").site).toBeUndefined()
    expect((await comCookie(cookieMaster, "POST", "/api/visitas", { dados: pedido })).status).toBe(400)
    const codigos = []
    for (let i = 0; i < 5; i++) codigos.push((await comCookie("", "POST", "/api/publico/visita", pedido)).status)
    expect(codigos).toContain(429)
  })
})
