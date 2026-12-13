// Checagem inversa do inventário: as rotas que o servidor atende, tiradas do código (sem subir o servidor), e as que
// faltam em rotas.json. O inventário (inventario.test.mjs) parte do que o front chama; esta parte do que o servidor serve.
//
// Node (server/rotas/*.mjs e server.mjs): os roteadores decidem pelos pedaços do caminho (a, b, c, d depois de /api) e
// pelo método, em `if` aninhados. A leitura acompanha as chaves e junta as condições dos `if` abertos: `a === "x"` fixa o
// pedaço, `b` sozinho diz que ele existe, `!c` que não existe, `m === "GET"` fixa o método, e `if (a !== "x") return`
// vale para o resto do bloco. Cada `if` vira uma rota candidata; o pedaço sem condição casa com qualquer um (ou nenhum).
// As páginas fora de /api (despachar em server.mjs) saem de `url.pathname === "..."` e das expressões regulares.
//
// Rust (servidor-rs/src): as funções `rotas()` registram os caminhos no axum. Cada caminho registrado (literal, lista de
// caminhos de um `for`, variantes("x") e as ações de projetos) vira candidata com os métodos da cadeia (get, post, put,
// delete; any vale qualquer método). Caminho com {*resto} ou registrado com any despacha por dentro: basta haver em
// rotas.json uma rota com o mesmo começo. Limite conhecido: o despacho interno do Rust não é lido (método por método
// dentro de um any); o lado Node, que é a referência, é lido no detalhe.
import fs from "node:fs"
import path from "node:path"
import { COLECOES } from "./listas.mjs"

const RAIZ = path.resolve(import.meta.dirname, "..")

// ------------------------------------------------------------------------------------------------ leitura do código

/** Troca comentários por espaços (mesmo tamanho), sem mexer em textos entre aspas. */
export function semComentarios(fonte) {
  let out = ""
  let i = 0
  while (i < fonte.length) {
    const ch = fonte[i]
    if (ch === "/" && fonte[i + 1] === "/") {
      while (i < fonte.length && fonte[i] !== "\n") { out += " "; i++ }
      continue
    }
    if (ch === "/" && fonte[i + 1] === "*") {
      const fim = fonte.indexOf("*/", i + 2)
      const ate = fim < 0 ? fonte.length : fim + 2
      out += fonte.slice(i, ate).replace(/[^\n]/g, " ")
      i = ate
      continue
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      const fim = fimDoTexto(fonte, i)
      out += fonte.slice(i, fim)
      i = fim
      continue
    }
    out += ch
    i++
  }
  return out
}

/** Posição logo depois do texto entre aspas que começa em `i` (crase com ${...} dentro conta as chaves). */
function fimDoTexto(fonte, i) {
  const aspa = fonte[i]
  let j = i + 1
  while (j < fonte.length) {
    if (fonte[j] === "\\") { j += 2; continue }
    if (aspa === "`" && fonte[j] === "$" && fonte[j + 1] === "{") {
      let prof = 1
      j += 2
      while (j < fonte.length && prof > 0) {
        if (fonte[j] === '"' || fonte[j] === "'" || fonte[j] === "`") { j = fimDoTexto(fonte, j); continue }
        if (fonte[j] === "{") prof++
        if (fonte[j] === "}") prof--
        j++
      }
      continue
    }
    if (fonte[j] === aspa) return j + 1
    if (aspa !== "`" && fonte[j] === "\n") return j // aspa solta (ex.: ' de um lifetime do Rust): para na linha
    j++
  }
  return j
}

/** Posição do fecho que casa com a abertura em `i` ("(" ou "{" ou "["), pulando textos entre aspas. */
export function fechoDe(fonte, i) {
  const abre = fonte[i]
  const fecha = { "(": ")", "{": "}", "[": "]" }[abre]
  let prof = 0
  for (let j = i; j < fonte.length; j++) {
    const ch = fonte[j]
    if (ch === '"' || ch === "`" || (ch === "'" && abre !== "{")) { j = fimDoTexto(fonte, j) - 1; continue }
    if (ch === abre) prof++
    if (ch === fecha && --prof === 0) return j
  }
  throw new Error(`Sem fecho para "${abre}" na posição ${i}`)
}

