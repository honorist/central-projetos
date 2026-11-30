// Instala o leitor de cronogramas do MS Project (.mpp) da Central: MPXJ (biblioteca aberta que lê
// o .mpp) e um Java portátil (Temurin, da Adoptium), em %LOCALAPPDATA%\CentralProjetos\deps\mpxj,
// fora do OneDrive e sem instalar nada no Windows. O Java é conferido pelo SHA-256 oficial; do
// pacote do MPXJ ficam só os .jar. Rodar uma vez neste PC: node scripts/instalar-mpxj.mjs

import crypto from "node:crypto"
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

export const DIR_MPXJ = path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local"), "CentralProjetos", "deps", "mpxj")

async function json(url) {
  const r = await fetch(url, { headers: { "User-Agent": "central-projetos" } })
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`)
  return r.json()
}
async function baixar(url, destino) {
  const r = await fetch(url, { headers: { "User-Agent": "central-projetos" }, redirect: "follow" })
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`)
  fs.writeFileSync(destino, Buffer.from(await r.arrayBuffer()))
  return destino
}
const sha256 = arq => crypto.createHash("sha256").update(fs.readFileSync(arq)).digest("hex")
// o tar do Windows (bsdtar, em System32): o do Git, se vier antes no PATH, lê "C:" como endereço de rede
const TAR = path.join(process.env.SystemRoot ?? path.join(process.env.SystemDrive ?? "C:", path.sep, "Windows"), "System32", "tar.exe")
const extrair = (zip, para) => { fs.mkdirSync(para, { recursive: true }); execFileSync(TAR, ["-xf", zip, "-C", para], { windowsHide: true }) }
function acharArquivos(dir, re, out = []) {
  for (const n of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, n.name)
    if (n.isDirectory()) acharArquivos(p, re, out); else if (re.test(n.name)) out.push(p)
  }
  return out
}

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "central-mpxj-"))
  try {
    // Java portátil (só o JRE), com a soma oficial
    const [jre] = await json("https://api.adoptium.net/v3/assets/latest/21/hotspot?architecture=x64&image_type=jre&os=windows&vendor=eclipse")
    const pac = jre.binary.package
    console.log(`Baixando Java ${jre.release_name} (${(pac.size / 1e6).toFixed(0)} MB)...`)
    const zipJre = await baixar(pac.link, path.join(tmp, pac.name))
    if (sha256(zipJre) !== pac.checksum) throw new Error("O Java baixado não confere com o SHA-256 oficial: nada foi instalado")
    extrair(zipJre, path.join(tmp, "jre"))
    const java = acharArquivos(path.join(tmp, "jre"), /^java\.exe$/i).find(p => /[\\/]bin[\\/]java\.exe$/i.test(p))
    if (!java) throw new Error("java.exe não veio no pacote do Java")

    // MPXJ: só os .jar (o pacote traz também .NET, Python, exemplos)
    const rel = await json("https://api.github.com/repos/joniles/mpxj/releases/latest")
    const ativo = rel.assets.find(a => /^mpxj-[\d.]+\.zip$/.test(a.name))
    if (!ativo) throw new Error("O pacote do MPXJ não está na última versão do GitHub")
    console.log(`Baixando MPXJ ${rel.tag_name} (${(ativo.size / 1e6).toFixed(0)} MB)...`)
    const zipMpxj = await baixar(ativo.browser_download_url, path.join(tmp, ativo.name))
    extrair(zipMpxj, path.join(tmp, "mpxj"))
    const jars = acharArquivos(path.join(tmp, "mpxj"), /\.jar$/i).filter(p => !/[\\/](src|sources|javadoc)[\\/]|-sources\.jar$|-javadoc\.jar$/i.test(p))
    if (!jars.some(p => /[\\/]mpxj[^\\/]*\.jar$/i.test(p))) throw new Error("mpxj.jar não veio no pacote")

    // troca a instalação antiga pela nova de uma vez
    const novo = `${DIR_MPXJ}.novo`
    fs.rmSync(novo, { recursive: true, force: true })
    fs.mkdirSync(path.join(novo, "lib"), { recursive: true })
    fs.cpSync(path.dirname(path.dirname(java)), path.join(novo, "jre"), { recursive: true })
    for (const j of jars) fs.copyFileSync(j, path.join(novo, "lib", path.basename(j)))
    fs.writeFileSync(path.join(novo, "versao.json"), JSON.stringify({ mpxj: rel.tag_name.replace(/^v/, ""), jre: jre.release_name, instaladoEm: new Date().toISOString() }, null, 1))
    fs.rmSync(DIR_MPXJ, { recursive: true, force: true })
    fs.renameSync(novo, DIR_MPXJ)
    console.log(`Instalado em ${DIR_MPXJ} (${jars.length} jars).`)
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(e => { console.error(`Falhou: ${e.message}`); process.exit(1) })
}
