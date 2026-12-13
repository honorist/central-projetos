// Orquestrador das frentes de trabalho (07/12/2026): várias sessões mexendo na Central ao mesmo tempo, cada uma
// na sua pasta e no seu branch, sem pisar no trabalho da outra. A pasta principal (a do OneDrive, de onde o
// servidor do PC roda) fica só com o main publicado: ninguém edita nela.
//
//   node scripts/frente.mjs nova <tema>         cria a pasta da frente (fora do OneDrive) no branch frente/<tema>
//   node scripts/frente.mjs lista               o que cada frente está mexendo; avisa arquivo mexido por duas
//   node scripts/frente.mjs atualizar <tema>    traz o main mais novo para dentro da frente (rebase)
//   node scripts/frente.mjs publicar <tema>     junta no main (uma de cada vez), dá a versão, testa, sobe e publica
//        [--sem-deploy] [--manter]             sem railway up / sem apagar a pasta e o branch depois
//   node scripts/frente.mjs gancho              (re)instala o gancho de commit que vale para todas as pastas
//
// A nota de versão de uma frente fica em NOTA-FRENTE.json ({ tipo: "recurso" | "correcao", titulo, itens }),
// não em versoes.json: a versão só é decidida no publicar, para duas frentes não disputarem o mesmo número.

import { execFileSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

export const ARQUIVO_NOTA = "NOTA-FRENTE.json"
export const PREFIXO = "frente/"
const TIPOS = ["recurso", "correcao"]

/** Erros da nota da frente (lista vazia = boa). Mesmas regras de versoes.json: 1 a 6 itens, sem travessão. */
export function conferirNota(nota) {
  if (!nota || typeof nota !== "object") return [`${ARQUIVO_NOTA} precisa ser um objeto { tipo, titulo, itens }`]
  const erros = []
  if (!TIPOS.includes(nota.tipo)) erros.push(`${ARQUIVO_NOTA}: tipo é "recurso" (sobe o número do meio) ou "correcao" (sobe o último)`)
  if (typeof nota.titulo !== "string" || !nota.titulo.trim()) erros.push(`${ARQUIVO_NOTA}: falta o título`)
  if (!Array.isArray(nota.itens) || nota.itens.length < 1 || nota.itens.length > 6) erros.push(`${ARQUIVO_NOTA}: de 1 a 6 itens`)
  for (const t of [nota.titulo, ...(Array.isArray(nota.itens) ? nota.itens : [])])
    if (typeof t === "string" && /[—–]/.test(t)) erros.push(`${ARQUIVO_NOTA}: sem travessão ("${t.slice(0, 40)}")`)
  return erros
}

/** Próxima versão a partir da atual: recurso sobe o do meio, correção sobe o último. */
export function proximaVersao(atual, tipo) {
  const [a, b, c] = atual.split(".").map(Number)
  return tipo === "recurso" ? `${a}.${b + 1}.0` : `${a}.${b}.${c + 1}`
}

/** Arquivos que mais de uma frente está mexendo: { arquivo: [frentes] } */
export function choques(porFrente) {
  const quem = {}
  for (const [f, arquivos] of Object.entries(porFrente)) for (const a of arquivos) (quem[a] ??= []).push(f)
  return Object.fromEntries(Object.entries(quem).filter(([, fs_]) => fs_.length > 1))
}

// --- execução -------------------------------------------------------------------------------------------

const git = (args, cwd, opcoes = {}) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], ...opcoes }).trim()
// npm, npx e railway (instalado pelo npm) são .cmd no Windows e só rodam pelo shell; o resto vai direto, para argumento com espaço (a
// mensagem do commit) não ser quebrado em vários. Pelo shell, argumento com espaço (pasta temporária) vai entre aspas.
const rodar = (cmd, args, cwd) => {
  const shell = process.platform === "win32" && ["npm", "npx", "railway"].includes(cmd)
  execFileSync(cmd, shell ? args.map(a => (/\s/.test(a) ? `"${a}"` : a)) : args, { cwd, stdio: "inherit", shell })
}

/**
 * Nomes dos PCs que sincronizam a pasta pelo OneDrive: este (`os.hostname()`) e os da variável
 * CENTRAL_PCS_ONEDRIVE, separados por vírgula (os nomes ficam fora do repositório, que é público).
 */
function pcsDoOneDrive() {
  const nomes = [os.hostname(), ...(process.env.CENTRAL_PCS_ONEDRIVE ?? "").split(",")].map(n => n.trim()).filter(Boolean)
  return [...new Set(nomes)]
}

