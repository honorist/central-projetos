// Item que sumiu de uma coleta (29/11/2026, decisão do usuário): não se supõe nada. Cada item em aberto
// que estava na coleta anterior e não veio agora é conferido sozinho no sistema; só sai se o sistema
// confirmar que ele não existe mais, e volta atualizado se existir (andou, fechou, mudou de PEP...). O
// que não deu para conferir fica como estava e a fonte ganha o alerta de leitura incompleta.
// Mantido não fica para sempre (08/12/2026): cada um guarda desde quando está mantido (mantidoDesde), é
// conferido de novo na rodada seguinte e, mantido há DIAS_MANTIDO dias, sai da lista com alerta. Antes um
// lote parado pela trava de "inexistente" em sequência ficava para sempre com a etapa e a pessoa velhas.

const QUEDA_DE_SESSAO = /sess[aã]o|login|desconect/i

/** Dias que um item pode ficar mantido sem confirmação antes de sair da lista. */
export const DIAS_MANTIDO = 7

/** Data local AAAA-MM-DD (o dia da coleta). */
export const hojeLocal = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`

const ISO = /^\d{4}-\d{2}-\d{2}$/
const diasEntre = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000)

/**
 * Itens mantidos da coleta anterior: cada um ganha mantidoDesde (fica a data mais antiga, se já tinha) e os
 * mantidos há `dias` dias ou mais vão para `vencidos` (saem da lista). Devolve cópias.
 */
export function prazoDosMantidos(itens, hoje = hojeLocal(), dias = DIAS_MANTIDO) {
  const ficam = [], vencidos = []
  for (const it of itens ?? []) {
    const desde = ISO.test(String(it?.mantidoDesde ?? "")) ? it.mantidoDesde : hoje
    const x = { ...it, mantidoDesde: desde }
    ;(diasEntre(desde, hoje) >= dias ? vencidos : ficam).push(x)
  }
  return { ficam, vencidos }
}

/** Item confirmado no sistema: sem a marca de mantido. */
export function semMarcaDeMantido(it) {
  if (!it || typeof it !== "object" || !("mantidoDesde" in it)) return it
  const { mantidoDesde: _, ...resto } = it
  return resto
}

/** Itens do anterior, em aberto, cuja chave não veio na coleta nova. */
export function listarSumidos(anteriores, novos, chave, emAberto) {
  const agora = new Set((novos ?? []).map(chave))
  return (anteriores ?? []).filter(x => emAberto(x) && !agora.has(chave(x)))
}

/**
 * Confere um a um. conferir(item) -> { estado: "atual", item } | { estado: "fechado" } | { estado: "inexistente" } | { estado: "erro", erro }.
 * "fechado" (10/12/2026) = o sistema respondeu com o item e ele terminou (prova positiva): sai e não conta na trava.
 * pararNaTrava=false: a trava dos "inexistente" seguidos mantém só esses e continua conferindo o resto.
 * Exceção conta como erro; queda de sessão para a conferência (o resto fica como estava).
 * Os mantidos levam mantidoDesde; os mantidos há DIAS_MANTIDO dias ou mais vêm em `vencidos` (saem da lista).
 */
export async function conferirSumidos(sumidos, conferir, { prazoMs = Infinity, relogio = Date.now, maxInexistentesSeguidos = 5, pararNaTrava = true, hoje = hojeLocal() } = {}) {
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
    // terminou, com o sistema respondendo: sai; não é sinal de tela errada (10/12/2026: 5 documentos liberados
    // juntos paravam a conferência e 78 ficavam "mantidos" todo dia)
    // excluído = o sistema respondeu que o item não existe mais, com o histórico lido: prova positiva (11/12/2026)
    if (r?.estado === "fechado" || r?.estado === "excluido") { removidos.push(item); continue }
    if (r?.estado === "inexistente") {
      seguidos.push(item)
      if (seguidos.length >= maxInexistentesSeguidos) { mantidos.push(...seguidos); seguidos = []; if (pararNaTrava) parou = true }
      continue
    }
    removidos.push(...seguidos); seguidos = []
    if (r?.estado === "atual") atualizados.push(semMarcaDeMantido(r.item))
    else mantidos.push(item)
  }
  removidos.push(...seguidos)
  const prazo = prazoDosMantidos(mantidos, hoje)
  return { atualizados, removidos, mantidos: prazo.ficam, vencidos: prazo.vencidos }
}

/** Linha de alerta quando algum item não foi conferido ou saiu por prazo; "" quando todos foram conferidos. */
export function alertaSumidos(fonte, r) {
  const partes = []
  if (r.mantidos.length) partes.push(`leitura incompleta, ${r.mantidos.length} item(ns) não conferido(s) e mantido(s) como estavam`)
  if (r.vencidos?.length) partes.push(`${r.vencidos.length} item(ns) sem confirmação há ${DIAS_MANTIDO} dias ou mais saíram da lista`)
  return partes.length ? `${fonte}: ${partes.join("; ")}` : ""
}

/** Linha de log com o resumo da conferência. */
export const resumoSumidos = (fonte, r) =>
  `${fonte}: ${r.atualizados.length + r.removidos.length + r.mantidos.length + (r.vencidos?.length ?? 0)} item(ns) sumido(s) da leitura conferido(s): ${r.atualizados.length} atualizado(s), ${r.removidos.length} removido(s), ${r.mantidos.length} mantido(s)${r.vencidos?.length ? `, ${r.vencidos.length} fora por prazo` : ""}`
