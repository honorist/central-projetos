// Listas do servidor Node copiadas para a suíte de contrato: a suíte não importa código de server/ (o Node sai na
// etapa 9 e a suíte continua julgando o Rust). listas.test.mjs confere que a cópia está igual enquanto server/ existir.

/** As coleções genéricas do armazém (COLECOES de server/armazem.mjs): as rotas /api/:colecao só valem para elas. */
export const COLECOES = ["projetos", "tarefas", "notas", "pessoas", "visoes", "descartes", "semanas", "fixados", "clientes", "reports", "gestaofel", "apps", "cobrancas", "orientacoes", "visitas"]

/** Sistemas do cofre que só existem no PC Windows (soPc em SISTEMAS_COFRE de server/cofre.mjs). */
export const SISTEMAS_SO_PC = ["ponte"]
