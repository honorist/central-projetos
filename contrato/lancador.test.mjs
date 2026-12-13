// O lançador sobe o servidor com dados inventados e entrega os quatro acessos.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import fs from "node:fs"
import path from "node:path"
import { execFile, spawnSync } from "node:child_process"
import crypto from "node:crypto"
import os from "node:os"
import { ambienteDaRodada, ambienteDoFilho, ambienteIsolado, comandoDeImportar, configIsolada, criarSentinela, subir } from "./lancador.mjs"
import { etapaDaRota, requerEtapa } from "./ajuda.mjs"

// Sob carga o teste pode demorar: 60 s por caso.
// Respeita CONTRATO_ETAPA como os casos: o que usa rota de etapa posterior pula (o resto só usa o login mínimo e as coleções, etapa 2).
vi.setConfig({ testTimeout: 60000 })

/**
 * Certificado autoassinado de 127.0.0.1 (EC P-256), montado em DER na hora do teste: o servidor TLS local dos testes de
 * rede não depende de openssl nem de arquivo guardado. Validade de uma hora para cada lado.
 */
function certificadoAutoassinado() {
  const tam = n => (n < 0x80 ? Buffer.from([n]) : n < 0x100 ? Buffer.from([0x81, n]) : Buffer.from([0x82, n >> 8, n & 0xff]))
  const der = (tag, ...partes) => { const c = Buffer.concat(partes); return Buffer.concat([Buffer.from([tag]), tam(c.length), c]) }
  const seq = (...p) => der(0x30, ...p)
  const oid = texto => {
    const n = texto.split(".").map(Number)
    const bytes = [40 * n[0] + n[1]]
    for (const v of n.slice(2)) {
      const t = []
      for (let x = v; ; x >>= 7) { t.unshift(x & 0x7f); if (x < 0x80) break }
      bytes.push(...t.map((b, i) => (i < t.length - 1 ? b | 0x80 : b)))
    }
    return der(0x06, Buffer.from(bytes))
  }
  const nome = seq(der(0x31, seq(oid("2.5.4.3"), der(0x0c, Buffer.from("127.0.0.1")))))
  const hora = d => der(0x17, Buffer.from(d.toISOString().replace(/[-:T]/g, "").slice(2, 14) + "Z"))
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" })
  const alg = seq(oid("1.2.840.10045.4.3.2")) // ecdsa-with-SHA256
  const agora = Date.now()
  const tbs = seq(der(0xa0, der(0x02, Buffer.from([2]))), der(0x02, Buffer.from([1])), alg, nome,
    seq(hora(new Date(agora - 3600e3)), hora(new Date(agora + 3600e3))), nome, publicKey.export({ type: "spki", format: "der" }))
  const cert = seq(tbs, alg, der(0x03, Buffer.from([0]), crypto.sign("sha256", tbs, privateKey)))
  return { key: privateKey.export({ type: "pkcs8", format: "pem" }), cert: `-----BEGIN CERTIFICATE-----\n${cert.toString("base64").match(/.{1,64}/g).join("\n")}\n-----END CERTIFICATE-----\n` }
}

/** Código de um filho que faz https.request (e não fetch) para `url` e escreve STATUS, RESP ou FALHOU. */
const codigoHttps = url => `require("node:https").request(${JSON.stringify(url)}, { rejectUnauthorized: false, timeout: 8000 }, r => { let t = ""; r.on("data", d => { t += d }); r.on("end", () => console.log("STATUS " + r.statusCode + " RESP " + t)) })
  .on("timeout", function () { this.destroy(Object.assign(new Error("tempo"), { code: "TEMPO" })) })
  .on("error", e => console.log("FALHOU " + (e.code ?? e.name) + " " + (e.hostname ?? ""))).end()`

let central
beforeAll(async () => { central = await subir() }, 120000)
afterAll(async () => { await central?.descer() })

