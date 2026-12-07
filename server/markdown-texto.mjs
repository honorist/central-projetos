// Markdown simples nos Textos do mês do report (pedido de 07/12/2026): **negrito**, *itálico*,
// "# título" e "- item" no começo da linha. O texto fica salvo como foi escrito; a conversão é só na saída:
// trechos do pptxgenjs no slide, HTML no e-mail e texto limpo para medir.
// Espelhos: src/lib/markdownTexto.ts (daqui) e [Gestão FEL]/src/lib/markdownTexto.ts; o teste
// src/lib/markdownTexto.test.ts compara a cópia da tela com esta.

const TITULO = /^\s*#{1,3}\s+(.*)$/
const MARCADOR = /^(\s*)[-*]\s+(.*)$/
const NEGRITO = /\*\*(?=\S)(.+?)(?<=\S)\*\*/g
const ITALICO = /\*(?=\S)(.+?)(?<=\S)\*/g
// negrito ou itálico, o que vier primeiro na linha (negrito tem prioridade na mesma posição)
const INLINE = /\*\*(?=\S)(.+?)(?<=\S)\*\*|\*(?=\S)(.+?)(?<=\S)\*/g
const VERDE_ESC = "2E7D32"

const escapar = t => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
const tirarInline = t => t.replace(NEGRITO, "$1").replace(ITALICO, "$1")

/** Texto sem as marcações: título sem "#", marcador vira "• ", negrito e itálico sem asteriscos. */
export function limparMd(t) {
  return String(t ?? "").split("\n").map(l => {
    const tit = TITULO.exec(l)
    if (tit) return tirarInline(tit[1])
    const m = MARCADOR.exec(l)
    return tirarInline(m ? `${m[1]}• ${m[2]}` : l)
  }).join("\n")
}

/** HTML para o e-mail: escapa o que foi digitado e converte as marcações; linhas unidas com <br>. */
export function htmlMd(t) {
  const inline = s => escapar(s).replace(NEGRITO, "<b>$1</b>").replace(ITALICO, "<i>$1</i>")
  return String(t ?? "").split("\n").map(l => {
    const tit = TITULO.exec(l)
    if (tit) return `<b style="color:#${VERDE_ESC}">${inline(tit[1])}</b>`
    const m = MARCADOR.exec(l)
    return m ? `${m[1]}• ${inline(m[2])}` : inline(l)
  }).join("<br>")
}

/** Trechos de uma linha: texto normal, negrito ({ bold }) e itálico ({ italic }). */
function trechos(l) {
  const out = []
  let i = 0
  for (const m of l.matchAll(INLINE)) {
    if (m.index > i) out.push({ text: l.slice(i, m.index), options: {} })
    out.push(m[1] !== undefined ? { text: m[1], options: { bold: true } } : { text: m[2], options: { italic: true } })
    i = m.index + m[0].length
  }
  if (i < l.length || !out.length) out.push({ text: l.slice(i), options: {} })
  return out
}

/**
 * Trechos para o addText do pptxgenjs. Título: negrito, verde-escuro e 2 pt acima de `fontSize`;
 * marcador: "• " depois do recuo digitado. O último trecho de cada linha (menos a última) leva breakLine.
 */
export function runsMd(t, { corTitulo = VERDE_ESC, fontSize = 14 } = {}) {
  const linhas = String(t ?? "").replace(/\r/g, "").split("\n")
  return linhas.flatMap((l, n) => {
    const tit = TITULO.exec(l), m = tit ? null : MARCADOR.exec(l)
    const runs = tit ? [{ text: tirarInline(tit[1]), options: { bold: true, color: corTitulo, fontSize: fontSize + 2 } }]
      : m ? [{ text: `${m[1]}• `, options: {} }, ...trechos(m[2])]
      : trechos(l)
    if (n < linhas.length - 1) runs[runs.length - 1] = { ...runs[runs.length - 1], options: { ...runs[runs.length - 1].options, breakLine: true } }
    return runs
  })
}
