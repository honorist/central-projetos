// Login da Central (29/11/2026): o usuário como a API devolve e as regras da tela (sem fetch aqui).
// 03/12/2026: papel "leitor" (Só lê), telas liberadas por usuário e a marca de compra no Zeev.

export type Papel = "master" | "editor" | "leitor"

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
  /** Telas do menu liberadas (ids); sem a lista, todas. */
  abas?: string[]
  /** Pode montar compras no Zeev (o master sempre pode). */
  podeComprarZeev?: boolean
}

type ComPapel = Pick<Usuario, "papel"> & Partial<Pick<Usuario, "abas" | "podeComprarZeev">>

export const SENHA_MINIMA = 8

/** Só o master gerencia os usuários e as senhas dos sistemas. */
export function eMaster(u?: Pick<Usuario, "papel">): boolean {
  return u?.papel === "master"
}

/** O leitor só lê; o servidor recusa as escritas dele (403). */
export const podeEditar = (u?: Pick<Usuario, "papel">) => u?.papel !== "leitor"

/** A tela aparece no menu deste usuário? Sem usuário ainda (carregando), mostra. */
export function abaLiberada(u: ComPapel | undefined, id: string): boolean {
  if (!u || u.papel === "master" || !u.abas) return true
  return u.abas.includes(id)
}

/** A primeira tela liberada, na ordem do menu (para onde vai quem abriu uma tela fechada). */
export function primeiraAbaLiberada(u: ComPapel | undefined, idsDoMenu: readonly string[]): string {
  return idsDoMenu.find(id => abaLiberada(u, id)) ?? idsDoMenu[0]
}

/** Mesma regra do servidor (server/permissoes.mjs). */
export const podeComprarZeev = (u?: ComPapel | null) => u?.papel === "master" || u?.podeComprarZeev === true

/** O que está errado na senha nova ("" quando pode gravar). */
export function problemaDaSenha(senha: string, repetir: string): string {
  if (senha.length < SENHA_MINIMA) return `A senha precisa ter pelo menos ${SENHA_MINIMA} caracteres`
  if (senha !== repetir) return "As duas senhas não são iguais"
  return ""
}

export const ROTULO_PAPEL: Record<Papel, string> = { master: "Master", editor: "Edita tudo", leitor: "Só lê" }

/** Telas que o master libera por usuário: as mesmas do menu (src/App.tsx) e do servidor (ABAS_CENTRAL). */
export const TELAS_MENU: readonly { id: string; rotulo: string; grupo: string }[] = [
  { id: "hoje", rotulo: "Hoje", grupo: "Início" },
  { id: "projetos", rotulo: "Projetos", grupo: "Projetos" },
  { id: "estudos", rotulo: "Estudos", grupo: "Projetos" },
  { id: "documentos", rotulo: "Documentos", grupo: "Documentos" },
  { id: "status", rotulo: "Status Engenharia", grupo: "Documentos" },
  { id: "zeev", rotulo: "Zeev", grupo: "Compras e contratos" },
  { id: "financeiro", rotulo: "Financeiro", grupo: "Compras e contratos" },
  { id: "terceiros", rotulo: "Rainbow", grupo: "Compras e contratos" },
  { id: "demandas", rotulo: "Demandas", grupo: "Compras e contratos" },
  { id: "alocados", rotulo: "Alocados", grupo: "Equipe" },
  { id: "tarefas", rotulo: "Tarefas", grupo: "Meu dia" },
  { id: "reunioes", rotulo: "Mapa mental", grupo: "Meu dia" },
  { id: "integracoes", rotulo: "Integrações", grupo: "Config" },
]
