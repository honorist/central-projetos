// Lançador do servidor da Central para a suíte de contrato: sobe o servidor (Node, ou o binário Rust),
// com dados inventados em pasta temporária, uma campainha ntfy falsa e os acessos prontos (master, comum,
// anônimo, interno). Roda a mesma suíte contra qualquer um dos dois servidores.
import { spawn, spawnSync } from "node:child_process"
import fs from "node:fs"
import http from "node:http"
import os from "node:os"
import path from "node:path"
import { semear } from "./semente.mjs"

const RAIZ = path.resolve(import.meta.dirname, "..")
const MASTER = { email: "master@teste.com", nome: "Master", senha: "senha-do-master-1" }
const COMUM = { email: "comum@teste.com", nome: "Comum", senha: "senha-do-comum-1", nova: "senha-do-comum-2" }
const CABECALHOS = { "Content-Type": "application/json", "X-Central": "1" }

/**
 * Rotas que o lançador usa para deixar os acessos prontos (criar o master, criar o comum, entrar e trocar a senha),
 * além do arquivo token-interno em CENTRAL_LOCAL. Por isso o login mínimo é da etapa 2 em rotas.json: sem ele
 * nenhum servidor sobe para a suíte.
 */
export const ROTAS_DO_LANCADOR = ["POST /api/acesso/criar-master", "POST /api/acesso/usuarios", "POST /api/acesso/entrar", "POST /api/acesso/minha-senha"]

/** "central_sessao=<valor>" do Set-Cookie da resposta (vazio se não veio). */
const cookieDe = r => (r.headers.getSetCookie().find(c => c.startsWith("central_sessao=")) ?? "").split(";")[0]

/** Binário padrão do servidor Rust (cargo build --release dentro de servidor-rs). */
const EXE_RUST = path.join(RAIZ, "servidor-rs", "target", "release", process.platform === "win32" ? "central.exe" : "central")

/** Comando e argumentos do servidor escolhido. `exe` troca o binário do Rust (os testes do lançador usam um caminho falso). */
function comandoDo(servidor, exe = EXE_RUST) {
  if (servidor === "node") return { cmd: process.execPath, args: [path.join(RAIZ, "server", "server.mjs")], exe: process.execPath }
  if (servidor === "rust") {
    if (!fs.existsSync(exe)) throw new Error(`Servidor Rust não encontrado em ${exe}. Compile antes com: cargo build --release (dentro de servidor-rs).`)
    return { cmd: exe, args: [], exe }
  }
  throw new Error(`Servidor desconhecido: "${servidor}" (use "node" ou "rust")`)
}

/**
 * A semente é uma entrada explícita do contrato. semear() grava os dados inventados no formato em disco do Node
 * (semente.mjs descreve o formato); o Node lê essa pasta direto. O Rust guarda as coleções no SQLite, então, antes
 * de subir, o lançador roda o MESMO binário com o subcomando `importar <pastaDados>`: a partir da etapa 2 o Rust
 * precisa oferecer esse subcomando, que lê exatamente o formato gravado por semear() (coleções, _versoes e _lixeira)
 * e grava no banco que o servidor vai abrir. O importar recebe o mesmo ambiente do servidor (CENTRAL_DADOS e o
 * resto) e tem de sair com código 0.
 *
 * Arquivos soltos que o servidor lê de CENTRAL_DADOS e que a semente ou os casos plantam direto na pasta (não são
 * registros de coleção). O Rust deve lê-los da MESMA pasta, no mesmo formato, até a etapa que os migra:
 *   divisoes.json, paradas.json, contratos-acompanhados.json, equipe-status.json, pre-cadastro-orgchart.json,
 *   arquivos-baixados.json, rainbow-consultas.json, materiais/config.json, zeev/padroes-compra.json,
 *   quadros/<projeto>/cena.json e quadros/<projeto>/imagens/<id>.json, resumos-fast/<numero>.json,
 *   integracoes/<fonte>/ultimo.json e integracoes/<fonte>/<AAAA-MM-DD>.json (arquivos, cronogramas, engv10,
 *   greendocs, rainbow, sap).
 * Registro de coleção (projetos, apps, notas...) nunca é plantado direto no disco pelos casos: nasce pela API
 * (PUT /api/<colecao>/<id> com forcar cria com id fixo) ou entra na semente.
 */
