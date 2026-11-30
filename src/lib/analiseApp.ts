// APP (Análise de Problemas Potenciais, P-PC-0291): contas e arrumação das linhas, sem tela.
// O Excel sai do servidor (server/app-xlsx.mjs), que repete o PxG daqui.

import type { AnaliseApp, LinhaApp } from "./tipos"

/** O formulário diz "Itens a serem tratados >40" e a faixa média começa em 40: a tela destaca de 40 para cima. */
export const LIMITE_TRATAR = 40

/** Formatos do Imprimir (os mesmos nomes do servidor). */
export const FORMATOS_APP = [
  { id: "oficial", rotulo: "FR-PC-0309 (oficial)" },
  { id: "pasta", rotulo: "Modelo da pasta App" },
] as const
export type FormatoApp = (typeof FORMATOS_APP)[number]["id"]

const nota = (v?: number) => (typeof v === "number" && v >= 1 && v <= 10 ? v : undefined)

/** P x G da linha; sem as duas notas é 0. */
export const pxg = (l: LinhaApp) => (nota(l.p) ?? 0) * (nota(l.g) ?? 0)

/** B (10 a 30), M (40 a 60), A (70 a 100), como na legenda do formulário; fora das faixas não tem letra. */
export function faixa(valor: number): "B" | "M" | "A" | null {
  if (valor >= 70) return "A"
  if (valor >= 40) return "M"
  if (valor >= 1) return "B"
  return null
}

export const totalRisco = (a: AnaliseApp) => (a.linhas ?? []).reduce((n, l) => n + pxg(l), 0)
/** Problemas com PxG de 40 para cima. */
export const itensATratar = (a: AnaliseApp) => (a.linhas ?? []).filter(l => pxg(l) >= LIMITE_TRATAR)
/** Dos itens a tratar, os que ainda não foram levados para a Prevenção. */
export const semPrevencao = (a: AnaliseApp) => itensATratar(a).filter(l => !l.prevencao)
export const naPrevencao = (a: AnaliseApp) => (a.linhas ?? []).filter(l => l.prevencao)

export const novaLinha = (): LinhaApp => ({ uid: `l${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}` })

/** Até onde o ID desce: 1, 1.1 e 1.1.1. */
export const NIVEL_MAX = 3
const nivelDe = (l: LinhaApp) => Math.min(NIVEL_MAX, Math.max(1, l.nivel ?? 1))

/**
 * ID automático (pedido do usuário, 27/11/2026): o ID sai da posição e do nível da linha, nunca é digitado.
 * Nível 1 conta 1, 2, 3; subnível conta dentro do de cima (1.1, 1.2, 2.1; 1.1.1). Uma linha não pode
 * pular nível (não existe 1.1.1 logo depois de 1): ela sobe para o nível mais fundo que cabe ali, e a
 * primeira linha é sempre nível 1. Devolve as linhas com idTexto e nivel acertados (as iguais, sem copiar).
 */
export function renumerar(linhas: LinhaApp[]): LinhaApp[] {
  const conta = Array.from({ length: NIVEL_MAX }, () => 0)
  let anterior = 0
  return linhas.map(l => {
    const nivel = Math.min(nivelDe(l), anterior + 1)
    conta[nivel - 1]++
    conta.fill(0, nivel)
    anterior = nivel
    const idTexto = conta.slice(0, nivel).join(".")
    return l.idTexto === idTexto && (l.nivel ?? 1) === nivel ? l : { ...l, idTexto, nivel }
  })
}

/** Fim (índice seguinte) do bloco da linha: ela e os subníveis que vêm logo abaixo. */
export function fimDoBloco(linhas: LinhaApp[], i: number): number {
  let j = i + 1
  while (j < linhas.length && nivelDe(linhas[j]) > nivelDe(linhas[i])) j++
  return j
}

/**
 * Muda a linha de lugar levando os subníveis dela junto: o bloco entra antes da linha que hoje está
 * em `para` (para = tamanho da lista põe no fim). Soltar dentro do próprio bloco não muda nada.
 */