// ------------------------------------------------------------------------------------------------ rotas candidatas

/**
 * Rota candidata: { metodos: Set ou null (qualquer), pedacos: [...], prefixo: bool }. Pedaço: { lit: Set } (um dos
 * textos), { tem: true } (existe, qualquer valor), { nao: true } (não existe) ou null (sem condição).
 */
const PEDACOS_API = ["a", "b", "c", "d", "e", "f"] // pedaços 2 a 7 de url.pathname.split("/") (e e f: os que o código tira do caminho)
const VARS_METODO = /\b(?:req\.method|metodo|m)\s*===\s*"([A-Z]+)"/g

/** As condições de um `if` do Node sobre os pedaços e o método. Devolve { pedacos: {a: ...}, metodos } ou null. */
export function condicoesNode(cond) {
  const pedacos = {}
  const juntar = (v, novo) => {
    const atual = pedacos[v]
    if (novo.lit && atual?.lit) { for (const x of novo.lit) atual.lit.add(x); return }
    if (!atual || (atual.tem && novo.lit)) pedacos[v] = novo
  }
  for (const v of PEDACOS_API) {
    for (const m of cond.matchAll(new RegExp(`(?<![\\w.])${v}\\s*===\\s*"([^"]*)"`, "g"))) juntar(v, { lit: new Set([m[1]]) })
    // comparação com algo que não é texto (b === PAGINAS.cracha) ou uso como argumento (X.has(c), hasOwn(P, c ?? "")): existe
    if (new RegExp(`(?<![\\w.])${v}\\s*===\\s*[A-Za-z_]`).test(cond) || new RegExp(`[(,]\\s*${v}\\s*(?:\\?\\?\\s*""\\s*)?\\)`).test(cond)) juntar(v, { tem: true })
    if (new RegExp(`!\\s*${v}(?![\\w.])(?!\\s*[=?])`).test(cond)) juntar(v, { nao: true })
    else if (new RegExp(`(?:^|&&|\\|\\||\\()\\s*${v}\\s*(?=&&|\\|\\||\\)|$)`).test(cond.trim())) juntar(v, { tem: true })
  }
  const metodos = new Set([...cond.matchAll(VARS_METODO)].map(m => m[1]))
  if (!Object.keys(pedacos).length && !metodos.size) return null
  return { pedacos, metodos: metodos.size ? metodos : null }
}

/** As condições de `if (X !== "a" || ...) return`: o resto do bloco tem X === "a". */
function condicoesDeSaida(cond) {
  const pedacos = {}
  const metodos = new Set()
  for (const parte of cond.split("||")) {
    const p = /^\s*\(?\s*([a-d])\s*!==\s*"([^"]*)"\s*\)?\s*$/.exec(parte)
    const m = /^\s*\(?\s*(?:req\.method|metodo|m)\s*!==\s*"([A-Z]+)"\s*\)?\s*$/.exec(parte)
    const nada = /^\s*!\s*([a-f])\s*$/.exec(parte)
    if (p) pedacos[p[1]] = { lit: new Set([p[2]]) }
    else if (m) metodos.add(m[1])
    else if (nada) pedacos[nada[1]] = { tem: true }
    else return null
  }
  return { pedacos, metodos: metodos.size ? metodos : null }
}

