// Coletor dos cronogramas (30/11/2026): roda no PC que alcança a pasta da carteira (rede interna da
// empresa). Guarda os NOMES dos .mpp da pasta e o resumo só dos cronogramas ligados a projeto não
// arquivado (os dos colegas não são abertos). O snapshot vai para o PC de casa pelo OneDrive e para
// a nuvem pela ponte; lá as telas usam esta coleta quando a pasta não abre.
//
// Uso: node scripts/cronogramas-coletar.mjs <saida.json>

import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { PASTA_CRONOGRAMAS, lerCronograma, listarCronogramas } from "./cronograma-ler.mjs"
import { AVISO_REDE } from "../server/cronogramas.mjs"
import { criarArmazem } from "../server/armazem.mjs"
import { copiarCronogramas } from "../server/cronograma-copiar.mjs"

const DADOS = process.env.CENTRAL_DADOS ?? path.resolve(import.meta.dirname, "..", "dados")

export async function coletar({ projetos, pasta = PASTA_CRONOGRAMAS, listar = () => listarCronogramas(pasta), ler = arq => lerCronograma(arq, { pasta }) }) {
  let arquivos
  try { arquivos = listar() } catch { throw new Error(AVISO_REDE) }
  const ligados = [...new Set(projetos.filter(p => p.cronograma && !p.arquivado).map(p => p.cronograma))]
  const resumos = {}, erros = {}
  for (const arq of ligados) {
    try { resumos[arq] = await ler(arq) } catch (e) { erros[arq] = e.message }
  }
  return { pasta, arquivos, resumos, erros, alertas: Object.entries(erros).map(([a, m]) => `Cronograma ${a}: ${m}`) }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const saida = process.argv[2]
  if (!saida) { console.error("Uso: node scripts/cronogramas-coletar.mjs <saida.json>"); process.exit(1) }
  try {
    const { registros } = await criarArmazem(DADOS).listar("projetos")
    const r = await coletar({ projetos: registros })
    for (const a of r.alertas) console.log(`ALERTA: ${a}`)
    // o cronograma ligado vai também para a pasta "03 – Cronogramas" de cada projeto (04/12/2026)
    const copia = await copiarCronogramas(registros)
    for (const e of copia.erros) console.log(`ALERTA: cópia do cronograma, ${e}`)
    if (copia.copiados) console.log(`${copia.copiados} cronograma(s) copiado(s) para a pasta do projeto`)
    await fs.writeFile(saida, JSON.stringify({ ...r, pc: os.hostname() }))
    console.log(`${r.arquivos.length} cronogramas na pasta, ${Object.keys(r.resumos).length} lidos`)
  } catch (e) {
    console.error(e.message)
    process.exit(1)
  }
}
