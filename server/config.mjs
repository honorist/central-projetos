// Configuração da Central: nomes da empresa, da contratada e dos fornecedores, endereços dos sistemas,
// pastas dos MCPs, pessoas e termos da varredura. O arquivo real (config/central.json) fica fora do
// repositório; o repositório tem só config/central.exemplo.json, com valores inventados.
// Caminho: CENTRAL_CONFIG ou <raiz do app>/config/central.json. Os testes apontam CENTRAL_CONFIG
// para o exemplo (vite.config.ts).
// Caminhos relativos em mcps e marca.pasta são resolvidos a partir da raiz do app.

import fs from "node:fs"
import path from "node:path"

export const RAIZ_APP = path.resolve(import.meta.dirname, "..")
export const CAMINHO_PADRAO = path.join(RAIZ_APP, "config", "central.json")
export const CAMINHO_EXEMPLO = path.join(RAIZ_APP, "config", "central.exemplo.json")

const TEXTO = "texto"
const LISTA = "lista"
const OBJETO = "objeto"
const REGEX = "regex"

/** Campos obrigatórios e o tipo de cada um. */
const OBRIGATORIOS = [
  ["empresa.nome", TEXTO],
  ["empresa.sigla", TEXTO],
  ["empresa.padrao", REGEX],
  ["empresa.dominiosEmail", LISTA],
  ["empresa.pastaProjetos", TEXTO],
  ["empresa.pastaReports", TEXTO],
  ["empresa.divisoes", LISTA],
  // código da entidade nos números de documento do GreenDocs (000-U-<código>-0001)
  ["empresa.codigoDocumento", TEXTO],
  ["contratada.nome", TEXTO],
  ["contratada.padrao", REGEX],
  ["contratada.dominioEmail", TEXTO],
  ["contratada.contrato", TEXTO],
  // nome do campo, no portal dos alocados da contratada, com o responsável da empresa pela atividade
  ["contratada.campoResponsavel", TEXTO],
  ["demandas.nome", TEXTO],
  ["fornecedores", LISTA],
  ["sistemas", OBJETO],
  // os endereços e as pastas que o servidor e os coletores leem (sem eles a coleta cairia no meio)
  ["sistemas.zeev", TEXTO],
  ["sistemas.greendocs", TEXTO],
  ["mcps", OBJETO],
  ["mcps.zeev", TEXTO],
  ["mcps.greendocs", TEXTO],
  ["mcps.sap", TEXTO],
  ["mcps.outlook", TEXTO],
  ["mcps.rainbow", TEXTO],
  ["mcps.demandas", TEXTO],
  ["pessoas.eu", TEXTO],
  ["pessoas.prioridadeEmail", LISTA],
  ["marca.pasta", TEXTO],
  ["varredura.termos", LISTA],
]

const valorEm = (obj, campo) => campo.split(".").reduce((o, k) => (o && typeof o === "object" ? o[k] : undefined), obj)

/** Objetos cujos valores precisam ser todos texto (endereço ou caminho). */
const MAPAS_DE_TEXTO = new Set(["sistemas", "mcps"])

function conferirCampo(cfg, campo, tipo, arquivo) {
  const v = valorEm(cfg, campo)
  const erro = msg => new Error(`${arquivo}: ${msg}`)
  if (v === undefined || v === null || v === "") throw erro(`falta o campo ${campo} (veja config/central.exemplo.json)`)
  if (tipo === LISTA && !Array.isArray(v)) throw erro(`o campo ${campo} precisa ser uma lista`)
  if (tipo === LISTA) v.forEach((item, i) => { if (typeof item !== "string") throw erro(`o campo ${campo}[${i}] precisa ser um texto`) })
  if (tipo === OBJETO && (typeof v !== "object" || Array.isArray(v))) throw erro(`o campo ${campo} precisa ser um objeto`)
  if (tipo === OBJETO && MAPAS_DE_TEXTO.has(campo)) {
    for (const [k, x] of Object.entries(v)) if (typeof x !== "string" || !x) throw erro(`o campo ${campo}.${k} precisa ser um texto`)
  }
  if ((tipo === TEXTO || tipo === REGEX) && typeof v !== "string") throw erro(`o campo ${campo} precisa ser um texto`)
  if (tipo === REGEX) {
    try { new RegExp(v, "i") } catch { throw erro(`o campo ${campo} não é uma expressão regular válida`) }
  }
}

