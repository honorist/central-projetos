// Listas fixas do projeto (fases, status, prioridades, áreas). Uma fonte só: o front
// (src/lib/tipos.ts) e o servidor (server/esquema.mjs) importam daqui. Sem imports.

export const FASES = ["Ideia", "FEL 1", "FEL 2", "FEL 3", "Execução", "Comissionamento", "Encerrado"] as const
export const STATUS_PROJETO = ["Planejado", "Em andamento", "Atenção", "Parado", "Concluído", "Cancelado"] as const
export const PRIORIDADES = ["Alta", "Média", "Baixa"] as const
export const STATUS_TAREFA = ["A fazer", "Fazendo", "Aguardando", "Feito"] as const
/** Áreas antigas do organograma do projeto (ficam só para ler dados gravados antes da divisão). */
export const AREAS_EQUIPE = ["Engenharia", "Operação", "Manutenção", "Segurança"] as const
