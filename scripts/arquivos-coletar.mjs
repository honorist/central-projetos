// Coletor do índice das pastas dos projetos (02/12/2026): roda no PC, onde a pasta "01 - Projetos" do OneDrive existe.
// Guarda só nomes, datas, tamanhos e o link do SharePoint de cada pasta de projeto (o conteúdo não é lido). O snapshot
// vai para a nuvem pela ponte; lá a aba Arquivos e a escolha da pasta usam esta lista e os arquivos abrem no SharePoint.
//
// Uso: node scripts/arquivos-coletar.mjs <saida.json>

import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { PASTA_PROJETOS } from "../server/ata-implantacao.mjs"
import { linkDeCaminho } from "../server/arquivos-projeto.mjs"
import { montarIndice } from "../server/arquivos-indice.mjs"

export async function coletar({ raiz = PASTA_PROJETOS, linkDe = linkDeCaminho } = {}) {
  const st = await fs.stat(raiz).catch(() => null)
  if (!st?.isDirectory()) throw new Error(`A pasta dos projetos não existe neste PC (${path.basename(raiz)})`)
  const { pastas } = await montarIndice({ raiz, linkDe })
  const semLink = Object.entries(pastas).filter(([, p]) => p.semLink).map(([n]) => n)
  const cortadas = Object.entries(pastas).filter(([, p]) => p.cortado).map(([n]) => n)
  return {
    pasta: path.basename(raiz), pastas,
    alertas: [
      ...(semLink.length ? [`Arquivos: ${semLink.length} pasta(s) sem link do SharePoint ficaram só com o nome na nuvem: ${semLink.join(", ")}`] : []),
      ...cortadas.map(n => `Arquivos: a pasta "${n}" passou do limite da lista; os mais fundos ficaram de fora`),
    ],
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const saida = process.argv[2]
  if (!saida) { console.error("Uso: node scripts/arquivos-coletar.mjs <saida.json>"); process.exit(1) }
  try {
    const r = await coletar()
    for (const a of r.alertas) console.log(`ALERTA: ${a}`)
    await fs.writeFile(saida, JSON.stringify({ ...r, pc: os.hostname() }))
    const n = Object.values(r.pastas).reduce((s, p) => s + p.arquivos.length, 0)
    console.log(`${Object.keys(r.pastas).length} pastas de projeto, ${n} arquivos`)
  } catch (e) {
    console.error(e.message)
    process.exit(1)
  }
}
