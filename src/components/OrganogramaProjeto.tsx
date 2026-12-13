// Aba "Equipe" do projeto como quadro por divisão (27/11/2026: o usuário não gostou do organograma
// em árvore embutido nem da lista lateral "Pessoas disponíveis" e escolheu este formato). Uma coluna
// por divisão, cartão com iniciais, função e empresa; o subordinado fica recuado embaixo do chefe,
// sem linhas. Arrastar um cartão para cima de outro muda o chefe; soltar numa coluna muda a divisão
// (que é do cadastro da pessoa). Clique no cartão edita; "+" no topo da coluna abre a busca.
// A equipe continua gravada no projeto (a ata, o report e as cobranças usam).

import { useEffect, useMemo, useRef, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { toast } from "sonner"
import { Check, Network, Plus, Search, UserPlus } from "lucide-react"
import * as api from "@/lib/api"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { useCentral } from "@/store/useCentral"
import { useShallow } from "zustand/react/shallow"
import type { Divisao, MembroEquipe, Pessoa, Projeto } from "@/lib/tipos"
import { useDivisoes } from "@/lib/divisoes"
import { chaveNome } from "@/lib/rede"
import { corDaEmpresa, type MembroComPessoa } from "@/lib/organograma"
import { acharPessoa, divisaoDe, equipeDoProjeto, FUNCOES_EQUIPE, membrosComFuncao, nomesVistosNoProjeto, sugerirDivisao, type PessoaImportada } from "@/lib/pessoas"
import { divisaoDoMembro, iniciais, porChefe, quadroDaEquipe, SEM_DIVISAO, tirarDaEquipe } from "@/lib/quadroEquipe"
import { cn } from "@/lib/utils"

/** Quem pode entrar: pessoa do cadastro, do Organograma geral ou vista nos sistemas do projeto. */
interface Opcao { chave: string; nome: string; cargo?: string; empresa?: string; divisao?: Divisao; email?: string; pessoa?: Pessoa; importada?: PessoaImportada; fonte?: string }

export function OrganogramaProjeto({ p, muda }: { p: Projeto; muda: (x: Partial<Projeto>) => unknown }) {
  const { pessoas, snaps, criar, salvar } = useCentral(useShallow(s => ({ pessoas: s.pessoas, snaps: s.snaps, criar: s.criar, salvar: s.salvar })))
  const { lista: divisoes } = useDivisoes()
  const equipe = useMemo(() => equipeDoProjeto(p, pessoas), [p, pessoas])
  const colunas = useMemo(() => quadroDaEquipe(equipe, divisoes), [equipe, divisoes])
  const vistos = useMemo(() => nomesVistosNoProjeto(p, snaps, pessoas), [p, snaps, pessoas])
  const [arrastando, setArrastando] = useState<string | null>(null)
  const [alvo, setAlvo] = useState<string | null>(null)
  const [editar, setEditar] = useState<string | null>(null)
  const [adicionar, setAdicionar] = useState<{ divisao?: string } | null>(null)
  // a equipe mais nova, para várias inclusões seguidas não gravarem por cima uma da outra
  const equipeAtual = useRef<MembroEquipe[]>(p.equipe ?? [])
  useEffect(() => { equipeAtual.current = p.equipe ?? [] }, [p.equipe])

  // as pessoas do Organograma geral (o mesmo que a importação lê): entram na busca mesmo sem cadastro
  // sem o arquivo a consulta falha e a busca fica só com o cadastro
  const { data: importadas } = useQuery({ queryKey: ["pessoas-importar"], queryFn: api.importarPessoas })
  const doOrganograma = useMemo<PessoaImportada[]>(() => importadas?.pessoas ?? [], [importadas])

  const opcoes = useMemo(() => {
    const lista: Opcao[] = pessoas.map(x => ({ chave: x.id, nome: x.nome, cargo: x.cargo, empresa: x.empresa, divisao: divisaoDe(x), email: x.email, pessoa: x }))
    for (const v of doOrganograma) if (!acharPessoa(v.nome, pessoas)) lista.push({ chave: `org:${v.nome}`, nome: v.nome, cargo: v.cargo, empresa: v.empresa, divisao: v.divisao ?? sugerirDivisao(v), importada: v })
    for (const v of vistos) if (!lista.some(o => chaveNome(o.nome) === chaveNome(v.nome))) lista.push({ chave: `visto:${v.nome}`, nome: v.nome, email: v.email, fonte: v.fonte })
    return lista.sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"))
  }, [pessoas, doOrganograma, vistos])
  const naEquipe = useMemo(() => new Set(equipe.map(m => m.pessoaId)), [equipe])

  async function gravarEquipe(nova: MembroEquipe[]) {
    equipeAtual.current = nova
    await muda({ equipe: nova })
  }

  /** Põe a pessoa na equipe (abaixo do consultor, se houver); quem não está no cadastro é cadastrado. */
  async function pôr(o: Opcao, divisaoDaColuna?: string) {
    const divisao = o.divisao ?? divisaoDaColuna
    let pessoa = o.pessoa
    if (!pessoa) {
      pessoa = (await criar("pessoas", {
        nome: o.nome, ...(o.cargo ? { cargo: o.cargo } : {}), ...(o.empresa ? { empresa: o.empresa } : {}), ...(divisao ? { divisao } : {}),
        origem: o.importada ? "organograma" : "manual", ...(o.email ? { email: o.email.toLowerCase() } : {}), ...(o.importada?.outrosNomes?.length ? { outrosNomes: o.importada.outrosNomes } : {}),
      })) ?? undefined
    } else if (!divisaoDe(pessoa) && divisaoDaColuna) {
      pessoa = (await salvar("pessoas", { ...pessoa, divisao: divisaoDaColuna })) ?? pessoa
    }
    if (!pessoa) return
    const id = pessoa.id
    const membros = equipeAtual.current
    if (membros.some(m => m.pessoaId === id)) return
    const consultor = membrosComFuncao(p, pessoas, /consultor|coordenador do projeto/)[0]
    const nova = [...membros, { pessoaId: id, ...(o.cargo ? { funcao: o.cargo } : {}), ...(consultor && consultor.pessoaId !== id ? { reportaA: consultor.pessoaId } : {}) }]
    // posta à mão de novo: sai da lista de quem não volta pelo GreenDocs
    if (p.equipeRecusados?.includes(id)) { equipeAtual.current = nova; await muda({ equipe: nova, equipeRecusados: p.equipeRecusados.filter(x => x !== id) }) }
    else await gravarEquipe(nova)
    toast.success(`${o.nome} entrou na equipe`)
  }

  const nomeDe = (id: string) => equipe.find(m => m.pessoaId === id)?.pessoa.nome ?? "a pessoa"

  async function soltarNoCartao(chefeId: string) {
    const quem = arrastando
    setArrastando(null); setAlvo(null)
    if (!quem || quem === chefeId) return
    const r = porChefe(equipeAtual.current, quem, chefeId)
    if (typeof r === "string") { toast.error(r); return }
    await gravarEquipe(r)
    toast.success(`${nomeDe(quem)} agora responde a ${nomeDe(chefeId)}`)
  }

  async function soltarNaColuna(divisao: string) {
    const quem = arrastando
    setArrastando(null); setAlvo(null)
    const m = quem ? equipe.find(x => x.pessoaId === quem) : undefined
    if (!m) return
    if (divisaoDoMembro(m) === divisao) {
      // na própria coluna: vai para o topo (fica sem chefe)
      if (!m.reportaA) return
      const r = porChefe(equipeAtual.current, m.pessoaId)
      if (typeof r !== "string") { await gravarEquipe(r); toast.success(`${m.pessoa.nome} ficou no topo, sem chefe`) }
      return
    }
    if (divisao === SEM_DIVISAO) return
    const pessoa = m.pessoa
    await salvar("pessoas", { ...pessoa, divisao })
    toast.success(`${pessoa.nome} passou para ${divisao} (vale no cadastro, para todos os projetos)`)
  }

  // divisão sem ninguém não ocupa coluna: vira etiqueta embaixo, que recebe cartão e abre a busca
  const cheias = colunas.filter(c => c.linhas.length), vazias = colunas.filter(c => !c.linhas.length)
  const membroEditado = editar ? equipe.find(m => m.pessoaId === editar) : undefined

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-sm text-muted-foreground">
          {equipe.length} pessoa(s) na equipe. Arraste um cartão para cima de outro para mudar o chefe, ou para outra coluna para mudar a divisão. Clique no cartão para editar.
        </p>
        <div className="ml-auto flex gap-2">
          <Button size="sm" onClick={() => setAdicionar({})}><UserPlus className="size-4" />Pessoa</Button>
          <Button size="sm" variant="outline" onClick={() => window.open(`/organograma/projeto/${encodeURIComponent(p.id)}`, "_blank")} title="Abre a mesma equipe no desenho do organograma, numa aba só para ele"><Network className="size-4" />Ver em desenho</Button>
        </div>
      </div>

      <div className="flex gap-3 overflow-x-auto pb-2">
        {cheias.map(c => (
          <section key={c.divisao}
            onDragOver={e => { if (arrastando) { e.preventDefault(); setAlvo(`d:${c.divisao}`) } }}
            onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setAlvo(a => (a === `d:${c.divisao}` ? null : a)) }}
            onDrop={e => { e.preventDefault(); void soltarNaColuna(c.divisao) }}
            className={cn("flex min-h-[55vh] w-72 shrink-0 flex-col rounded-xl border bg-muted/40 p-2 transition-colors", alvo === `d:${c.divisao}` && "border-primary bg-[var(--green-050)]")}>
            <header className="mb-2 flex items-center gap-2 px-1">
              <h3 className="min-w-0 flex-1 truncate text-xs font-bold uppercase tracking-wide text-[var(--green-900)]" title={c.divisao}>{c.divisao}</h3>
              <span className="rounded-full bg-background px-2 text-xs font-bold tabular-nums text-muted-foreground">{c.linhas.length}</span>
              {c.divisao !== SEM_DIVISAO && (
                <button type="button" className="rounded-md border bg-background p-1 text-muted-foreground hover:border-primary hover:text-primary" title={`Pôr alguém em ${c.divisao}`} onClick={() => setAdicionar({ divisao: c.divisao })}><Plus className="size-3.5" /></button>
              )}
            </header>
            <div className="flex flex-1 flex-col gap-1.5">
              {c.linhas.map(l => (
                <Cartao key={l.membro.pessoaId} m={l.membro} nivel={l.nivel} chefeFora={l.chefeFora}
                  arrastado={arrastando === l.membro.pessoaId} alvo={alvo === `c:${l.membro.pessoaId}`}
                  aoArrastar={() => setArrastando(l.membro.pessoaId)} aoParar={() => { setArrastando(null); setAlvo(null) }}
                  aoPassar={() => { if (arrastando && arrastando !== l.membro.pessoaId) setAlvo(`c:${l.membro.pessoaId}`) }}
                  aoSoltar={() => void soltarNoCartao(l.membro.pessoaId)} aoAbrir={() => setEditar(l.membro.pessoaId)} />
              ))}
            </div>
          </section>
        ))}
      </div>

      {!cheias.length && <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">Ninguém na equipe ainda. Use o botão Pessoa ou escolha uma divisão abaixo.</p>}
      {vazias.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="text-muted-foreground">Divisões sem ninguém (clique para pôr alguém ou solte um cartão):</span>
          {vazias.map(c => (
            <button key={c.divisao} type="button" onClick={() => setAdicionar({ divisao: c.divisao })}
              onDragOver={e => { if (arrastando) { e.preventDefault(); setAlvo(`d:${c.divisao}`) } }}
              onDragLeave={() => setAlvo(a => (a === `d:${c.divisao}` ? null : a))}
              onDrop={e => { e.preventDefault(); void soltarNaColuna(c.divisao) }}
              className={cn("rounded-full border border-dashed px-2.5 py-1 text-muted-foreground hover:border-primary hover:text-primary", alvo === `d:${c.divisao}` && "border-primary bg-[var(--green-050)] text-primary")}>+ {c.divisao}</button>
          ))}
        </div>
      )}

      {adicionar && (
        <DialogAdicionar divisao={adicionar.divisao} opcoes={opcoes} naEquipe={naEquipe}
          aoPor={o => pôr(o, adicionar.divisao)} aoFechar={() => setAdicionar(null)} />
      )}
      {membroEditado && (
        <DialogMembro key={membroEditado.pessoaId} m={membroEditado} equipe={equipe} divisoes={divisoes}
          aoSalvar={async ({ funcao, reportaA, divisao }) => {
            let nova: MembroEquipe[] | string = porChefe(equipeAtual.current, membroEditado.pessoaId, reportaA || undefined)
            if (typeof nova === "string") { toast.error(nova); return false }
            nova = nova.map(x => {
              if (x.pessoaId !== membroEditado.pessoaId) return x
              const novo = { ...x }
              if (funcao.trim()) novo.funcao = funcao.trim(); else delete novo.funcao
              return novo
            })
            await gravarEquipe(nova)
            if (divisao && divisao !== divisaoDe(membroEditado.pessoa)) {
              await salvar("pessoas", { ...membroEditado.pessoa, divisao })
            }
            return true
          }}
          aoTirar={async () => {
            // quem sai não volta sozinho pelo GreenDocs (29/11/2026): fica em equipeRecusados até ser posto de novo à mão
            const nova = tirarDaEquipe(equipeAtual.current, membroEditado.pessoaId)
            equipeAtual.current = nova
            await muda({ equipe: nova, equipeRecusados: [...new Set([...(p.equipeRecusados ?? []), membroEditado.pessoaId])] })
            toast.success(`${membroEditado.pessoa.nome} saiu da equipe e não volta sozinha pelo GreenDocs`)
          }}
          aoFechar={() => setEditar(null)} />
      )}
    </div>
  )
}

