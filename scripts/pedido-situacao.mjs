// Situação de um pedido de compra (aberto, concluído, encerrado com saldo) a partir do que a
// ME23N mostra em cada item: "Recbmto.concl." (remessa final, ELIKZ), "Fatura final" (EREKZ) e o
// histórico do pedido (valor entregue). Pedido encerrado com saldo devolve a sobra ao contrato.
// Sem SAP aqui: o coletor (sap-coletar.mjs) e o botão de um pedido (atualizar-pedido.mjs) usam.

import { numSap } from "./sap-motor.mjs"

const r2 = v => Math.round(v * 100) / 100
const marcado = i => !!(i?.remessaFinal || i?.faturaFinal)

/**
 * itens: [{ item, valor, eliminado, remessaFinal, faturaFinal, entregue }] (valor e entregue na moeda do pedido).
 * aberto = algum item ainda a entregar sem marca; concluido = tudo entregue (ou marcado sem sobra);
 * encerrado = tudo fechado e algum item marcado antes de entregar tudo. sobra = o não entregue dos itens marcados.
 */
export function situacaoPedido(itens) {
  const validos = itens.filter(i => !i.eliminado)
  if (!validos.length) return { situacao: "eliminado", sobra: 0 }
  let sobra = 0, aberto = false
  for (const i of validos) {
    const falta = r2(i.valor - i.entregue)
    if (marcado(i)) sobra += Math.max(0, falta)
    else if (falta > 0.01) aberto = true
  }
  sobra = r2(sobra)
  return { situacao: aberto ? "aberto" : sobra > 0 ? "encerrado" : "concluido", sobra }
}

/** Valor entregue no ALV do histórico do item: total das entradas (WE); sem entrada, o total faturado. */
export function entregueDoHistorico(alv) {
  const iTx = alv.colunas.findIndex(c => c.nome === "BEWTK"), iV = alv.colunas.findIndex(c => c.nome === "WRBTR")
  const total = re => alv.linhas.filter(l => re.test(String(l[iTx] ?? ""))).reduce((s, l) => s + numSap(l[iV]), 0)
  // "Oper. Entrada mercadorias" é o entregue; "Oper. Entrada faturas" também começa com "Entrada"
  return r2(total(/^Oper\..*mercadoria/i) || total(/^Oper\..*fatura/i))
}

/**
 * O pedido vai à ME23N na coleta? Só o novo e o aberto. Concluído, encerrado e eliminado ficam como
 * estão (pedido do usuário em 30/10/2026); se precisar, o botão do pedido confere de novo.
 */
export const precisaMe23n = velho => !velho || velho.situacao === "aberto"

/**
 * Contrato com a situação de cada pedido: a sobra dos itens encerrados sai do total em pedidos (volta ao
 * saldo) e do "a fornecer"; devolvido = soma das sobras. statusPedidos: { [pedido]: { situacao, itens } }.
 */
export function recalcularContrato(c, statusPedidos = {}) {
  const itens = c.itens.map(i => {
    const st = statusPedidos[i.pedido]
    if (!st) return i
    const it = st.itens?.find(x => x.item === i.item)
    const fechado = marcado(it) && !i.eliminado
    const sobra = fechado ? r2(Math.max(0, i.valor - it.entregue)) : 0
    const { sobra: _velha, ...resto } = i
    // item encerrado não tem mais o que fornecer, mesmo que a ME2N ainda mostre
    return { ...resto, situacao: st.situacao, ...(fechado ? { aFornecer: 0 } : {}), ...(sobra > 0 ? { sobra } : {}) }
  })
  const validos = itens.filter(i => !i.eliminado)
  const devolvido = r2(validos.reduce((s, i) => s + (i.sobra ?? 0), 0))
  const totalPedidos = r2(validos.reduce((s, i) => s + i.valor - (i.sobra ?? 0), 0))
  const aFornecer = r2(validos.reduce((s, i) => s + i.aFornecer, 0))
  const valor = c.valorFixado ?? c.limite
  return { ...c, itens, totalPedidos, aFornecer, devolvido, saldo: valor !== undefined ? r2(valor - totalPedidos) : undefined }
}

/**
 * Situação de um pedido só de contrato pela ME2N da etapa 3 (sem ME23N; pedido do usuário em 06/11/2026:
 * a ME23N é só para os pedidos dos projetos). A ME2N não mostra remessa final, então daqui não sai
 * "encerrado com saldo": aberto = algum item válido ainda a fornecer; concluído = nada a fornecer.
 * itens: os da ME2N ({ item, valor?, quantidade, preco, aFornecer, eliminado, moeda }).
 */
export function situacaoDaMe2n(pedido, itens, hoje) {
  const its = itens.map(i => {
    const valor = i.valor ?? r2(i.quantidade * i.preco)
    return { item: String(i.item), valor, eliminado: !!i.eliminado, remessaFinal: false, faturaFinal: false, entregue: r2(Math.max(0, valor - (i.aFornecer ?? 0))) }
  })
  const validos = itens.filter(i => !i.eliminado)
  const situacao = !validos.length ? "eliminado" : validos.some(i => (i.aFornecer ?? 0) > 0.01) ? "aberto" : "concluido"
  return { pedido, moeda: itens[0]?.moeda, itens: its, situacao, sobra: 0, conferidoEm: hoje, fonte: "ME2N" }
}

/** Status de um pedido só de contrato: o fechado pela ME23N (concluído, encerrado, eliminado) fica; o resto vem da ME2N. */
export const statusDeContrato = (velho, pedido, itens, hoje) => (velho && !precisaMe23n(velho) ? velho : situacaoDaMe2n(pedido, itens, hoje))
