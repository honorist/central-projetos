// Textos da ponte com o PC (30/11/2026): na nuvem, o "Atualizar" de uma fonte do PC toca a campainha
// e fica "Chamando o PC" até a Central do PC pegar o pedido (em 60 s, ou aparece "Sem conexão com o PC").
// O PC só aparece quando alguém clica: não ser visto há dias não quer dizer que está desligado.

import type { PonteExecucao } from "./api"

const MIN = 60000

/** "agora", "há 3 min", "há 2 h", "há 1 dia", "há 2 dias". */
export function haQuanto(desde: string, agora: number): string {
  const ms = Math.max(0, agora - Date.parse(desde))
  if (ms < MIN) return "agora"
  if (ms < 60 * MIN) return `há ${Math.floor(ms / MIN)} min`
  if (ms < 24 * 60 * MIN) return `há ${Math.floor(ms / (60 * MIN))} h`
  const dias = Math.floor(ms / (24 * 60 * MIN))
  return `há ${dias} ${dias === 1 ? "dia" : "dias"}`
}

/** "visto há 3 min" ou "ainda não se conectou". */
const situacaoPc = (pcVistoEm: string | null | undefined, agora: number) => (pcVistoEm ? `visto ${haQuanto(pcVistoEm, agora)}` : "ainda não se conectou")

/** "PC visto há 3 min" ou "o PC ainda não se conectou". */
export function textoPcVisto(pcVistoEm: string | null | undefined, agora: number): string {
  return `${pcVistoEm ? "PC" : "o PC"} ${situacaoPc(pcVistoEm, agora)}`
}

/** Texto do botão de uma fonte do PC pedida na nuvem. */
export function textoAguardandoPc(p: PonteExecucao, agora: number): string {
  if (p.situacao === "rodando") return `Coletando no PC, começou ${haQuanto(p.iniciadoEm ?? p.pedidoEm, agora)}`
  return `Chamando o PC (${situacaoPc(p.pcVistoEm, agora)})`
}
