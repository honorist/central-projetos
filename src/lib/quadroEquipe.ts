// Aba "Equipe" do projeto como quadro (27/11/2026, escolha do usuário no lugar do organograma em
// árvore): uma coluna por divisão, o subordinado recuado embaixo do chefe, sem linhas. Aqui fica só
// a conta: quem vai em qual coluna e em que nível, e as mudanças de chefe.

import type { MembroEquipe } from "./tipos"
import { divisaoDe } from "./pessoas"
import { fechaLaco, type MembroComPessoa } from "./organograma"

export const SEM_DIVISAO = "Sem divisão"

export interface LinhaQuadro {
  membro: MembroComPessoa
  /** 0 = topo da coluna; cada nível é um recuo */
  nivel: number
  /** nome do chefe quando ele está em outra coluna (na própria coluna o recuo já mostra) */
  chefeFora?: string
}
export interface ColunaQuadro { divisao: string; linhas: LinhaQuadro[] }

export const divisaoDoMembro = (m: MembroComPessoa) => divisaoDe(m.pessoa) ?? SEM_DIVISAO

/**
 * As colunas na ordem da lista de divisões (todas, mesmo vazias, para receber gente); divisão que
 * não está na lista e "Sem divisão" só aparecem se tiverem alguém. Dentro da coluna, o chefe e logo
 * abaixo a equipe dele; quem responde a alguém de outra coluna fica no topo, com o nome do chefe.
 */
export function quadroDaEquipe(equipe: MembroComPessoa[], divisoes: string[]): ColunaQuadro[] {
  const nomes = [...divisoes]
  for (const m of equipe) if (!nomes.includes(divisaoDoMembro(m))) nomes.push(divisaoDoMembro(m))
  const porId = new Map(equipe.map(m => [m.pessoaId, m]))
  return nomes.map(divisao => {
    const daColuna = equipe.filter(m => divisaoDoMembro(m) === divisao)
    const ids = new Set(daColuna.map(m => m.pessoaId))
    const linhas: LinhaQuadro[] = []
    const usados = new Set<string>()
    const descer = (m: MembroComPessoa, nivel: number) => {
      if (usados.has(m.pessoaId)) return
      usados.add(m.pessoaId)
      const chefe = m.reportaA && !ids.has(m.reportaA) ? porId.get(m.reportaA) : undefined
      linhas.push({ membro: m, nivel, ...(chefe ? { chefeFora: chefe.pessoa.nome } : {}) })
      for (const f of daColuna) if (f.reportaA === m.pessoaId) descer(f, nivel + 1)
    }
    for (const m of daColuna) if (!m.reportaA || !ids.has(m.reportaA) || m.reportaA === m.pessoaId) descer(m, 0)
    // o que sobrou estava num laço (A responde a B, B responde a A): entra no topo
    for (const m of daColuna) descer(m, 0)
    return { divisao, linhas }
  })
}

/** Põe a pessoa abaixo de um chefe (ou no topo, sem chefe). Devolve a equipe nova ou o motivo de não poder. */
export function porChefe(equipe: MembroEquipe[], pessoaId: string, chefeId?: string): MembroEquipe[] | string {
  if (chefeId === pessoaId) return "A pessoa não pode responder a ela mesma."
  if (chefeId && !equipe.some(m => m.pessoaId === chefeId)) return "O chefe escolhido não está na equipe."
  if (chefeId && fechaLaco(equipe, pessoaId, chefeId)) return "Não dá: o chefe escolhido está abaixo dessa pessoa."
  return equipe.map(m => {
    if (m.pessoaId !== pessoaId) return m
    const novo = { ...m }
    if (chefeId) novo.reportaA = chefeId; else delete novo.reportaA
    return novo
  })
}

/** Tira a pessoa da equipe; quem respondia a ela passa a responder ao chefe dela. */
export function tirarDaEquipe(equipe: MembroEquipe[], pessoaId: string): MembroEquipe[] {
  const sai = equipe.find(m => m.pessoaId === pessoaId)
  if (!sai) return equipe
  return equipe.filter(m => m.pessoaId !== pessoaId).map(m => {
    if (m.reportaA !== pessoaId) return m
    const resto = { ...m }
    if (sai.reportaA) resto.reportaA = sai.reportaA; else delete resto.reportaA
    return resto
  })
}

/** "Ana Maria de Souza" -> "AS" (primeiro e último nome). */
export function iniciais(nome: string) {
  const w = nome.trim().split(/\s+/).filter(Boolean)
  if (!w.length) return "?"
  return (w[0][0] + (w.length > 1 ? w[w.length - 1][0] : "")).toUpperCase()
}
