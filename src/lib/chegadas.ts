// Chegadas de material (04/12/2026): o que o SAP já diz de cada pedido do projeto (entrada de mercadoria lida na
// coleta). Só as contas. O SAP coletado não traz a data prometida de entrega, então não há "atrasado" aqui: há
// entregue, parcial e aguardando.

import type { ItemMaterial } from "./materiais"
import type { SapPedido, StatusPedido } from "./tipos"

export type SituacaoChegada = "entregue" | "parcial" | "aguardando" | "encerrado" | "sem-leitura"
export interface Chegada { pedido: string; descricao?: string; fornecedor?: string; situacao: SituacaoChegada; /** % do valor já entregue */ pct?: number }

const ORDEM: SituacaoChegada[] = ["parcial", "aguardando", "sem-leitura", "entregue", "encerrado"]
export const ROTULO_CHEGADA: Record<SituacaoChegada, string> = { entregue: "entregue", parcial: "entrega parcial", aguardando: "aguardando entrega", encerrado: "encerrado", "sem-leitura": "sem leitura no SAP" }

function situacaoDe(s?: StatusPedido): { situacao: SituacaoChegada; pct?: number } | null {
  if (!s) return { situacao: "sem-leitura" }
  if (s.situacao === "eliminado") return null
  if (s.situacao === "concluido") return { situacao: "entregue", pct: 100 }
  if (s.situacao === "encerrado") return { situacao: "encerrado", pct: 100 }
  const vivos = s.itens.filter(i => !i.eliminado)
  const total = vivos.reduce((t, i) => t + i.valor, 0), entregue = vivos.reduce((t, i) => t + Math.min(i.entregue, i.valor), 0)
  const pct = total > 0 ? Math.round((entregue / total) * 100) : 0
  return { situacao: pct > 0 ? "parcial" : "aguardando", pct }
}

/** Um pedido por linha (sem os eliminados); primeiro o que ainda falta chegar. */
export function chegadasDoProjeto(pedidos: SapPedido[], status: Record<string, StatusPedido> | undefined): Chegada[] {
  const vistos = new Map<string, Chegada>()
  for (const p of pedidos) {
    const ja = vistos.get(p.pedido)
    if (ja) { ja.descricao ??= p.descricao; ja.fornecedor ??= p.fornecedor; continue }
    const s = situacaoDe(status?.[p.pedido])
    if (s) vistos.set(p.pedido, { pedido: p.pedido, descricao: p.descricao, fornecedor: p.fornecedor, ...s })
  }
  return [...vistos.values()].sort((a, b) => ORDEM.indexOf(a.situacao) - ORDEM.indexOf(b.situacao) || a.pedido.localeCompare(b.pedido))
}

/** A linha "Chegadas de material" do Resumo. */
export function frenteChegadas(linhas: Chegada[]): { tom: "ok" | "aviso" | "vazio"; texto: string } {
  if (!linhas.length) return { tom: "vazio", texto: "Nenhum pedido emitido ainda" }
  const de = (s: SituacaoChegada) => linhas.filter(l => l.situacao === s).length
  const feitos = de("entregue") + de("encerrado")
  const parte = (n: number, t: string) => n > 0 && `${n} ${t}`
  return {
    tom: feitos === linhas.length ? "ok" : "aviso",
    texto: [`${feitos} de ${linhas.length} pedidos entregues`, parte(de("parcial"), "com entrega parcial"), parte(de("aguardando"), "aguardando entrega"), parte(de("sem-leitura"), "sem leitura no SAP")].filter(Boolean).join(" · "),
  }
}

/** A linha do tempo do item de material: código criado, pedido emitido, material entregue. */
export function etapasDoItem(i: ItemMaterial, status: Record<string, StatusPedido> | undefined): { rotulo: string; feito: boolean }[] {
  const s = i.pedido ? status?.[i.pedido]?.situacao : undefined
  return [
    { rotulo: i.retorno ? `código ${i.retorno}` : "código", feito: i.situacao === "criado" },
    { rotulo: i.pedido ? `pedido ${i.pedido}` : "pedido", feito: !!i.pedido },
    { rotulo: "chegada", feito: s === "concluido" || s === "encerrado" },
  ]
}
