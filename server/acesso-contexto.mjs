// Usuário da requisição em andamento (para a auditoria saber quem fez a mudança).
import { AsyncLocalStorage } from "node:async_hooks"

const armazem = new AsyncLocalStorage()

export function comUsuario(usuario, fn) {
  return armazem.run(usuario, fn)
}

export function usuarioAtual() {
  return armazem.getStore()
}
