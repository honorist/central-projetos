// Página da pessoa, aberta pelo endereço #/pessoa/<id>: quem é (cadastro) e tudo o que as outras telas
// já têm dela: projetos, RCs esperando a liberação dela, documentos com ela, Zeev com ela, OS dos
// Alocados, tarefas e reuniões. Cada linha leva ao item. Só leitura: o cadastro se edita em Projetos > Pessoas.

import { useMemo } from "react"
import { useCentral } from "@/store/useCentral"
import { doQueAPessoaParticipa } from "@/lib/pessoaPagina"
import { rotaDoc, rotaOs } from "@/lib/links"
import { data } from "@/lib/format"
import { PainelLateral, SecaoPainel } from "./PainelLateral"
import { Elo, LinkProjeto, LinkRc, LinkZeev } from "./Links"

const LIMITE = 30

export function PainelPessoa({ id, onFechar }: { id: string; onFechar: () => void }) {
  const pessoas = useCentral(s => s.pessoas)
  const projetos = useCentral(s => s.projetos)
  const snaps = useCentral(s => s.snaps)
  const tarefas = useCentral(s => s.tarefas)
  const notas = useCentral(s => s.notas)
  const pessoa = pessoas.find(p => p.id === id)
  const d = useMemo(() => (pessoa ? doQueAPessoaParticipa(pessoa, { pessoas, projetos, snaps, tarefas, notas }) : null), [pessoa, pessoas, projetos, snaps, tarefas, notas])
  if (!pessoa || !d) {
    return (
      <PainelLateral onFechar={onFechar} titulo="Pessoa" subtitulo="Não está no cadastro">
        <p className="text-sm text-muted-foreground">Esta pessoa não está (ou não está mais) no cadastro. <a href="#/projetos/pessoas" className="text-primary underline">Abrir Projetos, Pessoas</a></p>
      </PainelLateral>
    )
  }
  const nada = !d.projetos.length && !d.rcs.length && !d.docs.length && !d.zeev.length && !d.os.length && !d.tarefas.length && !d.notas.length
  const resto = (n: number) => n > LIMITE && <p className="mt-1 text-xs text-muted-foreground">e mais {n - LIMITE}</p>
  return (
    <PainelLateral onFechar={onFechar} titulo={pessoa.nome}
      subtitulo={[pessoa.cargo, pessoa.divisao, pessoa.empresa, pessoa.email].filter(Boolean).join(" · ") || "sem cargo, divisão, empresa e e-mail no cadastro"}
      acoes={<a href="#/projetos/pessoas" className="self-center text-xs font-normal text-primary hover:underline">editar no cadastro</a>}>
      {pessoa.outrosNomes?.length ? <p className="text-xs text-muted-foreground">Também aparece como: {pessoa.outrosNomes.join(", ")}</p> : null}
      {nada && <p className="text-sm text-muted-foreground">Nenhuma tela da Central tem algo ligado a esta pessoa hoje.</p>}
      {d.projetos.length > 0 && (
        <SecaoPainel titulo={`Projetos (${d.projetos.length})`}>
          <ul className="space-y-1">
            {d.projetos.map(({ projeto, como }) => <li key={projeto.id}><LinkProjeto id={projeto.id} className="font-semibold" /> <span className="text-xs text-muted-foreground">· {como}</span></li>)}
          </ul>
        </SecaoPainel>
      )}
      {d.rcs.length > 0 && (
        <SecaoPainel titulo={`RCs esperando a liberação dela (${d.rcs.length})`}>
          <ul className="space-y-1">
            {d.rcs.map(r => <li key={`${r.rc}-${r.item ?? ""}`}><LinkRc rc={r.rc} className="font-mono text-xs font-semibold">RC {r.rc}</LinkRc> {r.descricao} <span className="text-xs text-muted-foreground">· {r.aguardando}</span></li>)}
          </ul>
        </SecaoPainel>
      )}
      {d.zeev.length > 0 && (
        <SecaoPainel titulo={`Zeev com ela (${d.zeev.length})`}>
          <ul className="space-y-1">
            {d.zeev.slice(0, LIMITE).map(z => <li key={z.id}><LinkZeev id={z.id}><b>#{z.id}</b> {(z.descritivo || z.titulo || z.processo || "").split("\n")[0]}</LinkZeev> <span className="text-xs text-muted-foreground">· {z.etapa}</span></li>)}
          </ul>
          {resto(d.zeev.length)}
        </SecaoPainel>
      )}
      {d.docs.length > 0 && (
        <SecaoPainel titulo={`Documentos com ela no GreenDocs (${d.docs.length})`}>
          <ul className="space-y-1">
            {d.docs.slice(0, LIMITE).map((x, i) => (
              <li key={`${x.item}|${x.rev ?? ""}|${i}`}>
                {x.docId ? <Elo rota={rotaDoc(x.docId)} className="font-mono text-xs font-semibold">{x.item}</Elo> : <span className="font-mono text-xs font-semibold">{x.item}</span>}
                {x.rev ? ` rev ${x.rev}` : ""} {x.titulo} <span className="text-xs text-muted-foreground">· {x.etapa}{x.desde ? ` desde ${data(x.desde)}` : ""}</span>
              </li>
            ))}
          </ul>
          {resto(d.docs.length)}
        </SecaoPainel>
      )}
      {d.os.length > 0 && (
        <SecaoPainel titulo={`OS dos Alocados (${d.os.length})`}>
          <ul className="space-y-1">
            {d.os.map(a => <li key={a.id}><Elo rota={rotaOs(a.id)}><b>{a.id}</b> {a.nome}</Elo> <span className="text-xs text-muted-foreground">· {a.status ?? "sem status"}{a.projetista ? ` · ${a.projetista}` : ""}</span></li>)}
          </ul>
        </SecaoPainel>
      )}
      {d.tarefas.length > 0 && (
        <SecaoPainel titulo={`Tarefas abertas (${d.tarefas.length})`}>
          <ul className="space-y-1">
            {d.tarefas.map(t => (
              <li key={t.id}>
                <Elo rota={t.projetoId ? `/projeto/${t.projetoId}/tarefas` : "/tarefas"}>{t.titulo}</Elo>
                <span className="text-xs text-muted-foreground"> · {t.status}{t.prazo ? ` · prazo ${data(t.prazo)}` : ""}</span>
              </li>
            ))}
          </ul>
        </SecaoPainel>
      )}
      {d.notas.length > 0 && (
        <SecaoPainel titulo={`Reuniões e notas (${d.notas.length})`}>
          <ul className="space-y-1">
            {d.notas.slice(0, LIMITE).map(n => <li key={n.id}><span className="text-xs tabular-nums text-muted-foreground">{data(n.data)}</span> <Elo rota={`/reunioes/${n.id}`}>{n.titulo}</Elo></li>)}
          </ul>
          {resto(d.notas.length)}
        </SecaoPainel>
      )}
    </PainelLateral>
  )
}