/** Junta as condições dos blocos abertos (o mais de dentro vence) numa candidata de /api. */
function candidataApi(pilha) {
  const pedacos = {}
  let metodos = null
  for (const q of pilha) {
    if (!q) continue
    Object.assign(pedacos, q.pedacos)
    if (q.metodos) metodos = q.metodos
  }
  if (!pedacos.a && !metodos) return null
  return { metodos, pedacos: ["api", ...PEDACOS_API.map(v => pedacos[v] ?? null)].map(p => (typeof p === "string" ? { lit: new Set([p]) } : p)), prefixo: false, bloco: true }
}

const SPLIT = String.raw`url\.pathname\.split\("\/"\)(?:\.map\(decodeURIComponent\))?`
/** Pedaço (a a f) do índice N de url.pathname.split("/"): 2 é o primeiro depois de /api. */
const pedacoDoIndice = n => PEDACOS_API[Number(n) - 2] ?? "z"

/**
 * Pedaços que o código tira do caminho em variáveis: `const nome = url.pathname.split("/")[5]` (nome vira d),
 * `const [, , , , , nome] = url.pathname.split("/")` e `const melhorar = url.pathname.split("/")[5] === "melhorar"`.
 * Devolve { nome, troca } ou null; `troca` reescreve uma condição com o pedaço no lugar da variável.
 */
function apelidoEm(trecho) {
  let m = new RegExp(`^const\\s+(\\w+)\\s*=\\s*${SPLIT}\\[(\\d)\\]\\s*===\\s*"([^"]*)"`).exec(trecho)
  if (m) {
    const [, nome, n, lit] = m
    return { nome, troca: c => c.replace(new RegExp(`!\\s*${nome}\\b`, "g"), "true").replace(new RegExp(`\\b${nome}\\b`, "g"), `${pedacoDoIndice(n)} === "${lit}"`) }
  }
  m = new RegExp(`^const\\s+(\\w+)\\s*=\\s*${SPLIT}\\[(\\d)\\]`).exec(trecho)
  if (m) {
    const [, nome, n] = m
    return { nome, troca: c => c.replace(new RegExp(`(?<![\\w.])${nome}\\b`, "g"), pedacoDoIndice(n)) }
  }
  m = new RegExp(`^const\\s+\\[([\\s,\\w]*)\\]\\s*=\\s*${SPLIT}`).exec(trecho)
  if (m) {
    const nomes = m[1].split(",").map(x => x.trim())
    const trocas = nomes.map((nome, n) => (nome && !PEDACOS_API.includes(nome) ? [nome, pedacoDoIndice(n)] : null)).filter(Boolean)
    return { nome: trocas.map(t => t[0]).join(","), troca: c => trocas.reduce((acc, [nome, p]) => acc.replace(new RegExp(`(?<![\\w.])${nome}\\b`, "g"), p), c) }
  }
  return null
}

