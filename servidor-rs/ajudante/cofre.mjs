// Ajudante do cofre das credenciais (servidor-rs/src/rotas/credenciais.rs): o mesmo cofre de server/cofre.mjs, com o
// ambiente do servidor (CENTRAL_LOCAL, CENTRAL_COFRE, CENTRAL_COFRE_COMPARTILHADO, CENTRAL_DADOS). Cada processo
// é um pedido só: a trava das gravações fica no Rust (a do Node vale só dentro de um processo).
// As senhas chegam só pelo stdin e nunca saem daqui em texto: nem na resposta, nem no stderr, nem na mensagem de erro.
//   { acao: "resumo" }                     -> cofre.resumo()
//   { acao: "gravar", id, valores }        -> cofre.salvar(id, valores)
//   { acao: "apagar", id }                 -> cofre.apagar(id)
//   { acao: "exportar", senha }            -> cofre.exportar(senha)
//   { acao: "importar", senha, arquivo }   -> cofre.importar(senha, arquivo)
//   { acao: "testar", id }                 -> testarCredencial(id, cofre.ambiente(id))
//   { acao: "backup-semanal" }             -> o nome do arquivo novo do backup semanal, ou null

import path from "node:path"
import { atender } from "./comum.mjs"

// o stderr não leva nada de quem importamos (um aviso poderia citar um valor): o Rust só lê o stderr quando o
// ajudante quebra, e mesmo assim não o mostra
console.error = console.warn = () => {}

const CURTA = "Use uma senha de backup com pelo menos 8 caracteres."

await atender(async p => {
  const { criarCofre, backupSemanal } = await import("../../server/cofre.mjs")
  const cofre = criarCofre()
  switch (p.acao) {
    case "resumo":
      return cofre.resumo()
    case "gravar":
      return cofre.salvar(p.id, p.valores)
    case "apagar":
      return cofre.apagar(p.id)
    case "exportar":
      // senha que não é texto: no Node o erro do scrypt citaria o valor recebido (um número, por exemplo)
      if (p.senha && typeof p.senha !== "string") throw new Error(CURTA)
      return cofre.exportar(p.senha)
    case "importar":
      return cofre.importar(p.senha, p.arquivo)
    case "testar": {
      const { testarCredencial } = await import("../../server/cofre-teste.mjs")
      return testarCredencial(p.id, await cofre.ambiente(p.id))
    }
    case "backup-semanal": {
      const arq = await backupSemanal(cofre)
      return arq ? path.basename(arq) : null
    }
    default:
      throw new Error(`ação desconhecida: ${p.acao}`)
  }
})