describe("lançador", () => {
  it.skipIf(requerEtapa(etapaDaRota("GET /api/saude")))("GET /api/saude responde 200 para o master e 401 sem login", async () => {
    expect((await central.master("GET", "/api/saude")).status).toBe(200)
    expect((await central.anonimo("GET", "/api/saude")).status).toBe(401)
  })
  it("master lista os projetos semeados", async () => {
    const r = await central.master("GET", "/api/projetos")
    expect(r.status).toBe(200)
    const nomes = (await r.json()).registros.map(p => p.nome).sort()
    expect(nomes).toEqual(["Projeto Exemplo A", "Projeto Exemplo B", "Projeto Exemplo C"])
  })
  it("anônimo recebe 401 em /api/projetos", async () => {
    expect((await central.anonimo("GET", "/api/projetos")).status).toBe(401)
  })
  it("comum e interno entram, e comum não é master", async () => {
    const eu = await (await central.comum("GET", "/api/acesso/eu")).json()
    expect(eu.usuario.papel).not.toBe("master")
    expect((await central.comum("GET", "/api/projetos")).status).toBe(200)
    expect((await central.comum("GET", "/api/acesso/usuarios")).status).toBe(403)
    expect((await central.interno("GET", "/api/projetos")).status).toBe(200)
  })
  it("a semente traz a versão anterior e a lixeira", async () => {
    const v = await (await central.master("GET", "/api/projetos/p_exemplo1/versoes")).json()
    expect(v).toHaveLength(1)
    const antiga = await (await central.master("GET", `/api/projetos/p_exemplo1/versoes/${v[0].versao}`)).json()
    expect(antiga.nome).toBe("Projeto Exemplo A (antes)")
    const l = await central.master("GET", "/api/projetos/lixeira")
    expect(JSON.stringify(await l.json())).toContain("p_excluido1")
  })
})

