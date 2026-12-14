// Menu lateral da Central (R3 da reformulação, 14/12/2026): os 5 destinos do design de 04/12 no lugar das abas
// do topo. Cada item é uma tela que já existia, no mesmo endereço; mudou só onde ela aparece no menu.
// Hoje: Hoje e Tarefas. Projetos: carteira, Estudos e Report mensal. Acompanhar: as listas que cruzam projetos,
// em Compras, Documentos, Contratos e terceiros, Equipe e Análise de riscos (APP). Anotações e Configurar.
// Sem React aqui: o menu do desktop e o do celular montam a mesma lista, conferida por teste.

import { abaLiberada, TELAS_MENU, type IdTela, type Usuario } from "./acesso"
import type { Acao, TipoAcao } from "./acoesHoje"

/** Um item do menu: uma tela (id) ou uma sub-área dela com endereço próprio (projetos/report). */
export interface ItemMenu {
  /** o que identifica o item e diz se ele está aberto: "zeev", "projetos/report" */
  chave: string
  rotulo: string
  /** endereço sem o # ("/projetos/report") */
  rota: string
  /** a tela que o master libera por usuário: sem ela o item não aparece */
  tela: IdTela
  /** item que fica recuado debaixo do anterior (atalho do estudo em destaque) */
  recuado?: boolean
  /** abre outro app numa janela própria em vez de navegar */
  janela?: { url: string; nome: string }
}
export interface SecaoMenu { titulo?: string; itens: ItemMenu[] }
export interface DestinoMenu { destino: string; secoes: SecaoMenu[] }

/** As sub-áreas de Projetos que entram no menu como item próprio (o endereço continua debaixo de /projetos). */
const SUB_AREAS: Record<string, { rotulo: string; tela: IdTela }> = {
  "projetos/report": { rotulo: "Report mensal", tela: "projetos" },
  "projetos/pessoas": { rotulo: "Pessoas", tela: "projetos" },
  "projetos/apps": { rotulo: "Análise de riscos (APP)", tela: "projetos" },
}

/** Onde cada tela fica (design de 04/12/2026, seção 2). */
export const DESTINOS: readonly { destino: string; secoes: { titulo?: string; itens: string[] }[] }[] = [
  { destino: "Hoje", secoes: [{ itens: ["hoje", "tarefas"] }] },
  { destino: "Projetos", secoes: [{ itens: ["projetos", "estudos", "projetos/report"] }] },
  { destino: "Acompanhar", secoes: [
    { titulo: "Compras", itens: ["financeiro", "zeev"] },
    { titulo: "Documentos", itens: ["documentos", "status"] },
    { titulo: "Contratos e terceiros", itens: ["terceiros", "demandas"] },
    { titulo: "Equipe", itens: ["alocados", "projetos/pessoas"] },
    // a Análise de riscos é uma lista só; Orientações não está no design e fica em Acompanhar, como estava
    { itens: ["projetos/apps", "orientacoes"] },
  ] },
  { destino: "Anotações", secoes: [{ itens: ["reunioes"] }] },
  { destino: "Configurar", secoes: [{ itens: ["integracoes"] }] },
]

/** O item aberto pelo endereço: a página de um projeto conta como Projetos e o endereço antigo /reports como o Report. */
export function chaveAtiva(rota: readonly string[]): string {
  const [a, b] = rota
  if (a === "projeto") return "projetos"
  if (a === "reports") return "projetos/report"
  if (a === "projetos" && b && `projetos/${b}` in SUB_AREAS) return `projetos/${b}`
  return a || "hoje"
}

/** O destino do item aberto (para a trilha e para o menu recolhido marcar o grupo). */
export function destinoDaChave(chave: string): string | undefined {
  return DESTINOS.find(d => d.secoes.some(s => s.itens.includes(chave)))?.destino
}

/**
 * O menu deste usuário: só as telas liberadas para ele; seção e destino sem item somem.
 * nomes troca o rótulo de uma tela (Demandas e Alocados levam o nome da configuração);
 * extras entram logo depois do item da chave (o estudo em destaque, que abre a Gestão FEL).
 */
