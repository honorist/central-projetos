// Varredura de nomes que não podem ir para o repositório: empresa, contratada, fornecedores, domínios,
// endereços dos sistemas, pessoas (dados/pessoas e os campos de pessoa dos snapshots), empresas, códigos de
// fornecedor, números de documento e nomes de projeto dos snapshots, o usuário, os termos da configuração, os
// PEPs, códigos AX, RCs e pedidos reais de dados/ (também dentro de sequência maior de dígitos), CNPJ e CPF com
// dígito verificador válido, caminhos absolutos do Windows e de rede, uma passada "espremida" (sem separadores)
// dos termos de mais valor e o primeiro nome do usuário e da prioridade de e-mails em identificador ou e-mail. Percorre os arquivos fora dos caminhos do .gitignore, sem diferença
// de maiúsculas e acentos, no conteúdo e no nome de cada arquivo e pasta. Office (.xlsx/.docx/.pptx) e
// outros zips: abre e procura nos .xml de dentro. Binário que não dá para ler (imagem, PDF): acusa como
// "arquivo binário não verificado", salvo se estiver em varredura.binariosConferidos.
// Uso: node scripts/varredura.mjs [--resumo]   (sai com 1 se achar algo, 2 se faltar a configuração ou
// se a varredura ficaria fraca: nenhuma pessoa ou nenhum PEP em dados/)

import { execFileSync } from "node:child_process"
import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import zlib from "node:zlib"
import { pathToFileURL } from "node:url"
import { lerConfig, RAIZ_APP } from "../server/config.mjs"

/** Sem acento e em minúsculas. */
export const normalizar = s => String(s ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()

/** Separa camelCase ("comAcme" vira "com Acme", "ACMEPortal" vira "ACME Portal"), para o termo casar dentro de identificadores. */
const RE_CAMEL = /([a-z\xdf-\xff])([A-Z\xc0-\xde])/g
const RE_SIGLA = /([A-Z\xc0-\xde])([A-Z\xc0-\xde][a-z\xdf-\xff])/g
const separarCamel = s => String(s).replace(RE_CAMEL, "$1 $2").replace(RE_SIGLA, "$1 $2")

export const NAO_VERIFICADO = "arquivo binário não verificado"

const SUBSTITUTO = String.fromCharCode(0xfffd)
const ENTIDADES = { amp: "&", quot: "\"", apos: "'", lt: "<", gt: ">", nbsp: " " }
/** Caractere de um código; controle (quebra de linha inclusive) vira espaço para não mudar a contagem de linhas. */
const caractere = n => (n < 32 || n === 127 || n > 0x10ffff ? " " : String.fromCodePoint(n))

/** Desfaz escapes que esconderiam um termo: \uXXXX, entidades HTML e %XX. */
function desescapar(s) {
  return s
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => caractere(parseInt(h, 16)))
    .replace(/&#x([0-9a-fA-F]{1,6});/g, (_, h) => caractere(parseInt(h, 16)))
    .replace(/&#(\d{1,7});/g, (_, d) => caractere(Number(d)))
    .replace(/&([a-zA-Z])(acute|grave|tilde|circ|uml|cedil|ring);/g, "$1")
    .replace(/&(amp|quot|apos|lt|gt|nbsp);/g, (_, n) => ENTIDADES[n])
    .replace(/(?:%[0-9a-fA-F]{2})+/g, m => {
      try { return [...decodeURIComponent(m)].map(c => caractere(c.codePointAt(0))).join("") } catch { return m }
    })
}

/**
 * Leituras do arquivo como texto: UTF-16 pelo BOM, ou UTF-8; se o UTF-8 tiver caractere inválido, o UTF-8
 * e o latin1 (arquivo misto: um termo pode estar em qualquer dos dois). Lista vazia = binário.
 */
function decodificar(buf) {
  if (buf[0] === 0xff && buf[1] === 0xfe) return [buf.subarray(2).toString("utf16le")]
  if (buf[0] === 0xfe && buf[1] === 0xff) {
    const b = Buffer.from(buf.subarray(2, 2 + ((buf.length - 2) & ~1)))
    return [b.swap16().toString("utf16le")]
  }
  if (buf.subarray(0, 8000).includes(0)) return []
  const t = buf.toString("utf8")
  return t.includes(SUBSTITUTO) ? [t, buf.toString("latin1")] : [t]
}

// ---------------------------------------------------------------- zip (Office)

const ehZip = buf => buf.length >= 4 && buf.readUInt32LE(0) === 0x04034b50
/** Zip dentro de zip: até este nível; mais fundo vira "não verificado". */
const PROFUNDIDADE_ZIP = 4

/** Entradas de um zip pelo diretório central: [{ nome, ler() }]. Zip64, cifrado ou quebrado: erro. */
function lerZip(buf) {
  let fim = -1
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) if (buf.readUInt32LE(i) === 0x06054b50) { fim = i; break }
  if (fim < 0) throw new Error("zip sem diretório central")
  const total = buf.readUInt16LE(fim + 10)
  let p = buf.readUInt32LE(fim + 16)
  const entradas = []
  for (let k = 0; k < total; k++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error("diretório central quebrado")
    const flags = buf.readUInt16LE(p + 8)
    const metodo = buf.readUInt16LE(p + 10)
    const tamanho = buf.readUInt32LE(p + 20)
    const nNome = buf.readUInt16LE(p + 28)
    const local = buf.readUInt32LE(p + 42)
    const nome = buf.toString("utf8", p + 46, p + 46 + nNome)
    p += 46 + nNome + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32)
    entradas.push({
      nome,
      ler: () => {
        if (flags & 1) throw new Error("entrada cifrada")
        if (tamanho === 0xffffffff || local === 0xffffffff) throw new Error("zip64")
        if (buf.readUInt32LE(local) !== 0x04034b50) throw new Error("cabeçalho local quebrado")
        const inicio = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28)
        const corpo = buf.subarray(inicio, inicio + tamanho)
        if (metodo === 0) return corpo
        if (metodo === 8) return zlib.inflateRawSync(corpo)
        throw new Error(`compressão ${metodo}`)
      },
    })
  }
  return entradas
}

