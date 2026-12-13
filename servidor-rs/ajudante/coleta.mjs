// Ajudante do orquestrador das coletas (servidor-rs/src/coleta): o que o coletor precisa antes de subir, no mesmo
// código do Node. { tarefa, trava } -> { env, motivo }: env é o ambiente do coletor (o do servidor mais a credencial
// do sistema, pelo cofre e pelo ambienteDoColetor), motivo é o que falta neste PC para ele rodar ("" quando pode).
// Erro do cofre volta como erro (o Rust mostra "Credencial: ..." e marca a coleta como falha).

import { atender } from "./comum.mjs"

await atender(async ({ tarefa, trava }) => {
  const { criarCofre } = await import("../../server/cofre.mjs")
  const { ambienteDoColetor, semPreRequisito } = await import("../../server/atualizacao.mjs")
  const extra = await criarCofre().ambiente(trava)
  const env = ambienteDoColetor(process.env, extra)
  return { env, motivo: semPreRequisito(tarefa, env) }
})