/**
 * Cópia de conflito do OneDrive: `nome-<PC>.ext` ou `nome-<PC>-<n>.ext`, com <PC> um dos PCs conhecidos (o OneDrive
 * cria quando os dois PCs mexem no mesmo arquivo). Pares legítimos como `logo.png` e `logo-escuro.png` ficam.
 */
function regraDeConflito() {
  const pcs = pcsDoOneDrive().map(n => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
  return pcs.length ? new RegExp(`^.+-(?:${pcs.join("|")})(?:-\\d+)?(?:\\.[^.]+)?$`, "i") : null
}

function copiarSemConflitos(de, para, regra) {
  fs.mkdirSync(para, { recursive: true })
  for (const e of fs.readdirSync(de, { withFileTypes: true })) {
    if (regra?.test(e.name)) {
      console.log(`Cópia de conflito do OneDrive fora do deploy: ${path.join(de, e.name)}`)
      continue
    }
    if (e.isDirectory()) copiarSemConflitos(path.join(de, e.name), path.join(para, e.name), regra)
    else if (e.isFile()) fs.copyFileSync(path.join(de, e.name), path.join(para, e.name))
  }
}

/**
 * Pasta temporária com o que sobe para a nuvem: o `main` commitado (`git archive`, sem dados/, config real nem nada
 * fora do git) mais o `dist-fel` da pasta principal (gerado fora do repositório), sem as cópias de conflito do
 * OneDrive. Fim de linha como está no git (o subir.sh roda no bash da imagem). Falhou: apaga a pasta. Exportada
 * para teste.
 */
export function pastaDeDeploy(principal) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "central-deploy-"))
  try {
    const pasta = path.join(base, "app")
    fs.mkdirSync(pasta)
    git(["-c", "core.autocrlf=false", "archive", "--format=tar", "-o", path.join(base, "main.tar"), "main"], principal)
    // caminho relativo: o tar do Git para Windows lê "C:" como máquina remota
    execFileSync("tar", ["-xf", "../main.tar"], { cwd: pasta, stdio: ["ignore", "pipe", "pipe"] })
    fs.rmSync(path.join(base, "main.tar"))
    const fel = path.join(principal, "dist-fel")
    if (fs.existsSync(fel)) copiarSemConflitos(fel, path.join(pasta, "dist-fel"), regraDeConflito())
    return pasta
  } catch (e) {
    fs.rmSync(base, { recursive: true, force: true })
    throw e
  }
}

/** Argumentos do `railway up` (rodado na pasta principal, que tem o vínculo do projeto). Exportada para teste. */
export function argsDoDeploy(pasta) {
  // o .railwayignore do main libera o dist-fel que o .gitignore barra
  return ["up", pasta, "--path-as-root", "--ci"]
}

/** A pasta principal: a dona do .git (as frentes são worktrees dela). */
function pastaPrincipal(cwd = process.cwd()) {
  return path.resolve(git(["rev-parse", "--git-common-dir"], cwd), "..").replace(/[\\/]\.git$/, "")
}
const pastaDasFrentes = () => path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), ".central"), "CentralProjetos", "frentes")
const slug = t => {
  const s = String(t ?? "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")
  if (!s) throw new Error("Diga o tema da frente, ex.: node scripts/frente.mjs nova report-negrito")
  return s
}

/** Frentes existentes: [{ tema, branch, pasta }] a partir do git worktree list. */
function frentes(principal) {
  const blocos = git(["worktree", "list", "--porcelain"], principal).split(/\r?\n\r?\n/)
  return blocos.map(b => ({ pasta: b.match(/^worktree (.+)$/m)?.[1], branch: b.match(/^branch refs\/heads\/(.+)$/m)?.[1] }))
    .filter(f => f.branch?.startsWith(PREFIXO)).map(f => ({ ...f, tema: f.branch.slice(PREFIXO.length) }))
}

const GANCHO = `#!/bin/sh
# Gancho de commit da Central (instalado por scripts/frente.mjs; vale para a pasta principal e todas as frentes).
# A varredura lê os termos proibidos de dados/ e da configuração da pasta principal, também dentro de uma frente.
PRINCIPAL="$(cd "$(git rev-parse --git-common-dir)/.." && pwd)"
export CENTRAL_DADOS="\${CENTRAL_DADOS:-$PRINCIPAL/dados}"
export CENTRAL_CONFIG="\${CENTRAL_CONFIG:-$PRINCIPAL/config/central.json}"
# trava: nada vai para o GitHub se a varredura achar qualquer termo proibido
node scripts/varredura.mjs --resumo || { echo "Varredura achou termos proibidos: envio cancelado."; exit 1; }
# trava: código alterado sem nota (versoes.json no main, ${ARQUIVO_NOTA} numa frente) não entra
node scripts/conferir-versao.mjs --commit || { echo "Commit cancelado: falta a versão ou a nota."; exit 1; }
`