const escapar = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
const SEPARADOR = /[\s._-]+/g
const chaveTexto = s => s.replace(SEPARADOR, " ").trim()

// ---------------------------------------------------------------- .gitignore

function padraoParaRegex(padrao) {
  let p = padrao
  let ancorado = false
  if (p.startsWith("/")) { ancorado = true; p = p.slice(1) } else if (p.includes("/")) ancorado = true
  let re = ""
  for (let i = 0; i < p.length; i++) {
    const c = p[i]
    if (c === "*" && p[i + 1] === "*") {
      if (p[i + 2] === "/") { re += "(?:.*/)?"; i += 2 } else { re += ".*"; i += 1 }
    } else if (c === "*") re += "[^/]*"
    else if (c === "?") re += "[^/]"
    else re += escapar(c)
  }
  return new RegExp(ancorado ? `^${re}$` : `(?:^|/)${re}$`)
}

/** Arquivos que o git acompanha (caminhos relativos à raiz), ou null sem git. */
function arquivosDoGit(raiz) {
  try { return execFileSync("git", ["ls-files", "-z"], { cwd: raiz, encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "ignore"] }).split("\0").filter(Boolean) }
  catch { return null }
}

/**
 * Lê o .gitignore da raiz e devolve (caminhoRelativo, ehPasta) => ignorado. Última regra que casa vale.
 * Também o .git/info/exclude (o que fica só neste PC: README e logos com nomes reais, 02/12/2026), mas só para
 * o que o git NÃO acompanha: arquivo já enviado nunca escapa da varredura. Sem git, o exclude não vale.
 */
export function lerIgnorados(raiz, { acompanhados = () => arquivosDoGit(raiz) } = {}) {
  const doGitignore = regrasDe(lerLinhas(path.join(raiz, ".gitignore")))
  const doExclude = regrasDe(lerLinhas(path.join(raiz, ".git", "info", "exclude")))
  const lista = doExclude.length ? acompanhados() : null
  const arquivos = new Set(lista ?? [])
  const pastas = new Set((lista ?? []).flatMap(f => f.split("/").slice(0, -1).map((_, i, ps) => ps.slice(0, i + 1).join("/"))))
  return (rel, ehPasta) => {
    if (casa(doGitignore, rel, ehPasta)) return true
    if (!lista || (ehPasta ? pastas.has(rel) : arquivos.has(rel))) return false
    return casa(doExclude, rel, ehPasta)
  }
}

function lerLinhas(arq) {
  try { return fs.readFileSync(arq, "utf8").split(/\r?\n/) } catch { return [] }
}

function casa(regras, rel, ehPasta) {
  let ignorado = false
  for (const r of regras) if ((!r.soPasta || ehPasta) && r.re.test(rel)) ignorado = !r.negar
  return ignorado
}

function regrasDe(linhas) {
  const regras = []
  for (const bruta of linhas) {
    let l = bruta.replace(/\s+$/, "")
    if (!l || l.startsWith("#")) continue
    const negar = l.startsWith("!")
    if (negar) l = l.slice(1)
    const soPasta = l.endsWith("/")
    if (soPasta) l = l.replace(/\/+$/, "")
    if (l) regras.push({ re: padraoParaRegex(l), negar, soPasta })
  }
  return regras
}

// ---------------------------------------------------------------- termos

const PARTICULAS = new Set(["de", "da", "do", "das", "dos", "e", "di", "del", "van", "von"])

/** JSON de dados/; o que existe mas não abre entra em `ilegiveis` (arquivo ausente não conta). */
function lerJson(arq, ilegiveis) {
  let bruto
  try { bruto = fs.readFileSync(arq) } catch { return null }
  try {
    const texto = (arq.endsWith(".gz") ? zlib.gunzipSync(bruto) : bruto).toString("utf8")
    return JSON.parse(texto.charCodeAt(0) === 0xfeff ? texto.slice(1) : texto)
  } catch { ilegiveis.push(arq); return null }
}

const arquivosJson = (dir, comGz = false) => {
  try {
    return fs.readdirSync(dir).filter(n => n.endsWith(".json") || (comGz && n.endsWith(".json.gz"))).map(n => path.join(dir, n))
  } catch { return [] }
}