export function moverBloco(linhas: LinhaApp[], de: number, para: number): LinhaApp[] {
  if (de < 0 || de >= linhas.length || para < 0 || para > linhas.length) return linhas
  const fim = fimDoBloco(linhas, de)
  if (para >= de && para <= fim) return linhas
  const bloco = linhas.slice(de, fim)
  const resto = [...linhas.slice(0, de), ...linhas.slice(fim)]
  resto.splice(para > de ? para - bloco.length : para, 0, ...bloco)
  return resto
}

/** Onde o bloco vai parar ao subir uma posição (antes do bloco de cima); null = já é o primeiro. */
export function destinoAcima(linhas: LinhaApp[], i: number): number | null {
  if (i <= 0) return null
  let j = i - 1
  while (j > 0 && nivelDe(linhas[j]) > nivelDe(linhas[i])) j--
  return j
}

/** Onde o bloco vai parar ao descer uma posição (depois do bloco de baixo); null = já é o último. */
export function destinoAbaixo(linhas: LinhaApp[], i: number): number | null {
  const fim = fimDoBloco(linhas, i)
  if (fim >= linhas.length) return null
  return nivelDe(linhas[fim]) >= nivelDe(linhas[i]) ? fimDoBloco(linhas, fim) : fim + 1
}

/** Troca a linha de lugar (de = índice atual, para = índice novo); fora da lista, devolve igual. */
export function moverLinha<T>(lista: T[], de: number, para: number): T[] {
  if (de === para || de < 0 || para < 0 || de >= lista.length || para >= lista.length) return lista
  const nova = lista.slice()
  const [item] = nova.splice(de, 1)
  nova.splice(para, 0, item)
  return nova
}

/**
 * Número da próxima APP do projeto: cada projeto tem a sua sequência (pedido do usuário, 27/11/2026).
 * É o maior número já usado nas APPs do projeto mais um, com três dígitos ("001"); número com texto
 * conta pelo final ("REVAMP APP - 02" vale 2). APP excluída libera o número só se era a última.
 */
export function proximoNumero(doProjeto: AnaliseApp[]): string {
  const maior = Math.max(0, ...doProjeto.map(a => Number(/(\d+)\s*$/.exec(a.numero ?? "")?.[1] ?? 0)))
  return String(maior + 1).padStart(3, "0")
}

/** Como a APP aparece numa lista: o número (se tiver) e o serviço. */
export const tituloApp = (a: AnaliseApp) => [a.numero?.trim(), a.servico?.trim()].filter(Boolean).join(" · ") || "APP sem título"

export const urlXlsxApp = (id: string, formato: FormatoApp) => `/api/apps/${encodeURIComponent(id)}/xlsx?formato=${formato}`

type RiscoSugerido = import("./api").RiscoSugerido
type MelhoriaRisco = import("./api").MelhoriaRisco
/** só os campos com valor (null e "" saem), sem o null no tipo */
const comValor = <T extends object>(o: T) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined && v !== "")) as { [K in keyof T]?: Exclude<T[K], null> }

/**
 * APP com IA (29/11/2026): as sugestões revisadas viram linhas de nível 1 no fim da tabela. Decisão do usuário: as
 * medidas vão para Causa e Ação da Prevenção, e a linha com medida já fica marcada para a Prevenção.
 */
export function linhasDaSugestao(sugestoes: RiscoSugerido[]): LinhaApp[] {
  return sugestoes.map(s => ({
    ...novaLinha(),
    nivel: 1,
    ...comValor({ etapa: s.etapa, fase: s.fase, problema: s.problema, p: s.p, g: s.g, causa: s.causa, acao: s.acao }),
    ...(s.acao || s.causa ? { prevencao: true } : {}),
  }))
}

/** O que muda na linha ao aplicar a melhoria: texto do problema, causa, ação e as notas que vieram; nada mais. */
export function aplicarMelhoria(_linha: LinhaApp, m: MelhoriaRisco): Partial<LinhaApp> {
  return { ...comValor({ problema: m.problema, causa: m.causa, acao: m.acao, p: m.p, g: m.g }), ...(m.acao ? { prevencao: true } : {}) }
}
