// Lista de nomes do Status Engenharia (quem entra no slide), editável na tela.
// Usada pela Central (dados/equipe-status.json) e pelo app Status Engenharia (%APPDATA%).
// Formato: [{ nome, cargo, nomesGreenDocs: [] }]; nomesGreenDocs é opcional (quando o nome
// no GreenDocs é diferente, ou para nome de uma palavra só, que sozinho é ambíguo).

import fs from "node:fs/promises"

/** Sem repetidos (pelo nome) e sem linhas vazias; aceita os nomes do GreenDocs em texto separado por ; */
export function normalizarEquipe(lista) {
  if (!Array.isArray(lista)) throw new Error("A lista de nomes precisa ser uma lista")
  const vistos = new Set()
  return lista
    .map(p => ({
      nome: String(p?.nome ?? "").trim(),
      cargo: String(p?.cargo ?? "").trim(),
      nomesGreenDocs: (Array.isArray(p?.nomesGreenDocs) ? p.nomesGreenDocs : String(p?.nomesGreenDocs ?? "").split(/[;\n]/))
        .map(s => String(s).trim()).filter(Boolean),
    }))
    .filter(p => p.nome && !vistos.has(p.nome.toLowerCase()) && vistos.add(p.nome.toLowerCase()))
}

export async function lerEquipeArquivo(arq) {
  try { const l = JSON.parse(await fs.readFile(arq, "utf8")); return Array.isArray(l) ? l : [] } catch { return [] }
}

/** Grava atômico (escreve .tmp e renomeia). */
export async function gravarEquipeArquivo(arq, lista) {
  const limpa = normalizarEquipe(lista)
  await fs.writeFile(`${arq}.tmp`, JSON.stringify(limpa, null, 1), "utf8")
  await fs.rename(`${arq}.tmp`, arq)
  return limpa
}
