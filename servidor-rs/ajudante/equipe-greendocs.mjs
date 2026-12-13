// Ajudante das equipes pelo GreenDocs (servidor-rs/src/coleta/equipe.rs): roda o sincronizarEquipesGd do Node com um
// armazém que só anota. { projetos, pessoas, snapshot } -> { ops, resumo }: ops são as gravações na ordem em que o
// Node as faria (pessoa nova com um id provisório "novo:N", que não é id válido do banco; projeto com a versão lida);
// o Rust grava no banco nessa ordem e troca os ids provisórios pelos de verdade. O `auditar` do Node vem logo depois
// da gravação do projeto: vira `auditoria: { acao, detalhe }` nessa op, que o Rust registra depois de gravá-la.

import { atender } from "./comum.mjs"

await atender(async ({ projetos, pessoas, snapshot }) => {
  const { sincronizarEquipesGd } = await import("../../server/equipe-greendocs.mjs")
  const { projetoAtivo } = await import("../../server/projetos-ativos.mjs")
  const ops = []
  let n = 0
  const armazem = {
    listar: async colecao => ({ registros: colecao === "projetos" ? projetos ?? [] : colecao === "pessoas" ? pessoas ?? [] : [], conflitos: [] }),
    salvar: async (colecao, dados, versao) => {
      if (colecao === "pessoas" && !dados.id) {
        const id = `novo:${++n}`
        ops.push({ colecao, id, dados })
        return { ...dados, id }
      }
      ops.push({ colecao, dados, ...(versao === undefined ? {} : { versao }) })
      return dados
    },
  }
  const auditar = (acao, detalhe) => { ops[ops.length - 1].auditoria = { acao, detalhe } }
  const resumo = await sincronizarEquipesGd(armazem, snapshot, { ativo: projetoAtivo, auditar })
  return { ops, resumo }
})
