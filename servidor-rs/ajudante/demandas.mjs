// Ajudante do sistema de demandas (server/demandas.mjs): o servidor em Rust roteia, fala com a ponte (sessão, criar,
// detalhe e editar só rodam no PC do trabalho) e grava os vínculos; aqui roda o "Melhorar com Claude" da descrição,
// no mesmo código de server/ (pedido, regra da tarefa `demandas` e limpeza da resposta). Só devolve a sugestão:
// nada é gravado no sistema de demandas.
//   { acao: "melhorar", dados, campos } -> { descricao }

import { atender } from "./comum.mjs"
import { desviarUso } from "./uso-ia.mjs"

await atender(async p => {
  // o cofre e o uso da IA olham CENTRAL_DADOS ao carregar; o Rust passa a pasta que ele usa
  if (p.dados) process.env.CENTRAL_DADOS = p.dados
  if (p.acao === "melhorar") {
    await desviarUso()
    const { perguntarTarefa } = await import("../../server/ia-padrao.mjs")
    const { criarDemandas } = await import("../../server/demandas.mjs")
    // o mesmo perguntar do server/server.mjs (Claude, tarefa demandas, até 5 min)
    const demandas = criarDemandas({ dados: p.dados, perguntar: pedido => perguntarTarefa("demandas", pedido, 300000) })
    return demandas.melhorar(p.campos)
  }
  throw new Error(`Ação desconhecida: ${p.acao}`)
})
