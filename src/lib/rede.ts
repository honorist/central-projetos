// Rede de reuniões, como a do Obsidian: cada ata/nota liga nas pessoas (@Nome) e nos temas
// (#tag) que cita, e pelo tema ou pela pessoa uma reunião liga na outra. Funções puras: tirar
// #tags e @pessoas do texto, quebrar o texto em pedaços clicáveis e montar nós e ligações.

import { config, regexPrimeiroNome } from "./configPublica"
import type { Nota, Pessoa, Projeto } from "./tipos"

const chave = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim()
/**
 * quem grava (o primeiro nome de pessoas.eu): aparece em toda reunião e viraria o centro de tudo; fica fora do
 * grafo. Lido na hora (a configuração só chega depois do login), com a expressão guardada por nome.
 */
const euPorNome = new Map<string, RegExp>()
export const EU = {
  test(texto: string): boolean {
    const nome = config().pessoas.eu
    if (!euPorNome.has(nome)) euPorNome.set(nome, regexPrimeiroNome(nome))
    return euPorNome.get(nome)!.test(texto)
  },
}

const RE_TAG = /#([\p{L}][\p{L}\p{N}-]{1,39})/gu
const ANTES_OK = /[\s(,;:[]/

export function tagsDoTexto(texto?: string): string[] {
  const t = String(texto ?? "")
  const out = new Set<string>()
  for (const m of t.matchAll(RE_TAG)) if (ANTES_OK.test(m.index ? t[m.index - 1] : " ")) out.add(m[1].toLowerCase())
  return [...out]
}

/** Nomes que o @ pode citar: participantes das notas e pessoas cadastradas, do mais longo ao mais curto. */
export function nomesConhecidos(notas: Nota[], pessoas: Pick<Pessoa, "nome">[] = []): string[] {
  const vistos = new Map<string, string>()
  for (const n of [...notas.flatMap(x => x.participantes ?? []), ...pessoas.map(p => p.nome)]) {
    const limpo = String(n ?? "").replace(/^@/, "").trim()
    if (limpo.length >= 3 && !/^Pessoa \d+$/.test(limpo) && !vistos.has(chave(limpo))) vistos.set(chave(limpo), limpo)
  }
  return [...vistos.values()].sort((a, b) => b.length - a.length)
}

export type Segmento = { tipo: "texto"; texto: string } | { tipo: "tag"; texto: string; valor: string } | { tipo: "pessoa"; texto: string; valor: string }

/** Texto em pedaços: texto comum, #tag e @Pessoa (nome conhecido, ou uma palavra com maiúscula). */
export function segmentar(texto: string, conhecidos: string[]): Segmento[] {
  const out: Segmento[] = []
  let buf = ""
  const t = String(texto ?? "")
  const fechar = () => { if (buf) out.push({ tipo: "texto", texto: buf }); buf = "" }
  for (let i = 0; i < t.length; i++) {
    const c = t[i]
    if ((c === "#" || c === "@") && ANTES_OK.test(i ? t[i - 1] : " ")) {
      const resto = t.slice(i + 1)
      if (c === "#") {
        const m = /^([\p{L}][\p{L}\p{N}-]{1,39})/u.exec(resto)
        if (m) { fechar(); out.push({ tipo: "tag", texto: `#${m[1]}`, valor: m[1].toLowerCase() }); i += m[1].length; continue }
      } else {
        const nome = conhecidos.find(n => chave(resto.slice(0, n.length)) === chave(n) && !/\p{L}/u.test(resto[n.length] ?? " "))
        const achado = nome ? resto.slice(0, nome.length) : /^\p{Lu}[\p{L}'-]+/u.exec(resto)?.[0]
        if (achado) { fechar(); out.push({ tipo: "pessoa", texto: `@${achado}`, valor: nome ?? achado }); i += achado.length; continue }
      }
    }
    buf += c
  }
  fechar()
  return out
}

/** Tags e pessoas de uma nota: campos gravados + o que estiver escrito com # e @ no texto. */
export function etiquetas(n: Nota, conhecidos: string[]) {
  const tags = new Set([...(n.tags ?? []).map(t => t.toLowerCase()), ...tagsDoTexto(n.texto)])
  const pessoas = new Map<string, string>()
  for (const p of n.participantes ?? []) if (p && !/^Pessoa \d+$/.test(p)) pessoas.set(chave(p), p.replace(/^@/, ""))
  for (const s of segmentar(n.texto ?? "", conhecidos)) if (s.tipo === "pessoa") pessoas.set(chave(s.valor), s.valor)
  return { tags: [...tags], pessoas: [...pessoas.values()] }
}

export interface NoRede { id: string; tipo: "reuniao" | "pessoa" | "tag" | "projeto"; rotulo: string; grau: number; notaId?: string; data?: string }
export interface LigacaoRede { source: string; target: string }

/** Nós e ligações da rede. Com "soLigados", pessoa e tag que aparecem numa reunião só ficam de fora. */
export function montarRede(notas: Nota[], projetos: Projeto[], conhecidos: string[], { soLigados = false, comProjetos = true } = {}) {
  const nos = new Map<string, NoRede>()
  const ligacoes: LigacaoRede[] = []
  const pôr = (no: Omit<NoRede, "grau">) => { if (!nos.has(no.id)) nos.set(no.id, { ...no, grau: 0 }); return no.id }
  const ligar = (a: string, b: string) => { ligacoes.push({ source: a, target: b }); nos.get(a)!.grau++; nos.get(b)!.grau++ }
  for (const n of notas) {
    const r = pôr({ id: `r:${n.id}`, tipo: "reuniao", rotulo: n.titulo, notaId: n.id, data: n.data })
    const { tags, pessoas } = etiquetas(n, conhecidos)
    for (const t of tags) ligar(r, pôr({ id: `t:${t}`, tipo: "tag", rotulo: `#${t}` }))
    for (const p of pessoas) if (!EU.test(p)) ligar(r, pôr({ id: `p:${chave(p)}`, tipo: "pessoa", rotulo: `@${p}` }))
    const proj = comProjetos && n.projetoId ? projetos.find(p => p.id === n.projetoId) : undefined
    if (proj) ligar(r, pôr({ id: `j:${proj.id}`, tipo: "projeto", rotulo: proj.nome }))
  }
  if (soLigados) {
    for (const [id, no] of nos) if (no.tipo !== "reuniao" && no.grau < 2) nos.delete(id)
    return { nos: [...nos.values()], ligacoes: ligacoes.filter(l => nos.has(l.source) && nos.has(l.target)) }
  }
  return { nos: [...nos.values()], ligacoes }
}

/** Reuniões ligadas a esta pelo mesmo tema ou pessoa (as que mais têm em comum primeiro). */
export function relacionadas(n: Nota, notas: Nota[], conhecidos: string[]) {
  const minhas = etiquetas(n, conhecidos)
  const tags = new Set(minhas.tags)
  const pessoas = new Set(minhas.pessoas.filter(p => !EU.test(p)).map(chave))
  return notas.filter(x => x.id !== n.id).map(x => {
    const e = etiquetas(x, conhecidos)
    const comuns = [...e.tags.filter(t => tags.has(t)).map(t => `#${t}`), ...e.pessoas.filter(p => pessoas.has(chave(p))).map(p => `@${p}`)]
    return { nota: x, comuns }
  }).filter(r => r.comuns.length).sort((a, b) => b.comuns.length - a.comuns.length || b.nota.data.localeCompare(a.nota.data))
}

/** Linha da transcrição (ou do texto) onde os termos aparecem, para a busca mostrar o trecho. */
export function trechoDaBusca(n: Nota, termos: string[]): string | undefined {
  const linhas = [...String(n.transcricao ?? "").split("\n"), ...String(n.texto ?? "").split("\n")]
  return linhas.find(x => { const c = chave(x); return termos.every(t => c.includes(t)) })?.trim().slice(0, 160)
}

export const chaveNome = chave
