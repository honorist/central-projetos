// Página do projeto em 5 seções (reformulação, 04/12/2026): as 14 abas continuam existindo, com o mesmo
// endereço, mas aparecem agrupadas; a barra mostra as seções e, embaixo, só as abas da seção aberta.

export const SECOES_PROJETO = [
  { nome: "Situação", abas: ["Resumo"] },
  { nome: "Financeiro e compras", abas: ["Financeiro", "Zeev", "Materiais"] },
  { nome: "Documentos", abas: ["GreenDocs", "Arquivos", "Mudanças", "APP"] },
  { nome: "Equipe e trabalho", abas: ["Equipe", "Tarefas", "Mapa", "Quadro"] },
  { nome: "Cadastro e histórico", abas: ["Cadastro", "Linha do tempo"] },
] as const

export type SecaoProjeto = (typeof SECOES_PROJETO)[number]
export type AbaProjeto = SecaoProjeto["abas"][number]

/** Todas as abas, na ordem das seções (a ordem em que as setas andam). */
export const ABAS_PROJETO: readonly AbaProjeto[] = SECOES_PROJETO.flatMap(s => [...s.abas])

export const secaoDaAba = (aba: AbaProjeto): SecaoProjeto =>
  SECOES_PROJETO.find(s => (s.abas as readonly string[]).includes(aba)) ?? SECOES_PROJETO[0]

const ROTULOS: Partial<Record<AbaProjeto, string>> = { APP: "Análise de riscos (APP)" }
/** Nome da aba na tela (o endereço continua o do nome curto). */
export const rotuloAbaProjeto = (aba: AbaProjeto): string => ROTULOS[aba] ?? aba

/** Aba vizinha dentro da mesma seção (setas do teclado nas abas da seção); dá a volta nas pontas. */
export function vizinhaNaSecao(aba: AbaProjeto, direcao: 1 | -1): AbaProjeto {
  const abas: readonly AbaProjeto[] = secaoDaAba(aba).abas
  return abas[(abas.indexOf(aba) + direcao + abas.length) % abas.length]
}
