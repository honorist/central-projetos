// Endereços das coisas que aparecem em mais de uma tela (projeto, RC, pedido, FAST, OS do Zeev,
// documento) e o que a coleta já sabe de um pedido. Um lugar só: quem mostra um número desses
// usa o link daqui (components/Links.tsx) e cai sempre no mesmo destino.

import type { LinkTarefa, LiberacaoPedido, Projeto, SapContrato, SapItemContrato, SapPedido, Snapshots, StatusPedido, Tarefa } from "./tipos"
import { pepPertence } from "./vinculos"
import { urlSistema } from "@/lib/configPublica"

export const rotaProjeto = (id: string, sub?: string) => `/projeto/${id}${sub ? `/${sub}` : ""}`
export const rotaRc = (rc: string) => `/rc/${rc}`
export const rotaPedido = (pedido: string) => `/pedido/${pedido}`
export const rotaFast = (numero: string | number) => `/estudos/${numero}`
export const rotaZeev = (id: string | number) => `/zeev/${id}`
export const rotaOs = (id: string | number) => `/alocados/os/${encodeURIComponent(String(id))}`
export const rotaPessoa = (id: string) => `/pessoa/${id}`
export const rotaEmail = (id: string) => `/email/${encodeURIComponent(id)}`
export const rotaDoc = (docId: string | number) => `/documentos/${docId}`
/** Site do GreenDocs (sistemas.greendocs) e o endereço de um item nele (projeto Multi Projetos, id 2, o mesmo dos coletores). */
export const urlGreendocs = () => `${urlSistema("greendocs")}/app`
export const urlGreendocsItem = (docId: string | number, projetoGd = 2) => `${urlGreendocs()}/item/${docId}?_p=${projetoGd}`

export type PainelRota = { tipo: "rc" | "pedido" | "pessoa" | "email"; chave: string }

/** #/rc/<número>, #/pedido/<número> e #/pessoa/<id> abrem um painel por cima da tela em que o usuário estava. */
export function painelDaRota(partes: string[]): PainelRota | null {
  const [tipo, chave] = partes
  return (tipo === "rc" || tipo === "pedido" || tipo === "pessoa" || tipo === "email") && chave ? { tipo, chave: decodeURIComponent(chave) } : null
}

/** Projeto ativo (não arquivado) dono do PEP; sem dono, nada. */
export function projetoDoPep(projetos: Projeto[], pep: string | undefined): Projeto | undefined {
  return pep ? projetos.find(p => !p.arquivado && pepPertence(pep, p)) : undefined
}

export interface DadosPedido {
  pedido: string
  /** o pedido em cada elemento PEP (partidas da S_ALR) */
  partidas: SapPedido[]
  fornecedor?: string
  /** RCs que geraram o pedido: as das partidas, as das RCs lidas e as dos itens do contrato */
  rcs: string[]
  status?: StatusPedido
  liberacao?: LiberacaoPedido
  contrato?: SapContrato
  itensContrato: SapItemContrato[]
  /** false: a última coleta não tem nada deste pedido */
  conhecido: boolean
}

export function dadosDoPedido(sap: Snapshots["sap"], pedido: string): DadosPedido {
  const partidas = (sap?.pedidos ?? []).filter(p => p.pedido === pedido)
  const contrato = (sap?.contratos ?? []).find(c => c.itens.some(i => i.pedido === pedido))
  const itensContrato = contrato?.itens.filter(i => i.pedido === pedido) ?? []
  const rcsLidas = (sap?.rcs ?? []).filter(r => r.pedido === pedido)
  const rcs = [...new Set([...partidas.flatMap(p => p.rcs ?? []), ...rcsLidas.map(r => r.rc), ...itensContrato.map(i => i.rc).filter((r): r is string => !!r)])]
  const status = sap?.statusPedidos?.[pedido]
  const liberacao = sap?.liberacaoPedidos?.[pedido]
  return {
    pedido, partidas, rcs, status, liberacao, contrato, itensContrato,
    fornecedor: partidas.find(p => p.fornecedor)?.fornecedor ?? rcsLidas.find(r => r.fornecedor)?.fornecedor ?? (itensContrato.length ? contrato?.fornecedor : undefined),
    conhecido: partidas.length > 0 || rcsLidas.length > 0 || itensContrato.length > 0 || !!status || !!liberacao,
  }
}

/**
 * Links de uma tarefa: os que a reunião gravou, mais o que a origem dela aponta (chaveOrigem "sap:<RC>:..." e
 * "gd:<item>:<rev>:<etapa>") e o número do Zeev escrito nas notas ("Zeev 760613"). Só entra o que existe na
 * coleta: documento sem docId e número de Zeev desconhecido não viram link. Nada é gravado na tarefa.
 */
export function linksDaTarefa(t: Pick<Tarefa, "links" | "chaveOrigem" | "notas">, snaps: Pick<Snapshots, "greendocs" | "zeev">): LinkTarefa[] {
  const links: LinkTarefa[] = [...(t.links ?? [])]
  const por = (l: LinkTarefa) => { if (!links.some(x => x.tipo === l.tipo && x.id === l.id)) links.push(l) }
  const [fonte, chave, rev] = (t.chaveOrigem ?? "").split(":")
  if (fonte === "sap" && chave) por({ tipo: "rc", id: chave, rotulo: `RC ${chave}` })
  if (fonte === "gd" && chave) {
    const itens = (snaps.greendocs?.itens ?? []).filter(d => d.item === chave && d.docId)
    const doc = itens.find(d => String(d.rev ?? "") === (rev ?? "")) ?? itens[0]
    if (doc?.docId) por({ tipo: "doc", id: String(doc.docId), rotulo: chave })
  }
  const conhecidos = new Set([...(snaps.zeev?.historico ?? []), ...(snaps.zeev?.solicitacoes ?? []), ...(snaps.zeev?.tarefas ?? [])].map(z => z.id))
  for (const m of (t.notas ?? "").matchAll(/\bzeev\s*#?\s*(\d{5,})/gi)) if (conhecidos.has(m[1])) por({ tipo: "zeev", id: m[1], rotulo: `Zeev #${m[1]}` })
  return links
}
