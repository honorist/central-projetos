// Nova compra no Zeev (03/12/2026): as contas da tela (sem fetch). A mesma leitura de valor do servidor
// (server/zeev-compra.mjs), para a tela já acusar o problema antes de pedir ao servidor.

import { pepPertence } from "./vinculos"
import type { Projeto } from "./tipos"

export type TipoCompra = "servico" | "equipamento"
/** Uma linha como a pessoa digita (texto). */
export interface ItemCompra { descricao: string; quantidade: string; valor: string; codigoMaterial: string }
/** A linha como vai para a API. */
export interface ItemApi { descricao: string; quantidade: number; valor: number; codigoMaterial?: string }

/** "1.500,50", "1500.5", "R$ 2.000": o número; null se não for maior que zero. */
export function lerValorBR(v: string | number): number | null {
  if (typeof v === "number") return Number.isFinite(v) && v > 0 ? v : null
  let t = String(v ?? "").replace(/R\$/gi, "").replace(/\s/g, "")
  if (!t) return null
  if (t.includes(",")) t = t.replace(/\./g, "").replace(",", ".")
  else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, "")
  if (!/^-?\d+(\.\d+)?$/.test(t)) return null
  const n = Number(t)
  return n > 0 ? n : null
}

/** O que impede o "Gerar", linha a linha (vazio quando pode). */
export function problemasDosItens(tipo: TipoCompra, itens: ItemCompra[]): string[] {
  if (!itens.length) return ["Informe pelo menos um item"]
  const p: string[] = []
  itens.forEach((it, i) => {
    const n = `Item ${i + 1}`
    if (!it.descricao.trim()) p.push(`${n}: falta a descrição`)
    if (lerValorBR(it.quantidade) === null) p.push(`${n}: quantidade inválida`)
    if (lerValorBR(it.valor) === null) p.push(`${n}: valor inválido`)
    if (tipo === "equipamento" && !it.codigoMaterial.trim()) p.push(`${n}: falta o código do material SAP`)
  })
  return p
}

/** Soma de quantidade x valor (linhas com número inválido ficam de fora). */
export const totalDaCompra = (itens: ItemCompra[]) =>
  itens.reduce((s, it) => s + (lerValorBR(it.quantidade) ?? 0) * (lerValorBR(it.valor) ?? 0), 0)

/** As linhas para a API, já com números (chame depois de problemasDosItens vazio). */
export const separarPorTipo = (itens: ItemCompra[]): ItemApi[] =>
  itens.map(it => ({
    descricao: it.descricao.replace(/\s+/g, " ").trim(),
    quantidade: lerValorBR(it.quantidade) ?? 0,
    valor: lerValorBR(it.valor) ?? 0,
    ...(it.codigoMaterial.trim() ? { codigoMaterial: it.codigoMaterial.trim() } : {}),
  }))

/** PEP até o último nível (mesma regra do servidor). */
const pepCompleto = (pep: string) => pep.trim().split(".").length >= 6

/**
 * O PEP da compra: o projeto fica com o PEP raiz no cadastro (o financeiro acha o SAP por ele) e a compra vai num
 * PEP folha debaixo dessa raiz. null quando está certo.
 */
export function problemaDoPep(pep: string, p: Projeto): string | null {
  const t = pep.trim()
  if (!pepCompleto(t)) return "Informe o PEP completo da compra, até o último nível"
  if (!pepPertence(t, p)) return `O PEP ${t} não é deste projeto`
  return null
}

/** Sugestões para o campo: os PEPs completos do SAP que são do projeto, sem repetir. */
export const pepsSugeridos = (p: Projeto, pepsSap: string[]) =>
  [...new Set(pepsSap.filter(x => pepCompleto(x) && pepPertence(x, p)))].sort()

/** Final do PEP folha pela estrutura do SAP: 01 Engenharia, 02 Materiais, 03 Equipamentos, 04 Serviços, 05 Gerenciamento. */
export const FINAL_EQUIPAMENTO = "03"

/**
 * O PEP inteiro da compra, sem a pessoa digitar (pedido do usuário, 03/12/2026): a área do projeto (o nível
 * debaixo da raiz, ex.: 504-E.99.9.00001.771, do cadastro ou dos PEPs do SAP) mais o final do tipo de compra.
 * null quando não dá para saber a área (nenhuma ou mais de uma).
 */
export function pepAutomatico(p: Projeto, pepsSap: string[], final: string): string | null {
  const areas = new Set<string>()
  for (const x of [p.pep ?? "", ...(p.pepsFilhos ?? []), ...pepsSap]) {
    const partes = x.trim().split(".")
    if (partes.length < 5 || !pepPertence(x, p)) continue
    areas.add(partes.slice(0, 5).join("."))
  }
  return areas.size === 1 ? `${[...areas][0]}.${final}` : null
}