/** As candidatas de um roteador do Node (código de server/rotas/*.mjs ou o trecho dos roteadores de server.mjs). */
export function rotasDoRoteadorNode(fonte) {
  const texto = semComentarios(fonte)
  const candidatas = []
  const pilha = [] // um item por chave aberta: as condições do bloco (ou null)
  const apelidos = [[]] // um item por chave aberta: as variáveis tiradas do caminho declaradas no bloco
  let pendente = null // condições do `if` cujo bloco abre na próxima chave
  const reescrever = cond => apelidos.flat().reduce((c, a) => a.troca(c), cond.replace(new RegExp(`${SPLIT}\\[(\\d)\\]`, "g"), (_x, n) => pedacoDoIndice(n)))
  for (let i = 0; i < texto.length; i++) {
    const ch = texto[i]
    if (ch === '"' || ch === "'" || ch === "`") { i = fimDoTexto(texto, i) - 1; continue }
    if (ch === "{") { pilha.push(pendente ? { ...pendente } : null); apelidos.push([]); pendente = null; continue }
    if (ch === "}") { if (!pilha.length) throw new Error(`Chave fechada a mais na posição ${i}`); pilha.pop(); apelidos.pop(); continue }
    if (ch === "c" && !/[\w$.]/.test(texto[i - 1] ?? "") && texto.startsWith("const", i)) {
      const a = apelidoEm(texto.slice(i, i + 300))
      if (a) apelidos.at(-1).push(a)
      continue
    }
    const eIf = ch === "i" && texto[i + 1] === "f" && !/[\w$.]/.test(texto[i - 1] ?? "") && /^if\s*\(/.test(texto.slice(i, i + 8))
    if (eIf) {
      i = texto.indexOf("(", i)
      const fim = fechoDe(texto, i)
      const cond = reescrever(texto.slice(i + 1, fim))
      const depois = texto.slice(fim + 1).trimStart()
      i = fim
      if (depois.startsWith("return")) {
        const saida = condicoesDeSaida(cond)
        if (saida && pilha.length) {
          const topo = pilha[pilha.length - 1] ?? { pedacos: {}, metodos: null }
          pilha[pilha.length - 1] = { pedacos: { ...topo.pedacos, ...saida.pedacos }, metodos: saida.metodos ?? topo.metodos }
          const c = candidataApi(pilha)
          if (c) candidatas.push(c)
          continue
        }
      }
      const q = condicoesNode(cond)
      const c = candidataApi([...pilha, q])
      if (c) candidatas.push(c)
      if (depois.startsWith("{")) pendente = q
    }
  }
  return candidatas
}

/** Caminho com :param de uma expressão regular do despachar (/^\/marca\/[A-Za-z0-9]+$/). Devolve os caminhos possíveis. */
export function caminhosDaRegex(fonte) {
  let s = fonte.replace(/^\^/, "").replace(/\$$/, "").replace(/\\\/\?$/, "")
  const finais = s.endsWith("(\\/|$)") ? ["", "/:resto"] : [""]
  s = s.replace(/\(\\\/\|\$\)$/, "")
  s = s.replace(/\[[^\]]*\]\+/g, ":x").replace(/\\\//g, "/")
  if (/[\\()[\]|*+?]/.test(s)) throw new Error(`Expressão regular de rota que a checagem inversa não sabe ler: ${fonte}`)
  return finais.map(f => s + f)
}

/** As candidatas fora de /api do despachar de server.mjs (organograma, marca, FEL, orientações). */
export function paginasDoDespachar(trecho) {
  const candidatas = []
  for (const m of semComentarios(trecho).matchAll(/if\s*\(([^\n]*?)\)\s*\{/g)) {
    const cond = m[1]
    const metodos = new Set([...cond.matchAll(VARS_METODO)].map(x => x[1]))
    const caminhos = [
      ...[...cond.matchAll(/url\.pathname\s*===\s*"([^"]+)"/g)].map(x => x[1]),
      ...[...cond.matchAll(/\/(\^[^/\s][^\s]*?)\/\.test\(url\.pathname\)/g)].flatMap(x => caminhosDaRegex(x[1])),
    ]
    for (const c of caminhos) candidatas.push(candidataDeCaminho(c, metodos.size ? metodos : null, false))
  }
  return candidatas
}

/** Candidata de um caminho escrito ("/api/x/:id" ou "/api/x/{id}"). */
export function candidataDeCaminho(caminho, metodos, prefixo) {
  const pedacos = caminho.split("/").slice(1).filter((p, i, t) => p || i < t.length - 1)
  return { metodos, prefixo, pedacos: pedacos.map(p => (/^[:{]/.test(p) ? { tem: true } : { lit: new Set([p]) })) }
}

/** Todas as candidatas do servidor Node, lidas de server/rotas/*.mjs e de server.mjs. */
export function rotasDoNode(raiz = RAIZ) {
  const pasta = path.join(raiz, "server", "rotas")
  const candidatas = []
  for (const nome of fs.readdirSync(pasta).filter(n => n.endsWith(".mjs") && !n.endsWith(".test.mjs"))) {
    candidatas.push(...rotasDoRoteadorNode(fs.readFileSync(path.join(pasta, nome), "utf8")))
  }
  const server = semComentarios(fs.readFileSync(path.join(raiz, "server", "server.mjs"), "utf8"))
  const ini = server.indexOf("const ROTEADORES = [")
  if (ini < 0) throw new Error("server.mjs sem a lista ROTEADORES: a checagem inversa precisa ser revista")
  const abre = server.indexOf("[", ini)
  candidatas.push(...rotasDoRoteadorNode(server.slice(abre + 1, fechoDe(server, abre))))
  const desp = server.indexOf("async function despachar(")
  if (desp < 0) throw new Error("server.mjs sem a função despachar: a checagem inversa precisa ser revista")
  const corpo = server.indexOf("{", server.indexOf(")", desp))
  candidatas.push(...paginasDoDespachar(server.slice(corpo, fechoDe(server, corpo) + 1)))
  return candidatas
}

// ------------------------------------------------------------------------------------------------ Rust

/** Métodos de uma cadeia do axum (get(x).post(y).fallback(z)); null = qualquer (any). */
export function metodosDaCadeia(cadeia) {
  if (/(?:^|[^\w.])any\s*\(/.test(cadeia)) return null
  const ms = new Set([...cadeia.matchAll(/(?:^|[^\w])(get|post|put|delete)\s*\(/g)].map(m => m[1].toUpperCase()))
  return ms.size ? ms : null
}

/** O segundo argumento de uma chamada cujo primeiro argumento termina em `i` (posição da vírgula): até o fecho. */
function segundoArgumento(texto, virgula) {
  let prof = 0
  for (let j = virgula + 1; j < texto.length; j++) {
    const ch = texto[j]
    if (ch === '"') { j = fimDoTexto(texto, j) - 1; continue }
    if (ch === "(" || ch === "[" || ch === "{") prof++
    if (ch === ")" || ch === "]" || ch === "}") { if (prof === 0) return texto.slice(virgula + 1, j); prof-- }
    if (ch === "," && prof === 0) return texto.slice(virgula + 1, j)
  }
  return ""
}

/** A cadeia do `.route(x, CADEIA)` do corpo de um `for` que começa depois de `i`. */
function cadeiaDoFor(texto, i) {
  const abre = texto.indexOf("{", i)
  const corpo = texto.slice(abre, fechoDe(texto, abre) + 1)
  const r = corpo.indexOf(".route(")
  if (r < 0) return null
  const p = corpo.indexOf("(", r)
  const fim = fechoDe(corpo, p)
  const args = corpo.slice(p + 1, fim)
  const v = args.indexOf(",")
  return { cadeia: args.slice(v + 1), primeiro: args.slice(0, v) }
}

/** Normaliza um caminho do axum: {x} vira :x, {*resto} e a barra final viram "prefixo". */
function caminhoDoAxum(c) {
  const prefixo = /\{\*\w+\}$/.test(c) || c.endsWith("/")
  const limpo = c.replace(/\/\{\*\w+\}$/, "").replace(/\/$/, "") || "/"
  return { caminho: limpo.replace(/\{(\w+)\}/g, ":$1"), prefixo }
}

/** As candidatas registradas nas funções `rotas()` de um arquivo .rs. */
export function rotasDoArquivoRust(fonte) {
  const texto = semComentarios(fonte)
  const candidatas = []
  const constantes = new Map() // const NOME: [&str; n] = ["a", ...]
  for (const m of texto.matchAll(/const\s+(\w+)\s*:\s*\[&str;\s*\d+\]\s*=\s*\[([^\]]*)\]/g)) constantes.set(m[1], [...m[2].matchAll(/"([^"]*)"/g)].map(x => x[1]))
  // rotas() ou genérica (rotas<S>() -> Router<S> where ...)
  for (const f of texto.matchAll(/fn\s+rotas\s*(?:<[^>]*>)?\s*\(\s*\)\s*->\s*Router[^{]*\{/g)) {
    const ini = f.index + f[0].length - 1
    const corpo = texto.slice(ini, fechoDe(texto, ini) + 1)
    const add = (caminho, cadeia) => {
      if (/rota_inexistente/.test(cadeia)) return // o próprio servidor responde 404 (/api/acesso fora das rotas de acesso)
      const { caminho: c, prefixo } = caminhoDoAxum(caminho)
      const metodos = metodosDaCadeia(cadeia)
      candidatas.push(candidataDeCaminho(c, metodos, prefixo || metodos === null))
    }
    // ações de projetos: format!("/api/projetos/{{id}}/{acao}{fim}") com as ações da constante e das tuplas ("x", put(...))
    const formato = /format!\("([^"]*\{acao\}[^"]*)"\)/.exec(corpo)
    for (const m of corpo.matchAll(/"([^"]*)"/g)) {
      const lit = m[1]
      const depois = corpo.slice(m.index + m[0].length).trimStart()
      if (lit.startsWith("/")) {
        if (/\{(?!\{|\*|\w+\})/.test(lit.replace(/\{\{/g, ""))) continue // format! com {variavel}: tratado à parte
        if (depois.startsWith(",")) {
          // .route("lit", CADEIA), com_resto(r, "lit", CADEIA) ou a tupla ("lit", CADEIA)
          add(lit, segundoArgumento(corpo, corpo.indexOf(",", m.index + m[0].length)))
        } else {
          // item de uma lista de um for: a cadeia é a do .route do corpo do for
          const fimLista = corpo.indexOf("]", m.index)
          const r = cadeiaDoFor(corpo, fimLista)
          if (!r) throw new Error(`Caminho ${lit} numa lista sem .route no for: a checagem inversa precisa ser revista`)
          if (/\{base\}/.test(corpo.slice(fimLista, fimLista + 400)) || /format!/.test(r.primeiro)) {
            // for base in [...] { .route(base) .route(format!("{base}/")) .route(format!("{base}/{{*resto}}")) } ou com_variantes(base)
            add(lit + "/{*resto}", r.cadeia)
          } else add(lit, r.cadeia)
        }
      } else if (formato && depois.startsWith(",") && /^[a-z-]+$/.test(lit)) {
        const cadeia = segundoArgumento(corpo, corpo.indexOf(",", m.index + m[0].length))
        add(formato[1].replace("{{id}}", "{id}").replace("{acao}", lit).replace("{fim}", "/{*resto}"), cadeia)
      }
    }
    if (formato) {
      const c = /(\w+)\s*\.iter\(\)\s*\.map\(\|\w+\|\s*\(\*\w+,\s*([^)]*\))\)\)/.exec(corpo)
      if (!c || !constantes.has(c[1])) throw new Error("rotas() com format! de {acao} sem a constante das ações: a checagem inversa precisa ser revista")
      for (const acao of constantes.get(c[1])) add(formato[1].replace("{{id}}", "{id}").replace("{acao}", acao).replace("{fim}", "/{*resto}"), c[2])
    }
    // variantes("x"): /api/x, /api/x/ e /api/x/{*resto} com a cadeia do corpo do for
    for (const m of corpo.matchAll(/variantes\("([^"]+)"\)/g)) {
      const r = cadeiaDoFor(corpo, m.index)
      add(`/api/${m[1]}/{*resto}`, r.cadeia)
    }
  }
  return candidatas
}

/** Todas as candidatas do servidor Rust, lidas de servidor-rs/src. */
export function rotasDoRust(raiz = RAIZ) {
  const candidatas = []
  const andar = dir => {
    for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, d.name)
      if (d.isDirectory()) andar(p)
      else if (d.name.endsWith(".rs")) {
        const fonte = fs.readFileSync(p, "utf8")
        const lidas = rotasDoArquivoRust(fonte)
        // arquivo que registra rota (fora do módulo de teste, que fica por último) e não rende candidata: a leitura não
        // entendeu o arquivo (assinatura ou forma nova) e a checagem ficaria cega a ele sem aviso
        const semTestes = semComentarios(fonte).split("#[cfg(test)]")[0]
        if (/\.route\(/.test(semTestes) && !lidas.length) throw new Error(`${path.relative(raiz, p)} registra rotas (.route) e a checagem inversa não leu nenhuma: reveja rotasDoArquivoRust`)
        candidatas.push(...lidas)
      }
    }
  }
  andar(path.join(raiz, "servidor-rs", "src"))
  return candidatas
}

// ------------------------------------------------------------------------------------------------ comparação

/** O pedaço da candidata casa com o pedaço de rotas.json (`seg` é undefined quando o caminho do inventário acabou)? */
function pedacoCasa(p, seg) {
  if (p === null) return true
  if (p.nao) return seg === undefined
  if (seg === undefined) return false
  if (p.tem) return true
  if (seg === ":colecao") return [...p.lit].every(x => COLECOES.includes(x))
  return seg.startsWith(":") || p.lit.has(seg)
}

/**
 * A rota de rotas.json atende a candidata? Candidata com método é uma rota: o caminho tem exatamente os pedaços com
 * condição (o pedaço sem condição no meio existe; no fim, não), ou mais, se for prefixo. Candidata sem método é o
 * bloco de um grupo (`if (a === "x") {`): basta uma rota do inventário dentro dele.
 */
export function cobre(candidata, rota) {
  if (candidata.metodos && !candidata.metodos.has(rota.metodo)) return false
  const segs = rota.caminho.split("/").slice(1).filter(Boolean)
  const ps = candidata.pedacos
  if (!candidata.metodos && !candidata.prefixo && candidata.bloco) return ps.every((p, i) => pedacoCasa(p, segs[i]))
  // quantos pedaços a rota tem: até o último com condição (o "não existe" fecha o caminho antes dele)
  let k = ps.length - 1
  while (k >= 0 && ps[k] === null) k--
  const tamanho = k >= 0 && ps[k].nao ? k : k + 1
  if (segs.length < tamanho) return false
  if (segs.length > tamanho && !candidata.prefixo) return false
  return ps.every((p, i) => (p === null && i < tamanho ? segs[i] !== undefined : pedacoCasa(p, segs[i])))
}

/** Texto legível de uma candidata ("GET,POST /api/x/<algum>/:b"). */
export function descrever(c) {
  const ps = c.pedacos.map(p => (p === null ? "*" : p.nao ? "(nada)" : p.tem ? ":param" : [...p.lit].join("|")))
  while (ps.at(-1) === "*" || ps.at(-1) === "(nada)") ps.pop()
  return `${c.metodos ? [...c.metodos].join(",") : "QUALQUER"} /${ps.join("/")}${c.prefixo ? "/..." : ""}`
}

/** As candidatas que nenhuma rota de rotas.json atende (sem repetição). */
export function faltandoEm(rotas, candidatas) {
  const faltando = new Set()
  // `(b === "x" || b === "y")` são duas rotas: cada texto precisa da sua
  const abrir = c => {
    const i = c.pedacos.findIndex(p => p?.lit?.size > 1)
    if (i < 0) return [c]
    return [...c.pedacos[i].lit].flatMap(x => abrir({ ...c, pedacos: c.pedacos.map((p, j) => (j === i ? { lit: new Set([x]) } : p)) }))
  }
  for (const c of candidatas.flatMap(abrir)) {
    const metodos = c.metodos ? [...c.metodos] : [null]
    // cada método precisa da sua rota: GET e PUT no mesmo caminho são duas rotas
    for (const m of metodos) {
      const uma = { ...c, metodos: m ? new Set([m]) : null }
      if (!rotas.some(r => cobre(uma, r))) faltando.add(descrever(uma))
    }
  }
  return [...faltando].sort()
}