function Cartao({ m, nivel, chefeFora, arrastado, alvo, aoArrastar, aoParar, aoPassar, aoSoltar, aoAbrir }: {
  m: MembroComPessoa; nivel: number; chefeFora?: string; arrastado: boolean; alvo: boolean
  aoArrastar: () => void; aoParar: () => void; aoPassar: () => void; aoSoltar: () => void; aoAbrir: () => void
}) {
  const cor = corDaEmpresa(m.pessoa.empresa)
  const funcao = m.funcao ?? m.pessoa.cargo
  return (
    <div role="button" tabIndex={0} draggable
      style={{ marginLeft: Math.min(nivel, 4) * 18 }}
      onDragStart={e => { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", m.pessoaId); aoArrastar() }}
      onDragEnd={aoParar}
      onDragOver={e => { e.preventDefault(); e.stopPropagation(); aoPassar() }}
      onDrop={e => { e.preventDefault(); e.stopPropagation(); aoSoltar() }}
      onClick={aoAbrir} onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); aoAbrir() } }}
      title={`${m.pessoa.nome}${funcao ? `\n${funcao}` : ""}${chefeFora ? `\nResponde a ${chefeFora}` : ""}`}
      className={cn("flex cursor-grab items-center gap-2.5 rounded-lg border bg-card p-2 shadow-sm transition hover:shadow-md active:cursor-grabbing",
        arrastado && "opacity-40", alvo && "ring-2 ring-primary")}>
      <span className="flex size-9 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white" style={{ background: cor.forte }}>{iniciais(m.pessoa.nome)}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold leading-tight">{m.pessoa.nome}</span>
        <span className="block truncate text-xs text-muted-foreground">{funcao || "sem função"}</span>
        {chefeFora && <span className="block truncate text-2xs text-muted-foreground">responde a {chefeFora}</span>}
        {m.origem === "greendocs" && <span className="mt-0.5 inline-block rounded bg-[var(--selo-aviso-fundo)] px-1 text-3xs font-semibold text-[var(--selo-aviso-texto-forte)]" title="Entrou sozinha: está com documento deste projeto no GreenDocs ou já mexeu em um. Ajuste a função e a quem responde.">via GreenDocs</span>}
      </span>
      {m.pessoa.empresa && <span className="shrink-0 rounded px-1.5 py-0.5 text-3xs font-bold" style={{ background: cor.suave, color: cor.forte }}>{m.pessoa.empresa}</span>}
    </div>
  )
}

