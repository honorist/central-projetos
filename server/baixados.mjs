// O que as integrações já baixaram para as pastas dos projetos (termos e desenhos do GreenDocs,
// medições do Zeev): por projeto, a chave do documento ("gd:<docId>", "zeev:<os>:<anexo>") com a
// revisão e onde o arquivo foi gravado. Serve para não baixar de novo e para saber qual arquivo vai
// para "Superados" quando sai revisão nova. Um JSON só em dados/ (pequeno).

import fs from "node:fs/promises"
import path from "node:path"
import { projetoAtivo } from "./projetos-ativos.mjs"

export const ARQ_BAIXADOS = name => path.join(name, "arquivos-baixados.json")

export async function lerBaixados(dados) {
  try { return JSON.parse(await fs.readFile(ARQ_BAIXADOS(dados), "utf8")) } catch { return {} }
}

export async function gravarBaixados(dados, reg) {
  const arq = ARQ_BAIXADOS(dados)
  await fs.writeFile(`${arq}.tmp`, JSON.stringify(reg, null, 1))
  await fs.rename(`${arq}.tmp`, arq)
}

/** Projetos da Central (um JSON por projeto em dados/projetos), sem os arquivados e sem pasta. */
export async function projetosComPasta(dados) {
  const dir = path.join(dados, "projetos")
  const out = []
  for (const f of await fs.readdir(dir).catch(() => [])) {
    if (!f.endsWith(".json")) continue
    try {
      const p = JSON.parse(await fs.readFile(path.join(dir, f), "utf8"))
      // só projeto ativo (29/11/2026): concluído/cancelado não roda as rotinas das pastas
      if (p?.pasta && projetoAtivo(p)) out.push(p)
    } catch { /* registro quebrado: pula */ }
  }
  return out
}

/** "504-E.99.9.00001" -> "504E99900001" (igual ao normalizarPep do front). */
export const normalizarPep = pep => String(pep ?? "").toUpperCase().replace(/[^0-9A-Z]/g, "")

/** PEP do sistema pertence ao projeto se começa pelo PEP do projeto ou de um filho cadastrado. */
export function pepPertence(pep, p) {
  const alvo = normalizarPep(pep)
  return !!alvo && [p.pep, ...(p.pepsFilhos ?? [])].map(normalizarPep).filter(Boolean).some(r => alvo.startsWith(r))
}