describe("ambiente do servidor", () => {
  it("não repassa variáveis soltas da máquina, só a lista permitida e as do lançador", () => {
    const fora = { PATH: "/bin", SystemRoot: "pasta-sistema", CENTRAL_AGENDA: "08:00", ZEEV_MCP_DIR: "x", CENTRAL_HOSTS: "a.b", CLAUDE_EXE: "c", CENTRAL_CONFIG: "real.json" }
    const env = ambienteDoFilho({ PORT: "0", CENTRAL_CONFIG: "exemplo.json" }, fora)
    expect(env).toEqual({ PATH: "/bin", SystemRoot: "pasta-sistema", PORT: "0", CENTRAL_CONFIG: "exemplo.json" })
  })
  it("o servidor sobe com a configuração de exemplo mesmo com CENTRAL_AGENDA e CENTRAL_CONFIG reais no ambiente", async () => {
    const antes = { a: process.env.CENTRAL_AGENDA, c: process.env.CENTRAL_CONFIG }
    process.env.CENTRAL_AGENDA = "08:00"
    process.env.CENTRAL_CONFIG = "nao-existe/central.json"
    let outro
    try {
      outro = await subir()
      expect((await outro.master("GET", "/api/projetos")).status).toBe(200)
    } finally {
      await outro?.descer()
      for (const [k, v] of [["CENTRAL_AGENDA", antes.a], ["CENTRAL_CONFIG", antes.c]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v }
    }
  })
  it("servidor rust ausente falha com mensagem clara e sem deixar pasta temporária", async () => {
    // caminho de binário que nunca existe: o teste não depende de haver (ou não) um servidor Rust compilado
    const exe = path.join(os.tmpdir(), "central-contrato-sem-rust", process.platform === "win32" ? "central.exe" : "central")
    let outro
    try {
      const pedido = (async () => { outro = await subir({ servidor: "rust", exe }) })()
      await expect(pedido).rejects.toThrow(/Servidor Rust não encontrado/)
      // a mensagem aponta o binário pedido, não o caminho padrão de servidor-rs/
      await expect(pedido).rejects.toThrow(exe)
    } finally {
      await outro?.descer()
    }
  })
  it("rust: a semente entra pelo subcomando importar do próprio binário; node lê a pasta direto", () => {
    expect(comandoDeImportar("node", "qualquer", "pasta-dados")).toBeNull()
    expect(comandoDeImportar("rust", "binario-central", "pasta-dados")).toEqual({ cmd: "binario-central", args: ["importar", "pasta-dados"] })
  })
  it("rust: importar roda antes de subir e, se falhar, a subida para com mensagem clara", async () => {
    // o node faz o papel do binário: "node importar <pasta>" não acha o script e sai com erro, como um importar que falhou
    let outro
    try {
      const pedido = (async () => { outro = await subir({ servidor: "rust", exe: process.execPath }) })()
      await expect(pedido).rejects.toThrow(/importação da semente falhou/)
    } finally {
      await outro?.descer()
    }
  })
})

describe("isolamento do servidor sob teste", () => {
  const CHAVES = ["ZEEV_MCP_DIR", "GD_MCP_DIR", "DEMANDAS_MCP_DIR", "CENTRAL_PROJETOS_DIR", "CENTRAL_ORGANOGRAMA", "CENTRAL_CRONOGRAMAS", "CENTRAL_REPORTS_DIR",
    "CENTRAL_PROGRAMACAO_DIR", "CENTRAL_INDICE_DIR", "CENTRAL_DIR_CLAUDE", "CENTRAL_COFRE_COMPARTILHADO", "CLAUDE_EXE", "OUTLOOK_MOTOR", "SAP_MCP_DIR", "RAINBOW_MCP_DIR",
    "HOME", "USERPROFILE", "LOCALAPPDATA", "APPDATA", "ZEEV_SESSAO", "CENTRAL_MPXJ", "GD_CACHE_HIST", "GD_CRIADORES", "GD_ENV", "SAP_ENV_FILE", "SAP_EXPORTS", "SAP_LOGON_EXE", "CENTRAL_FEL_DIST"]
  const dentro = (tmp, p) => path.resolve(p).startsWith(path.resolve(tmp) + path.sep)

  it("o ambiente do filho leva todas as pastas externas para pastas inexistentes dentro da pasta temporária", () => {
    const tmp = path.join(path.resolve("pasta-temporaria-de-teste"), "rodada")
    const env = ambienteIsolado(tmp, "http://127.0.0.1:9")
    for (const k of CHAVES) {
      expect(env[k], k).toBeTruthy()
      expect(dentro(tmp, env[k]), k).toBe(true)
      expect(fs.existsSync(env[k]), k).toBe(false)
    }
    for (const k of ["ALOCADOS_PROJECT_ID", "ALOCADOS_USER", "ALOCADOS_TOKEN"]) expect(env[k], k).toBe("")
    // e o que o filho recebe de fato: o isolamento vence o ambiente de quem chamou
    const filho = ambienteDoFilho({ ...env, PORT: "0" }, { HOME: "/home/real", USERPROFILE: "/perfil/real", PATH: "/bin" })
    expect(filho.HOME).toBe(env.HOME)
    expect(filho.USERPROFILE).toBe(env.USERPROFILE)
  })
  it("a pasta temporária do servidor é a da rodada em qualquer sistema (TEMP e TMP no Windows, TMPDIR no Linux)", () => {
    const tmp = path.join(path.resolve("pasta-temporaria-de-teste"), "rodada")
    const env = ambienteDaRodada({ tmp, urlSentinela: "http://127.0.0.1:9", arqCfg: path.join(tmp, "central.json") })
    for (const k of ["TEMP", "TMP", "TMPDIR"]) expect(env[k], k).toBe(tmp)
    expect(env.CENTRAL_DADOS).toBe(path.join(tmp, "dados"))
    expect(env.CENTRAL_CONFIG).toBe(path.join(tmp, "central.json"))
    // o servidor no ar recebe a mesma pasta, exposta aos casos que plantam arquivos nela (a prévia dos reports)
    expect(central.tmp).toBe(path.dirname(central.dados))
  })
  it("a configuração gravada para o servidor não tem pasta de MCP nem da marca fora da pasta temporária", () => {
    const tmp = path.join(path.resolve("pasta-temporaria-de-teste"), "rodada")
    const exemplo = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "..", "config", "central.exemplo.json"), "utf8").replace(/^\uFEFF/, ""))
    const cfg = configIsolada(exemplo, tmp)
    expect(Object.keys(cfg.mcps)).toEqual(Object.keys(exemplo.mcps))
    for (const [k, p] of Object.entries(cfg.mcps)) { expect(dentro(tmp, p), k).toBe(true); expect(fs.existsSync(p), k).toBe(false) }
    expect(dentro(tmp, path.resolve(cfg.marca.pasta))).toBe(true)
  })
  it("o servidor no ar usa a configuração isolada (arquivo gravado na pasta temporária da rodada)", () => {
    const tmp = path.dirname(central.dados)
    const cfg = JSON.parse(fs.readFileSync(path.join(tmp, "central.json"), "utf8"))
    for (const [k, p] of Object.entries(cfg.mcps)) expect(dentro(tmp, p), k).toBe(true)
    expect(dentro(tmp, path.resolve(cfg.marca.pasta))).toBe(true)
  })
  it("a configuração isolada não tem firebase nem chave de IA", () => {
    const exemplo = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "..", "config", "central.exemplo.json"), "utf8").replace(/^\uFEFF/, ""))
    expect(exemplo.firebase).toBeTruthy()
    const cfg = configIsolada(exemplo, path.resolve("tmp-x"))
    expect(cfg.firebase).toBeUndefined()
    expect(JSON.stringify(cfg)).not.toMatch(/firestore|groq|apiKey/i)
    const gravada = JSON.parse(fs.readFileSync(path.join(path.dirname(central.dados), "central.json"), "utf8"))
    expect(gravada.firebase).toBeUndefined()
  })
  it("o ambiente do filho manda toda saída ao proxy sentinela e deixa só o próprio PC de fora", () => {
    const env = ambienteIsolado(path.resolve("tmp-x"), "http://127.0.0.1:5555")
    expect(env.NODE_USE_ENV_PROXY).toBe("1")
    for (const k of ["HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy"]) expect(env[k]).toBe("http://127.0.0.1:5555")
    for (const k of ["NO_PROXY", "no_proxy"]) expect(env[k]).toBe("127.0.0.1,localhost")
    expect(() => ambienteIsolado(path.resolve("tmp-x"))).toThrow(/sentinela/)
  })
  it("um processo filho com esse ambiente não chega à internet: o pedido para no sentinela (502), sem resolver nome", async () => {
    const sentinela = await criarSentinela()
    try {
      const env = ambienteDoFilho(ambienteIsolado(path.resolve("tmp-x"), sentinela.url))
      const codigo = url => `fetch(${JSON.stringify(url)}, { signal: AbortSignal.timeout(8000) }).then(r => console.log("STATUS " + r.status), e => console.log("FALHOU " + (e.cause?.code ?? e.code ?? e.name) + " " + (e.cause?.hostname ?? "")))`
      // o fetch do Node abre túnel (CONNECT) até para http; outro cliente pode mandar o GET com o endereço inteiro
      for (const [url, alvo] of [["https://example.com", /^CONNECT example\.com:443$/], ["https://example.invalid", /^CONNECT example\.invalid:443$/], ["http://example.com", /^(CONNECT example\.com:80|GET http:\/\/example\.com\/)$/]]) {
        // execFile assíncrono: o sentinela roda neste mesmo processo e precisa do laço de eventos livre para responder
        const stdout = await new Promise(ok => execFile(process.execPath, ["-e", codigo(url)], { env, encoding: "utf8", timeout: 20000 }, (_e, out) => ok(out)))
        // o túnel é recusado (502) e o fetch falha; um GET por proxy receberia o 502 do próprio sentinela
        expect(stdout, url).toMatch(/FALHOU|STATUS 502/)
        // um erro de nome (ENOTFOUND, EAI_AGAIN) seria DNS de verdade
        expect(stdout, url).not.toMatch(/ENOTFOUND|EAI_AGAIN/)
        expect(sentinela.pedidos.some(p => alvo.test(p)), `${url}: ${sentinela.pedidos.join(", ")}`).toBe(true)
      }
    } finally { await sentinela.fechar() }
  })
  it("https.request (não só o fetch) de um processo filho também para no sentinela, sem resolver nome", async () => {
    const sentinela = await criarSentinela()
    try {
      const env = ambienteDoFilho(ambienteIsolado(path.resolve("tmp-x"), sentinela.url))
      for (const [url, alvo] of [["https://example.com/", /^CONNECT example\.com:443$/], ["https://example.invalid/", /^CONNECT example\.invalid:443$/]]) {
        const stdout = await new Promise(ok => execFile(process.execPath, ["-e", codigoHttps(url)], { env, encoding: "utf8", timeout: 20000 }, (_e, out) => ok(out)))
        expect(stdout, url).toMatch(/FALHOU/)
        expect(stdout, url).not.toMatch(/ENOTFOUND|EAI_AGAIN|TEMPO/)
        expect(sentinela.pedidos.some(p => alvo.test(p)), `${url}: ${sentinela.pedidos.join(", ")}`).toBe(true)
      }
    } finally { await sentinela.fechar() }
  })
  it("descer() falha com a lista quando algum pedido chegou ao sentinela, e mesmo assim limpa a rodada", async () => {
    const outro = await subir()
    const tmp = path.dirname(outro.dados)
    // pedido direto ao sentinela: faz o papel de um servidor que tentou sair para a internet
    expect((await fetch(`${outro.sentinela.url}/saida-de-teste`)).status).toBe(502)
    await expect(outro.descer()).rejects.toThrow(/saída para fora do PC.*GET \/saida-de-teste/s)
    expect(fs.existsSync(tmp)).toBe(false)
  })
  it("o PC continua alcançável com o proxy sentinela (a campainha falsa e o servidor)", async () => {
    const http = await import("node:http")
    const srv = http.createServer((_q, s) => s.end("ok")).listen(0, "127.0.0.1")
    await new Promise(ok => srv.once("listening", ok))
    try {
      const env = ambienteDoFilho(ambienteIsolado(path.resolve("tmp-x"), "http://127.0.0.1:9"))
      const stdout = await new Promise(ok => execFile(process.execPath, ["-e", `fetch("http://127.0.0.1:${srv.address().port}").then(x => x.text()).then(t => console.log("RESP " + t), e => console.log("FALHOU " + e.cause?.code))`], { env, encoding: "utf8", timeout: 20000 }, (_e, out) => ok(out)))
      expect(stdout).toContain("RESP ok")
    } finally { srv.close() }
  })
  it("https.request ao próprio PC passa direto (servidor TLS local com certificado gerado na hora, fora do sentinela)", async () => {
    const https = await import("node:https")
    const srv = https.createServer(certificadoAutoassinado(), (_q, s) => s.end("ok")).listen(0, "127.0.0.1")
    await new Promise(ok => srv.once("listening", ok))
    const sentinela = await criarSentinela()
    try {
      const env = ambienteDoFilho(ambienteIsolado(path.resolve("tmp-x"), sentinela.url))
      const stdout = await new Promise(ok => execFile(process.execPath, ["-e", codigoHttps(`https://127.0.0.1:${srv.address().port}/`)], { env, encoding: "utf8", timeout: 20000 }, (_e, out) => ok(out)))
      expect(stdout).toContain("STATUS 200 RESP ok")
      expect(sentinela.pedidos).toEqual([])
    } finally { srv.close(); await sentinela.fechar() }
  })
})
