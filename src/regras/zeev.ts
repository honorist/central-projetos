// Regras dos processos do Zeev: um lugar só para a tela e a coleta (07/12/2026).
// Antes a regra de compra existia duas vezes e divergia: a tela não contava "RC" no nome, a coleta contava.
// Sem imports: este arquivo roda no Vite e direto no Node (type stripping).

/** Compra = Requisição de Compra, CAPEX ou "RC" como palavra no nome do processo. */
export function processoDeCompra(processo?: string | null): boolean {
  return /requisi[cç][aã]o de compra|\brc\b|capex/i.test(processo ?? "")
}

/** Processos que não interessam (pedido do usuário): emails para visitantes, acesso visitantes e OPA (práticas ambientais). */
export function processoIgnorado(processo?: string | null): boolean {
  return /e-?mails? para visitantes|acesso visitantes|\bopa\b|pr[aá]ticas ambientais/i.test(processo ?? "")
}