/**
 * Lê e confere a configuração. Arquivo ausente, JSON quebrado ou campo obrigatório faltando dão erro
 * com mensagem clara (o servidor mostra a mensagem e não sobe).
 */
export function lerConfig(caminho = process.env.CENTRAL_CONFIG ?? CAMINHO_PADRAO) {
  let texto
  try { texto = fs.readFileSync(caminho, "utf8") } catch (e) {
    if (e.code === "ENOENT") throw new Error(`Falta config/central.json: copie de config/central.exemplo.json e preencha (procurado em ${caminho})`)
    throw new Error(`Não deu para ler a configuração em ${caminho}: ${e.message}`)
  }
  let cfg
  try { cfg = JSON.parse(texto.charCodeAt(0) === 0xfeff ? texto.slice(1) : texto) } catch (e) {
    throw new Error(`A configuração em ${caminho} não é um JSON válido: ${e.message}`)
  }
  if (!cfg || typeof cfg !== "object" || Array.isArray(cfg)) throw new Error(`A configuração em ${caminho} precisa ser um objeto JSON`)
  for (const [campo, tipo] of OBRIGATORIOS) conferirCampo(cfg, campo, tipo, caminho)
  // opcional: binários (imagens, PDFs) já conferidos à mão, que a varredura não acusa enquanto o sha1 bater
  const conferidos = cfg.varredura.binariosConferidos
  if (conferidos === undefined) cfg.varredura.binariosConferidos = []
  else {
    if (!Array.isArray(conferidos)) throw new Error(`${caminho}: o campo varredura.binariosConferidos precisa ser uma lista de { caminho, sha1 }`)
    conferidos.forEach((b, i) => {
      if (!b || typeof b !== "object" || typeof b.caminho !== "string" || !b.caminho || typeof b.sha1 !== "string" || !/^[0-9a-f]{40}$/i.test(b.sha1))
        throw new Error(`${caminho}: o campo varredura.binariosConferidos[${i}] precisa ser { caminho, sha1 } (sha1 com 40 caracteres hexadecimais)`)
    })
  }
  // opcional: termos (ou números, como um CNPJ) que a varredura não acusa, liberados à mão
  const permitidos = cfg.varredura.permitidos
  if (permitidos === undefined) cfg.varredura.permitidos = []
  else if (!Array.isArray(permitidos) || permitidos.some(p => typeof p !== "string")) throw new Error(`${caminho}: o campo varredura.permitidos precisa ser uma lista de textos`)
  // opcional: endereço do serviço da campainha da ponte PC e nuvem (ntfy); https, ou http só no próprio PC (testes)
  if (cfg.ponte !== undefined && (!cfg.ponte || typeof cfg.ponte !== "object" || Array.isArray(cfg.ponte))) throw new Error(`${caminho}: o campo ponte precisa ser um objeto`)
  const ntfy = cfg.ponte?.ntfy ?? "https://ntfy.sh"
  let urlNtfy = null
  try { urlNtfy = typeof ntfy === "string" ? new URL(ntfy) : null } catch { /* fica null */ }
  if (!urlNtfy || !(urlNtfy.protocol === "https:" || (urlNtfy.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(urlNtfy.hostname)))) {
    throw new Error(`${caminho}: o campo ponte.ntfy precisa ser um endereço https://`)
  }
  cfg.ponte = { ...cfg.ponte, ntfy: ntfy.replace(/\/+$/, "") }
  cfg.mcps = Object.fromEntries(Object.entries(cfg.mcps).map(([k, p]) => [k, path.resolve(RAIZ_APP, String(p))]))
  cfg.marca = { ...cfg.marca, pasta: path.resolve(RAIZ_APP, cfg.marca.pasta) }
  return cfg
}

