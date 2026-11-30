// Projeto ativo, uma regra só em todas as telas e somas (decisão do usuário, 29/11/2026): arquivado,
// concluído ou cancelado fica de fora. Os coletores usam a mesma regra (server/projetos-ativos.mjs;
// server/projetos-ativos.test.mjs confere que as duas batem).

import type { Projeto } from "./tipos"

export const projetoAtivo = (p: Pick<Projeto, "arquivado" | "status">) => !p.arquivado && p.status !== "Concluído" && p.status !== "Cancelado"
