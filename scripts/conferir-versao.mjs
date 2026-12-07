// Trava das notas de versão (04/12/2026): recusa versão do package.json sem nota em versoes.json e,
// no commit (--commit), código alterado sem nota nova. Roda no build (npm run build) e no gancho de commit.
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { exigeNota, validarNotas } from "../src/lib/notasVersao.ts"
import { ARQUIVO_NOTA, PREFIXO, conferirNota } from "./frente.mjs"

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

/**
 * Numa frente (branch frente/*, ver scripts/frente.mjs) a nota vai em NOTA-FRENTE.json e a versão só é dada no
 * publicar: versoes.json e a versão do package.json não mudam aqui, senão duas frentes disputam o mesmo número.
 */
export function conferirFrente({ raiz, arquivosMudados }) {
  const caminhos = arquivosMudados.map(a => a.replace(/\\/g, "/"))
  const erros = []
  if (caminhos.includes("versoes.json")) erros.push(`Numa frente a nota vai em ${ARQUIVO_NOTA}, não em versoes.json (a versão é dada no publicar).`)
  const arquivoNota = path.join(raiz, ARQUIVO_NOTA)
  const codigo = exigeNota(caminhos.filter(a => a !== "package.json"))
  if (codigo && !fs.existsSync(arquivoNota)) erros.push(`Há código alterado sem nota: escreva ${ARQUIVO_NOTA} ({ "tipo": "recurso" ou "correcao", "titulo", "itens" }).`)
  if (fs.existsSync(arquivoNota)) {
    try { erros.push(...conferirNota(JSON.parse(ler(arquivoNota)))) } catch { erros.push(`${ARQUIVO_NOTA} não é um JSON válido.`) }
  }
  return erros
}

function ramoAtual(raiz) {
  try { return execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd: raiz, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() } catch { return null }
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
  const branch = ramoAtual(raiz)
  const erros = noCommit && branch?.startsWith(PREFIXO)
    ? conferirFrente({ raiz, arquivosMudados: arquivosDoCommit(raiz) ?? [] })
    : conferir({ raiz, arquivosMudados: noCommit ? arquivosDoCommit(raiz) : [] })
  if (erros.length) {
    for (const e of erros) console.error(e)
    process.exit(1)
  }
}
