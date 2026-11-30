// Arquivos da pasta do projeto ligados a cada pedido do SAP (aba Financeiro, "Compras do projeto").
// Regras do usuário (26/11/2026):
//  - ligado sozinho: o número do pedido aparece no caminho do arquivo (as medições salvas do Zeev têm "Pedido <nº>");
//  - sugerido: o nome do fornecedor aparece no nome do arquivo ou da subpasta, dentro de 07 (propostas),
//    09 (contratos) ou 10 (medições); o usuário confirma ("Ligar") ou recusa ("Não é deste pedido");
//  - o usuário também liga à mão qualquer arquivo da pasta. Tudo o que ele decide fica gravado no projeto.

import type { ArquivoProjeto } from "./api"

export interface EscolhaPedido { ligados?: string[]; recusados?: string[] }
export type EscolhasPedidos = Record<string, EscolhaPedido>

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase()

// palavras que não identificam o fornecedor
const GENERICAS = new Set(["LTDA", "EIRELI", "EPP", "ENGENHARIA", "CONSULTORIA", "SERVICOS", "SERVICO", "COMERCIO", "INDUSTRIA", "IND", "COM", "TECNOLOGIA", "SOLUCOES", "SISTEMAS", "BRASIL", "GRUPO", "CIA", "COMPANHIA", "MONTAGENS", "MONTAGEM", "INDUSTRIAL", "EQUIPAMENTOS", "PROJETOS", "PARTICIPACOES"])

/** Palavras que identificam o fornecedor ("ACME ENGENHARIA S/A" -> ["ACME"]). Exportado para teste. */
export function palavrasFornecedor(fornecedor?: string): string[] {
  return norm(fornecedor ?? "").split(/[^A-Z0-9]+/).filter(w => w.length >= 3 && !GENERICAS.has(w) && !/^\d+$/.test(w))
}

const PASTAS_SUGESTAO = /^(07|09|10)\s*[–-]/

/** Ligados e sugeridos de um pedido, a partir da lista de arquivos da pasta do projeto. */
export function arquivosDoPedido(pedido: string, fornecedor: string | undefined, arquivos: ArquivoProjeto[], escolha: EscolhaPedido = {}) {
  const recusados = new Set(escolha.recusados ?? [])
  const existe = new Set(arquivos.map(a => a.rel))
  const numero = new RegExp(`(^|\\D)${pedido}(\\D|$)`)
  const porNumero = pedido.length >= 6 ? arquivos.filter(a => numero.test(a.rel)).map(a => a.rel) : []
  const ligados = [...new Set([...porNumero, ...(escolha.ligados ?? [])])].filter(r => !recusados.has(r) && existe.has(r))
  const palavras = palavrasFornecedor(fornecedor)
  const temPalavra = (rel: string) => {
    const r = norm(rel)
    // a primeira palavra do fornecedor basta se for longa; senão, todas
    const fortes = palavras.filter(w => w.length >= 5)
    return fortes.length ? new RegExp(`(^|[^A-Z0-9])${fortes[0]}([^A-Z0-9]|$)`).test(r) : palavras.length > 0 && palavras.every(w => new RegExp(`(^|[^A-Z0-9])${w}([^A-Z0-9]|$)`).test(r))
  }
  const sugeridos = arquivos.filter(a => PASTAS_SUGESTAO.test(a.rel) && !ligados.includes(a.rel) && !recusados.has(a.rel) && temPalavra(a.rel)).map(a => a.rel)
  return { ligados, sugeridos }
}

/** Nova escolha depois de ligar ou recusar um arquivo (tira da outra lista). */
export function decidir(escolha: EscolhaPedido = {}, rel: string, acao: "ligar" | "recusar"): EscolhaPedido {
  const ligados = (escolha.ligados ?? []).filter(r => r !== rel)
  const recusados = (escolha.recusados ?? []).filter(r => r !== rel)
  return acao === "ligar" ? { ligados: [...ligados, rel], recusados } : { ligados, recusados: [...recusados, rel] }
}