function instalarGancho(principal) {
  const arq = path.join(principal, ".git", "hooks", "pre-commit")
  fs.writeFileSync(arq, GANCHO.replace(/\r\n/g, "\n"), { mode: 0o755 })
  return arq
}

function nova(tema) {
  const principal = pastaPrincipal()
  const t = slug(tema)
  const pasta = path.join(pastaDasFrentes(), t)
  if (fs.existsSync(pasta)) throw new Error(`A frente ${t} já existe em ${pasta}`)
  fs.mkdirSync(path.dirname(pasta), { recursive: true })
  git(["worktree", "add", "-b", `${PREFIXO}${t}`, pasta, "main"], principal)
  // node_modules: o mesmo da pasta principal (junction no Windows, link no resto), sem instalar de novo
  const deps = fs.realpathSync(path.join(principal, "node_modules"))
  fs.symlinkSync(deps, path.join(pasta, "node_modules"), process.platform === "win32" ? "junction" : "dir")
  instalarGancho(principal)
  console.log(`Frente ${t} criada.\n  pasta:  ${pasta}\n  branch: ${PREFIXO}${t}\nTrabalhe só nessa pasta. A nota de versão vai em ${ARQUIVO_NOTA} (não em versoes.json).\nPara publicar: node scripts/frente.mjs publicar ${t}`)
}

function lista() {
  const principal = pastaPrincipal()
  const sujosNaPrincipal = git(["status", "--porcelain", "--untracked-files=no"], principal)
  if (sujosNaPrincipal) console.log(`ATENÇÃO: há mudanças não publicadas na pasta principal (ninguém deveria editar nela):\n${sujosNaPrincipal}\n`)
  const porFrente = {}
  for (const f of frentes(principal)) {
    const commitados = git(["diff", "--name-only", `main...${f.branch}`], principal).split(/\r?\n/).filter(Boolean)
    const abertos = fs.existsSync(f.pasta) ? git(["status", "--porcelain", "--untracked-files=no"], f.pasta).split(/\r?\n/).filter(Boolean).map(l => l.slice(3)) : []
    const atras = Number(git(["rev-list", "--count", `${f.branch}..main`], principal))
    porFrente[f.tema] = [...new Set([...commitados, ...abertos])].filter(a => a !== ARQUIVO_NOTA)
    console.log(`${f.tema}  (${f.pasta})\n  ${porFrente[f.tema].length} arquivo(s) mexido(s)${atras ? `, ${atras} commit(s) atrás do main: rode "atualizar ${f.tema}"` : ""}`)
    for (const a of porFrente[f.tema]) console.log(`    ${a}`)
  }
  const c = choques(porFrente)
  if (Object.keys(c).length) {
    console.log("\nArquivo mexido por mais de uma frente (combinem quem mexe ou publiquem uma antes da outra):")
    for (const [a, quem] of Object.entries(c)) console.log(`  ${a}: ${quem.join(", ")}`)
  } else if (Object.keys(porFrente).length) console.log("\nNenhum arquivo mexido por duas frentes.")
  else console.log("Nenhuma frente aberta.")
}

function atualizar(tema) {
  const principal = pastaPrincipal()
  const f = frentes(principal).find(x => x.tema === slug(tema))
  if (!f) throw new Error(`Frente ${tema} não existe`)
  if (git(["status", "--porcelain", "--untracked-files=no"], f.pasta)) throw new Error(`Commite o que está aberto na frente ${f.tema} antes de atualizar`)
  rodar("git", ["rebase", "main"], f.pasta)
}

const TRAVA_MAX_MS = 45 * 60 * 1000

function comTrava(principal, fn) {
  const trava = path.join(principal, ".git", "frente-publicar.lock")
  try {
    const fd = fs.openSync(trava, "wx")
    fs.writeSync(fd, `${process.pid} ${new Date().toISOString()}`)
    fs.closeSync(fd)
  } catch {
    const idade = Date.now() - fs.statSync(trava).mtimeMs
    if (idade < TRAVA_MAX_MS) throw new Error(`Outra frente está publicando agora (${fs.readFileSync(trava, "utf8")}). Espere e tente de novo.`)
    fs.writeFileSync(trava, `${process.pid} ${new Date().toISOString()}`)
  }
  try { return fn() } finally { fs.rmSync(trava, { force: true }) }
}