export function comandoDeImportar(servidor, exe, pastaDados) {
  return servidor === "rust" ? { cmd: exe, args: ["importar", pastaDados] } : null
}

/** Variáveis do sistema que o filho precisa para rodar; nada mais do ambiente de quem chamou passa. */
const AMBIENTE_PERMITIDO = ["PATH", "Path", "SystemRoot", "windir", "COMSPEC", "PATHEXT", "HOME", "USERPROFILE", "TZ"]

/**
 * Ambiente do servidor sob teste: só a lista permitida do ambiente de quem chamou mais as variáveis do próprio
 * lançador (`extra`). Variáveis soltas na máquina de desenvolvimento (CENTRAL_AGENDA, ZEEV_MCP_DIR, CENTRAL_HOSTS,
 * CLAUDE_EXE...) nunca chegam ao servidor, para a suíte não tocar em sistemas reais.
 */
export function ambienteDoFilho(extra, ambiente = process.env) {
  const out = {}
  for (const k of AMBIENTE_PERMITIDO) if (ambiente[k] !== undefined) out[k] = ambiente[k]
  return { ...out, ...extra }
}

/**
 * Requisito de contrato para QUALQUER servidor (Node ou Rust): ao ficar pronto, escrever na saída padrão a linha
 * "Central de Projetos em http://127.0.0.1:<porta>" (com PORT=0 a porta é a sorteada). O lançador descobre a porta por ela.
 */
export const LINHA_DE_PORTA = /^Central de Projetos em http:\/\/127\.0\.0\.1:(\d+)(?:\s|$)/m

/** Mata o processo e os filhos dele (no Windows, filho.kill() deixa netos para trás). */
function matar(filho) {
  if (!filho || filho.exitCode !== null || filho.signalCode !== null || filho.pid === undefined) return
  if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(filho.pid), "/T", "/F"], { windowsHide: true })
  else filho.kill("SIGKILL")
}

/** Pasta que nunca existe, dentro da pasta temporária da rodada: tudo que apontaria para fora da máquina de teste aponta para cá. */
export const naoExiste = (tmp, ...partes) => path.join(tmp, "inexistente", ...partes)

/**
 * Nenhuma saída para a internet, em duas camadas. (1) Proxy sentinela: com NODE_USE_ENV_PROXY=1 o fetch e o http do
 * Node (servidor e scripts filhos) passam pelo proxy `urlSentinela`, um servidor local da rodada que responde 502 a
 * tudo (inclusive ao CONNECT do https) e anota cada pedido; nenhum nome é resolvido. NO_PROXY deixa de fora só o
 * próprio PC (a campainha ntfy falsa e o servidor). O servidor Rust (reqwest respeita HTTP_PROXY, HTTPS_PROXY e
 * NO_PROXY) recebe exatamente o mesmo ambiente. Se algum pedido chegar ao sentinela, descer() falha com a lista.
 * (2) A configuração isolada não tem firebase nem chaves de IA (configIsolada).
 */
export function semRede(urlSentinela) {
  if (!urlSentinela) throw new Error("Falta o endereço do proxy sentinela: sem ele o servidor sairia para a internet.")
  return {
    NODE_USE_ENV_PROXY: "1",
    HTTP_PROXY: urlSentinela, HTTPS_PROXY: urlSentinela, http_proxy: urlSentinela, https_proxy: urlSentinela,
    NO_PROXY: "127.0.0.1,localhost", no_proxy: "127.0.0.1,localhost",
  }
}

/**
 * Proxy sentinela da rodada: responde 502 a todo pedido (GET por proxy e CONNECT do https) e guarda cada um em
 * `pedidos` como "METODO alvo" (ex.: "CONNECT example.com:443", "GET http://example.com/").
 */
