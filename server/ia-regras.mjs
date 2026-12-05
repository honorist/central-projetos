// Regras de IA por tarefa (reformulação, 04/12/2026): um lugar só diz quem responde cada coisa.
// Decisão do usuário: texto que vai para outras pessoas sai pelo Claude; o interno e de volume, pelo Groq (grátis).
// Onde não há Claude Code instalado (nuvem, PC de outra pessoa), a tarefa do Claude cai no Groq: sem chave paga.
// A Análise de riscos (APP) usa o Fable com esforço baixo. A nova compra do Zeev continua só no Groq
// (pedido de 03/12/2026: "independente do Claude").

/** motor: quem responde primeiro. modelo e esforco: só para o Claude. soGroq: sem a chave do Groq, é erro. */
export const REGRAS_IA = Object.freeze({
  cobranca: { motor: "claude", modelo: "claude-sonnet-5-5" },
  "resposta-email": { motor: "claude", modelo: "claude-sonnet-5-5" },
  diretoria: { motor: "claude", modelo: "claude-opus-5-5" },
  demandas: { motor: "claude", modelo: "claude-haiku-5-5" },
  riscos: { motor: "claude", modelo: "claude-fable-5-2", esforco: "low" },
  "resumo-fast": { motor: "groq" },
  notas: { motor: "groq" },
  "zeev-compra": { motor: "groq", soGroq: true },
})

/** Regra da tarefa; a que não está na tabela vale como interna (Groq). */
export const regraDaTarefa = tarefa => REGRAS_IA[tarefa] ?? { motor: "groq" }