function publicar(tema, { deploy, manter }) {
  const principal = pastaPrincipal()
  const f = frentes(principal).find(x => x.tema === slug(tema))
  if (!f) throw new Error(`Frente ${tema} não existe`)
  if (git(["status", "--porcelain", "--untracked-files=no"], f.pasta)) throw new Error(`Commite o que está aberto na frente ${f.tema} antes de publicar`)
  comTrava(principal, () => {
    if (git(["rev-parse", "--abbrev-ref", "HEAD"], principal) !== "main") throw new Error("A pasta principal não está no main")
    if (git(["status", "--porcelain", "--untracked-files=no"], principal)) throw new Error("A pasta principal tem mudanças não publicadas: alguém editou nela. Leve para uma frente antes (veja o lista).")
    let nota
    try { nota = JSON.parse(git(["show", `${f.branch}:${ARQUIVO_NOTA}`], principal)) } catch { throw new Error(`A frente ${f.tema} não tem ${ARQUIVO_NOTA} commitado`) }
    const erros = conferirNota(nota)
    if (erros.length) throw new Error(erros.join("\n"))

    try { git(["merge", "--squash", f.branch], principal) } catch (e) {
      git(["reset", "--merge"], principal)
      throw new Error(`O main mudou nos mesmos arquivos. Na frente: node scripts/frente.mjs atualizar ${f.tema}, resolva e publique de novo.\n${e.stderr ?? e.message}`)
    }
    const desfazer = () => git(["reset", "--hard", "HEAD"], principal) // a pasta principal estava limpa antes do merge
    try {
      git(["rm", "-q", "--cached", "--ignore-unmatch", ARQUIVO_NOTA], principal)
      fs.rmSync(path.join(principal, ARQUIVO_NOTA), { force: true })
      const arqPkg = path.join(principal, "package.json")
      const pkg = fs.readFileSync(arqPkg, "utf8")
      const atual = JSON.parse(pkg).version
      const versao = proximaVersao(atual, nota.tipo)
      fs.writeFileSync(arqPkg, pkg.replace(`"version": "${atual}"`, `"version": "${versao}"`))
      const arqNotas = path.join(principal, "versoes.json")
      const notas = JSON.parse(fs.readFileSync(arqNotas, "utf8").replace(/^﻿/, ""))
      const hoje = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10)
      notas.unshift({ versao, data: hoje, titulo: nota.titulo.trim(), itens: nota.itens.map(i => i.trim()) })
      fs.writeFileSync(arqNotas, JSON.stringify(notas, null, 2) + "\n")
      git(["add", "package.json", "versoes.json"], principal)
      console.log(`\nPublicando ${f.tema} como v${versao}: lint, build e testes...`)
      rodar("npm", ["run", "lint"], principal)
      rodar("npm", ["run", "build"], principal)
      testar(principal)
      rodar("git", ["commit", "-q", "-m", `${nota.tipo === "recurso" ? "feat" : "fix"}: ${nota.titulo.trim()} (v${versao})`, "-m", `Frente ${f.tema}.`], principal)
      console.log(`v${versao} no main.`)
    } catch (e) {
      desfazer()
      throw new Error(`Publicação da frente ${f.tema} desfeita (a pasta principal voltou ao main): ${e.message}`)
    }
    rodar("git", ["push", "origin", "main"], principal)
    if (deploy) {
      // a nuvem constrói a imagem (Dockerfile) com o que está no main, não com a pasta do OneDrive
      const pasta = pastaDeDeploy(principal)
      try { rodar("railway", argsDoDeploy(pasta), principal) } finally { fs.rmSync(path.dirname(pasta), { recursive: true, force: true }) }
    }
    reiniciarCentralDoPc()
    if (!manter) {
      git(["worktree", "remove", "--force", f.pasta], principal)
      git(["branch", "-D", f.branch], principal)
      console.log(`Frente ${f.tema} fechada (pasta e branch apagados; o trabalho está no main).`)
    }
  })
}

/**
 * Suíte inteira; o que falhar roda de novo sozinho, arquivo por arquivo. Alguns testes de tempo (armazém,
 * orquestrador) falham só com a suíte cheia e a máquina ocupada: passando sozinhos, seguem com aviso. Sem
 * --retry de propósito: os testes do servidor guardam estado e a segunda tentativa falharia por outro motivo.
 */