export async function criarSentinela() {
  const pedidos = []
  const srv = http.createServer((req, res) => {
    pedidos.push(`${req.method} ${req.url}`)
    req.resume()
    res.writeHead(502, { "Content-Type": "text/plain; charset=utf-8", Connection: "close" })
    res.end("sentinela do contrato: saída para fora do PC bloqueada")
  })
  srv.on("connect", (req, socket) => {
    pedidos.push(`CONNECT ${req.url}`)
    socket.on("error", () => {})
    socket.end("HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
  })
  await new Promise(ok => srv.listen(0, "127.0.0.1", ok))
  return {
    url: `http://127.0.0.1:${srv.address().port}`,
    pedidos,
    async fechar() { if (srv.listening) { srv.closeAllConnections(); await new Promise(ok => srv.close(ok)) } },
  }
}

/**
 * Variáveis que levam o servidor a pastas ou programas reais da máquina (pasta de MCP, OneDrive, Claude, Outlook, SAP, perfil
 * do usuário): todas apontam para pastas inexistentes dentro de `tmp`. Vale também para o perfil (HOME, USERPROFILE,
 * LOCALAPPDATA, APPDATA), de onde saem os caminhos padrão que o servidor monta sozinho. `urlSentinela`: o proxy
 * sentinela da rodada (semRede).
 */
export function ambienteIsolado(tmp, urlSentinela) {
  const rede = semRede(urlSentinela)
  const n = (...p) => naoExiste(tmp, ...p)
  return {
    HOME: n("perfil"), USERPROFILE: n("perfil"), LOCALAPPDATA: n("perfil", "local"), APPDATA: n("perfil", "roaming"),
    ZEEV_MCP_DIR: n("mcps", "zeev"), GD_MCP_DIR: n("mcps", "greendocs"), DEMANDAS_MCP_DIR: n("mcps", "demandas"),
    SAP_MCP_DIR: n("mcps", "sap"), RAINBOW_MCP_DIR: n("mcps", "rainbow"), OUTLOOK_MOTOR: n("mcps", "outlook", "outlook.js"),
    SAP_ENV_FILE: n("mcps", "sap", ".env"), SAP_EXPORTS: n("mcps", "sap", "exports"), SAP_LOGON_EXE: n("mcps", "sap", "saplogon.exe"),
    GD_ENV: n("mcps", "greendocs", ".env"), GD_CACHE_HIST: n("perfil", "greendocs-historico.json"), GD_CRIADORES: n("perfil", "greendocs-criadores.json"),
    ZEEV_SESSAO: n("perfil", "zeev-sessao.json"), CENTRAL_MPXJ: n("mpxj"),
    CENTRAL_PROJETOS_DIR: n("projetos"), CENTRAL_ORGANOGRAMA: n("organograma", "organograma.html"), CENTRAL_CRONOGRAMAS: n("cronogramas"),
    CENTRAL_REPORTS_DIR: n("reports"), CENTRAL_PROGRAMACAO_DIR: n("programacao"), CENTRAL_INDICE_DIR: n("indice"),
    CENTRAL_DIR_CLAUDE: n("claude"), CENTRAL_COFRE_COMPARTILHADO: n("cofre-compartilhado.json"), CENTRAL_FEL_DIST: n("dist-fel"),
    PPTXGEN_DIR: n("pptxgenjs"),
    CLAUDE_EXE: n("claude", process.platform === "win32" ? "claude.exe" : "claude"),
    ALOCADOS_PROJECT_ID: "", ALOCADOS_USER: "", ALOCADOS_TOKEN: "",
    ...rede,
  }
}

/** A configuração de exemplo sem firebase nem chaves de IA e com as pastas dos MCPs e da marca apontadas para pastas inexistentes dentro de `tmp`. */
export function configIsolada(cfg, tmp) {
  const mcps = Object.fromEntries(Object.keys(cfg.mcps ?? {}).map(k => [k, naoExiste(tmp, "mcps", k)]))
  // sem firebase (alocados e engv10: ALOCADOS_PROJECT_ID vazio cairia no projeto da configuração) e sem chave de IA
  const { firebase: _fb, groq: _g, ia: _ia, ...resto } = cfg
  return { ...resto, mcps, marca: { ...cfg.marca, pasta: naoExiste(tmp, "marca") } }
}

/**
 * Ambiente completo do servidor da rodada (e do importar do Rust): isolamento, proxy sentinela e as pastas da rodada,
 * todas dentro de `tmp`. A pasta temporária do sistema também é `tmp` em qualquer plataforma: TEMP e TMP (Windows)
 * e TMPDIR (Linux, onde os.tmpdir() do Node e std::env::temp_dir() do Rust a leem).
 */
export function ambienteDaRodada({ tmp, urlSentinela, arqCfg }) {
  return ambienteDoFilho({
    ...ambienteIsolado(tmp, urlSentinela),
    PORT: "0", CENTRAL_DADOS: path.join(tmp, "dados"), CENTRAL_COFRE: path.join(tmp, "cred.json"), CENTRAL_LOGS: path.join(tmp, "logs"),
    CENTRAL_DIST: path.join(tmp, "dist"), CENTRAL_LOCAL: path.join(tmp, "local"), CENTRAL_OUTLOOK_AUTO_MIN: "0",
    TEMP: tmp, TMP: tmp, TMPDIR: tmp, CENTRAL_PONTE_NUVEM: "1", CENTRAL_CONFIG: arqCfg,
  })
}

export async function subir({ servidor = process.env.CENTRAL_SERVIDOR ?? "node", exe } = {}) {
  const comando = comandoDo(servidor, exe)
  const { cmd, args } = comando
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "central-contrato-"))
  const dados = path.join(tmp, "dados")
  const local = path.join(tmp, "local")
  const dist = path.join(tmp, "dist")
  const toques = []
  const ntfyFalso = http.createServer((req, res) => {
    let corpo = ""
    req.on("data", d => { corpo += d })
    req.on("end", () => { toques.push({ metodo: req.method, url: req.url, corpo }); res.end("{}") })
  })
  let filho
  let sentinela
  const limpar = async () => {
    matar(filho)
    if (ntfyFalso.listening) await new Promise(ok => ntfyFalso.close(ok))
    await sentinela?.fechar()
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }

  try {
    // dist mínimo: o servidor lê tudo para a memória ao subir (CENTRAL_DIST)
    fs.mkdirSync(path.join(dist, "assets"), { recursive: true })
    fs.writeFileSync(path.join(dist, "index.html"), '<!doctype html><html><head><script type="module" src="/assets/index-abc123.js"></script></head><body>central de teste</body></html>')
    fs.writeFileSync(path.join(dist, "assets", "index-abc123.js"), "console.log('indice')")
    fs.writeFileSync(path.join(dist, "orientacoes.html"), "<!doctype html><html><body>orientacao publica</body></html>")
    semear(dados)
    sentinela = await criarSentinela()
    // campainha da ponte de mentira (no lugar do ntfy): guarda o que a nuvem manda tocar
    await new Promise(ok => ntfyFalso.listen(0, "127.0.0.1", ok))
    // a configuração é sempre a de exemplo (valores inventados), nunca a real de quem roda a suíte
    const base = path.join(RAIZ, "config", "central.exemplo.json")
    const cfg = JSON.parse(fs.readFileSync(base, "utf8").replace(/^﻿/, ""))
    const arqCfg = path.join(tmp, "central.json")
    fs.writeFileSync(arqCfg, JSON.stringify({ ...configIsolada(cfg, tmp), ponte: { ntfy: `http://127.0.0.1:${ntfyFalso.address().port}` } }))

    const env = ambienteDaRodada({ tmp, urlSentinela: sentinela.url, arqCfg })

    // Rust: a semente entra no banco pelo subcomando importar antes de o servidor subir (Node: nada a fazer)
    const imp = comandoDeImportar(servidor, comando.exe, dados)
    if (imp) {
      const r = spawnSync(imp.cmd, imp.args, { cwd: RAIZ, env, encoding: "utf8", windowsHide: true, timeout: 60000 })
      if (r.error || r.status !== 0) throw new Error(`A importação da semente falhou (${imp.cmd} ${imp.args.join(" ")}): ${r.error?.message ?? `código ${r.status}`}. Saída: ${(r.stdout ?? "") + (r.stderr ?? "")}`)
    }

    let saida = ""
    filho = spawn(cmd, args, { cwd: RAIZ, env, windowsHide: true })
    let erroDeSpawn = null
    filho.on("error", e => { erroDeSpawn = e })
    filho.stdout.on("data", d => { saida += d })
    filho.stderr.on("data", d => { saida += d })
    const fim = Date.now() + 60000
    while (!LINHA_DE_PORTA.test(saida)) {
      if (erroDeSpawn) throw new Error(`Não consegui iniciar o servidor ${servidor}: ${erroDeSpawn.message}`)
      if (filho.exitCode !== null || filho.signalCode !== null) throw new Error(`O servidor ${servidor} saiu ao subir (código ${filho.exitCode ?? filho.signalCode}). Saída: ${saida}`)
      if (Date.now() > fim) throw new Error(`Tempo esgotado esperando o servidor ${servidor} subir. Saída: ${saida}`)
      await new Promise(ok => setTimeout(ok, 50))
    }
    const url = `http://127.0.0.1:${LINHA_DE_PORTA.exec(saida)[1]}`

    const pedir = (cookie, extra = {}) => (metodo, rota, corpo) => fetch(url + rota, {
      method: metodo,
      body: corpo === undefined ? undefined : (typeof corpo === "string" ? corpo : JSON.stringify(corpo)),
      headers: { ...CABECALHOS, ...(cookie() ? { Cookie: cookie() } : {}), ...extra },
    })

    // o master nasce pelo próprio PC e fica com o cookie
    const rm = await fetch(`${url}/api/acesso/criar-master`, { method: "POST", body: JSON.stringify(MASTER), headers: CABECALHOS })
    if (rm.status !== 200) throw new Error(`criar-master deu ${rm.status}: ${await rm.text()}`)
    const cookieMaster = cookieDe(rm)
    const master = pedir(() => cookieMaster)

    // o usuário comum: criado pelo master; nasce com a senha a trocar, então troca a própria senha
    const rc = await master("POST", "/api/acesso/usuarios", { email: COMUM.email, nome: COMUM.nome, senha: COMUM.senha, papel: "editor" })
    if (rc.status !== 201) throw new Error(`criar usuário comum deu ${rc.status}: ${await rc.text()}`)
    const re = await fetch(`${url}/api/acesso/entrar`, { method: "POST", body: JSON.stringify({ email: COMUM.email, senha: COMUM.senha }), headers: CABECALHOS })
    if (re.status !== 200) throw new Error(`entrar do comum deu ${re.status}: ${await re.text()}`)
    const rt = await fetch(`${url}/api/acesso/minha-senha`, { method: "POST", body: JSON.stringify({ atual: COMUM.senha, nova: COMUM.nova }), headers: { ...CABECALHOS, Cookie: cookieDe(re) } })
    if (rt.status !== 200) throw new Error(`troca de senha do comum deu ${rt.status}: ${await rt.text()}`)
    const cookieComum = cookieDe(rt)

    // o token interno só vale do próprio PC, pelo cabeçalho X-Central-Interno
    const tokenInterno = fs.readFileSync(path.join(local, "token-interno"), "utf8").trim()

    return {
      url,
      master,
      comum: pedir(() => cookieComum),
      anonimo: pedir(() => ""),
      interno: pedir(() => "", { "X-Central-Interno": tokenInterno }),
      toques,
      dados,
      // a pasta temporária do servidor (TEMP, TMP e TMPDIR): quem planta arquivo que o servidor procura nela usa esta
      tmp,
      sentinela: { url: sentinela.url, pedidos: sentinela.pedidos },
      async descer() {
        await limpar()
        if (sentinela.pedidos.length) throw new Error(`O servidor tentou saída para fora do PC (${sentinela.pedidos.length} pedido(s) no proxy sentinela):\n  ${sentinela.pedidos.join("\n  ")}`)
      },
    }
  } catch (e) {
    await limpar()
    throw e
  }
}
