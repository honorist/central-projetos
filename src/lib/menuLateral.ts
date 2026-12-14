// Menu lateral da Central (R3 da reformulação, 14/12/2026): os 5 destinos do design de 04/12 no lugar das abas
// do topo. Cada item é uma tela que já existia, no mesmo endereço; mudou só onde ela aparece no menu.
// Hoje: Hoje e Tarefas. Projetos: carteira, Estudos e Report mensal. Acompanhar: as listas que cruzam projetos,
// em Compras, Documentos, Contratos e terceiros, Equipe e Análise de riscos (APP). Anotações e Configurar.
// Sem React aqui: o menu do desktop e o do celular montam a mesma lista, conferida por teste.

import { abaLiberada, TELAS_MENU, type IdTela, type Usuario } from "./acesso"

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
