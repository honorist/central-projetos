// Arquivo arrastado para a página do projeto: vai para a pasta do projeto no OneDrive
// (01 - Projetos\<pasta ligada no cadastro>), nunca para um caminho vindo do navegador.
// O nome é limpo, nada é sobrescrito (vira "nome (2).ext") e programas/scripts são recusados.

import fs from "node:fs/promises"
import path from "node:path"
import { execFile } from "node:child_process"
import { PASTA_PROJETOS, caminhoPasta } from "./ata-implantacao.mjs"

export const LIMITE_ARQUIVO = 25 * 1024 * 1024
const PROIBIDAS = new Set([".exe", ".bat", ".cmd", ".com", ".msi", ".ps1", ".vbs", ".js", ".jse", ".wsf", ".scr", ".lnk", ".url", ".reg", ".hta", ".dll"])

/** Nome seguro para o Windows: só o nome (sem pasta), sem caracteres proibidos, até 120 letras. Exportado para teste. */
export function nomeArquivoProjeto(original) {
  const so = path.basename(String(original ?? "").replace(/\\/g, "/"))
  const ext = path.extname(so).toLowerCase()
  if (PROIBIDAS.has(ext)) throw new Error(`Arquivo ${ext} não é aceito (programa ou script).`)
  const base = path.basename(so, path.extname(so)).replace(/[<>:"/\\|?*\x00-\x1f]+/g, "-").replace(/\s+/g, " ").replace(/^[\s.]+|[\s.]+$/g, "").slice(0, 120)
  if (!base) throw new Error("Nome de arquivo inválido.")
  return `${base}${ext.replace(/[^.\w-]/g, "")}`
}

/**
 * Caminho de um arquivo da pasta do projeto a partir do caminho relativo que a tela mandou
 * (ex.: "13 – Implantação\\Ata.xlsx"): recusa o que sair da pasta (".." ou caminho absoluto).
 */
export function caminhoNoProjeto(pasta, rel, { raiz = PASTA_PROJETOS } = {}) {
  const base = caminhoPasta(pasta, raiz)
  const r = String(rel ?? "")
  if (!r || path.isAbsolute(r) || /^[a-z]:/i.test(r)) throw new Error("Arquivo inválido.")
  const alvo = path.resolve(base, r)
  if (alvo !== base && !alvo.startsWith(base + path.sep)) throw new Error("Arquivo fora da pasta do projeto.")
  return alvo
}

const oculto = nome => nome.startsWith(".") || nome.startsWith("~$") || /^desktop\.ini$|^thumbs\.db$/i.test(nome)

/**
 * Quantos arquivos há na pasta, somando todas as subpastas (as subpastas em si não contam), e quantos
 * deles mudaram depois de "desde" (ISO; sem desde, novos = 0).
 */
async function contarArquivos(dir, desde, nivel = 1, niveis = 8) {
  const itens = await fs.readdir(dir, { withFileTypes: true }).catch(() => [])
  let n = 0, novos = 0
  for (const d of itens) {
    if (oculto(d.name)) continue
    const caminho = path.join(dir, d.name)
    if (d.isFile()) {
      n++
      if (desde && (await fs.stat(caminho).catch(() => null))?.mtime.toISOString() > desde) novos++
    } else if (d.isDirectory() && nivel < niveis) {
      const sub = await contarArquivos(caminho, desde, nivel + 1, niveis)
      n += sub.n
      novos += sub.novos
    }
  }
  return { n, novos }
}

/**
 * Um nível da pasta do projeto, como o Explorer mostra: as subpastas (inclusive as vazias, com a quantidade
 * de arquivos dentro, em todos os níveis) e os arquivos. rel vazio = raiz da pasta do projeto.
 */
export async function listarPasta(pasta, rel = "", { raiz = PASTA_PROJETOS, desde } = {}) {
  const dir = rel ? caminhoNoProjeto(pasta, rel, { raiz }) : caminhoPasta(pasta, raiz)
  const st = await fs.stat(dir).catch(() => null)
  if (!st?.isDirectory()) throw new Error("Subpasta não encontrada.")
  const itens = await fs.readdir(dir, { withFileTypes: true })
  const pastas = [], arquivos = []
  for (const d of itens) {
    if (oculto(d.name)) continue
    const caminho = path.join(dir, d.name)
    const r = rel ? path.join(rel, d.name) : d.name
    const s = await fs.stat(caminho).catch(() => null)
    const modificado = s ? s.mtime.toISOString() : null
    if (d.isDirectory()) {
      const { n, novos } = await contarArquivos(caminho, desde)
      pastas.push({ nome: d.name, rel: r, itens: n, novos, modificado })
    } else if (d.isFile()) {
      arquivos.push({ nome: d.name, rel: r, tamanho: s?.size ?? 0, modificado })
    }
  }
  const ordem = (a, b) => a.nome.localeCompare(b.nome, "pt-BR", { numeric: true, sensitivity: "base" })
  return { rel: rel ? path.normalize(rel) : "", pastas: pastas.sort(ordem), arquivos: arquivos.sort(ordem) }
}

/**
 * Os arquivos da pasta do projeto (só os nomes, datas e tamanhos; o conteúdo não é lido), em subpastas
 * até 6 níveis e no máximo 3000. Pula ocultos e os temporários do Office (~$...).
 */
export async function listarArquivosProjeto(pasta, { raiz = PASTA_PROJETOS, max = 3000, niveis = 6 } = {}) {
  const base = caminhoPasta(pasta, raiz)
  const out = []
  let cortado = false
  const andar = async (dir, nivel) => {
    if (out.length >= max) { cortado = true; return }
    const itens = await fs.readdir(dir, { withFileTypes: true }).catch(() => [])
    for (const d of itens) {
      if (oculto(d.name)) continue
      const caminho = path.join(dir, d.name)
      if (d.isDirectory()) { if (nivel < niveis) await andar(caminho, nivel + 1); continue }
      if (!d.isFile()) continue
      if (out.length >= max) { cortado = true; return }
      const st = await fs.stat(caminho).catch(() => null)
      const rel = path.relative(base, caminho)
      out.push({ rel, nome: d.name, dir: path.dirname(rel) === "." ? "" : path.dirname(rel), tamanho: st?.size ?? 0, modificado: st ? st.mtime.toISOString() : null })
    }
  }
  await andar(base, 1)
  return { pasta, arquivos: out, cortado }
}

/** Quantos arquivos da pasta do projeto (todas as subpastas) mudaram depois de "desde" (ISO). */
export async function contarNovidades(pasta, desde, { raiz = PASTA_PROJETOS } = {}) {
  return desde ? (await contarArquivos(caminhoPasta(pasta, raiz), desde)).novos : 0
}

/** Grava na pasta do projeto (ou na subpasta dir dela); devolve o caminho final (com " (2)" se o nome já existia). */
export async function salvarArquivoProjeto({ pasta, nome, base64, dir: sub }, { raiz = PASTA_PROJETOS } = {}) {
  const dir = sub ? caminhoNoProjeto(pasta, sub, { raiz }) : caminhoPasta(pasta, raiz)
  if (sub && !(await fs.stat(dir).catch(() => null))?.isDirectory()) throw new Error("Subpasta não encontrada.")
  const dados = Buffer.from(String(base64 ?? ""), "base64")
  if (!dados.length) throw new Error("Arquivo vazio.")
  if (dados.length > LIMITE_ARQUIVO) throw new Error("Arquivo maior que 25 MB: copie direto pelo OneDrive.")
  const limpo = nomeArquivoProjeto(nome)
  const ext = path.extname(limpo), base = path.basename(limpo, ext)
  for (let i = 1; i < 100; i++) {
    const alvo = path.join(dir, i === 1 ? limpo : `${base} (${i})${ext}`)
    try {
      await fs.writeFile(alvo, dados, { flag: "wx" }) // wx: falha se já existe (nunca sobrescreve)
      return alvo
    } catch (e) {
      if (e.code !== "EEXIST") throw e
    }
  }
  throw new Error("Muitos arquivos com esse nome na pasta.")
}

// Link do SharePoint: o OneDrive guarda no registro, para cada pasta sincronizada (ou atalho), a pasta local
// (MountPoint) e o endereço dela no SharePoint (FullRemotePath). O nome lá pode ser diferente do local
// ("2025 - Reforma da casa de bombas" é "Reforma da casa de bombas" no SharePoint), por isso o mapeamento é obrigatório.
// Lido pelo PowerShell em JSON UTF-8: o reg.exe devolve os acentos na página de código do console.
const OFFICE = new Set([".docx", ".doc", ".xlsx", ".xls", ".xlsm", ".pptx", ".ppt"])
const LER_MAPA = String.raw`[Console]::OutputEncoding=[Text.Encoding]::UTF8; @(Get-ChildItem 'HKCU:\Software\SyncEngines\Providers\OneDrive' | ForEach-Object { $p = Get-ItemProperty $_.PSPath; if ($p.MountPoint -and $p.FullRemotePath) { [pscustomobject]@{ local = $p.MountPoint; remoto = $p.FullRemotePath } } }) | ConvertTo-Json -Compress`
let cacheMapa = { quando: 0, mapa: null }

async function mapaSharePoint() {
  if (cacheMapa.mapa && Date.now() - cacheMapa.quando < 10 * 60 * 1000) return cacheMapa.mapa
  const texto = await new Promise((ok, falha) =>
    execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", LER_MAPA], { encoding: "utf8", windowsHide: true, timeout: 30000 },
      (e, out) => (e ? falha(new Error("Não deu para ler o mapeamento do OneDrive.")) : ok(out))))
  const lido = texto.trim() ? JSON.parse(texto) : []
  cacheMapa = { quando: Date.now(), mapa: Array.isArray(lido) ? lido : [lido] }
  return cacheMapa.mapa
}

/** Endereço no SharePoint de um caminho local, pelo mapeamento de prefixo mais longo. Exportado para teste. */
export function urlSharePoint(alvo, mapa) {
  const norm = s => path.resolve(s).toLowerCase()
  const a = norm(alvo)
  const m = mapa.filter(x => a === norm(x.local) || a.startsWith(norm(x.local) + path.sep))
    .sort((x, y) => y.local.length - x.local.length)[0]
  if (!m) throw new Error("Esta pasta não está sincronizada com o SharePoint.")
  const resto = path.relative(path.resolve(m.local), path.resolve(alvo)).split(path.sep).filter(Boolean)
  const u = new URL(m.remoto) // o registro guarda sem codificar ("Documentos de Projetos"); o URL codifica
  const trechos = u.pathname.split("/").filter(Boolean).map(decodeURIComponent).concat(resto)
  const url = `${u.origin}/${trechos.map(encodeURIComponent).join("/")}`
  return OFFICE.has(path.extname(alvo).toLowerCase()) ? `${url}?web=1` : url
}

/** Link do SharePoint da pasta do projeto (rel vazio) ou de um arquivo/subpasta dela. */
export async function linkSharePoint(pasta, rel, { raiz = PASTA_PROJETOS, mapa } = {}) {
  const alvo = rel ? caminhoNoProjeto(pasta, rel, { raiz }) : caminhoPasta(pasta, raiz)
  return urlSharePoint(alvo, mapa ?? (await mapaSharePoint()))
}

// ---- gravação vinda das integrações (GreenDocs, Zeev): arquivo inteiro já em memória, sem o limite do navegador

const semAcentoMin = s => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim()

/**
 * Subpasta padrão da pasta do projeto pelo número ("02", "05", "10"...): a que começa com esse número
 * ("02 – Termo de Abertura"). Não existindo, cria com o nome padrão dado. Devolve o caminho relativo.
 */
export async function subpastaPadrao(pasta, numero, nomePadrao, { raiz = PASTA_PROJETOS, criar = true } = {}) {
  const base = caminhoPasta(pasta, raiz)
  const itens = await fs.readdir(base, { withFileTypes: true })
  const achada = itens.find(d => d.isDirectory() && new RegExp(`^${numero}\\s*[–-]`).test(d.name))
  if (achada) return achada.name
  if (criar) await fs.mkdir(path.join(base, nomePadrao), { recursive: true })
  return nomePadrao
}

/**
 * Subpasta dentro de rel com o nome dado (sem diferenciar acento e maiúscula); cria se faltar. Devolve o relativo.
 * Com criar: false só diz qual seria (para a prévia), sem criar nada.
 */
export async function subpastaComNome(pasta, rel, nome, { raiz = PASTA_PROJETOS, criar = true } = {}) {
  const limpo = String(nome ?? "").replace(/[<>:"/\\|?*\x00-\x1f]+/g, "-").trim() || "Sem disciplina"
  const dir = caminhoNoProjeto(pasta, rel, { raiz })
  const itens = await fs.readdir(dir, { withFileTypes: true }).catch(() => [])
  const achada = itens.find(d => d.isDirectory() && semAcentoMin(d.name) === semAcentoMin(limpo))
  if (achada) return path.join(rel, achada.name)
  if (criar) await fs.mkdir(path.join(dir, limpo), { recursive: true })
  return path.join(rel, limpo)
}

/** Grava um arquivo (Buffer) na subpasta rel da pasta do projeto; nunca sobrescreve ("nome (2).ext"). Devolve o relativo. */
export async function salvarNaPasta(pasta, rel, nome, dados, { raiz = PASTA_PROJETOS } = {}) {
  const dir = caminhoNoProjeto(pasta, rel, { raiz })
  await fs.mkdir(dir, { recursive: true })
  const limpo = nomeArquivoProjeto(nome)
  const ext = path.extname(limpo), base = path.basename(limpo, ext)
  for (let i = 1; i < 100; i++) {
    const nomeFinal = i === 1 ? limpo : `${base} (${i})${ext}`
    try {
      await fs.writeFile(path.join(dir, nomeFinal), dados, { flag: "wx" })
      return path.join(rel, nomeFinal)
    } catch (e) {
      if (e.code !== "EEXIST") throw e
    }
  }
  throw new Error("Muitos arquivos com esse nome na pasta.")
}

/** Move um arquivo da pasta do projeto para a subpasta "Superados" ao lado dele. Devolve o novo relativo (ou null se sumiu). */
export async function moverParaSuperados(pasta, rel, { raiz = PASTA_PROJETOS } = {}) {
  const origem = caminhoNoProjeto(pasta, rel, { raiz })
  if (!(await fs.stat(origem).catch(() => null))?.isFile()) return null
  const relDir = path.join(path.dirname(rel), "Superados")
  const dir = caminhoNoProjeto(pasta, relDir, { raiz })
  await fs.mkdir(dir, { recursive: true })
  const ext = path.extname(rel), base = path.basename(rel, ext)
  for (let i = 1; i < 100; i++) {
    const nome = i === 1 ? `${base}${ext}` : `${base} (${i})${ext}`
    if (await fs.stat(path.join(dir, nome)).catch(() => null)) continue
    await fs.rename(origem, path.join(dir, nome))
    return path.join(relDir, nome)
  }
  throw new Error("Muitos arquivos com esse nome em Superados.")
}

/** Link do SharePoint de um caminho local qualquer (índice das pastas para a nuvem, 02/12/2026). */
export async function linkDeCaminho(caminho) {
  return urlSharePoint(caminho, await mapaSharePoint())
}
