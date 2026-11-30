import { useMemo, useState } from "react"
import { Loader2, Mail, Network, Sparkles, Trash2, TriangleAlert } from "lucide-react"
import { toast } from "sonner"
import { useShallow } from "zustand/react/shallow"
import { Button } from "@/components/ui/button"
import * as api from "@/lib/api"
import { acaoDaTarefa, montarCobrancaAcoes } from "@/lib/acoesHoje"
import type { Cobranca } from "@/lib/cobranca"
import { combinadosDoProjeto, decisoesDoProjeto, mesclarNaNota, podeOrganizar, riscosDoProjeto, tarefasNovas } from "@/lib/combinados"
import { data } from "@/lib/format"
import { EU, etiquetas, nomesConhecidos } from "@/lib/rede"
import { ir } from "@/lib/rota"
import type { Nota, Projeto, Tarefa } from "@/lib/tipos"
import { useHistoricoCobranca } from "@/lib/useHistoricoCobranca"
import { cn } from "@/lib/utils"
import { hojeISO } from "@/lib/vinculos"
import { useCentral } from "@/store/useCentral"
import { CampoData, CampoLista, CampoOpcao, CampoTexto, Vazio } from "../comum"
import { DialogEmail } from "../Cobranca"
import { Etiqueta } from "../TextoLegivel"
import { RevisarOrganizacao } from "./RevisarOrganizacao"

const TIPOS_NOTA = ["Nota", "Ata", "Decisão"] as const

/** #temas e @pessoas da nota (clique abre a rede filtrada), abrir na rede e rascunho da ata no Outlook. */
function EtiquetasDaNota({ n }: { n: Nota }) {
  const { notas, pessoas } = useCentral(useShallow(s => ({ notas: s.notas, pessoas: s.pessoas })))
  const [enviando, setEnviando] = useState(false)
  const e = etiquetas(n, nomesConhecidos(notas, pessoas))
  const outros = e.pessoas.filter(x => !EU.test(x))
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-1 text-xs">
      {e.tags.map(t => <Etiqueta key={t} tipo="tag" texto={`#${t}`} onClick={() => ir(`/reunioes/tag/${encodeURIComponent(t)}`)} />)}
      {outros.map(x => <Etiqueta key={x} tipo="pessoa" texto={`@${x}`} onClick={() => ir(`/reunioes/pessoa/${encodeURIComponent(x)}`)} />)}
      <span className="ml-auto flex gap-1">
        <Button size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={() => ir(`/reunioes/${n.id}`)}><Network className="size-3.5" />Ver no mapa</Button>
        {n.tipo === "Ata" && (
          <Button size="sm" variant="ghost" className="h-6 px-2 text-xs" disabled={enviando}
            onClick={async () => {
              setEnviando(true)
              try { const r = await api.rascunhoAta(n.id); toast.success(`Rascunho aberto no Outlook (${r.para.length} destinatários). Revise e envie você.`) } catch (err) { toast.error((err as Error).message) } finally { setEnviando(false) }
            }}><Mail className="size-3.5" />Rascunho da ata</Button>
        )}
      </span>
    </div>
  )
}

/** A transcrição inteira só entra no DOM quando aberta (uma ata pode ter centenas de falas). */
function Transcricao({ texto }: { texto?: string }) {
  const [aberta, setAberta] = useState(false)
  if (!texto) return null
  return (
    <details className="mt-2 rounded-lg border bg-muted/20 px-3 py-2" onToggle={e => setAberta((e.currentTarget as HTMLDetailsElement).open)}>
      <summary className="cursor-pointer text-xs font-semibold text-muted-foreground">Transcrição completa da reunião ({texto.split("\n").length} falas)</summary>
      {aberta && <pre className="mt-2 max-h-96 overflow-y-auto whitespace-pre-wrap font-sans text-sm leading-6">{texto}</pre>}
    </details>
  )
}

