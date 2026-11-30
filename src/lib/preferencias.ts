// Preferências que valem nos dois PCs: as visões salvas das tabelas (Pessoas, Documentos...) e os projetos
// favoritos. Ficam na coleção "visoes" (a mesma das visões da lista de Projetos, que já sincroniza pelo
// OneDrive): o registro com "tela" é de uma tabela ou, com a tela reservada abaixo, a lista de favoritos.
// Antes ficavam no navegador de cada PC; o que estava lá sobe uma vez (ver VisoesSalvas e favoritos.ts).

import type { Visao } from "./tipos"

/** "tela" do registro único que guarda os ids dos projetos favoritos. */
export const TELA_FAVORITOS = "_favoritos"

/** Visões da lista de Projetos (as que trocam tipo de vista e colunas): as sem "tela". */
export const visoesDeProjetos = (visoes: Visao[]) => visoes.filter(v => !v.tela)

/** Visões salvas de uma tabela (tela = "pessoas", "documentos"...). */
export const visoesDaTela = (visoes: Visao[], tela: string) => visoes.filter(v => v.tela === tela)

export const registroDeFavoritos = (visoes: Visao[]) => visoes.find(v => v.tela === TELA_FAVORITOS)

const VAZIO: string[] = []
/** Ids dos projetos favoritos. */
export function favoritosDe(visoes: Visao[]): string[] {
  const e = registroDeFavoritos(visoes)?.estado
  if (!Array.isArray(e)) return VAZIO
  return e.every(x => typeof x === "string") ? (e as string[]) : e.filter((x): x is string => typeof x === "string")
}

/** Das visões guardadas no navegador, as que ainda não existem (pelo nome) naquela tela. */
export function visoesQueFaltamSubir<E>(locais: { nome: string; estado: E }[], visoes: Visao[], tela: string) {
  const nomes = new Set(visoesDaTela(visoes, tela).map(v => v.nome))
  return locais.filter(l => !nomes.has(l.nome))
}

export const juntarFavoritos = (sincronizados: string[], locais: string[]) => [...new Set([...sincronizados, ...locais])]
