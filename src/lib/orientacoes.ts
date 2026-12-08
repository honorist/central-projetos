// Orientações para terceiros e visitantes (07/12/2026): tipos e contas puras das páginas de crachá e de visita.
// A mesma página aparece na aba Orientações (com login) e em /orientacoes/<slug> (sem login, bundle próprio):
// por isso nada aqui importa a API, o store ou a configuração da Central.

import type { Base } from "./tipos"

export const SLUGS = ["cracha", "visita"] as const
export type Slug = (typeof SLUGS)[number]
export const ID_DA_PAGINA: Record<Slug, string> = { cracha: "ori_cracha", visita: "ori_visita" }
export const ID_PADROES_ZEEV = "ori_zeev"
export const NOME_PAGINA: Record<Slug, string> = { cracha: "Crachá (terceiros)", visita: "Visita" }

export const CORES = ["verde", "azul", "amarelo", "vermelho", "roxo", "cinza"] as const
export type Cor = (typeof CORES)[number]

export interface ContatoOrientacao { nome?: string; email?: string; telefone?: string; obs?: string }

export interface EtapaOrientacao {
  titulo: string
  texto?: string
  /** quando, em poucas palavras ("até 10 dias antes da PG") */
  prazo?: string
  /** o que não pode esquecer: sai numa faixa de atenção */
  alerta?: string
  /** nome do ícone (ICONES_ETAPA) */
  icone?: string
  /** nomes de anexos de imagem mostrados na etapa */
  imagens?: string[]
  /** nomes de anexos para baixar a partir da etapa */
  anexos?: string[]
}

export interface SecaoOrientacao {
  titulo: string
  texto?: string
  cor?: Cor
  lista?: string[]
  contatos?: ContatoOrientacao[]
  imagens?: string[]
}

export interface AnexoOrientacao { nome: string; titulo?: string }

export interface ConteudoOrientacao {
  titulo?: string
  subtitulo?: string
  /** faixa de destaque logo abaixo do título */
  aviso?: string
  /** nome do anexo de imagem usado como capa e como logo */
  capa?: string
  logo?: string
  etapas?: EtapaOrientacao[]
  secoes?: SecaoOrientacao[]
  anexos?: AnexoOrientacao[]
  endereco?: { texto?: string; mapa?: string }
  contato?: ContatoOrientacao
  /** página de visita: mostra o formulário de pedido */
  formularioVisita?: boolean
}

export interface PaginaOrientacao extends Base, ConteudoOrientacao {}

/** O que a rota pública devolve (sem id e carimbos internos). */
export interface PaginaPublica extends ConteudoOrientacao { atualizadoEm?: string; /** 08/12/2026: opções do tipo da EPI (dos padrões do Zeev); sem opções o formulário não pergunta */ opcoesEpi?: string[] }

export interface PadroesZeev extends Base { nomeSolicitante?: string; matricula?: string; aprovador1?: string; aprovador2?: string; tipoEpi?: string; centroCusto?: string; ultimoCentroCusto?: string; /** opções do tipo da EPI que o formulário público oferece */ opcoesEpi?: string[] }

export interface Visitante { nome: string; nascimento: string; estrangeiro: boolean; /** CPF (só números) de brasileiro; passaporte ou RNE de estrangeiro */ documento: string; email: string }
export type EstadoVisita = "novo" | "preparado" | "liberado" | "descartado"
export interface PedidoVisita extends Base {
  empresa: string
  /** só nos pedidos antigos (até 07/12/2026): hoje o contato são os emails dos visitantes */
  solicitante?: { nome: string; email: string; telefone?: string }
  /** escolhido no formulário quando há opções nos padrões */
  tipoEpi?: string
  /** a isca do formulário veio preenchida: pode ser robô ou autofill, quem confere decide */
  suspeito?: boolean
  dataInicio: string
  dataFim: string
  horarioEntrada: string
  horarioSaida: string
  refeicao: boolean
  internet?: boolean
  motivo: string
  visitantes: Visitante[]
  estado: EstadoVisita
  obs?: string
  zeev?: { preparadoEm?: string; liberadoEm?: string }
  centroCusto?: string
}