/** Um registro original (nota, ata, lição) como era a aba antes: tudo editável; com Organizar para passar pela IA. */
function CartaoNota({ n, aoOrganizar, organizando, bloqueado }: { n: Nota; aoOrganizar: (n: Nota) => void; organizando: boolean; bloqueado: boolean }) {
  const { salvar, remover } = useCentral(useShallow(s => ({ salvar: s.salvar, remover: s.remover })))
  const hoje = hojeISO()
  return (
    <div id={`nota-${n.id}`} className="group rounded-xl border bg-card p-3">
      <div className="flex flex-wrap items-center gap-2">
        <CampoTexto valor={n.titulo} className="min-w-60 flex-1 font-semibold" aoSalvar={v => salvar("notas", { ...n, titulo: v })} />
        <CampoOpcao className="w-28 text-xs" valor={n.tipo} opcoes={TIPOS_NOTA} aoSalvar={v => salvar("notas", { ...n, tipo: v })} />
        <CampoData className="w-36 text-xs" valor={n.data} aoSalvar={v => salvar("notas", { ...n, data: v ?? hoje })} />
        <Button size="sm" variant="outline" className="h-7 px-2 text-xs" disabled={bloqueado || !(n.texto ?? "").trim()} onClick={() => aoOrganizar(n)}
          title="A IA separa decisões, combinados e riscos deste registro; você revisa antes de gravar">
          {organizando ? <Loader2 className="size-3.5 animate-spin" /> : <Sparkles className="size-3.5" />}{n.organizadaEm ? "Organizar de novo" : "Organizar"}
        </Button>
        <button type="button" className="rounded p-1 text-muted-foreground opacity-0 hover:bg-secondary group-hover:opacity-100 focus:opacity-100 group-focus-within:opacity-100"
          title="Excluir este registro (dá para desfazer)" aria-label={`Excluir a nota ${n.titulo}`} onClick={() => remover("notas", n.id)}><Trash2 className="size-4" /></button>
      </div>
      {n.tipo === "Ata" && (
        <CampoLista className="text-xs" valor={n.participantes} placeholder="Participantes, separados por vírgula" aoSalvar={v => salvar("notas", { ...n, participantes: v })} />
      )}
      <CampoTexto multilinha valor={n.texto} placeholder="Escreva aqui... (#tema e @Nome entram na rede de reuniões)" aoSalvar={v => salvar("notas", { ...n, texto: v })} />
      <EtiquetasDaNota n={n} />
      <Transcricao texto={n.transcricao} />
    </div>
  )
}

const titulo3 = "mb-1.5 text-xs font-bold uppercase tracking-wide text-muted-foreground"
/**
 * Aba Notas = Combinados e decisões (29/11/2026; o usuário: "não vejo função e não é prática"). Cola o que
 * aconteceu, a IA organiza, ele revisa e grava: decisões e riscos ficam na nota, combinados viram tarefas
 * (Hoje e Cobrar). Os registros de antes ficam embaixo, como eram, cada um com Organizar.
 */
