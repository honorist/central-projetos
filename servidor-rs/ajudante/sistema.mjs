// Ajudante das rotas do sistema (servidor-rs/src/rotas/sistema.rs): a configuração pública, a saúde das coletas,
// as séries da Hoje e o diagnóstico deste PC, no mesmo código do Node. O Rust manda o que é dele (o histórico das
// execuções, o status das integrações, os projetos do banco); os snapshots são lidos da pasta de dados pelo armazém.
//   { acao: "config" }                                         -> configPublica(obterConfig())
//   { acao: "saude", dados, historico, duracoes, status }      -> saude(...)
//   { acao: "series-greendocs", dados, projetos }              -> serieDocsParados(...)
//   { acao: "series-sap", dados }                              -> serieSap(...)
//   { acao: "diagnostico", dados, porta }                      -> diagnosticar(...) com o resumo do cofre

import { atender } from "./comum.mjs"

/** O armazém do Node na pasta de dados só para os snapshots; status e projetos vêm do Rust. */
async function armazemDe(p) {
  const { criarArmazem } = await import("../../server/armazem.mjs")
  const base = criarArmazem(p.dados)
  return {
    raiz: p.dados,
    historico: base.historico,
    snapshot: base.snapshot,
    status: async () => p.status ?? base.status(),
    listar: async colecao => ({ registros: colecao === "projetos" ? (p.projetos ?? []) : [], conflitos: [] }),
  }
}

await atender(async p => {
  switch (p.acao) {
    case "config": {
      const { configPublica, obterConfig } = await import("../../server/config.mjs")
      return configPublica(obterConfig())
    }
    case "saude": {
      const { saude } = await import("../../server/series.mjs")
      return saude(await armazemDe(p), p.historico ?? [], p.duracoes ?? {})
    }
    case "series-greendocs": {
      const { serieDocsParados } = await import("../../server/series.mjs")
      return serieDocsParados(await armazemDe(p))
    }
    case "series-sap": {
      const { serieSap } = await import("../../server/series.mjs")
      return serieSap(await armazemDe(p))
    }
    case "diagnostico": {
      const { criarCofre } = await import("../../server/cofre.mjs")
      const { diagnosticar } = await import("../../scripts/diagnostico.mjs")
      const cofre = await criarCofre().resumo().catch(() => null)
      return diagnosticar({ dados: p.dados, cofre, porta: p.porta })
    }
    default:
      throw new Error(`ação desconhecida: ${p.acao}`)
  }
})
