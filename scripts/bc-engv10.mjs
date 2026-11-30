// Extrai o business case completo de respostas brutas do eng_obter_fast
// (MCP do EngV10): campos bc<N><Nome> e bcResumo<Nome>, em HTML, viram
// seções de texto na ordem do formulário do site.
//
// Uso: node scripts/bc-engv10.mjs <arquivo> [<arquivo> ...]   (imprime JSON por id do FAST)

import fs from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"

const NOMES = {
  Objetivo: "Objetivo", Contextualizacao: "Contextualização", Beneficios: "Benefícios",
  AvaliacaoAlinhamento: "Avaliação de alinhamento", Capex: "CAPEX", Opex: "OPEX",
  Cronograma: "Cronograma preliminar", EstrategiaImplantacao: "Estratégia de implantação",
  Requisitos: "Requisitos", PremissasRestricoes: "Premissas e restrições", Exclusoes: "Exclusões",
  FatoresCriticos: "Fatores críticos de sucesso", RiscosIncertezas: "Riscos e incertezas", Riscos: "Riscos e incertezas",
  AvaliacaoEconomica: "Avaliação econômica", Conclusao: "Conclusão", CustoInacao: "Custo da inação",
}

function humanizar(nome) {
  if (NOMES[nome]) return NOMES[nome]
  return nome.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, c => c.toUpperCase())
}

// entidades com nome que o editor do site usa (acentos do português, pontuação e símbolos)
const ENT = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
  aacute: "á", agrave: "à", acirc: "â", atilde: "ã", auml: "ä", eacute: "é", egrave: "è", ecirc: "ê", euml: "ë",
  iacute: "í", igrave: "ì", icirc: "î", iuml: "ï", oacute: "ó", ograve: "ò", ocirc: "ô", otilde: "õ", ouml: "ö",
  uacute: "ú", ugrave: "ù", ucirc: "û", uuml: "ü", ccedil: "ç", ntilde: "ñ", yacute: "ý",
  ordm: "º", ordf: "ª", deg: "°", sup2: "²", sup3: "³", frac12: "½", frac14: "¼", frac34: "¾", micro: "µ", plusmn: "±", times: "×", divide: "÷",
  ndash: "–", mdash: "—", hellip: "…", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", laquo: "«", raquo: "»", bull: "•", middot: "·",
  euro: "€", pound: "£", cent: "¢", copy: "©", reg: "®", trade: "™", sect: "§", para: "¶", rarr: "→", larr: "←", le: "≤", ge: "≥", ne: "≠", asymp: "≈",
}
// maiúsculas: &Ccedil; &Atilde; ...
for (const [k, v] of Object.entries(ENT)) if (/^[a-z]+$/.test(k) && /^[a-zà-ÿ]$/.test(v)) ENT[k[0].toUpperCase() + k.slice(1)] = v.toUpperCase()

/** &ccedil; &#231; &#xE7; -> ç; também o que veio escapado duas vezes (&amp;ccedil;). */
export function decodificarEntidades(s) {
  let t = String(s ?? "")
  for (let i = 0; i < 3; i++) {
    const antes = t
    t = t.replace(/&(#\d+|#x[0-9a-f]+|[a-z]+\d?);/gi, (m, e) =>
      e[0] === "#" ? String.fromCodePoint(/^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : (ENT[e] ?? ENT[e.toLowerCase()] ?? m))
    if (t === antes) break
  }
  return t
}

/** HTML do editor do site -> texto com quebras de linha e itens de lista. */
export function htmlParaTexto(html) {
  if (typeof html !== "string") return ""
  const semTags = s => s.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()
  let t = html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, "")
    .replace(/<img[^>]*>/gi, "")
    // espaço em branco do HTML não vale nada (texto colado do Word quebra linha no meio da frase)
    .replace(/\s+/g, " ")
    // tabela: uma linha por registro, colunas separadas por " | "
    .replace(/<tr[^>]*>([\s\S]*?)<\/tr>/gi, (_, linha) =>
      "\n" + [...linha.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(m => semTags(m[1])).join(" | ") + "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<li[^>]*>/gi, "\n- ")
    .replace(/<\/(p|div|li|h[1-6]|tr|ul|ol)>/gi, "\n")
    .replace(/<\/t[dh]>/gi, "; ")
    .replace(/<[^>]+>/g, "")
  t = decodificarEntidades(t)
  t = t.replace(/[ \t ]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").replace(/;\s*\n/g, "\n")
  return t.trim()
}

function valorTexto(v) {
  if (v === null || v === undefined) return ""
  if (typeof v === "string") return v.startsWith("data:") || v.startsWith("http") ? "" : htmlParaTexto(v)
  if (typeof v === "number" || typeof v === "boolean") return String(v)
  if (Array.isArray(v)) return v.map(valorTexto).filter(Boolean).join("\n")
  if (typeof v === "object") {
    return Object.entries(v)
      .map(([k, x]) => { const s = valorTexto(x); return s ? `${humanizar(k)}: ${s}` : "" })
      .filter(Boolean).join("\n")
  }
  return ""
}

export function extrair(doc) {
  const numeradas = []
  const resumos = []
  for (const [k, v] of Object.entries(doc)) {
    const m = k.match(/^bc(\d+)([A-Za-z].*)$/)
    if (m) { numeradas.push({ ordem: Number(m[1]), titulo: humanizar(m[2]), texto: valorTexto(v) }); continue }
    const r = k.match(/^bcResumo([A-Z].*)$/)
    if (r) resumos.push({ titulo: `Resumo: ${humanizar(r[1]).toLowerCase()}`, texto: valorTexto(v) })
  }
  numeradas.sort((a, b) => a.ordem - b.ordem)
  const extras = [
    ["problemDescription", "Descrição do problema"], ["synthesis", "Síntese"],
    ["priorityConsiderations", "Considerações de priorização"], ["benefits", "Benefícios (cadastro do FAST)"],
  ].map(([k, titulo]) => ({ titulo, texto: valorTexto(doc[k]) }))
  const secoes = [...numeradas, ...resumos, ...extras].filter(s => s.texto).map(({ titulo, texto }) => ({ titulo, texto }))
  return { status: doc.status, secoes }
}

function lerDoc(texto) {
  const i = texto.indexOf("{")
  if (i < 0) throw new Error("sem JSON")
  // o arquivo pode ter mais blocos depois do FAST (orçamento, priorização): pega o primeiro objeto
  let prof = 0, dentro = false, esc = false
  for (let j = i; j < texto.length; j++) {
    const c = texto[j]
    if (dentro) { if (esc) esc = false; else if (c === "\\") esc = true; else if (c === '"') dentro = false; continue }
    if (c === '"') dentro = true
    else if (c === "{") prof++
    else if (c === "}" && --prof === 0) return JSON.parse(texto.slice(i, j + 1))
  }
  throw new Error("JSON incompleto")
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const saida = {}
  for (const arq of process.argv.slice(2)) {
    try {
      const doc = lerDoc(await fs.readFile(arq, "utf8"))
      saida[doc.__id] = extrair(doc)
    } catch (e) {
      console.error(`${arq}: ${e.message}`)
    }
  }
  console.log(JSON.stringify(saida, null, 1))
}
