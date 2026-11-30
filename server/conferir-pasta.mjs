// Conferência GreenDocs x pasta do projeto: um item (desenho ou documento na versão final) "está na pasta"
// quando algum arquivo da pasta (em qualquer subpasta) tem o código do item no nome, sem diferenciar
// pontuação, espaço e maiúscula. Não confere a revisão (o nome salvo à mão quase nunca traz a revisão).

import fs from "node:fs/promises"
import path from "node:path"

/** Só letras e números, minúsculas: "382-003-10007 Rev2.pdf" vira "38200310007rev2pdf". */
export const normalizarNome = s => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "")

/** Nomes (normalizados) de todos os arquivos da pasta e subpastas. */
export async function nomesNaPasta(dir) {
  const out = []
  async function varrer(d) {
    let itens = []
    try { itens = await fs.readdir(d, { withFileTypes: true }) } catch { return }
    for (const e of itens) {
      if (e.isDirectory()) await varrer(path.join(d, e.name))
      else out.push(normalizarNome(e.name))
    }
  }
  await varrer(dir)
  return out
}

/** Marca cada item com naPasta (código curto demais, menos de 6 caracteres, nunca casa para não dar falso positivo). */
export function marcarNaPasta(itens, nomes) {
  return itens.map(i => {
    const k = normalizarNome(i.item)
    return { ...i, naPasta: k.length >= 6 && nomes.some(n => n.includes(k)) }
  })
}