/** O que o formulário público manda (POST /api/publico/visita). "site" é a isca para robôs: fica vazio. */
export type NovoPedidoVisita = Omit<PedidoVisita, keyof Base | "estado" | "obs" | "zeev" | "solicitante" | "suspeito"> & { site?: string }

/** Endereço da página pública e do anexo dela (sem login). */
export const urlPublica = (slug: Slug, origem = "") => `${origem}/orientacoes/${slug}`
export const urlAnexoPublico = (slug: Slug, nome: string) => `/api/publico/orientacoes/${slug}/anexo/${encodeURIComponent(nome)}`
/** O mesmo anexo pela rota interna (com sessão), para a pré-visualização na aba. */
export const urlAnexoInterno = (slug: Slug, nome: string) => `/api/orientacoes/${ID_DA_PAGINA[slug]}/anexo/${encodeURIComponent(nome)}`

export const ehImagem = (nome: string) => /\.(png|jpe?g|webp)$/i.test(nome)
export const ehSlug = (s: string | undefined): s is Slug => !!s && (SLUGS as readonly string[]).includes(s)

// --- texto com links -----------------------------------------------------------------------------------

export type Pedaco = { tipo: "texto"; texto: string } | { tipo: "link"; texto: string; href: string } | { tipo: "forte"; texto: string }

const RE_TOKEN = /(\*\*[^*\n]+\*\*|https?:\/\/[^\s<>()]+[^\s<>().,;:!?]|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/g

/** Quebra uma linha em texto, links (http, email) e **negrito**. Nunca gera HTML: a tela monta os elementos. */
export function pedacos(linha: string): Pedaco[] {
  const out: Pedaco[] = []
  let ultimo = 0
  for (const m of linha.matchAll(RE_TOKEN)) {
    const i = m.index ?? 0
    if (i > ultimo) out.push({ tipo: "texto", texto: linha.slice(ultimo, i) })
    const t = m[0]
    if (t.startsWith("**")) out.push({ tipo: "forte", texto: t.slice(2, -2) })
    else if (/^https?:/i.test(t)) out.push({ tipo: "link", texto: textoDoLink(t), href: t })
    else out.push({ tipo: "link", texto: t, href: `mailto:${t}` })
    ultimo = i + t.length
  }
  if (ultimo < linha.length) out.push({ tipo: "texto", texto: linha.slice(ultimo) })
  return out
}

/** Link longo vira o domínio e um pedaço do caminho ("drive.google.com/…"). */
export function textoDoLink(href: string) {
  try {
    const u = new URL(href)
    const caminho = u.pathname.length > 1 ? "/…" : ""
    return `${u.hostname.replace(/^www\./, "")}${caminho}`
  } catch { return href }
}

export type Bloco = { tipo: "paragrafo"; linhas: string[] } | { tipo: "lista"; itens: string[] } | { tipo: "numerada"; itens: string[] }

/** Texto livre em blocos: linhas em branco separam parágrafos; "- " vira lista e "1. " lista numerada. */
export function blocos(texto: string | undefined): Bloco[] {
  const out: Bloco[] = []
  for (const linha of String(texto ?? "").replace(/\r/g, "").split("\n")) {
    const t = linha.trim()
    const ultimo = out.at(-1)
    if (!t) { out.push({ tipo: "paragrafo", linhas: [] }); continue }
    const item = /^[-•*]\s+(.*)$/.exec(t)
    const num = /^\d+[.)]\s+(.*)$/.exec(t)
    if (item) { if (ultimo?.tipo === "lista") ultimo.itens.push(item[1]); else out.push({ tipo: "lista", itens: [item[1]] }); continue }
    if (num) { if (ultimo?.tipo === "numerada") ultimo.itens.push(num[1]); else out.push({ tipo: "numerada", itens: [num[1]] }); continue }
    if (ultimo?.tipo === "paragrafo") ultimo.linhas.push(t); else out.push({ tipo: "paragrafo", linhas: [t] })
  }
  return out.filter(b => b.tipo !== "paragrafo" || b.linhas.length)
}

