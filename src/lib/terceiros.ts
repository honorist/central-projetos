// Terceiros (Rainbow): os números e as listas do painel das pessoas dos contratos. Antes ficava
// dentro de cada contrato no Financeiro, misturado com os valores (pedido do usuário, 05/11/2026:
// separar contrato de pessoas, com um painel próprio).

import type { RainbowContrato, RainbowEmpresa, RainbowPendencia, SnapshotRainbow } from "./tipos"

/** Pessoas da empresa: a lista; com lista parcial (o Rainbow não diz quem está no pedido), a contagem do pedido. */
export const pessoasDaEmpresa = (e: RainbowEmpresa) => (e.listaParcial ? e.noPedido ?? 0 : e.prestadores.length)

const contar = (ps: RainbowPendencia[]) => ({
  vencido: ps.filter(p => p.nivel === "vencido").length,
  falta: ps.filter(p => p.nivel === "falta").length,
  avencer: ps.filter(p => p.nivel === "avencer").length,
})

/** Os números do topo do painel. */
export function resumoTerceiros(snap: SnapshotRainbow | null | undefined) {
  const contratos = snap?.contratos ?? []
  const empresas = contratos.flatMap(c => c.empresas)
  return {
    pessoas: empresas.reduce((s, e) => s + pessoasDaEmpresa(e), 0),
    empresas: empresas.length,
    contratos: contratos.length,
    naoEncontrados: contratos.filter(c => !c.encontrado).length,
    ...contar(empresas.flatMap(e => e.pendencias)),
  }
}

/** Resumo de um contrato: o cartão do painel e a linha que fica no Financeiro. */
export function resumoContrato(rc: RainbowContrato) {
  return {
    pessoas: rc.empresas.reduce((s, e) => s + pessoasDaEmpresa(e), 0),
    empresas: rc.empresas.length,
    ...contar(rc.empresas.flatMap(e => e.pendencias)),
    parcial: rc.empresas.some(e => e.listaParcial),
  }
}

export interface LinhaPessoa {
  chave: string; contrato: string; empresa: RainbowEmpresa
  nome: string; funcao?: string; pendencias: RainbowPendencia[]; daEmpresa?: boolean
}

/**
 * Todas as pessoas de todos os contratos numa lista só: os documentos da empresa numa linha, cada
 * prestador com os dele, e a pendência de quem não veio na lista (ex.: desligado com documento pendente).
 */
export function linhasPessoas(snap: SnapshotRainbow | null | undefined): LinhaPessoa[] {
  return (snap?.contratos ?? []).flatMap(c => c.empresas.flatMap(e => {
    const base = `${c.contrato}|${e.cnpj}`
    const docsEmpresa = e.pendencias.filter(p => p.tipo === "Empresa")
    const porNome = (nome: string) => e.pendencias.filter(p => p.prestador === nome)
    const fora = [...new Set(e.pendencias.flatMap(p => (p.prestador && !e.prestadores.some(f => f.nome === p.prestador) ? [p.prestador] : [])))]
    return [
      ...(docsEmpresa.length ? [{ chave: `${base}|empresa`, contrato: c.contrato, empresa: e, nome: "Documentos da empresa", pendencias: docsEmpresa, daEmpresa: true }] : []),
      ...e.prestadores.map(f => ({ chave: `${base}|${f.nome}`, contrato: c.contrato, empresa: e, nome: f.nome, funcao: f.funcao, pendencias: porNome(f.nome) })),
      ...fora.map(nome => ({ chave: `${base}|${nome}`, contrato: c.contrato, empresa: e, nome, pendencias: porNome(nome) })),
    ]
  }))
}

export interface Vencimento { contrato: string; empresa: RainbowEmpresa; quem: string; pendencia: RainbowPendencia }

/**
 * O que vence primeiro: os vencidos, depois os a vencer pelo prazo. O que só falta (sem data) não entra,
 * nem o "a vencer" com a validade já passada (o Rainbow marca assim documento periódico antigo: "há 455 d").
 */
export function proximosVencimentos(snap: SnapshotRainbow | null | undefined, n = 8): Vencimento[] {
  const todos = (snap?.contratos ?? []).flatMap(c => c.empresas.flatMap(e => e.pendencias
    .filter(p => p.nivel === "vencido" || (p.nivel === "avencer" && (p.dias ?? 0) >= 0))
    .map(p => ({ contrato: c.contrato, empresa: e, quem: p.prestador ?? e.nome, pendencia: p }))))
  const ordem = (v: Vencimento) => (v.pendencia.nivel === "vencido" ? -1e6 : 0) + (v.pendencia.dias ?? 1e5)
  return todos.sort((a, b) => ordem(a) - ordem(b)).slice(0, n)
}
