// Abas da Integrações (02/12/2026): a página tinha 12 seções empilhadas e ficou gigante. Cada aba tem a sua rota
// (/integracoes/<aba>), para o link e o voltar do navegador levarem direto.

export type AbaIntegracoes = "coletas" | "ponte" | "acesso" | "registro"

export const ABAS_INTEGRACOES: { id: AbaIntegracoes; rotulo: string }[] = [
  { id: "coletas", rotulo: "Coletas" },
  { id: "ponte", rotulo: "Ponte e PCs" },
  { id: "acesso", rotulo: "Senhas e acesso" },
  { id: "registro", rotulo: "IA e registro" },
]

/** A aba pela rota: sem aba ou desconhecida = Coletas; "senhas" (link antigo) = Senhas e acesso. */
export function abaIntegracoes(sub?: string): AbaIntegracoes {
  if (sub === "senhas") return "acesso"
  return ABAS_INTEGRACOES.find(a => a.id === sub)?.id ?? "coletas"
}