/** Busca de quem entra na equipe. Aberta pelo "+" de uma coluna, mostra a divisão dela e quem ainda não tem divisão. */
function DialogAdicionar({ divisao, opcoes, naEquipe, aoPor, aoFechar }: {
  divisao?: string; opcoes: Opcao[]; naEquipe: Set<string>; aoPor: (o: Opcao) => Promise<void>; aoFechar: () => void
}) {
  const [busca, setBusca] = useState("")
  const [pondo, setPondo] = useState<string | null>(null)
  const k = chaveNome(busca)
  const lista = opcoes
    .filter(o => !divisao || !o.divisao || o.divisao === divisao)
    .filter(o => !k || [o.nome, o.cargo, o.empresa, o.divisao].some(x => chaveNome(x ?? "").includes(k)))
  const LIMITE = 80
  return (
    <Dialog open onOpenChange={a => !a && aoFechar()}>
      <DialogContent className="flex max-h-[85vh] flex-col gap-3 sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{divisao ? `Pôr alguém em ${divisao}` : "Pôr alguém na equipe"}</DialogTitle>
          <DialogDescription>{divisao ? "Quem é dessa divisão ou ainda não tem divisão no cadastro." : "Cada pessoa entra na coluna da divisão dela."} Clique para pôr; pode pôr várias.</DialogDescription>
        </DialogHeader>
        <div className="flex items-center gap-2">
          <Search className="size-4 text-muted-foreground" />
          <Input autoFocus className="h-9" placeholder="Buscar nome, cargo ou empresa" value={busca} onChange={e => setBusca(e.target.value)} />
        </div>
        <ul className="min-h-0 flex-1 space-y-1 overflow-y-auto">
          {lista.slice(0, LIMITE).map(o => {
            const ja = !!o.pessoa && naEquipe.has(o.pessoa.id)
            return (
              <li key={o.chave}>
                <button type="button" disabled={ja || pondo !== null}
                  onClick={async () => { setPondo(o.chave); try { await aoPor(o) } finally { setPondo(null) } }}
                  className={cn("flex w-full items-center gap-2.5 rounded-lg border p-2 text-left", ja ? "bg-[var(--green-050)]" : "hover:border-primary")}>
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white" style={{ background: corDaEmpresa(o.empresa).forte }}>{iniciais(o.nome)}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold">{o.nome}</span>
                    <span className="block truncate text-xs text-muted-foreground">{[o.cargo, o.empresa, o.divisao, o.fonte ? `visto em ${o.fonte}, sem cadastro` : undefined].filter(Boolean).join(" · ") || "-"}</span>
                  </span>
                  {ja ? <span className="flex shrink-0 items-center gap-1 text-xs text-[var(--marca-verde-escuro)]"><Check className="size-3.5" />na equipe</span>
                    : <span className="shrink-0 text-xs text-muted-foreground">{pondo === o.chave ? "pondo..." : "+ pôr"}</span>}
                </button>
              </li>
            )
          })}
          {!lista.length && <li className="p-2 text-sm text-muted-foreground">{busca ? "Ninguém com esse nome." : "Nenhuma pessoa para esta divisão: importe ou cadastre em Projetos → Pessoas."}</li>}
          {lista.length > LIMITE && <li className="p-2 text-xs text-muted-foreground">Mostrando {LIMITE} de {lista.length}. Digite na busca para achar os outros.</li>}
        </ul>
      </DialogContent>
    </Dialog>
  )
}