/** Telefone para o link tel: (só dígitos e o +). */
export const hrefTelefone = (t: string) => `tel:${t.replace(/[^\d+]/g, "")}`

/** Link do Google Maps para "Como chegar" a partir do endereço em texto. */
export const comoChegar = (endereco: string) => `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(endereco)}`

// --- pedidos de visita ---------------------------------------------------------------------------------

/** Data AAAA-MM-DD em dd/mm/aaaa. */
export const dataBr = (iso: string) => (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : iso)

/** "10/12/2026, 08:00 às 17:00" ou "10/12 a 12/12/2026, 08:00 às 17:00". */
export function quandoVisita(p: Pick<PedidoVisita, "dataInicio" | "dataFim" | "horarioEntrada" | "horarioSaida">) {
  const dias = p.dataFim && p.dataFim !== p.dataInicio ? `${dataBr(p.dataInicio).slice(0, 5)} a ${dataBr(p.dataFim)}` : dataBr(p.dataInicio)
  return `${dias}, ${p.horarioEntrada} às ${p.horarioSaida}`
}

/** Contato do pedido: o de quem pediu (pedido antigo) ou os emails dos visitantes, sem repetir. */
export function contatoDoPedido(p: Pick<PedidoVisita, "solicitante" | "visitantes">): { nome?: string; emails: string[]; telefone?: string } {
  if (p.solicitante) return { nome: p.solicitante.nome, emails: [p.solicitante.email], telefone: p.solicitante.telefone }
  return { emails: [...new Set((p.visitantes ?? []).map(v => v.email).filter(Boolean))] }
}

/** Texto de uma opção por linha em lista: sem linhas vazias nem repetidas, até 20. */
export const opcoesDeTexto = (t: string) => [...new Set(t.split("\n").map(l => l.trim()).filter(Boolean))].slice(0, 20)

/** Pedidos que pedem ação: os novos e os preparados (aguardando liberação no Zeev), da visita mais próxima.
 *  Com "hoje" (08/12/2026), o preparado cuja visita já acabou sai; o novo fica para o usuário decidir. */
export const pedidosAbertos = (pedidos: PedidoVisita[], hoje?: string) =>
  pedidos.filter(p => p.estado === "novo" || (p.estado === "preparado" && (!hoje || (p.dataFim || p.dataInicio) >= hoje)))
    .sort((a, b) => a.dataInicio.localeCompare(b.dataInicio) || a.criadoEm.localeCompare(b.criadoEm))

/** Dias até a visita (negativo se já passou). */
export function diasAte(iso: string, hoje: string) {
  return Math.round((Date.parse(`${iso}T12:00:00Z`) - Date.parse(`${hoje}T12:00:00Z`)) / 86400000)
}

/** Campos que, vazios, precisam ir como null para o servidor apagar (JSON não leva undefined). */
const OPCIONAIS = ["subtitulo", "aviso", "capa", "logo", "endereco", "contato"] as const

/** Limpa o rascunho antes de gravar: textos vazios saem, listas sem linhas em branco. */
export function paraGravar(p: PaginaOrientacao): PaginaOrientacao {
  const vazio = (v: unknown) => v === undefined || v === "" || (typeof v === "object" && v !== null && Object.values(v).every(x => x === undefined || x === ""))
  const out: Record<string, unknown> = { ...p }
  for (const k of OPCIONAIS) if (vazio(out[k])) out[k] = null
  out.secoes = (p.secoes ?? []).map(s => ({ ...s, lista: s.lista?.map(t => t.trim()).filter(Boolean) }))
  return out as unknown as PaginaOrientacao
}

