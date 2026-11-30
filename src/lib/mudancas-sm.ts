// Controle de mudanças do projeto (29/11/2026): a Solicitação de Mudança (SM) do GreenDocs, que já existe,
// com tudo o que foi preenchido, agrupado nos blocos do formulário (decisão do usuário: "tudo do formulário").

const BLOCOS: [string, string[]][] = [
  ["Identificação", ["Título", "Área", "Projeto TAP", "PEP", "Unidade", "Identificação da Mudança", "Classificação", "Descrição da Mudança", "Justificativa / Motivação", "Responsável pela Solicitação", "Empresa", "Data da Solicitação"]],
  ["Custo", ["Custo", "Valor da Mudanca $.", "Valor da Mudança $", "Adicional $.", "Exclusão $.", "Cred-Deb", "Custo (DE).", "Custo (Para).", "Custo - Descrição", "Valor Total do Projeto $.", "Valor Disposto $.", "ETC.", "VAC.", "Cálculo de Retorno", "Racional do retorno"]],
  ["Contrato", ["Pedido / Contrato", "Valor do Pedido $", "O Contrato já foi aditivado?", "Valor do Aditivo Realizado $", "% do Contrato pós Mudança", "É uma nova aquisição para o projeto?"]],
  ["Prazo", ["Tempo / Prazo", "Atividade afetada", "Data linha de base", "DLB-Descrição", "Nova Data", "Caminho crítico", "Inicio", "Encerramento"]],
  ["Qualidade", ["Qualidade", "Fase de impacto na qualidade 1", "Fase de impacto na qualidade 2", "FIQ - Descrição"]],
  ["Escopo", ["Escopo - Comentários", "Atual", "Esperado após a mudança"]],
  ["Aprovação", ["Coordenador de Engenharia", "Coordenador de Projeto PMO", "Gerente de Engenharia", "Assinatura"]],
]

/** Blocos com os campos preenchidos, na ordem do formulário; o que não estiver nas listas (campo novo) vai em "Outros". */
export function blocosDaSm(campos: Record<string, string>): { titulo: string; linhas: [string, string][] }[] {
  const usados = new Set<string>()
  const out = BLOCOS.map(([titulo, nomes]) => ({
    titulo,
    linhas: nomes.filter(n => campos[n]?.trim()).map(n => { usados.add(n); return [n, campos[n]] as [string, string] }),
  }))
  const outros = Object.entries(campos).filter(([k, v]) => !usados.has(k) && v?.trim())
  if (outros.length) out.push({ titulo: "Outros", linhas: outros })
  return out.filter(b => b.linhas.length)
}

/** Campos que a lista de SMs mostra na linha (resumo); o detalhe abre os blocos. */
export const resumoSm = (campos: Record<string, string> = {}) => ({
  titulo: campos["Título"],
  valor: campos["Valor da Mudanca $."] ?? campos["Valor da Mudança $"],
  novaData: campos["Nova Data"],
})
