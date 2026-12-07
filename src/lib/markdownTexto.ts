// Markdown simples nos Textos do mês do report (pedido de 07/12/2026): **negrito**, *itálico*,
// "# título" e "- item" no começo da linha. O texto fica salvo como foi escrito; a conversão é só na saída.
// Espelho de server/markdown-texto.mjs (o e-mail e a tela usam este); o teste markdownTexto.test.ts compara os dois.

const TITULO = /^\s*#{1,3}\s+(.*)$/
const MARCADOR = /^(\s*)[-*]\s+(.*)$/
const NEGRITO = /\*\*(?=\S)(.+?)(?<=\S)\*\*/g
const ITALICO = /\*(?=\S)(.+?)(?<=\S)\*/g
const VERDE_ESC = "#2E7D32"

const escapar = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

/** Texto sem as marcações: título sem "#", marcador vira "• ", negrito e itálico sem asteriscos. */
export function limparMd(t: string): string {
  return String(t ?? "").split("\n").map(l => {
    const tit = TITULO.exec(l)
    if (tit) return tit[1].replace(NEGRITO, "$1").replace(ITALICO, "$1")
    const m = MARCADOR.exec(l)
    const linha = m ? `${m[1]}• ${m[2]}` : l
    return linha.replace(NEGRITO, "$1").replace(ITALICO, "$1")
  }).join("\n")
}

/** HTML para o e-mail: escapa o que foi digitado e converte as marcações; linhas unidas com <br>. */
export function htmlMd(t: string): string {
  const inline = (s: string) => escapar(s).replace(NEGRITO, "<b>$1</b>").replace(ITALICO, "<i>$1</i>")
  return String(t ?? "").split("\n").map(l => {
    const tit = TITULO.exec(l)
    if (tit) return `<b style="color:${VERDE_ESC}">${inline(tit[1])}</b>`
    const m = MARCADOR.exec(l)
    return m ? `${m[1]}• ${inline(m[2])}` : inline(l)
  }).join("<br>")
}

/** Ctrl+B / Ctrl+I: põe a marca em volta da seleção (sem seleção, o par vazio com o cursor no meio). */
export function envolverMarca(valor: string, ini: number, fim: number, marca: "**" | "*"): { valor: string; ini: number; fim: number } {
  const n = marca.length
  return { valor: valor.slice(0, ini) + marca + valor.slice(ini, fim) + marca + valor.slice(fim), ini: ini + n, fim: fim + n }
}