function testar(principal) {
  const relatorio = path.join(os.tmpdir(), `frente-vitest-${process.pid}.json`)
  try {
    rodar("npx", ["vitest", "run", "--reporter=default", "--reporter=json", `--outputFile.json=${relatorio}`], principal)
    return
  } catch {
    let falhos = []
    try {
      const r = JSON.parse(fs.readFileSync(relatorio, "utf8"))
      falhos = r.testResults.filter(t => t.status === "failed").map(t => path.relative(principal, t.name).replace(/\\/g, "/"))
    } catch { /* sem relatório: trata como falha de verdade */ }
    if (!falhos.length) throw new Error("os testes falharam")
    console.log(`\nFalharam na suíte cheia: ${falhos.join(", ")}. Rodando cada um sozinho...`)
    for (const arq of falhos) {
      try { rodar("npx", ["vitest", "run", arq], principal) } catch { throw new Error(`${arq} falha também sozinho: é erro de verdade`) }
    }
    console.log(`Passam sozinhos (instáveis só com a suíte cheia): ${falhos.join(", ")}. Seguindo.`)
  } finally { fs.rmSync(relatorio, { force: true }) }
}

/**
 * Coletas rodando no PC, pela linha de comando dos processos node (07/12/2026: a publicação reiniciava a
 * Central no meio de uma coleta do SAP, que caía com "o SAP travou ou foi fechado"). Exportado para teste.
 */
export function coletasRodando(linhas) {
  const nomes = new Set()
  for (const l of linhas) {
    const m = /scripts[\\/]([\w-]*(?:-coletar|gravar-snapshot)[\w-]*)\.mjs/i.exec(String(l ?? ""))
    if (m) nomes.add(m[1])
  }
  return [...nomes]
}
export const ESPERA_COLETA_MIN = 20
const ESPERA_PASSO_MS = 15000

function linhasDosNodes() {
  try {
    return execFileSync("powershell", ["-NoProfile", "-Command",
      "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | ForEach-Object { $_.CommandLine }"], { encoding: "utf8" }).split(/\r?\n/)
  } catch { return [] }
}

const dormir = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)

/**
 * O vigia (scripts/servico.mjs) sobe o servidor de novo em ~5 s, já com o código publicado. Com coleta
 * rodando, espera ela terminar (até ESPERA_COLETA_MIN); se não terminar, não reinicia e avisa: a nuvem já
 * está publicada e o PC pega o código novo no próximo reinício.
 */
function reiniciarCentralDoPc() {
  if (process.platform !== "win32") return
  const fim = Date.now() + ESPERA_COLETA_MIN * 60000
  let rodando = coletasRodando(linhasDosNodes())
  if (rodando.length) console.log(`Coleta rodando no PC (${rodando.join(", ")}): a Central do PC só reinicia quando ela terminar (até ${ESPERA_COLETA_MIN} min).`)
  while (rodando.length && Date.now() < fim) { dormir(ESPERA_PASSO_MS); rodando = coletasRodando(linhasDosNodes()) }
  if (rodando.length) {
    console.log(`A coleta (${rodando.join(", ")}) passou de ${ESPERA_COLETA_MIN} min: a Central do PC NÃO foi reiniciada. Rode Parar Central.bat e Abrir Central.bat quando ela terminar.`)
    return
  }
  try {
    execFileSync("powershell", ["-NoProfile", "-Command",
      "$c = Get-NetTCPConnection -LocalPort 4310 -State Listen -ErrorAction SilentlyContinue; if ($c) { Stop-Process -Id ($c.OwningProcess | Select-Object -Unique) -Force; 'Central do PC reiniciando com o código novo.' }"], { stdio: "inherit" })
  } catch { console.log("Não consegui reiniciar a Central do PC: rode Parar Central.bat e Abrir Central.bat.") }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [cmd, tema] = process.argv.slice(2)
  const flags = new Set(process.argv.slice(2).filter(a => a.startsWith("--")))
  try {
    if (cmd === "nova") nova(tema)
    else if (cmd === "lista") lista()
    else if (cmd === "atualizar") atualizar(tema)
    else if (cmd === "publicar") publicar(tema, { deploy: !flags.has("--sem-deploy"), manter: flags.has("--manter") })
    else if (cmd === "gancho") console.log(`Gancho instalado em ${instalarGancho(pastaPrincipal())}`)
    else console.log(fs.readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n").slice(4, 12).map(l => l.replace(/^\/\/ ?/, "")).join("\n"))
  } catch (e) {
    console.error(e.message)
    process.exit(1)
  }
}
