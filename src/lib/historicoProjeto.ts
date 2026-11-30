// Como o Histórico do projeto escreve o que mudou entre duas versões. Lista de textos vira "a, b"; lista de
// objetos e objeto viram o JSON (antes saía "[object Object]"); a equipe é dita em palavras: quem entrou,
// quem saiu, quem mudou de função e quem mudou a quem responde.

interface Membro { pessoaId: string; funcao?: string; reportaA?: string }

export function valorDoHistorico(v: unknown): string {
  if (v === undefined || v === null || v === "") return "vazio"
  if (Array.isArray(v)) return v.map(x => (x && typeof x === "object" ? JSON.stringify(x) : String(x))).join(", ") || "vazio"
  return typeof v === "object" ? JSON.stringify(v) : String(v)
}

export function mudancaDaEquipe(de: unknown, para: unknown, pessoas: { id: string; nome: string }[]): string {
  const lista = (x: unknown) => (Array.isArray(x) ? (x as Membro[]).filter(m => m && typeof m.pessoaId === "string") : [])
  const antes = new Map(lista(de).map(m => [m.pessoaId, m])), depois = new Map(lista(para).map(m => [m.pessoaId, m]))
  const nome = (id: string) => pessoas.find(p => p.id === id)?.nome ?? "pessoa fora do cadastro"
  const entrou = [...depois.values()].filter(m => !antes.has(m.pessoaId)).map(m => `${nome(m.pessoaId)}${m.funcao ? ` (${m.funcao})` : ""}`)
  const saiu = [...antes.keys()].filter(id => !depois.has(id)).map(nome)
  const ficaram = [...depois.values()].filter(m => antes.has(m.pessoaId))
  const funcao = ficaram.filter(m => (antes.get(m.pessoaId)!.funcao ?? "") !== (m.funcao ?? ""))
    .map(m => `${nome(m.pessoaId)} (${antes.get(m.pessoaId)!.funcao || "sem função"} → ${m.funcao || "sem função"})`)
  const chefe = ficaram.filter(m => (antes.get(m.pessoaId)!.reportaA ?? "") !== (m.reportaA ?? "")).map(m => nome(m.pessoaId))
  const partes = [
    entrou.length && `entrou: ${entrou.join(", ")}`, saiu.length && `saiu: ${saiu.join(", ")}`,
    funcao.length && `mudou de função: ${funcao.join(", ")}`, chefe.length && `mudou a quem responde: ${chefe.join(", ")}`,
  ].filter(Boolean)
  return partes.join("; ") || "só a ordem mudou"
}

/**
 * Versões a ler para mostrar o que mudou depois da versão `i`: ela e a seguinte (a mais nova compara com o
 * projeto de hoje, que já está na tela). O servidor manda a lista sem os registros; cada um vem sob pedido.
 */
export function versoesParaComparar(lista: { versao: string }[], i: number): string[] {
  return i === 0 ? [lista[0].versao] : [lista[i].versao, lista[i - 1].versao]
}
