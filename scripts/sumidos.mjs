// Item que sumiu de uma coleta (29/11/2026, decisão do usuário): não se supõe nada. Cada item em aberto
// que estava na coleta anterior e não veio agora é conferido sozinho no sistema; só sai se o sistema
// confirmar que ele não existe mais, e volta atualizado se existir (andou, fechou, mudou de PEP...). O
// que não deu para conferir fica como estava e a fonte ganha o alerta de leitura incompleta.

const QUEDA_DE_SESSAO = /sess[aã]o|login|desconect/i

/** Itens do anterior, em aberto, cuja chave não veio na coleta nova. */
export function listarSumidos(anteriores, novos, chave, emAberto) {
  const agora = new Set((novos ?? []).map(chave))
  return (anteriores ?? []).filter(x => emAberto(x) && !agora.has(chave(x)))
}

/**
 * Confere um a um. conferir(item) -> { estado: "atual", item } | { estado: "inexistente" } | { estado: "erro", erro }.
 * Exceção conta como erro; queda de sessão para a conferência (o resto fica como estava).
 */
export async function conferirSumidos(sumidos, conferir, { prazoMs = Infinity, relogio = Date.now, maxInexistentesSeguidos = 5 } = {}) {
  const atualizados = [], removidos = [], mantidos = []
  let parou = false
  let seguidos = [] // "inexistente" em sequência: muitos de uma vez = tela errada, não item apagado (revisão 29/11)
  const fim = relogio() + prazoMs
  for (const item of sumidos) {
    // prazo vencido (a coleta inteira tem teto de tempo): o resto fica como estava
    if (parou || relogio() >= fim) { mantidos.push(item); continue }
    let r
    try { r = await conferir(item) } catch (e) {
      r = { estado: "erro", erro: e.message }
      if (QUEDA_DE_SESSAO.test(e.message)) parou = true
    }
    if (r?.estado === "inexistente") {
      seguidos.push(item)
      if (seguidos.length >= maxInexistentesSeguidos) { mantidos.push(...seguidos); seguidos = []; parou = true }
      continue
    }
    removidos.push(...seguidos); seguidos = []
    if (r?.estado === "atual") atualizados.push(r.item)
    else mantidos.push(item)
  }
  removidos.push(...seguidos)
  return { atualizados, removidos, mantidos }
}

/** Linha de alerta quando algum item não foi conferido; "" quando todos foram. */
export function alertaSumidos(fonte, r) {
  return r.mantidos.length ? `${fonte}: leitura incompleta, ${r.mantidos.length} item(ns) não conferido(s) e mantido(s) como estavam` : ""
}

/** Linha de log com o resumo da conferência. */
export const resumoSumidos = (fonte, r) =>
  `${fonte}: ${r.atualizados.length + r.removidos.length + r.mantidos.length} item(ns) sumido(s) da leitura conferido(s): ${r.atualizados.length} atualizado(s), ${r.removidos.length} removido(s), ${r.mantidos.length} mantido(s)`