export function BlocoNotas({ p }: { p: Projeto }) {
  const { notas, tarefas, projetos, pessoas, criar, salvar } = useCentral(useShallow(s => ({ notas: s.notas, tarefas: s.tarefas, projetos: s.projetos, pessoas: s.pessoas, criar: s.criar, salvar: s.salvar })))
  const hoje = hojeISO() // no fuso do PC: toISOString() depois das 21h dava a data de amanhã
  const [texto, setTexto] = useState("")
  const [dia, setDia] = useState(hoje)
  const [organizando, setOrganizando] = useState<string | null>(null) // "novo" ou o id da nota
  const [revisao, setRevisao] = useState<{ proposta: api.Organizacao; nota?: Nota } | null>(null)
  const [email, setEmail] = useState<{ quem: string; chaves: string[]; base: Cobranca } | null>(null)
  const [busca, setBusca] = useState("")
  const [tipo, setTipo] = useState<(typeof TIPOS_NOTA)[number] | "">("")
  const { anterior } = useHistoricoCobranca()

  const doProjeto = useMemo(() => notas.filter(n => n.projetoId === p.id).sort((a, b) => b.data.localeCompare(a.data)), [notas, p.id])
  const decisoes = useMemo(() => decisoesDoProjeto(notas, p.id), [notas, p.id])
  const riscos = useMemo(() => riscosDoProjeto(notas, p.id), [notas, p.id])
  const combinados = useMemo(() => combinadosDoProjeto(tarefas, p.id), [tarefas, p.id])
  const nomeProjeto = useMemo(() => new Map(projetos.map(x => [x.id, x.nome])), [projetos])
  const t = busca.trim().toLowerCase()
  const registros = doProjeto.filter(n => (!tipo || (n.tipo ?? "Nota") === tipo) && (!t || [n.titulo, n.texto, ...(n.participantes ?? []), ...(n.tags ?? [])].some(x => x?.toLowerCase().includes(t))))

  async function organizar(textoBase: string, dataBase: string, nota?: Nota) {
    setOrganizando(nota?.id ?? "novo")
    try {
      setRevisao({ proposta: await api.organizarNota({ texto: textoBase, projetoId: p.id, data: dataBase }), nota })
    } catch (e) {
      toast.error(`Não deu para organizar: ${(e as Error).message}`)
    } finally {
      setOrganizando(null)
    }
  }

  async function gravar(o: api.Organizacao) {
    const agora = new Date().toISOString()
    const daNota = revisao?.nota
    let alvo: Nota | undefined
    if (daNota) {
      // a versão atual da nota (editada durante a IA não se perde)
      alvo = (await salvar("notas", mesclarNaNota(useCentral.getState().notas, daNota, o, agora))) ?? undefined
    } else {
      const primeira = texto.trim().split("\n")[0].slice(0, 80)
      alvo = (await criar("notas", { projetoId: p.id, titulo: primeira || "Registro", data: dia, tipo: "Nota", texto: texto.trim(), decisoes: o.decisoes, riscos: o.riscos, organizadaEm: agora })) ?? undefined
    }
    if (!alvo) return
    const novas = tarefasNovas(o, { projetoId: p.id, notaId: alvo.id, existentes: tarefas })
    for (const nt of novas) await criar("tarefas", nt)
    toast.success(`Gravado: ${o.decisoes.length} decisões, ${novas.length} combinados novos, ${o.riscos.length} riscos.`)
    setRevisao(null)
    if (!daNota) { setTexto(""); setDia(hojeISO()) }
  }

  function cobrar(tarefa: Tarefa) {
    const a = acaoDaTarefa(tarefa, nomeProjeto, hoje)
    const quem = tarefa.responsavel ?? ""
    const c = montarCobrancaAcoes(quem, [a], { area: false, cadastro: pessoas, anterior: anterior([a.chave]) })
    const textoEmail = new DOMParser().parseFromString(c.html, "text/html").body.textContent?.replace(/\n{3,}/g, "\n\n").trim() ?? ""
    setEmail({ quem, chaves: [a.chave], base: { ...c, texto: textoEmail } })
  }
  const marcar = (x: Tarefa, feito: boolean) => salvar("tarefas", feito ? { ...x, status: "Feito", concluidaEm: hoje } : { ...x, status: "A fazer", concluidaEm: undefined })

  return (
    <div className="space-y-4">
      {/* caixa: cola o que aconteceu e a IA organiza */}
      <section className="rounded-xl border bg-card p-3">
        <textarea aria-label="O que aconteceu" className="min-h-24 w-full rounded-md border bg-background px-2 py-1.5 text-sm" value={texto} onChange={e => setTexto(e.target.value)}
          placeholder="Cole ou escreva o que aconteceu (reunião, e-mail, conversa). A IA separa decisões, combinados e riscos; você revisa antes de gravar." />
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <input type="date" aria-label="Data do registro" className="h-8 rounded-md border bg-background px-2 text-sm" value={dia} onChange={e => setDia(e.target.value || hoje)} />
          <Button size="sm" onClick={() => organizar(texto, dia)} disabled={!texto.trim() || texto.length > 20000 || !podeOrganizar(organizando)}>
            {organizando === "novo" ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}Organizar
          </Button>
          {texto.length > 20000 && <span className="text-xs text-[#9B1C21]">Texto longo demais (máximo 20.000 caracteres).</span>}
        </div>
      </section>

      {!decisoes.length && !combinados.length && !riscos.length && <p className="text-sm text-muted-foreground">Cole o que aconteceu e clique Organizar.</p>}

      {!!decisoes.length && (
        <section>
          <h3 className={titulo3}>Decisões</h3>
          <ul className="space-y-1 text-sm">
            {decisoes.map((d, i) => (
              <li key={`${d.notaId}-${i}`} className="flex gap-2">
                <span className="w-12 shrink-0 text-xs tabular-nums text-muted-foreground">{data(d.data).slice(0, 5)}</span>
                <span>{d.texto} <span className="text-xs text-muted-foreground">({d.titulo})</span></span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {!!combinados.length && (
        <section>
          <h3 className={titulo3}>Combinados</h3>
          <table className="w-full text-sm">
            <thead><tr className="text-left text-2xs text-muted-foreground"><th className="w-6" /><th>O quê</th><th className="w-44">Quem</th><th className="w-24">Até</th><th className="w-20" /></tr></thead>
            <tbody>
              {combinados.map(x => {
                const feito = x.status === "Feito"
                const delegada = !!x.responsavel && !EU.test(x.responsavel)
                const atrasada = !feito && !!x.prazo && x.prazo < hoje
                return (
                  <tr key={x.id} className="border-t border-border/60">
                    <td className="py-1"><input type="checkbox" aria-label={`Feito: ${x.titulo}`} checked={feito} onChange={e => marcar(x, e.target.checked)} /></td>
                    <td className={cn("py-1 pr-2", feito && "text-muted-foreground line-through")}>{x.titulo}</td>
                    <td className="py-1 pr-2 text-xs">{delegada ? x.responsavel : "eu"}</td>
                    <td className="py-1 pr-2 text-xs tabular-nums">
                      {x.prazo ? <span className={cn(atrasada && "font-semibold text-[#9B1C21]")}>{data(x.prazo).slice(0, 5)}</span>
                        : <span className="rounded bg-[var(--selo-aviso-fundo)] px-1 text-3xs text-[var(--selo-aviso-texto-forte)]">sem prazo</span>}
                    </td>
                    <td className="py-1 text-right">{delegada && !feito && <Button size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={() => cobrar(x)}><Mail className="size-3.5" />Cobrar</Button>}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </section>
      )}

      {!!riscos.length && (
        <section>
          <h3 className={titulo3}>Riscos</h3>
          <ul className="space-y-1 text-sm">{riscos.map((r, i) => <li key={`${r.notaId}-${i}`} className="flex gap-2"><TriangleAlert className="mt-0.5 size-4 shrink-0 text-[#C98A00]" />{r.texto}</li>)}</ul>
        </section>
      )}

      {!!doProjeto.length && (
        <details className="rounded-xl border bg-muted/20 px-3 py-2">
          <summary className="cursor-pointer text-sm font-semibold">Registros originais ({doProjeto.length})</summary>
          <div className="mt-2 space-y-3">
            {doProjeto.length > 3 && (
              <div className="flex flex-wrap items-center gap-2">
                <input className="h-8 w-full rounded-md border bg-card px-2 text-sm sm:w-64" aria-label="Buscar nos registros deste projeto" placeholder="Buscar título, texto, participante..." value={busca} onChange={e => setBusca(e.target.value)} />
                <select className="h-8 rounded-md border bg-card px-2 text-sm" aria-label="Filtrar por tipo de registro" value={tipo} onChange={e => setTipo(e.target.value as typeof tipo)}>
                  <option value="">Todos os tipos</option>
                  {TIPOS_NOTA.map(x => <option key={x} value={x}>{x}</option>)}
                </select>
                {(busca || tipo) && <span className="text-xs text-muted-foreground">{registros.length} de {doProjeto.length}</span>}
              </div>
            )}
            {!registros.length ? <Vazio>Nenhum registro com esse filtro.</Vazio> : registros.map(n => (
              <CartaoNota key={n.id} n={n} organizando={organizando === n.id} bloqueado={!podeOrganizar(organizando)} aoOrganizar={x => organizar(x.texto, x.data, x)} />
            ))}
          </div>
        </details>
      )}

      {revisao && <RevisarOrganizacao proposta={revisao.proposta} aoGravar={gravar} aoFechar={() => setRevisao(null)} />}
      {email && <DialogEmail titulo="Email de cobrança" descricao={`${email.quem} · 1 item`} base={email.base} cobranca={{ itens: email.chaves, quem: email.quem }} onFechar={() => setEmail(null)} />}
    </div>
  )
}
