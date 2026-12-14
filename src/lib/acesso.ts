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
export const IDS_TELAS = ["hoje", "projetos", "estudos", "documentos", "status", "zeev", "financeiro", "terceiros", "demandas", "alocados", "orientacoes", "tarefas", "reunioes", "integracoes"] as const
export type IdTela = (typeof IDS_TELAS)[number]

// Fonte única das telas do menu (04/12/2026): o App monta as abas daqui e o servidor é conferido por teste.
// Cinco destinos: Hoje, Projetos, Acompanhar (as listas que cruzam projetos), Anotações e Configurar.
// O grupo de cada tela é o destino dela no menu lateral (lib/menuLateral, que também tem as seções de Acompanhar).
export const TELAS_MENU: readonly { id: IdTela; rotulo: string; grupo: string; atalho?: string }[] = [
  { id: "hoje", rotulo: "Hoje", grupo: "Hoje", atalho: "h" },
  { id: "projetos", rotulo: "Projetos", grupo: "Projetos", atalho: "p" },
  { id: "estudos", rotulo: "Estudos", grupo: "Projetos", atalho: "e" },
  { id: "documentos", rotulo: "GreenDocs", grupo: "Acompanhar", atalho: "d" },
  { id: "status", rotulo: "Status Engenharia", grupo: "Acompanhar", atalho: "s" },
  { id: "zeev", rotulo: "Zeev", grupo: "Acompanhar", atalho: "z" },
  { id: "financeiro", rotulo: "Financeiro", grupo: "Acompanhar", atalho: "f" },
  { id: "terceiros", rotulo: "Rainbow", grupo: "Acompanhar", atalho: "r" },
  { id: "demandas", rotulo: "Demandas", grupo: "Acompanhar" },
  { id: "alocados", rotulo: "Alocados", grupo: "Acompanhar", atalho: "a" },
  // páginas públicas de crachá e de visita e os pedidos de visita (07/12/2026)
  { id: "orientacoes", rotulo: "Orientações", grupo: "Acompanhar", atalho: "o" },
  { id: "tarefas", rotulo: "Tarefas", grupo: "Hoje", atalho: "t" },
  { id: "reunioes", rotulo: "Mapa mental", grupo: "Anotações", atalho: "m" },
  { id: "integracoes", rotulo: "Configurar", grupo: "Configurar", atalho: "i" },
]

/** Atalho "g" + letra de cada tela (g h = Hoje), do mesmo registro do menu. */
export const ATALHO_TELA: Record<string, IdTela> = Object.fromEntries(TELAS_MENU.flatMap(t => (t.atalho ? [[t.atalho, t.id]] : [])))
/** O que a busca oferece em "Ir para": as telas do menu e as duas visões de Projetos que têm endereço próprio. */
export const TELAS_BUSCA: readonly { rota: string; rotulo: string; id: IdTela }[] = TELAS_MENU.flatMap(t => [
  { rota: t.id, rotulo: t.rotulo, id: t.id },
  ...(t.id === "projetos" ? [{ rota: "projetos/report", rotulo: "Report mensal", id: t.id }, { rota: "projetos/pessoas", rotulo: "Pessoas", id: t.id }] : []),
])
