// Divisões das pessoas (Engenharia, Implantação, as da empresa...), editáveis na tela Pessoas.
// Formato de dados/divisoes.json: lista de textos, na ordem em que aparecem (tabela, mercado e
// molduras do organograma). Arquivo ausente = a lista padrão (empresa.divisoes da configuração).

import fs from "node:fs"
import fsp from "node:fs/promises"
import { escaparRegex, obterConfig } from "./config.mjs"

// o traço entre a sigla e o nome da divisão, o mesmo que já está gravado nos dados
const TRACO = String.fromCharCode(0x2013)

/** A lista padrão: empresa.divisoes da configuração. */
export const divisoesPadrao = () => [...obterConfig().empresa.divisoes]

/** Sem repetidas (sem acento e caixa) e sem vazias; o hífen entre a sigla da empresa e o nome vira o traço longo. */
export function normalizarDivisoes(lista) {
  if (!Array.isArray(lista)) throw new Error("As divisões precisam ser uma lista")
  const sigla = obterConfig().empresa.sigla
  const prefixo = new RegExp(`^${escaparRegex(sigla)}\\s*[-${TRACO}]\\s*`, "i")
  const vistas = new Set()
  return lista
    .map(d => String(d ?? "").replace(/\s+/g, " ").trim().replace(prefixo, `${sigla} ${TRACO} `))
    .filter(d => {
      const k = d.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
      return d && d.length <= 60 && !vistas.has(k) && vistas.add(k)
    })
}

/** A lista gravada; sem arquivo (ou ilegível), a padrão. */
export function lerDivisoes(arq) {
  try { const l = normalizarDivisoes(JSON.parse(fs.readFileSync(arq, "utf8"))); return l.length ? l : divisoesPadrao() } catch { return divisoesPadrao() }
}

/** Grava atômico (escreve .tmp e renomeia). Lista vazia não é aceita. */
export async function gravarDivisoes(arq, lista) {
  const limpa = normalizarDivisoes(lista)
  if (!limpa.length) throw new Error("Deixe pelo menos uma divisão")
  await fsp.writeFile(`${arq}.tmp`, JSON.stringify(limpa, null, 1), "utf8")
  await fsp.rename(`${arq}.tmp`, arq)
  return limpa
}
