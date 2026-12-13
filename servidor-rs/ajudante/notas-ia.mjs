// Ajudante das notas com IA e Outlook: o servidor em Rust lê e grava o banco, e a parte que pede à IA (Groq ou o
// Claude do PC) e a que cria o rascunho no Outlook roda aqui, no mesmo código de server/ (sem cópia do prompt nem
// da leitura da resposta). Só rascunho: nunca envia. O uso da IA volta na resposta (uso-ia.mjs).
//   { acao: "organizar", dados, texto, data, projeto, pessoas }  -> { decisoes, combinados, riscos }
//   { acao: "etiquetar", dados, nota, tagsDasNotas }             -> o registro da nota com as tags novas (a gravação é do Rust)
//   { acao: "rascunho", dados, nota }                            -> { ok, para }

import { atender } from "./comum.mjs"
import { desviarUso } from "./uso-ia.mjs"

await atender(async p => {
  // o cofre e o uso da IA olham CENTRAL_DADOS ao carregar; o Rust passa a pasta que ele usa
  if (p.dados) process.env.CENTRAL_DADOS = p.dados
  // organizar e etiquetar perguntam à IA: o uso contado volta ao Rust, que soma no ia-uso sem corrida
  if (p.acao !== "rascunho") await desviarUso()
  if (p.acao === "organizar") {
    const { lerOrganizacao, pedidoOrganizar } = await import("../../server/notas-organizar.mjs")
    const { perguntarTarefa } = await import("../../server/ia-padrao.mjs")
    const pedido = pedidoOrganizar(p.texto, { data: p.data, projeto: p.projeto ?? "", pessoas: p.pessoas ?? [] })
    return lerOrganizacao(await perguntarTarefa("notas", pedido, 120000), p.texto, p.data)
  }
  if (p.acao === "etiquetar" || p.acao === "rascunho") {
    const { criarAtas } = await import("../../server/atas.mjs")
    let gravado = null
    const atas = criarAtas({
      armazem: {
        obter: async () => p.nota,
        listar: async () => ({ registros: (p.tagsDasNotas ?? []).map(tags => ({ tags })) }),
        salvar: async (_colecao, dados) => { gravado = dados; return dados },
      },
    })
    if (p.acao === "rascunho") return atas.rascunhoAta(p.nota.id)
    await atas.etiquetar(p.nota.id)
    return gravado
  }
  throw new Error(`Ação desconhecida: ${p.acao}`)
})
