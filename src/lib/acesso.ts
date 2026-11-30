// Login da Central (29/11/2026): o usuário como a API devolve e as regras da tela (sem fetch aqui).

export type Papel = "master" | "editor"

/** O usuário público da API (sem hash nem sal). */
export interface Usuario {
  id: string
  email: string
  nome: string
  papel: Papel
  ativo: boolean
  trocarSenha: boolean
  criadoEm: string
  ultimoAcesso?: string
}

export const SENHA_MINIMA = 8

/** Só o master gerencia os usuários e as senhas dos sistemas. */
export function eMaster(u?: Pick<Usuario, "papel">): boolean {
  return u?.papel === "master"
}

/** O que está errado na senha nova ("" quando pode gravar). */
export function problemaDaSenha(senha: string, repetir: string): string {
  if (senha.length < SENHA_MINIMA) return `A senha precisa ter pelo menos ${SENHA_MINIMA} caracteres`
  if (senha !== repetir) return "As duas senhas não são iguais"
  return ""
}

export const ROTULO_PAPEL: Record<Papel, string> = { master: "Master", editor: "Edita tudo" }
