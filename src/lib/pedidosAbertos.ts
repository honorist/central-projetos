// Pedidos abertos (10/12/2026, pedido do usuário): os pedidos que ainda não chegaram por inteiro ou não foram
// faturados, dos projetos ativos, das RCs e dos contratos. "Pago" aqui é fatura lançada no SAP: o pagamento
// em si fica na FBL1N, sem acesso. Puro, sobre o snapshot do SAP.

import type { Projeto, Snapshots } from "./tipos"
import { pepPertence } from "./vinculos"
import { projetoAtivo } from "./projetoAtivo"
import { emUsd, somaUsd } from "./format"

export type SituacaoAberto = "em aprovação" | "não chegou nada" | "chegou parte" | "chegou tudo, falta faturar" | "aberto"

export interface PedidoAberto {
  pedido: string
  projeto?: Projeto
  pep?: string
  contrato?: string
  fornecedor?: string
  descricao?: string
  rcs: string[]
  moeda?: string
  valor: number
  recebido: number
  /** undefined = faturado não lido ainda */
  faturado?: number
  aReceber: number
  aFaturar?: number
  situacao: SituacaoAberto
  data?: string
  dias?: number
}

const r2 = (n: number) => Math.round(n * 100) / 100
const FOLGA = 0.01

export function pedidosAbertos(projetos: Projeto[], sap: Snapshots["sap"], hoje: string): PedidoAberto[] {
  if (!sap) return []
  const ativos = projetos.filter(projetoAtivo)
  const doPep = (pep?: string) => (pep ? ativos.find(p => pepPertence(pep, p)) : undefined)
  const info = new Map<string, { pep?: string; contrato?: string; fornecedor?: string; descricao?: string; rcs: Set<string> }>()
  const pegar = (p: string) => { const x = info.get(p) ?? { rcs: new Set<string>() }; info.set(p, x); return x }
  for (const p of sap.pedidos ?? []) {
    const x = pegar(p.pedido)
    x.pep ??= p.pep; x.fornecedor ??= p.fornecedor; x.descricao ??= p.descricao
    for (const rc of p.rcs ?? []) x.rcs.add(rc)
  }
  for (const r of sap.rcs ?? []) {
    if (!r.pedido || r.eliminada) continue
    const x = pegar(r.pedido)
    x.pep ??= r.pep; x.fornecedor ??= r.fornecedor; x.descricao ??= r.descricao
    x.rcs.add(r.rc)
  }
  for (const c of sap.contratos ?? []) for (const i of c.itens ?? []) {
    if (i.eliminado) continue
    const x = pegar(i.pedido)
    x.contrato ??= c.contrato; x.fornecedor ??= c.fornecedor; x.descricao ??= i.texto
    if (i.rc) x.rcs.add(i.rc)
  }
  const out: PedidoAberto[] = []
  for (const [pedido, x] of info) {
    const projeto = doPep(x.pep)
    // pedido de PEP que não é de projeto ativo (concluído, de outro) fica fora; pedido só de contrato entra
    if (x.pep && !projeto) continue
    const st = sap.statusPedidos?.[pedido]
    const lib = sap.liberacaoPedidos?.[pedido]
    const emAprovacao = !!lib && (lib.memorizado || (lib.pendentes?.length ?? 0) > 0)
    if (!emAprovacao && st?.situacao !== "aberto") continue
    const itens = (st?.itens ?? []).filter(i => !i.eliminado)
    const valor = r2(itens.reduce((s, i) => s + i.valor, 0))
    const recebido = r2(itens.reduce((s, i) => s + (i.entregue ?? 0), 0))
    const faturadoLido = itens.length > 0 && itens.every(i => i.faturado !== undefined)
    const faturado = faturadoLido ? r2(itens.reduce((s, i) => s + (i.faturado ?? 0), 0)) : undefined
    const situacao: SituacaoAberto = emAprovacao ? "em aprovação"
      : recebido <= FOLGA ? "não chegou nada"
        : recebido < valor - FOLGA ? "chegou parte"
          : faturado !== undefined && faturado < valor - FOLGA ? "chegou tudo, falta faturar" : "aberto"
    const dias = st?.data ? Math.max(0, Math.round((Date.parse(hoje) - Date.parse(st.data)) / 86400000)) : undefined
    out.push({
      pedido, projeto, pep: x.pep, contrato: x.contrato, fornecedor: x.fornecedor, descricao: x.descricao, rcs: [...x.rcs],
      moeda: st?.moeda, valor, recebido, faturado, aReceber: r2(Math.max(0, valor - recebido)),
      aFaturar: faturado === undefined ? undefined : r2(Math.max(0, valor - faturado)), situacao, data: st?.data, dias,
    })
  }
  // o mais antigo primeiro; sem data por último
  return out.sort((a, b) => (b.dias ?? -1) - (a.dias ?? -1) || a.pedido.localeCompare(b.pedido))
}

export type ColunaAberto = "pedido" | "projeto" | "fornecedor" | "valor" | "recebido" | "faturado" | "aReceber" | "situacao" | "dias"

/** Chave de ordenação da tabela (clique no cabeçalho); valores em US$ para comparar pedidos em R$ e em US$. */
export function chavePedidoAberto(p: PedidoAberto, col: ColunaAberto, usdBrl?: number): string | number | null {
  const usd = (v?: number) => v === undefined ? null : emUsd(v, p.moeda, usdBrl) ?? v
  switch (col) {
    case "projeto": return p.projeto?.nome ?? (p.contrato ? `Contrato ${p.contrato}` : null)
    case "fornecedor": return p.fornecedor ?? p.descricao ?? null
    case "valor": case "recebido": case "faturado": case "aReceber": return usd(p[col])
    case "dias": return p.dias ?? null
    default: return p[col] ?? null
  }
}

/** Soma de um campo em US$ pelo câmbio; pedido sem moeda é em reais. Sem câmbio, os em reais ficam de fora. */
export function totalUsd(lista: PedidoAberto[], campo: (p: PedidoAberto) => number | undefined, usdBrl?: number): number {
  return somaUsd(lista.map(p => ({ valor: campo(p) ?? 0, moeda: p.moeda ?? "BRL" })), usdBrl).usd
}

/** Valor em US$ para o Excel; sem câmbio, o pedido em reais sai vazio (nunca R$ na mesma coluna dos US$). */
export function usdParaExportar(p: PedidoAberto, campo: (p: PedidoAberto) => number | undefined, usdBrl?: number): number | null {
  const v = campo(p)
  return v === undefined ? null : emUsd(v, p.moeda ?? "BRL", usdBrl)
}
