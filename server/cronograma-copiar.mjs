// Cópia do cronograma para a pasta do projeto (04/12/2026): o .mpp de que sai a curva S fica na pasta da carteira
// (rede da empresa) e a pasta "03 – Cronogramas" do projeto ficava vazia. A coleta dos cronogramas copia o arquivo
// ligado ao projeto para lá e atualiza a cópia quando o da carteira fica mais novo. Se alguém mexeu na cópia do
// projeto depois (ela é a mais nova), a Central não toca nela. A pasta da carteira nunca é alterada.

import fs from "node:fs/promises"
import path from "node:path"
import { caminhoCronograma, PASTA_CRONOGRAMAS } from "../scripts/cronograma-ler.mjs"
import { PASTA_PROJETOS, caminhoPasta } from "./ata-implantacao.mjs"
import { caminhoNoProjeto, subpastaPadrao } from "./arquivos-projeto.mjs"

const NOME_PADRAO = "03 – Cronogramas"

/** Copia o cronograma ligado ao projeto para a pasta 03 dele. Devolve "copiado", "atualizado", "igual" ou "nada". */
export async function copiarCronograma(p, { pastaCronogramas = PASTA_CRONOGRAMAS, raiz = PASTA_PROJETOS } = {}) {
  if (!p?.cronograma || !p.pasta || !pastaCronogramas) return "nada"
  const origem = caminhoCronograma(p.cronograma, pastaCronogramas)
  const so = await fs.stat(origem).catch(() => null)
  if (!so?.isFile()) return "nada"
  // só em pasta de projeto que já existe: ligar um nome errado não cria pasta nova
  try { caminhoPasta(p.pasta, raiz) } catch { return "nada" }
  const sub = await subpastaPadrao(p.pasta, "03", NOME_PADRAO, { raiz })
  const destino = path.join(caminhoNoProjeto(p.pasta, sub, { raiz }), path.basename(origem))
  const sd = await fs.stat(destino).catch(() => null)
  // folga de 2 s: a data gravada na cópia perde as frações de segundo
  if (sd && sd.mtimeMs >= so.mtimeMs - 2000) return "igual"
  await fs.copyFile(origem, destino)
  await fs.utimes(destino, so.atime, so.mtime)
  return sd ? "atualizado" : "copiado"
}

/** Todos os projetos não arquivados; um erro não para os outros. */
export async function copiarCronogramas(projetos, opcoes = {}) {
  let copiados = 0
  const erros = []
  for (const p of projetos.filter(x => x.cronograma && x.pasta && !x.arquivado)) {
    try { const r = await copiarCronograma(p, opcoes); if (r === "copiado" || r === "atualizado") copiados++ }
    catch (e) { erros.push(`${p.nome}: ${e.message}`) }
  }
  return { copiados, erros }
}