export function montarMenu(usuario: Pick<Usuario, "papel" | "abas"> | undefined, opcoes: {
  nomes?: Partial<Record<string, string>>
  extras?: Partial<Record<string, Omit<ItemMenu, "tela">[]>>
} = {}): DestinoMenu[] {
  const telas = new Map(TELAS_MENU.map(t => [t.id as string, t]))
  const item = (chave: string): ItemMenu[] => {
    const sub = SUB_AREAS[chave]
    const tela = sub?.tela ?? telas.get(chave)?.id
    if (!tela || !abaLiberada(usuario, tela)) return []
    const rotulo = opcoes.nomes?.[chave] ?? sub?.rotulo ?? telas.get(chave)!.rotulo
    const extras = (opcoes.extras?.[chave] ?? []).map(e => ({ ...e, tela, recuado: true }))
    return [{ chave, rotulo, rota: `/${chave}`, tela }, ...extras]
  }
  return DESTINOS.flatMap(d => {
    const secoes = d.secoes.map(s => ({ ...(s.titulo ? { titulo: s.titulo } : {}), itens: s.itens.flatMap(item) })).filter(s => s.itens.length)
    return secoes.length ? [{ destino: d.destino, secoes }] : []
  })
}

/** O título do destino só aparece quando ele diz algo a mais (Configurar tem um item só, com o mesmo nome). */
export const mostraTitulo = (d: DestinoMenu) => !(d.secoes.length === 1 && d.secoes[0].itens.length === 1 && d.secoes[0].itens[0].rotulo === d.destino)

// --- Contadores, Fixados e Recentes, grupos recolhíveis (v0.26.0) ----------------------------------------

/**
 * O número de pendências em cada item: a mesma conta do quadro Pendências do Hoje (acoesDoHoje), por tipo.
 * Hoje leva o total do quadro. Zero não entra (o item fica sem número).
 */
export function contadoresDoMenu(acoes: readonly Pick<Acao, "tipo">[]): Partial<Record<string, number>> {
  const ITEM_DO_TIPO: Partial<Record<TipoAcao, string>> = { rc: "financeiro", zeev: "zeev", gd: "documentos", todo: "tarefas", visita: "orientacoes" }
  const out: Partial<Record<string, number>> = {}
  if (acoes.length) out.hoje = acoes.length
  for (const a of acoes) {
    const chave = ITEM_DO_TIPO[a.tipo]
    if (chave) out[chave] = (out[chave] ?? 0) + 1
  }
  return out
}

export const MAX_PROJETOS_MENU = 5

/**
 * Fixados (os projetos com estrela) e Recentes (os últimos abertos que não têm estrela), no máximo 5 cada,
 * no topo do menu. Projeto arquivado ou apagado some; seção vazia não aparece; sem Projetos liberado, nenhuma.
 */
export function secoesDeProjetos({ favoritos, recentes, projetos, liberado = true }: {
  favoritos: readonly string[]; recentes: readonly string[]
  projetos: readonly { id: string; nome: string; arquivado?: boolean }[]
  liberado?: boolean
}): DestinoMenu[] {
  if (!liberado) return []
  const vivos = new Map(projetos.filter(p => !p.arquivado).map(p => [p.id, p]))
  const itens = (ids: readonly string[]): ItemMenu[] => ids.flatMap(id => {
    const p = vivos.get(id)
    return p ? [{ chave: `projeto/${id}`, rotulo: p.nome, rota: `/projeto/${id}`, tela: "projetos" as IdTela }] : []
  }).slice(0, MAX_PROJETOS_MENU)
  const fixados = itens(favoritos)
  const outros = itens(recentes.filter(id => !favoritos.includes(id)))
  return [
    ...(fixados.length ? [{ destino: "Fixados", secoes: [{ itens: fixados }] }] : []),
    ...(outros.length ? [{ destino: "Recentes", secoes: [{ itens: outros }] }] : []),
  ]
}

/** O item aberto: o projeto da tela, se ele está em Fixados ou Recentes; senão o da chaveAtiva. */
export function itemAberto(rota: readonly string[], menu: readonly DestinoMenu[]): string {
  if (rota[0] === "projeto" && rota[1]) {
    const chave = `projeto/${rota[1]}`
    if (destinoDoItem(menu, chave)) return chave
  }
  return chaveAtiva(rota)
}

/** O grupo (destino) em que o item está neste menu. */
export function destinoDoItem(menu: readonly DestinoMenu[], chave: string): string | undefined {
  return menu.find(d => d.secoes.some(s => s.itens.some(i => i.chave === chave)))?.destino
}

/**
 * Quais grupos começam abertos. O que a pessoa abriu ou fechou fica lembrado (salvos); o resto abre, mas se o
 * menu não cabe na altura da janela só o grupo do item aberto começa aberto. O grupo do item aberto sempre abre.
 */
export function gruposIniciais(destinos: readonly string[], salvos: Readonly<Record<string, boolean>>, destinoAtivo: string | undefined, cabe: boolean): Record<string, boolean> {
  return Object.fromEntries(destinos.map(d => [d, d === destinoAtivo ? true : salvos[d] ?? cabe]))
}
