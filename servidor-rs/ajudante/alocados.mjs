// Ajudante do portal dos Alocados (servidor-rs/src/rotas/alocados.rs): o mesmo server/alocados-portal.mjs das rotas
// do Node, um pedido por processo.
//   { acao: "opcoes" }                -> opcoesPortal()
//   { acao: "ler", os }               -> lerOs(os)
//   { acao: "campos", os, campos }    -> alterarCampos(os, campos)
//   { acao: "status", os, status }    -> alterarStatus(os, status)
// O erro sai com a mensagem do portal (o Rust decide entre 400 e 502 por ela). Não abre o cofre: o portal usa só a
// configuração e as variáveis ALOCADOS_* do ambiente do servidor.

import { atender } from "./comum.mjs"

await atender(async p => {
  const portal = await import("../../server/alocados-portal.mjs")
  switch (p.acao) {
    case "opcoes":
      return portal.opcoesPortal()
    case "ler":
      return portal.lerOs(p.os)
    case "campos":
      return portal.alterarCampos(p.os, p.campos)
    case "status":
      return portal.alterarStatus(p.os, p.status)
    default:
      throw new Error(`ação desconhecida: ${p.acao}`)
  }
})
