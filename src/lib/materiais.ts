// Tags e materiais do projeto (04/12/2026): só as contas. Cada item é um pedido ao técnico de materiais (TAG, código
// de material no SAP, pesquisa ou reserva) e anda por: a pedir -> pedido -> criado. O TAG-PAI é obrigatório: dele
// sai a taxonomia do projeto. Os campos seguem as colunas do modelo da planilha (server/materiais.mjs).

export type TipoMaterial = "tag" | "codigo" | "reserva"
export type SituacaoMaterial = "a-pedir" | "pedido" | "criado"
export interface ItemMaterial {
  id: string
  tipo: TipoMaterial
  /** Aba do modelo da planilha (disciplina do TAG, compra direta ou reposição...). */
  aba: string
  tagPai: string
  /** Título da coluna do modelo -> valor. */
  campos: Record<string, string>
  situacao: SituacaoMaterial
  pedidoEm?: string
  criadoEm?: string
  /** O que voltou: o TAG criado, o código do material ou o número da reserva. */
  retorno?: string
  /** Pedido de compra do SAP em que este material entrou (para acompanhar a chegada). */
  pedido?: string
}

export const ROTULO_TIPO: Record<TipoMaterial, string> = { tag: "TAGs", codigo: "Códigos de material", reserva: "Pesquisa e reserva" }
export const ROTULO_RETORNO: Record<TipoMaterial, string> = { tag: "TAG criado", codigo: "Código SAP", reserva: "Nº da reserva ou código achado" }
/** Pedido sem retorno há tantos dias vira cobrança. */
export const DIAS_COBRAR = 7

const dias = (de: string, ate: string) => Math.floor((Date.parse(ate.slice(0, 10)) - Date.parse(de.slice(0, 10))) / 86400000)
export const diasDoPedido = (i: ItemMaterial, hoje: string) => (i.situacao === "pedido" && i.pedidoEm ? dias(i.pedidoEm, hoje) : undefined)

/** Como o item aparece na lista: a denominação do TAG ou o texto breve do material. */
export function tituloDoItem(i: ItemMaterial): string {
  const achar = (re: RegExp) => Object.entries(i.campos).find(([k, v]) => re.test(k) && v.trim())?.[1].trim()
  return achar(/DENOMINA/i) ?? achar(/TXT BREVE/i) ?? achar(/TXT_COMPRA/i) ?? "(sem descrição)"
}

export function resumoMateriais(itens: ItemMaterial[], hoje: string) {
  const de = (s: SituacaoMaterial) => itens.filter(i => i.situacao === s).length
  return { total: itens.length, aPedir: de("a-pedir"), pedidos: de("pedido"), criados: de("criado"), atrasados: itens.filter(i => (diasDoPedido(i, hoje) ?? 0) >= DIAS_COBRAR).length }
}

/** A linha "Tags e materiais" do Resumo. */
export function frenteMateriais(itens: ItemMaterial[], hoje: string): { tom: "ok" | "aviso" | "perigo" | "vazio"; texto: string } {
  if (!itens.length) return { tom: "vazio", texto: "Nenhum item cadastrado na aba Materiais" }
  const r = resumoMateriais(itens, hoje)
  return {
    tom: r.atrasados ? "perigo" : r.aPedir || r.pedidos ? "aviso" : "ok",
    texto: [`${r.criados} de ${r.total} criados`, r.pedidos > 0 && `${r.pedidos} pedido(s)${r.atrasados ? `, ${r.atrasados} há ${DIAS_COBRAR}+ dias` : ""}`, r.aPedir > 0 && `${r.aPedir} a pedir`].filter(Boolean).join(" · "),
  }
}

/** O que entra em "Onde agir agora". */
export function alertasDeMateriais(itens: ItemMaterial[], hoje: string): { id: string; nivel: "perigo" | "aviso"; titulo: string; acao: string }[] {
  const r = resumoMateriais(itens, hoje)
  return [
    ...(r.atrasados ? [{ id: "materiais-atraso", nivel: "perigo" as const, titulo: `${r.atrasados} pedido(s) de TAG ou material há ${DIAS_COBRAR}+ dias sem retorno`, acao: "cobrar" }] : []),
    ...(r.aPedir ? [{ id: "materiais-pedir", nivel: "aviso" as const, titulo: `${r.aPedir} item(ns) de TAG ou material ainda a pedir`, acao: "pedir" }] : []),
  ]
}

/** A taxonomia do projeto: os itens debaixo de cada TAG-PAI. */
export function arvoreTagPai(itens: ItemMaterial[]): { tagPai: string; itens: ItemMaterial[] }[] {
  const grupos = new Map<string, ItemMaterial[]>()
  for (const i of itens) { const k = i.tagPai.trim().toUpperCase(); grupos.set(k, [...(grupos.get(k) ?? []), i]) }
  return [...grupos].sort((a, b) => a[0].localeCompare(b[0], "pt-BR", { numeric: true })).map(([tagPai, itens]) => ({ tagPai, itens }))
}
