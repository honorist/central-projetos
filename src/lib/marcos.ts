// Marcos do projeto que ficam gravados (e aparecem na Linha do tempo): mudança de fase, ata de passagem
// para a implantação, cronograma ligado e report mensal gerado. Os outros eventos da linha do tempo vêm
// dos sistemas (snapshots); estes só a Central sabe, por isso entram no próprio registro do projeto.

import type { Marco, Projeto } from "./tipos"
import { hojeISO } from "./vinculos"

const MAXIMO = 200

/** Acrescenta o marco (sem repetir o mesmo no mesmo dia); guarda só os 200 mais novos. */
export function comMarco(marcos: Marco[] | undefined, m: Marco): Marco[] {
  const lista = marcos ?? []
  if (lista.some(x => x.data === m.data && x.tipo === m.tipo && x.texto === m.texto)) return lista
  return [...lista, m].slice(-MAXIMO)
}

/**
 * A edição do projeto com os marcos que ela gera: fase nova, ata de passagem gerada, cronograma ligado.
 * Usado em todo lugar que salva o projeto pela tela (página do projeto e lista).
 */
export function comMarcosDaMudanca(p: Projeto, parcial: Partial<Projeto>, hoje = hojeISO()): Partial<Projeto> {
  let marcos = p.marcos
  if (parcial.fase !== undefined && parcial.fase !== p.fase) marcos = comMarco(marcos, { data: hoje, tipo: "fase", texto: `Fase: ${p.fase ?? "sem fase"} → ${parcial.fase ?? "sem fase"}` })
  if (parcial.passagemImplantacao && parcial.passagemImplantacao !== p.passagemImplantacao) marcos = comMarco(marcos, { data: hoje, tipo: "implantacao", texto: "Ata de passagem para a implantação gerada" })
  if (parcial.cronograma && parcial.cronograma !== p.cronograma) marcos = comMarco(marcos, { data: hoje, tipo: "cronograma", texto: `Cronograma ligado: ${parcial.cronograma}` })
  return marcos === p.marcos ? parcial : { ...parcial, marcos }
}
