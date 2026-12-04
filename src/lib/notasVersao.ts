// Notas de versão (04/12/2026): as regras de versoes.json, usadas pela tela "O que mudou", pelo teste e
// pela trava do build e do commit (scripts/conferir-versao.mjs). Sem React e sem Node: o script importa este arquivo.

export interface NotaVersao { versao: string; data: string; titulo: string; itens: string[] }

const partes = (v: string): number[] => String(v).split(".").map(p => Number(p) || 0)

/** Positivo quando a é mais nova que b; "1.10.0" fica acima de "1.9.0". */
export function compararVersao(a: string, b: string): number {
  const x = partes(a), y = partes(b)
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0)
    if (d) return d
  }
  return 0
}

const TRAVESSAO = /[—–]/
const DATA = /^\d{4}-\d{2}-\d{2}$/
const texto = (v: unknown): v is string => typeof v === "string" && v.trim() !== ""

/** Erros de versoes.json em português; lista vazia quer dizer que está certo. A lista vai da mais nova para a mais antiga. */
export function validarNotas(lista: unknown, versaoPacote: string): string[] {
  if (!Array.isArray(lista)) return ["versoes.json precisa ser uma lista de notas."]
  if (!lista.length) return [`A versão ${versaoPacote} do package.json não tem nota em versoes.json (o arquivo está vazio).`]
  const erros: string[] = []
  const vistas = new Set<string>()
  lista.forEach((bruta, i) => {
    const nota = (bruta ?? {}) as Partial<NotaVersao>
    const nome = texto(nota.versao) ? nota.versao : `nota ${i + 1}`
    if (!texto(nota.versao)) erros.push(`${nome}: falta a versão.`)
    else {
      if (vistas.has(nota.versao)) erros.push(`${nome}: versão repetida.`)
      vistas.add(nota.versao)
      const anterior = (lista[i - 1] as Partial<NotaVersao> | undefined)?.versao
      if (texto(anterior) && compararVersao(anterior, nota.versao) < 0) erros.push(`${nome}: fora de ordem (a mais nova vem primeiro).`)
    }
    if (!texto(nota.data) || !DATA.test(nota.data) || Number.isNaN(Date.parse(nota.data))) erros.push(`${nome}: a data precisa ser AAAA-MM-DD.`)
    if (!texto(nota.titulo)) erros.push(`${nome}: falta o título.`)
    const itens = Array.isArray(nota.itens) ? nota.itens : []
    if (itens.length < 1 || itens.length > 6) erros.push(`${nome}: precisa de 1 a 6 itens (tem ${itens.length}).`)
    if (itens.some(t => !texto(t))) erros.push(`${nome}: todo item precisa ser um texto.`)
    if ([nota.titulo, ...itens].some(t => typeof t === "string" && TRAVESSAO.test(t))) erros.push(`${nome}: tem travessão no texto.`)
  })
  const maisNova = (lista[0] as Partial<NotaVersao> | undefined)?.versao
  if (texto(maisNova) && compararVersao(maisNova, versaoPacote) !== 0)
    erros.unshift(`A versão ${versaoPacote} do package.json não tem nota em versoes.json (a mais nova é ${maisNova}).`)
  return erros
}

/**
 * Notas que a pessoa ainda não viu. Sem versão vista gravada (navegador novo), só a mais nova, para não despejar
 * o histórico inteiro; o mesmo quando a vista é maior que todas (a numeração recomeçou).
 */
export function notasNaoVistas(lista: NotaVersao[], vista: string | undefined): NotaVersao[] {
  if (!lista.length) return []
  if (!vista || compararVersao(vista, lista[0].versao) > 0) return [lista[0]]
  return lista.filter(n => compararVersao(n.versao, vista) > 0)
}

const PASTAS_DE_CODIGO = ["src/", "server/", "scripts/", "status-app/"]
const ARQUIVOS_DE_CODIGO = ["package.json", "index.html", "vite.config.ts"]
const E_TESTE = /\.test\.(ts|tsx|mjs)$/

/** Verdadeiro quando a lista de arquivos alterados tem código e não tem versoes.json (falta a nota). */
export function exigeNota(arquivosMudados: string[]): boolean {
  const caminhos = arquivosMudados.map(a => a.replace(/\\/g, "/"))
  if (caminhos.includes("versoes.json")) return false
  return caminhos.some(a => !E_TESTE.test(a) && (ARQUIVOS_DE_CODIGO.includes(a) || PASTAS_DE_CODIGO.some(p => a.startsWith(p))))
}
