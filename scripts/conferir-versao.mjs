// Trava das notas de versão (04/12/2026): recusa versão do package.json sem nota em versoes.json e,
// no commit (--commit), código alterado sem nota nova. Roda no build (npm run build) e no gancho de commit.
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { exigeNota, validarNotas } from "../src/lib/notasVersao.ts"

const ler = arquivo => fs.readFileSync(arquivo, "utf8").replace(/^﻿/, "")

/**
 * Erros (um por linha, em português); lista vazia = pode seguir.
 * arquivosMudados: caminhos do commit; null quando não há git (pula essa conferência).
 */
export function conferir({ raiz, arquivosMudados }) {
  const arquivoNotas = path.join(raiz, "versoes.json")
  if (!fs.existsSync(arquivoNotas)) return ["Falta o arquivo versoes.json."]
  let notas
  try { notas = JSON.parse(ler(arquivoNotas)) } catch { return ["versoes.json não é um JSON válido."] }
  const versao = JSON.parse(ler(path.join(raiz, "package.json"))).version
  const erros = validarNotas(notas, versao)
  if (arquivosMudados && exigeNota(arquivosMudados))
    erros.push("Há código alterado sem nota: suba a versão no package.json e escreva a nota em versoes.json.")
  return erros
}

/** Arquivos preparados para o commit; null se o git não existir ou falhar (build na nuvem). */
function arquivosDoCommit(raiz) {
  try {
    return execFileSync("git", ["diff", "--cached", "--name-only"], { cwd: raiz, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })
      .split(/\r?\n/).filter(Boolean)
  } catch { return null }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const raiz = path.resolve(import.meta.dirname, "..")
  const noCommit = process.argv.includes("--commit")
  const erros = conferir({ raiz, arquivosMudados: noCommit ? arquivosDoCommit(raiz) : [] })
  if (erros.length) {
    for (const e of erros) console.error(e)
    process.exit(1)
  }
}