/** Edição de um membro: função no projeto, a quem responde e a divisão (esta é do cadastro). */
function DialogMembro({ m, equipe, divisoes, aoSalvar, aoTirar, aoFechar }: {
  m: MembroComPessoa; equipe: MembroComPessoa[]; divisoes: string[]
  aoSalvar: (x: { funcao: string; reportaA: string; divisao: string }) => Promise<boolean>; aoTirar: () => Promise<void>; aoFechar: () => void
}) {
  const [funcao, setFuncao] = useState(m.funcao ?? "")
  const [reportaA, setReportaA] = useState(m.reportaA ?? "")
  const [divisao, setDivisao] = useState(divisaoDe(m.pessoa) ?? "")
  const [ocupado, setOcupado] = useState(false)
  const campo = "h-9 w-full rounded-md border bg-background px-2 text-sm"
  const fazer = async (f: () => Promise<boolean | void>) => { setOcupado(true); try { if ((await f()) !== false) aoFechar() } finally { setOcupado(false) } }
  return (
    <Dialog open onOpenChange={a => !a && aoFechar()}>
      <DialogContent className="gap-3 sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{m.pessoa.nome}</DialogTitle>
          <DialogDescription>{[m.pessoa.cargo, m.pessoa.empresa, m.pessoa.email].filter(Boolean).join(" · ") || "Sem cargo, empresa ou e-mail no cadastro."}</DialogDescription>
        </DialogHeader>
        <label className="space-y-1 text-sm">
          <span className="text-muted-foreground">Função neste projeto</span>
          <input className={campo} list="funcoes-equipe" value={funcao} onChange={e => setFuncao(e.target.value)} placeholder={m.pessoa.cargo ?? "ex.: Projetista"} />
          <datalist id="funcoes-equipe">{FUNCOES_EQUIPE.map(f => <option key={f.funcao} value={f.funcao} />)}</datalist>
        </label>
        <label className="space-y-1 text-sm">
          <span className="text-muted-foreground">Responde a</span>
          <select className={campo} value={reportaA} onChange={e => setReportaA(e.target.value)}>
            <option value="">Ninguém (topo da coluna)</option>
            {equipe.filter(x => x.pessoaId !== m.pessoaId).map(x => <option key={x.pessoaId} value={x.pessoaId}>{x.pessoa.nome}</option>)}
          </select>
        </label>
        <label className="space-y-1 text-sm">
          <span className="text-muted-foreground">Divisão (do cadastro, vale para todos os projetos)</span>
          <select className={campo} value={divisao} onChange={e => setDivisao(e.target.value)}>
            {!divisao && <option value="">Sem divisão</option>}
            {[...new Set([...divisoes, ...(divisao ? [divisao] : [])])].map(d => <option key={d}>{d}</option>)}
          </select>
        </label>
        <div className="flex items-center gap-2 pt-1">
          <Button disabled={ocupado} onClick={() => fazer(() => aoSalvar({ funcao, reportaA, divisao }))}>Salvar</Button>
          <Button variant="outline" disabled={ocupado} onClick={aoFechar}>Cancelar</Button>
          <Button variant="ghost" className="ml-auto text-destructive hover:text-destructive" disabled={ocupado} onClick={() => fazer(aoTirar)}>Tirar da equipe</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
