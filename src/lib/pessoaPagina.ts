// O que a Central já tem de uma pessoa do cadastro, juntando as telas: projetos, RCs aguardando
// liberação dela, documentos com ela, solicitações do Zeev com ela, OS dos Alocados, tarefas e reuniões.
// Quem é quem sai do acharPessoa (lib/pessoas): o mesmo casamento de nomes que o resto da Central usa.

import type { AlocadoProjeto, GdItem, Nota, Pessoa, Projeto, SapRc, Snapshots, Tarefa, ZeevItem } from "./tipos"
import { acharPessoa } from "./pessoas"
import { ignorado } from "./zeev"

export interface DaPessoa {
  /** como: a função na equipe do projeto ou "responsável" (campo do cabeçalho do projeto) */
  projetos: { projeto: Projeto; como: string }[]
  /** RCs abertas em que a próxima liberação é dela */
  rcs: SapRc[]
  /** documentos do GreenDocs que estão com ela */
  docs: GdItem[]
  /** solicitações do Zeev em aberto que estão com ela */
  zeev: ZeevItem[]
  /** OS dos Alocados em que é a solicitante da empresa ou a projetista */
  os: AlocadoProjeto[]
  /** tarefas abertas em que é a responsável */
  tarefas: Tarefa[]
  /** reuniões e notas em que está nos participantes, da mais recente para a mais antiga */
  notas: Nota[]
}

export function doQueAPessoaParticipa(pessoa: Pessoa, d: { pessoas: Pessoa[]; projetos: Projeto[]; snaps: Pick<Snapshots, "sap" | "greendocs" | "zeev" | "alocados">; tarefas: Tarefa[]; notas: Nota[] }): DaPessoa {
  const visto = new Map<string, boolean>()
  /** o texto (nome, "GE com Fulano", vários nomes separados por vírgula) cita esta pessoa */
  const eEla = (texto?: string) => {
    if (!texto) return false
    let r = visto.get(texto)
    if (r === undefined) {
      r = acharPessoa(texto, d.pessoas)?.id === pessoa.id || texto.split(/[,;]/).some(n => acharPessoa(n, d.pessoas)?.id === pessoa.id)
      visto.set(texto, r)
    }
    return r
  }
  const projetos: DaPessoa["projetos"] = []
  for (const p of d.projetos) {
    if (p.arquivado) continue
    const m = p.equipe?.find(x => x.pessoaId === pessoa.id)
    if (m) projetos.push({ projeto: p, como: m.funcao || "equipe" })
    else if (eEla(p.responsavel)) projetos.push({ projeto: p, como: "responsável" })
  }
  const z = d.snaps.zeev
  const porId = new Map<string, ZeevItem>()
  for (const s of [...(z?.historico ?? []), ...(z?.solicitacoes ?? []), ...(z?.tarefas ?? [])]) if (!porId.has(s.id)) porId.set(s.id, s)
  const al = d.snaps.alocados
  return {
    projetos,
    rcs: (d.snaps.sap?.rcs ?? []).filter(r => !r.eliminada && !r.pedido && eEla(r.aguardando)),
    docs: (d.snaps.greendocs?.itens ?? []).filter(x => eEla(x.comQuem)),
    // rotinas (OPA, acessos de visitante) ficam de fora, como na aba Zeev: decisão do usuário em 11/11/2026
    zeev: [...porId.values()].filter(s => s.aberta !== false && !ignorado(s) && eEla(s.comQuem)),
    os: [...(al?.projetos ?? []), ...(al?.backlog ?? [])].filter(a => eEla(a.responsavelEmpresa) || eEla(a.projetista)),
    tarefas: d.tarefas.filter(t => !t.descartada && t.status !== "Feito" && eEla(t.responsavel)),
    notas: d.notas.filter(n => (n.participantes ?? []).some(eEla)).sort((a, b) => b.data.localeCompare(a.data)),
  }
}