let configAtual = null

/**
 * Configuração lida uma vez e guardada (os módulos do servidor e os coletores usam esta). O servidor chama
 * lerConfig na subida para mostrar o erro e sair; aqui a primeira chamada lê e as seguintes reaproveitam.
 */
export function obterConfig() {
  configAtual ??= lerConfig()
  return configAtual
}

/** Troca a configuração guardada (testes que precisam de outros nomes; null volta a ler do arquivo). */
export function definirConfig(cfg) {
  configAtual = cfg
}

const MARCAS = /\p{M}/gu
/** Sem acentos ("José" -> "Jose"). */
export const semAcento = s => String(s ?? "").normalize("NFD").replace(MARCAS, "")
/** Texto literal dentro de uma expressão regular. */
export const escaparRegex = s => String(s ?? "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
/** Primeira palavra do nome ("Ana Souza" -> "Ana"). */
export const primeiroNome = nome => String(nome ?? "").trim().split(/\s+/)[0] ?? ""

/**
 * O texto começa com o nome da empresa (empresa.padrao), sem diferença de maiúsculas: o antigo /^sigla\b/i.
 * Vazio não é da empresa (quem chama decide o que fazer com o vazio).
 */
export function ehDaEmpresa(texto, cfg = obterConfig()) {
  return regexInicioEmpresa(cfg.empresa.padrao).test(String(texto ?? "").trim())
}
// a expressão de cada padrao é montada uma vez (ehDaEmpresa roda por item da coleta)
const regexInicio = new Map()
function regexInicioEmpresa(padrao) {
  if (!regexInicio.has(padrao)) regexInicio.set(padrao, new RegExp(`^(?:${padrao})`, "i"))
  return regexInicio.get(padrao)
}

/**
 * Primeiro nome como expressão regular que aceita a letra com ou sem o acento que ela tem no nome
 * ("José Silva" -> /jos[eé]/i). Sem acento no nome, é o nome literal.
 */
export function regexPrimeiroNome(nome) {
  const partes = [...primeiroNome(nome).normalize("NFC")].map(c => {
    const base = semAcento(c)
    return base !== c ? `[${escaparRegex(base)}${escaparRegex(c)}]` : escaparRegex(c)
  })
  return new RegExp(partes.join(""), "i")
}

/**
 * Nome de uma pessoa como expressão regular, palavra por palavra, sem acento ("Bruno Quintanilha" -> /bruno.*costa/i),
 * a regra da prioridade de e-mails.
 */
export function regexNomeSolto(nome) {
  return new RegExp(semAcento(nome).trim().toLowerCase().split(/\s+/).map(escaparRegex).join(".*"), "i")
}

/**
 * Links do menu "Link rápido" do topo (linksRapidos, opcional): lista de { rotulo, url, icone?, cor? }. Só entra o que tem
 * rótulo e endereço http ou https; o resto é descartado em silêncio (um link errado não derruba o servidor).
 * Sem a lista no arquivo, vale a variável CENTRAL_LINKS_RAPIDOS (o mesmo JSON): é como a nuvem recebe os links,
 * já que o arquivo dela fica no volume e não sai da pasta do PC.
 */
/** Nomes de ícone aceitos em linksRapidos[].icone (a tela troca cada um por um ícone do app). */
export const ICONES_LINK = ["mail", "grafico", "documento", "pasta", "site", "calendario", "pessoas", "planilha", "link"]

export function linksRapidosDe(cfg, env = process.env) {
  let lista = cfg?.linksRapidos
  if (!Array.isArray(lista) && env.CENTRAL_LINKS_RAPIDOS) {
    try { lista = JSON.parse(env.CENTRAL_LINKS_RAPIDOS) } catch { lista = null }
  }
  if (!Array.isArray(lista)) return []
  return lista.flatMap(l => {
    const rotulo = typeof l?.rotulo === "string" ? l.rotulo.trim() : ""
    let url = null
    try { url = typeof l?.url === "string" ? new URL(l.url.trim()) : null } catch { /* fica null */ }
    if (!rotulo || !url || (url.protocol !== "https:" && url.protocol !== "http:")) return []
    // ícone e cor do bloco (13/12/2026): ícone só da lista fechada, cor só #rrggbb; inválido some e o link fica
    const icone = ICONES_LINK.includes(l?.icone) ? l.icone : null
    const cor = typeof l?.cor === "string" && /^#[0-9a-fA-F]{6}$/.test(l.cor) ? l.cor : null
    return [{ rotulo, url: url.href, ...(icone ? { icone } : {}), ...(cor ? { cor } : {}) }]
  }).slice(0, 20)
}

/**
 * O que a tela pode ver: nomes, endereços e as regras que dependem deles (padrão do nome da empresa,
 * divisões, quem assina, prioridade dos e-mails, empresas da Engenharia). Sem pastas, MCPs, firebase,
 * marca nem termos da varredura.
 */
export function configPublica(cfg) {
  const pessoas = cfg.pessoas ?? {}
  return {
    empresa: { nome: cfg.empresa.nome, sigla: cfg.empresa.sigla, local: cfg.empresa.local ?? "", padrao: cfg.empresa.padrao, divisoes: [...cfg.empresa.divisoes], codigoDocumento: cfg.empresa.codigoDocumento },
    contratada: { nome: cfg.contratada.nome },
    demandas: { nome: cfg.demandas.nome },
    fornecedores: [...cfg.fornecedores],
    sistemas: Object.fromEntries(Object.entries(cfg.sistemas).filter(([, url]) => typeof url === "string")),
    // o estudo com atalho direto para a Gestão FEL (gestaoFel.projeto); sem ele, nenhum atalho
    gestaoFel: cfg.gestaoFel?.projeto ? { numero: Number(cfg.gestaoFel.projeto.numero), titulo: String(cfg.gestaoFel.projeto.titulo ?? ""), rotulo: String(cfg.gestaoFel.projeto.rotulo ?? ""), slug: String(cfg.gestaoFel.projeto.slug ?? cfg.gestaoFel.projeto.numero) } : null,
    pessoas: { eu: pessoas.eu, prioridadeEmail: (pessoas.prioridadeEmail ?? []).slice(0, 2), empresasEngenharia: [...(pessoas.empresasEngenharia ?? [])] },
    linksRapidos: linksRapidosDe(cfg),
  }
}

/**
 * Caminho de um arquivo da marca (logo, arte do report, modelo xlsx) pela chave em marca.arquivos.
 * Os arquivos ficam em marca.pasta (config/marca, fora do repositório). Chave ou arquivo faltando dá
 * erro com mensagem clara, só para a ação que precisava dele.
 */
export function arquivoMarca(chave, cfg = obterConfig()) {
  const nome = cfg.marca?.arquivos?.[chave]
  if (typeof nome !== "string" || !nome) throw new Error(`Falta marca.arquivos.${chave} em config/central.json (veja config/central.exemplo.json)`)
  const pasta = path.resolve(cfg.marca.pasta)
  const arq = path.resolve(pasta, nome)
  if (!arq.startsWith(pasta + path.sep)) throw new Error(`marca.arquivos.${chave} aponta para fora da pasta da marca`)
  if (!fs.existsSync(arq)) throw new Error(`Falta o arquivo da marca "${nome}" (marca.arquivos.${chave}) em ${pasta}`)
  return arq
}
