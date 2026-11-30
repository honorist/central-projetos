// Aviso de sessão caída (29/11/2026): de hora em hora o servidor confere se a sessão salva do Zeev ainda
// vale e, se caiu, a faixa do topo avisa antes da próxima coleta. SÓ AVISA: nunca faz login sozinho
// (regra do usuário de 26/11/2026). O sistema de demandas fica fora, por decisão do usuário ("não é tão prioritário").

const TEXTOS = {
  vencida: s => `Sessão do ${s} caiu: entre de novo pela janela de login antes da próxima coleta`,
  ok: s => `Sessão do ${s} ok`,
  "nao-verificado": s => `não deu para verificar a sessão do ${s} (sem rede?)`,
}

/** Estado de uma conferência: resultado do verificador ("ok" | "vencida") ou erro (vira "nao-verificado"). */
export function estadoSessao({ sistema, resultado, erro }) {
  const estado = erro ? "nao-verificado" : resultado === "vencida" ? "vencida" : "ok"
  return { sistema, estado, texto: TEXTOS[estado](sistema) }
}

/** verificadores: { sistema: async () => "ok" | "vencida" }. conferir() roda todos; vigiar() confere ao subir e de hora em hora. */
export function criarVigiaSessoes({ verificadores, intervaloMs = 3600000 }) {
  let atual = []
  async function conferir() {
    atual = await Promise.all(Object.entries(verificadores).map(async ([sistema, f]) => {
      try { return { ...estadoSessao({ sistema, resultado: await f() }), em: new Date().toISOString() } } catch (e) { return { ...estadoSessao({ sistema, erro: e.message }), em: new Date().toISOString() } }
    }))
    return atual
  }
  function vigiar() {
    setTimeout(() => { conferir().catch(() => {}) }, 30000).unref?.()
    setInterval(() => { conferir().catch(() => {}) }, intervaloMs).unref?.()
  }
  return { conferir, vigiar, estado: () => atual }
}
