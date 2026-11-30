// Texto corrido do EngV10 (business case) -> blocos para ler: parágrafo, lista,
// "Rótulo: texto" e tabela. Também desfaz as entidades HTML que coletas antigas
// gravaram sem decodificar (opera&ccedil;&atilde;o).

// mesma tabela de scripts/bc-engv10.mjs (lá vale para a coleta; aqui, para o que já foi gravado)
const ENT: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
  aacute: "á", agrave: "à", acirc: "â", atilde: "ã", auml: "ä", eacute: "é", egrave: "è", ecirc: "ê", euml: "ë",
  iacute: "í", igrave: "ì", icirc: "î", iuml: "ï", oacute: "ó", ograve: "ò", ocirc: "ô", otilde: "õ", ouml: "ö",
  uacute: "ú", ugrave: "ù", ucirc: "û", uuml: "ü", ccedil: "ç", ntilde: "ñ", yacute: "ý",
  ordm: "º", ordf: "ª", deg: "°", sup2: "²", sup3: "³", frac12: "½", frac14: "¼", frac34: "¾", micro: "µ", plusmn: "±", times: "×", divide: "÷",
  ndash: "–", mdash: "—", hellip: "…", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", laquo: "«", raquo: "»", bull: "•", middot: "·",
  euro: "€", pound: "£", cent: "¢", copy: "©", reg: "®", trade: "™", sect: "§", para: "¶", rarr: "→", larr: "←", le: "≤", ge: "≥", ne: "≠", asymp: "≈",
}
for (const [k, v] of Object.entries(ENT)) if (/^[a-z]+$/.test(k) && /^[a-zà-ÿ]$/.test(v)) ENT[k[0].toUpperCase() + k.slice(1)] = v.toUpperCase()

/** &ccedil; &#231; &#xE7; -> ç; também o escapado duas vezes (&amp;ccedil;). */
export function semEntidades(s?: string): string {
  let t = String(s ?? "")
  for (let i = 0; i < 3; i++) {
    const antes = t
    t = t.replace(/&(#\d+|#x[0-9a-f]+|[a-z]+\d?);/gi, (m, e: string) =>
      e[0] === "#" ? String.fromCodePoint(/^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : (ENT[e] ?? ENT[e.toLowerCase()] ?? m))
    if (t === antes) break
  }
  return t
}

export type Bloco =
  | { tipo: "p"; texto: string }
  | { tipo: "lista"; itens: string[] }
  | { tipo: "campos"; itens: { rotulo: string; texto: string }[] }
  | { tipo: "tabela"; cabecalho?: string[]; linhas: string[][] }

const MES = /^(jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)\/\d{2}$/i
const ITEM = /^\s*(?:[-•*]|\d{1,2}[.)])\s+/
// "Rótulo: texto": rótulo curto, sem ponto final dentro, começando com maiúscula ou número
const CAMPO = /^([A-ZÀ-Ú0-9][^:.!?]{1,58}?)\s*:\s+(\S.*)$/

/** Texto em blocos. Linha em branco não quebra tabela, lista nem quadro de rótulos (o editor do site põe uma entre cada linha). */
export function blocosDeTexto(texto?: string): Bloco[] {
  let ls = semEntidades(texto).split("\n").map(l => l.trim())
  // Gantt do cronograma: dezenas de linhas só com o mês viram uma linha com o período
  const saida: string[] = []
  for (let i = 0; i < ls.length; i++) {
    if (/^gantt$/i.test(ls[i])) continue
    if (MES.test(ls[i])) {
      let j = i
      while (j + 1 < ls.length && MES.test(ls[j + 1])) j++
      // "Item" logo antes é o cabeçalho da coluna do Gantt
      if (j - i >= 2 && /^item$/i.test(saida.at(-1) ?? "")) saida.pop()
      saida.push(j - i >= 2 ? `Período: ${ls[i]} a ${ls[j]}` : ls[i])
      i = j
      continue
    }
    saida.push(ls[i])
  }
  ls = saida

  const tipo = (l: string) => (!l ? "vazio" : l.includes(" | ") ? "tabela" : ITEM.test(l) ? "lista" : CAMPO.test(l) ? "campos" : "p")
  const blocos: Bloco[] = []
  let atual: Bloco | null = null
  for (const l of ls) {
    const t = tipo(l)
    if (t === "vazio") continue
    if (t === "tabela") {
      const cel = l.split(" | ").map(c => c.trim())
      if (atual?.tipo !== "tabela") blocos.push(atual = { tipo: "tabela", linhas: [] })
      atual.linhas.push(cel)
    } else if (t === "lista") {
      const item = l.replace(ITEM, "")
      if (atual?.tipo !== "lista") blocos.push(atual = { tipo: "lista", itens: [] })
      atual.itens.push(item)
    } else if (t === "campos") {
      const [, rotulo, resto] = CAMPO.exec(l)!
      if (atual?.tipo !== "campos") blocos.push(atual = { tipo: "campos", itens: [] })
      atual.itens.push({ rotulo, texto: resto })
    } else {
      blocos.push({ tipo: "p", texto: l })
      atual = null
    }
  }
  // tabela: 1ª linha é cabeçalho quando não tem número, tem células curtas e há linhas abaixo
  for (const b of blocos) {
    if (b.tipo !== "tabela" || b.linhas.length < 3) continue
    const [primeira] = b.linhas
    if (!primeira.some(c => /\d/.test(c)) && primeira.every(c => c.length <= 40)) b.cabecalho = b.linhas.shift()
  }
  return blocos
}