/**
 * Nomes de dados/pessoas com 2 palavras ou mais: o completo e o primeiro nome com cada sobrenome,
 * separado e colado, e a inicial colada no sobrenome (parte local de e-mail): "Maria Clara Exemplar" dá
 * "maria clara exemplar", "maria exemplar", "mariaexemplar", "mexemplar" (e o mesmo com "clara"). Sobrenome
 * sozinho não entra (Dias, Lima, Costa são palavras comuns); os que precisam entrar vão em varredura.termos.
 */
function nomesDasPessoas(dados, ilegiveis) {
  const nomes = new Set()
  const sobrenomes = new Set() // só para e-mail: inicial + sobrenome antes do @ ("m.exemplar@")
  let pessoas = 0
  for (const arq of arquivosJson(path.join(dados, "pessoas"))) {
    const p = lerJson(arq, ilegiveis)
    if (!p) continue
    let contou = false
    for (const n of [p.nome, ...(Array.isArray(p.outrosNomes) ? p.outrosNomes : [])]) {
      if (!expandirNome(n, nomes, sobrenomes)) continue
      if (!contou) { pessoas++; contou = true }
    }
  }
  return { nomes, pessoas, sobrenomes }
}

/** O nome completo e as combinações do primeiro nome com cada sobrenome (ver nomesDasPessoas). Devolve se entrou. */
function expandirNome(n, nomes, sobrenomes) {
  const palavras = normalizar(n).replace(/[^a-z\s'-]/g, " ").split(/\s+/).filter(Boolean)
  if (palavras.length < 2) return false
  const [primeiro] = palavras
  nomes.add(palavras.join(" "))
  for (const sobrenome of palavras.slice(1)) {
    if (sobrenome.length < 2 || PARTICULAS.has(sobrenome)) continue
    nomes.add(`${primeiro} ${sobrenome}`)
    nomes.add(`${primeiro}${sobrenome}`)
    if (sobrenome.length >= 3) { nomes.add(`${primeiro[0]}${sobrenome}`); sobrenomes.add(sobrenome) }
  }
  return true
}

// ---------------------------------------------------------------- termos dos snapshots

/** Campos de pessoa nos snapshots (dados/integracoes/<fonte>/ultimo.json), sem diferença de maiúsculas. */
const CAMPOS_PESSOA = new Set(["comquem", "responsavel", "responsavelempresa", "quem", "taskresponsible", "projetista",
  "solicitante", "consultor", "consultores", "criador", "prestador", "consultor de engenharia", "autor", "comprador", "liberador", "lider"])
/** Listas cujo "nome" é de pessoa. */
const LISTAS_PESSOA = new Set(["participantes", "pessoas", "naolistados", "prestadores"])
/** Palavras que mostram que o texto não é nome de pessoa (área, etapa, papel, empresa). */
const NAO_PESSOA = new Set(["ltda", "engenharia", "suprimentos", "liberacao", "gestor", "gestora", "notificador", "notificacao", "area", "setor",
  "equipe", "fornecedor", "empresa", "aprovacao", "gerente", "gerentes", "especialistas", "compras", "comprador", "grupo", "operacao",
  "manutencao", "seguranca", "projetos", "sa", "eireli", "consultoria", "servicos", "industria", "automacao", "montagens", "sistema"])
/** Sufixos e palavras genéricas tirados do nome de empresa antes de virar termo. */
const SUFIXOS_EMPRESA = /\b(ltda|s\s*\/?\s*a|s\.a\.?|eireli|epp|me|cia|companhia)\b\.?/g
const GENERICAS_EMPRESA = new Set(["engenharia", "consultoria", "servicos", "servico", "comercio", "industria", "industrial", "industriais",
  "tecnologia", "solucoes", "sistemas", "brasil", "grupo", "montagens", "montagem", "equipamentos", "projetos", "participacoes",
  "automacao", "e", "de", "da", "do", "dos", "das", "fornecedor", "empresa", "manutencao", "construcoes", "obras", "eletrica", "mecanica"])
/** Palavras que não contam para o nome de projeto ter 2 palavras "que importam". */
const VAZIAS_PROJETO = new Set(["de", "da", "do", "das", "dos", "e", "para", "com", "na", "no", "nas", "nos", "em", "a", "o", "as", "os",
  "projeto", "estudo", "novo", "nova"])

/** Nome de pessoa vindo de sistema: 2 a 6 palavras só de letras, nenhuma de área/papel/empresa. */
function pareceNomeDePessoa(s) {
  const palavras = normalizar(s).replace(/[^a-z\s'-]/g, " ").split(/\s+/).filter(Boolean)
  if (palavras.length < 2 || palavras.length > 6) return false
  if (/\d/.test(s)) return false
  return !palavras.some(p => NAO_PESSOA.has(p))
}

/** Empresa vinda de sistema: sem código na frente ("504 ", "000001 - ") e sem sufixo jurídico; o nome e o núcleo. */
function termosDaEmpresa(s) {
  const base = normalizar(s).replace(/^\s*\d+\s*-?\s*/, "").replace(SUFIXOS_EMPRESA, " ").replace(/[^a-z0-9&\s-]/g, " ").replace(/\s+/g, " ").trim()
  const out = []
  if (base.length >= 4 && !GENERICAS_EMPRESA.has(base)) out.push(base)
  const nucleo = base.split(" ").filter(w => !GENERICAS_EMPRESA.has(w)).join(" ")
  // núcleo de uma palavra só entra com 4 letras ou mais (3 letras soltas acham sigla de qualquer coisa)
  if (nucleo && nucleo !== base && (nucleo.includes(" ") || nucleo.length >= 4)) out.push(nucleo)
  return out
}

/**
 * Do que os sistemas trazem (snapshots de dados/integracoes e projetos de dados/projetos): pessoas, empresas,
 * códigos de fornecedor, números de documento do GreenDocs e nomes de projeto.
 */
function termosDosSnapshots(dados, ilegiveis) {
  const pessoas = new Set(), empresas = new Set(), codigos = new Set(), itens = new Set(), projetos = new Set()
  const projeto = s => {
    const n = normalizar(s).replace(/[^a-z0-9\s.-]/g, " ").replace(/\s+/g, " ").trim()
    if (n.split(" ").filter(w => w.length >= 3 && !VAZIAS_PROJETO.has(w)).length >= 2) projetos.add(n)
  }
  const pessoa = s => { if (pareceNomeDePessoa(s)) pessoas.add(String(s).trim()) }
  const empresa = s => {
    const cod = /^\s*(\d{5,})\s*-\s*\S/.exec(String(s))
    if (cod) codigos.add(cod[1])
    for (const t of termosDaEmpresa(s)) empresas.add(t)
  }
  const andar = (v, chave, lista) => {
    const k = String(chave).toLowerCase()
    if (Array.isArray(v)) { for (const x of v) andar(x, chave, k); return }
    if (v && typeof v === "object") { for (const [c, x] of Object.entries(v)) andar(x, c, lista); return }
    if (typeof v === "number" && k === "fornecedorcodigo") { codigos.add(String(v)); return }
    if (typeof v !== "string" || !v.trim()) return
    if (CAMPOS_PESSOA.has(k)) for (const parte of v.split(/[,;\n]/)) pessoa(parte)
    else if (k === "nome" && LISTAS_PESSOA.has(lista)) pessoa(v)
    else if (k === "nome" && lista === "empresas") empresa(v)
    if (k === "fornecedor" || k === "empresa") empresa(v)
    if (k === "fornecedorcodigo" && /^\s*\d{5,}\s*$/.test(v)) codigos.add(v.trim())
    if (k === "item" && /^[a-z0-9]{2,5}(-[a-z0-9]{1,6}){2,}$/i.test(v.trim())) itens.add(normalizar(v.trim()))
    if (k === "titulo" && lista === "fasts") projeto(v)
  }
  const integracoes = path.join(dados, "integracoes")
  let fontes = []
  try { fontes = fs.readdirSync(integracoes, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name) } catch { /* sem integrações */ }
  for (const f of fontes) { const j = lerJson(path.join(integracoes, f, "ultimo.json"), ilegiveis); if (j) andar(j, "", "") }
  for (const arq of arquivosJson(path.join(dados, "projetos"))) {
    const p = lerJson(arq, ilegiveis)
    if (p?.nome) projeto(p.nome)
    if (p) for (const c of ["responsavel", "lider"]) if (typeof p[c] === "string") pessoa(p[c])
  }
  return { pessoas, empresas, codigos, itens, projetos }
}

const RE_PEP_TEXTO = /(?<![a-z0-9])\d{3,4}\s*-\s*[a-z]\.?\d{2,5}(?:\.\d+)+/gi
const RE_AX_TEXTO = /(?<![a-z0-9])ax[\s_-]?(\d{3,5})(?!\d)/gi
const CHAVES_PEP = new Set(["pep", "pepsFilhos"])
const CHAVES_NUMERO = new Set(["rc", "rcs", "pedido", "pedidos", "contrato"])
const normPep = s => normalizar(s).replace(/\s*-\s*/g, "-").trim()

/** PEPs, códigos AX, RCs e pedidos reais: projetos e snapshots de dados/integracoes. */
function numerosDosDados(dados, ilegiveis) {
  const peps = new Set()
  const ax = new Set()
  const numeros = new Set()
  const textoLivre = s => {
    for (const m of s.matchAll(RE_PEP_TEXTO)) peps.add(normPep(m[0]))
    for (const m of s.matchAll(RE_AX_TEXTO)) ax.add(m[1])
  }
  const andar = (v, chave) => {
    if (Array.isArray(v)) { for (const x of v) andar(x, chave); return }
    if (v && typeof v === "object") { for (const [k, x] of Object.entries(v)) andar(x, k); return }
    if (typeof v !== "string" && typeof v !== "number") return
    const s = String(v).trim()
    if (CHAVES_PEP.has(chave) && /^\d{3,4}\s*-\s*[a-z]/i.test(s)) peps.add(normPep(s))
    else if (CHAVES_NUMERO.has(chave) && /^\d{8,10}$/.test(s)) numeros.add(s)
    if (typeof v === "string") textoLivre(v)
  }
  const integracoes = path.join(dados, "integracoes")
  let fontes = []
  try { fontes = fs.readdirSync(integracoes, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name) } catch { /* sem integrações */ }
  const arqs = [
    ...arquivosJson(path.join(dados, "projetos")),
    ...fontes.map(f => path.join(integracoes, f, "ultimo.json")),
    ...arquivosJson(path.join(integracoes, "sap"), true),
  ]
  for (const arq of new Set(arqs)) { const j = lerJson(arq, ilegiveis); if (j) andar(j, "") }
  return { peps, ax, numeros }
}

const hostDe = url => { try { return new URL(url).hostname } catch { return "" } }

/** Todos os termos da varredura, já normalizados. */
export function termosDaVarredura(cfg, dados) {
  const textos = new Set()
  const somar = t => { const n = normalizar(t).trim(); if (n.length >= 2) textos.add(n) }
  for (const t of [cfg.empresa.nome, cfg.empresa.sigla, cfg.contratada.nome, cfg.contratada.contrato, cfg.contratada.dominioEmail,
    cfg.demandas.nome, cfg.pessoas.eu, ...cfg.fornecedores, ...cfg.empresa.dominiosEmail, ...cfg.varredura.termos,
    ...Object.values(cfg.sistemas).map(hostDe)]) somar(t)
  for (const f of Object.values(cfg.firebase ?? {})) for (const k of ["projeto", "apiKey"]) if (f?.[k]) somar(f[k])
  if (cfg.empresa.codigoDocumento) somar(cfg.empresa.codigoDocumento)
  const jsonIlegiveis = []
  const { nomes, pessoas, sobrenomes } = nomesDasPessoas(dados, jsonIlegiveis)
  const snap = termosDosSnapshots(dados, jsonIlegiveis)
  for (const p of snap.pessoas) expandirNome(p, nomes, sobrenomes)
  for (const n of nomes) somar(n)
  for (const t of [...snap.empresas, ...snap.itens, ...snap.projetos]) somar(t)
  const { peps, ax, numeros } = numerosDosDados(dados, jsonIlegiveis)
  // os termos que valem a passada "espremida" e os primeiros nomes que não podem virar identificador nem e-mail
  const espremidos = new Set()
  for (const t of [cfg.empresa.nome, cfg.empresa.sigla, cfg.contratada.nome, cfg.demandas.nome, cfg.pessoas.eu, ...cfg.fornecedores, primeiroNome(cfg.pessoas.eu)]) {
    const e = espremer(t)
    if (e.length >= TAMANHO_ESPREMIDO) espremidos.add(e)
  }
  const primeiros = new Set([cfg.pessoas.eu, ...(cfg.pessoas.prioridadeEmail ?? [])].map(n => normalizar(primeiroNome(n)).replace(/[^a-z]/g, "")).filter(n => n.length >= 3))
  return {
    textos: [...textos], sobrenomes: [...sobrenomes], pessoas, pessoasSnapshots: snap.pessoas.size, empresas: snap.empresas.size, itens: snap.itens.size,
    projetos: snap.projetos.size, peps: [...peps], ax: [...ax], numeros: [...numeros], codigos: [...snap.codigos], espremidos: [...espremidos], primeiros: [...primeiros],
    permitidos: (cfg.varredura.permitidos ?? []).map(s => String(s)), jsonIlegiveis: [...new Set(jsonIlegiveis)],
  }
}

const primeiroNome = n => String(n ?? "").trim().split(/\s+/)[0] ?? ""
/** Sem acento, minúsculo e só letras e números ("Acme S/A" vira "acmesa"). */
const espremer = s => normalizar(s).replace(/[^a-z0-9]/g, "")
/** Termo espremido curto acharia pedaço de qualquer palavra: só a partir deste tamanho. */
const TAMANHO_ESPREMIDO = 6

/** Quantos termos de cada tipo foram montados (para mostrar e para conferir se a varredura não ficou fraca). */
export const contarTermos = t => ({
  textos: t.textos.length, sobrenomes: t.sobrenomes.length, pessoas: t.pessoas, pessoasSnapshots: t.pessoasSnapshots ?? 0, empresas: t.empresas ?? 0,
  itens: t.itens ?? 0, projetos: t.projetos ?? 0, peps: t.peps.length, ax: t.ax.length, numeros: t.numeros.length, codigos: (t.codigos ?? []).length,
  jsonIlegiveis: t.jsonIlegiveis.length,
})

/** Mensagem de erro se a varredura ficaria fraca (sem pessoas ou sem PEPs de dados/); null se está boa. */
export function conferirTermos(t) {
  if (!t.pessoas) return "Nenhuma pessoa com 2 palavras ou mais em dados/pessoas: a varredura não procuraria nomes (confira a pasta de dados ou CENTRAL_DADOS)."
  if (!t.peps.length) return "Nenhum PEP em dados/projetos nem nos snapshots: a varredura não procuraria PEPs reais (confira a pasta de dados ou CENTRAL_DADOS)."
  return null
}

// ---------------------------------------------------------------- busca

const porTamanho = l => [...l].sort((a, b) => b.length - a.length)

function montarBuscas(termos) {
  const buscas = []
  if (termos.textos.length) {
    const mapa = new Map(termos.textos.map(t => [chaveTexto(t), t]))
    const alt = porTamanho(termos.textos).map(t => escapar(chaveTexto(t)).replace(/ /g, "[\\s._-]+")).join("|")
    buscas.push({ re: new RegExp(`(?<![a-z])(?:${alt})(?![a-z])`, "g"), termo: m => mapa.get(chaveTexto(m)) ?? m })
  }
  const paraEmail = [...new Set([...termos.textos, ...termos.sobrenomes])]
  if (paraEmail.length) {
    // uma letra antes do termo ou do sobrenome, colada ou com . _ -, seguida de @ ("racme@", "m.exemplar@")
    const mapa = new Map(paraEmail.map(t => [chaveTexto(t), t]))
    const alt = porTamanho(paraEmail).map(t => escapar(chaveTexto(t)).replace(/ /g, "[\\s._-]+")).join("|")
    const semInicial = m => m.replace(/^[a-z][._-]?/, "")
    buscas.push({ re: new RegExp(`(?<![a-z])[a-z][._-]?(?:${alt})(?=@)`, "g"), termo: m => mapa.get(chaveTexto(semInicial(m))) ?? semInicial(m) })
  }
  if (termos.peps.length) {
    const alt = porTamanho(termos.peps).map(p => escapar(p).replace(/\\?-/g, "\\s*-\\s*")).join("|")
    buscas.push({ re: new RegExp(`(?<![a-z0-9])(?:${alt})(?![0-9])`, "g"), termo: m => m.replace(/\s+/g, "") })
    // formato compacto do SAP, sem pontuação ("504E11100001"); o filho começa com o pai
    const compactos = porTamanho(new Set(termos.peps.map(p => p.replace(/[^a-z0-9]/g, ""))))
    buscas.push({ re: new RegExp(`(?<![a-z0-9])(?:${compactos.join("|")})`, "g"), termo: m => m })
  }
  if (termos.ax.length) {
    buscas.push({ re: new RegExp(`(?<![a-z0-9])ax[\\s_-]?(?:${porTamanho(termos.ax).join("|")})(?![0-9])`, "g"), termo: m => `ax-${m.replace(/\D/g, "")}` })
  }
  if (termos.numeros.length) {
    // número pode vir colado em letra ("RC101000001") e também dentro de uma sequência maior de dígitos
    // ("003600000001", "13600000001"): procura em cada sequência de até 16 dígitos
    const alt = new RegExp(porTamanho(termos.numeros).join("|"))
    buscas.push({ re: /(?<![0-9])[0-9]{8,16}(?![0-9])/g, termo: m => alt.exec(m)?.[0] ?? null })
  }
  if (termos.codigos?.length) {
    // código de fornecedor: a sequência de dígitos inteira
    const codigos = new Set(termos.codigos)
    buscas.push({ re: /(?<![0-9])[0-9]{5,8}(?![0-9])/g, termo: m => (codigos.has(m) ? `código de fornecedor ${m}` : null) })
  }
  // CNPJ e CPF com dígito verificador válido (o inventado dos testes, como 11.111.111/0001-11, falha no dígito)
  buscas.push({ re: /(?<![0-9])(?:[0-9]{2}\.[0-9]{3}\.[0-9]{3}\/[0-9]{4}-[0-9]{2}|[0-9]{14})(?![0-9])/g, termo: m => (cnpjValido(m) ? `cnpj ${m.replace(/\D/g, "")}` : null) })
  buscas.push({ re: /(?<![0-9])[0-9]{3}\.[0-9]{3}\.[0-9]{3}-[0-9]{2}(?![0-9])/g, termo: m => (cpfValido(m) ? `cpf ${m.replace(/\D/g, "")}` : null) })
  // caminho absoluto do Windows (letra da unidade, dois pontos e barra, também com a barra escapada em string) e
  // caminho de rede (duas barras invertidas, servidor, barra); o que começa por variável de ambiente (%VAR%) passa
  buscas.push({ re: /(?<![a-z0-9\\])[a-z]:(?:\\{1,2}|\/)(?=[a-z0-9_.$ %-])/g, termo: m => `caminho absoluto ${m.slice(0, 2)}` })
  // o caminho de rede começa a string, a linha ou vem depois de espaço, aspas, parêntese, igual ou vírgula
  // (depois de %VAR%, ${x} ou de outra pasta é só uma barra escapada no meio do caminho)
  buscas.push({ re: /(?<=^|[\s"'`(=,[])\\{2,4}[a-z][a-z0-9.-]{2,}\\{1,2}[a-z0-9$]/gm, termo: () => "caminho de rede (UNC)" })
  if (termos.espremidos?.length) buscas.push({ fn: buscaEspremida(termos.espremidos) })
  if (termos.primeiros?.length) buscas.push({ fn: buscaPrimeiroNome(termos.primeiros) })
  return buscas
}

/** CNPJ: 14 dígitos, não todos iguais, com os 2 dígitos verificadores certos. */
export function cnpjValido(s) {
  const d = String(s).replace(/\D/g, "")
  if (d.length !== 14 || /^(\d)\1+$/.test(d)) return false
  const dv = n => { const pesos = n === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]; const r = pesos.reduce((a, p, i) => a + p * Number(d[i]), 0) % 11; return r < 2 ? 0 : 11 - r }
  return dv(12) === Number(d[12]) && dv(13) === Number(d[13])
}

/** CPF: 11 dígitos, não todos iguais, com os 2 dígitos verificadores certos. */
export function cpfValido(s) {
  const d = String(s).replace(/\D/g, "")
  if (d.length !== 11 || /^(\d)\1+$/.test(d)) return false
  const dv = n => { let soma = 0; for (let i = 0; i < n; i++) soma += Number(d[i]) * (n + 1 - i); const r = (soma * 10) % 11; return r === 10 ? 0 : r }
  return dv(9) === Number(d[9]) && dv(10) === Number(d[10])
}

/**
 * Passada "espremida" dos termos de mais valor (empresa, contratada, fornecedores, o usuário): em cada linha, cada
 * classe [..] de expressão regular fica com a primeira letra, os escapes de classe (barra e s, b, w ou d) e as barras saem e tudo que não é letra ou
 * número some; o termo é procurado sem limite de palavra ("/ac[mM]e/" e "A.C.M.E" acham "acme").
 */
function buscaEspremida(termos) {
  return (texto, aoAchar) => {
    const linhas = texto.split("\n")
    for (let i = 0; i < linhas.length; i++) {
      const l = espremer(normalizar(linhas[i]).replace(/\[\\?([^\]\\])[^\]]*\]/g, "$1").replace(/\\[sbwdSBWD]/g, "").replace(/\\/g, ""))
      for (const t of termos) if (l.includes(t)) aoAchar(i + 1, `${t} (espremido)`)
    }
  }
}

/**
 * Primeiro nome do usuário e das pessoas da prioridade de e-mails em contexto de identificador ou e-mail: parte de um
 * identificador ("emailFulano", "fulano_id"), sozinho em minúsculas ("fulano") ou na parte local de um e-mail
 * ("fulano@", "fulano.x@"). Com maiúscula, sozinho no texto, é só um nome e passa.
 */
function buscaPrimeiroNome(nomes) {
  const conjunto = new Set(nomes)
  return (texto, aoAchar) => {
    const linhas = texto.split("\n")
    for (let i = 0; i < linhas.length; i++) {
      const l = linhas[i]
      for (const m of l.matchAll(/([a-z0-9._-]+)@/gi)) {
        for (const parte of normalizar(m[1]).split(/[._-]+/)) for (const n of conjunto) if (parte === n || (parte.startsWith(n) && parte.length <= n.length + 2)) aoAchar(i + 1, `${n} (e-mail)`)
      }
      for (const m of l.matchAll(/[\p{L}_$][\p{L}\p{N}_$]*/gu)) {
        const token = m[0]
        const partes = normalizar(separarCamel(token)).split(/[\s_$]+/).filter(Boolean)
        const solto = partes.length === 1 && token === token.toLowerCase()
        if ((partes.length > 1 || solto) && partes.some(p => conjunto.has(p))) aoAchar(i + 1, `${partes.find(p => conjunto.has(p))} (identificador)`)
      }
    }
  }
}

function procurar(texto, buscas, aoAchar) {
  for (const { re, termo } of buscas) {
    if (!re) continue
    re.lastIndex = 0
    let linha = 1
    let pos = 0
    for (const m of texto.matchAll(re)) {
      for (; pos < m.index; pos++) if (texto.charCodeAt(pos) === 10) linha++
      const t = termo(m[0])
      if (t) aoAchar(linha, t)
    }
  }
}

/** Procura no texto como está e, se tiver camelCase, também separado (chave "AIzaSy" não pode ser quebrada). */
function procurarTudo(bruto, buscas, aoAchar) {
  const texto = desescapar(bruto)
  procurar(normalizar(texto), buscas, aoAchar)
  const separado = separarCamel(texto)
  if (separado !== texto) procurar(normalizar(separado), buscas, aoAchar)
  // as passadas que precisam do texto com as maiúsculas (identificador) ou linha por linha (espremida)
  for (const { fn } of buscas) if (fn) fn(texto, aoAchar)
}

/**
 * Percorre a raiz (fora do .gitignore) e devolve [{ arquivo, linha, termo }]; linha 0 = nome do arquivo ou
 * pasta (ou binário não verificado). Dentro de zip, arquivo = "<zip>!<entrada>".
 */
export function varrer({ raiz = RAIZ_APP, cfg, dados = path.join(raiz, "dados"), termos = termosDaVarredura(cfg, dados) }) {
  const buscas = montarBuscas(termos)
  const ignorado = lerIgnorados(raiz)
  // binário conferido à mão só passa enquanto o sha1 for o mesmo
  const conferidos = new Map((cfg.varredura.binariosConferidos ?? []).map(b => [b.caminho.replace(/\\/g, "/"), b.sha1.toLowerCase()]))
  const achados = []
  const vistos = new Set()
  // varredura.permitidos: termos (ou números, só os dígitos) liberados à mão na configuração
  const permitidos = new Set((termos.permitidos ?? []).flatMap(p => [normalizar(p).trim(), String(p).replace(/\D/g, "")]).filter(Boolean))
  const anotar = (arquivo, linha, termo) => {
    if (permitidos.size && (permitidos.has(normalizar(termo).trim()) || permitidos.has(String(termo).replace(/^\D+/, "")))) return
    const k = [arquivo, linha, termo].join("|")
    if (!vistos.has(k)) { vistos.add(k); achados.push({ arquivo, linha, termo }) }
  }
  const naoVerificado = (rel, buf) => {
    const sha1 = conferidos.get(rel)
    if (!sha1 || !buf || crypto.createHash("sha1").update(buf).digest("hex") !== sha1) anotar(rel, 0, NAO_VERIFICADO)
  }
  /** Texto (arquivo ou entrada de zip): todas as leituras; XML também sem as tags (termo partido entre runs). */
  const varrerTexto = (onde, textos, ehXml) => {
    for (const texto of textos) {
      procurarTudo(texto, buscas, (linha, termo) => anotar(onde, linha, termo))
      // a tag some, mas as quebras de linha de dentro dela ficam: a contagem de linhas não muda
      if (ehXml) procurarTudo(texto.replace(/<[^>]+>/g, t => t.replace(/[^\n]/g, "")), buscas, (linha, termo) => anotar(onde, linha, termo))
    }
  }
  const varrerConteudo = (onde, buf, profundidade) => {
    if (ehZip(buf)) { varrerZip(onde, buf, profundidade + 1); return }
    const textos = decodificar(buf)
    if (!textos.length) { naoVerificado(onde, buf); return }
    varrerTexto(onde, textos, /\.(xml|rels|vml|html?|svg)$/i.test(onde))
  }
  const varrerZip = (rel, buf, profundidade) => {
    if (profundidade > PROFUNDIDADE_ZIP) { naoVerificado(rel, buf); return }
    let entradas
    try { entradas = lerZip(buf) } catch { naoVerificado(rel, buf); return }
    entradas.sort((a, b) => a.nome.localeCompare(b.nome))
    for (const e of entradas) {
      const onde = `${rel}!${e.nome}`
      procurarTudo(e.nome, buscas, (_, termo) => anotar(onde, 0, termo))
      if (e.nome.endsWith("/")) continue
      let dados
      try { dados = e.ler() } catch { naoVerificado(onde); continue }
      varrerConteudo(onde, dados, profundidade)
    }
  }
  const andar = relDir => {
    let itens
    try { itens = fs.readdirSync(path.join(raiz, relDir), { withFileTypes: true }) } catch { return }
    itens.sort((a, b) => a.name.localeCompare(b.name))
    for (const it of itens) {
      const rel = relDir ? `${relDir}/${it.name}` : it.name
      if (it.name === ".git") continue
      const ehPasta = it.isDirectory()
      if (ignorado(rel, ehPasta || it.isSymbolicLink())) continue
      procurarTudo(it.name, buscas, (_, termo) => anotar(rel, 0, termo))
      if (it.isSymbolicLink()) continue
      if (ehPasta) { andar(rel); continue }
      if (!it.isFile()) continue
      let buf
      try { buf = fs.readFileSync(path.join(raiz, rel)) } catch { continue }
      varrerConteudo(rel, buf, 0)
    }
  }
  andar("")
  // na ordem da caminhada e, dentro de cada arquivo, por linha (as duas passadas, normal e camelCase, se misturam)
  const ordem = new Map()
  for (const a of achados) if (!ordem.has(a.arquivo)) ordem.set(a.arquivo, ordem.size)
  return achados.sort((a, b) => ordem.get(a.arquivo) - ordem.get(b.arquivo) || a.linha - b.linha)
}

/** Contagem por pasta de primeiro nível ("(raiz)" para os arquivos da raiz). */
export function resumir(achados) {
  const r = {}
  for (const { arquivo } of achados) {
    const pasta = arquivo.includes("/") ? arquivo.slice(0, arquivo.indexOf("/")) : "(raiz)"
    r[pasta] = (r[pasta] ?? 0) + 1
  }
  return r
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  let cfg
  try { cfg = lerConfig() } catch (e) { console.error(e.message); process.exit(2) }
  const dados = process.env.CENTRAL_DADOS ?? path.join(RAIZ_APP, "dados")
  const termos = termosDaVarredura(cfg, dados)
  const n = contarTermos(termos)
  console.log(`termos: ${n.textos} textos (${n.pessoas} pessoas, ${n.pessoasSnapshots} nomes dos snapshots, ${n.empresas} empresas, ${n.itens} documentos, ${n.projetos} projetos; mais ${n.sobrenomes} sobrenomes só para e-mail), ${n.peps} PEPs, ${n.ax} AX, ${n.numeros} RC/pedido, ${n.codigos} códigos de fornecedor; JSON ilegíveis em dados/: ${n.jsonIlegiveis}`)
  for (const arq of termos.jsonIlegiveis) console.log(`  JSON ilegível: ${path.relative(dados, arq)}`)
  const fraca = conferirTermos(termos)
  if (fraca) { console.error(fraca); process.exit(2) }
  const achados = varrer({ raiz: RAIZ_APP, cfg, dados, termos })
  if (process.argv.includes("--resumo")) {
    const r = resumir(achados)
    for (const [pasta, n] of Object.entries(r).sort((a, b) => b[1] - a[1])) console.log(`${pasta}: ${n}`)
    console.log(`total: ${achados.length}`)
  } else {
    for (const a of achados) console.log(`${a.arquivo}:${a.linha}: ${a.termo}`)
    if (!achados.length) console.log("Nada encontrado.")
  }
  process.exit(achados.length ? 1 : 0)
}
