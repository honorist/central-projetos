// Sistema de demandas: o Quadro de Notas do contrato fixo (endereço em sistemas.demandas) na Central. As colunas do
// site (Em avaliação, Fila de trabalho, Encerradas), o que aguarda estimativa, o que está bloqueado e
// há quantos dias parado; cada demanda pode ser ligada a um projeto da Central. A sessão da Cloudflare
// (código por e-mail) vence a cada ~24 h: o botão "Entrar" abre a janela de login.

import { useCallback, useEffect, useState } from "react"
import { LogIn, Pencil, Plus, Wrench } from "lucide-react"
import { toast } from "sonner"
import { useShallow } from "zustand/react/shallow"
import { Button } from "@/components/ui/button"
import { entrarDemandas, sessaoDemandas, type SessaoDemandas } from "@/lib/api"
import { colunasDemandas, resumoDemandas } from "@/lib/demandas"
import { useVinculosDemandas } from "@/lib/useVinculosDemandas"
import type { Demanda } from "@/lib/tipos"
import { cn } from "@/lib/utils"
import { useCentral } from "@/store/useCentral"
import { BotaoAtualizar, EstadoExecucao } from "./Atualizar"
import { Kpi, Vazio } from "./comum"
import { EditarDemanda } from "./EditarDemanda"
import { NovaDemanda } from "./NovaDemanda"
import { rotulo } from "@/lib/configPublica"

function SeloSessao({ sessao, aoEntrar }: { sessao: SessaoDemandas | null; aoEntrar: () => void }) {
  if (!sessao) return null
  const vencida = sessao.cloudflare !== "ok"
  const texto = vencida ? (sessao.cloudflare === "sem" ? "Sem sessão neste PC" : "Sessão vencida")
    : sessao.sistema === "recusada" ? "Senha recusada" : sessao.sistema === "sem-senha" ? "Sem senha no cofre" : "Sessão ok"
  const ruim = vencida || sessao.sistema !== "ok"
  return (
    <span className="flex items-center gap-2">
      <span className={cn("rounded-full px-2 py-0.5 text-xs font-semibold", ruim ? "bg-[var(--selo-aviso-fundo)] text-[var(--selo-aviso-texto)]" : "bg-[var(--green-100)] text-[var(--green-900)]")}
        title={sessao.sistema === "sem-senha" ? `Grave usuário e senha em Integrações > Senhas dos sistemas > ${rotulo("demandas")}` : undefined}>{texto}</span>
      {vencida && (
        <Button size="sm" onClick={aoEntrar} disabled={sessao.janelaAberta} title="Abre uma janela: digite o e-mail, o código que chegar e o usuário/senha do sistema">
          <LogIn className="size-4" />{sessao.janelaAberta ? "Janela aberta..." : `Entrar na ${rotulo("demandas")}`}
        </Button>
      )}
    </span>
  )
}

export function DemandasView() {
  const { snap, projetos } = useCentral(useShallow(s => ({ snap: s.snaps.demandas, projetos: s.projetos })))
  const { vinculos, vincular } = useVinculosDemandas()
  const [sessao, setSessao] = useState<SessaoDemandas | null>(null)
  const [nova, setNova] = useState(false)
  const [editar, setEditar] = useState<Demanda | null>(null)
  const conferir = useCallback(() => { sessaoDemandas().then(setSessao).catch(() => setSessao(null)) }, [])
  useEffect(() => { conferir() }, [conferir])
  // com a janela de login aberta, confere a cada 5 s até ela fechar
  useEffect(() => {
    if (!sessao?.janelaAberta) return
    const t = setInterval(conferir, 5000)
    return () => clearInterval(t)
  }, [sessao?.janelaAberta, conferir])

  const entrar = async () => {
    try {
      const r = await entrarDemandas()
      toast(r.jaAberto ? "A janela de login já está aberta." : "Abri a janela de login: digite o e-mail, o código e a senha do sistema.")
      conferir()
    } catch (e) { toast.error((e as Error).message) }
  }

  const ler = <BotaoAtualizar tarefa="demandas" rotulo={`Ler na ${rotulo("demandas")}`} compacto titulo={`Demandas e notas do Quadro de Notas da ${rotulo("demandas")}`} />
  const cabecalho = (
    <div className="flex flex-wrap items-center gap-2">
      <h1 className="flex items-center gap-2 font-[var(--font-brand)] text-xl font-extrabold"><Wrench className="size-5" />{rotulo("demandas")}</h1>
      <span className="text-xs text-muted-foreground">
        Quadro de Notas do contrato fixo
        {snap?.coletadoEm && ` · lido em ${new Date(snap.coletadoEm).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}`}
      </span>
      <span className="ml-auto flex flex-wrap items-center gap-2">
        <SeloSessao sessao={sessao} aoEntrar={entrar} />
        <EstadoExecucao tarefa="demandas" curto />{ler}
        <Button size="sm" onClick={() => setNova(true)} disabled={!snap}><Plus className="size-4" />Nova demanda</Button>
      </span>
    </div>
  )
  if (!snap) return <div className="space-y-4">{cabecalho}<Vazio acao={ler}>Ainda não há leitura da {rotulo("demandas")}. Se a sessão estiver vencida, clique em Entrar na {rotulo("demandas")} antes.</Vazio></div>

  const c = colunasDemandas(snap)
  const n = resumoDemandas(snap)
  const opcoesProjeto = projetos.filter(p => !p.arquivado).sort((a, b) => a.nome.localeCompare(b.nome))
  const cartao = (d: Demanda) => <CartaoDemanda key={d.id} d={d} projetoId={vinculos[String(d.id)] ?? ""} projetos={opcoesProjeto} aoVincular={v => vincular(d.id, v)} aoEditar={() => setEditar(d)} />

  return (
    <div className="space-y-4">
      {cabecalho}
      <div className="cp-cascata grid grid-cols-2 gap-3 md:grid-cols-4">
        <Kpi rotulo="Abertas" valor={n.abertas} detalhe="em avaliação e na fila" />
        <Kpi rotulo="Aguardando estimativa" valor={n.aguardandoEstimativa} tom={n.aguardandoEstimativa ? "alerta" : "ok"} detalhe={`do planejamento da ${rotulo("demandas")}`} />
        <Kpi rotulo="Em execução" valor={n.emExecucao} />
        <Kpi rotulo="Bloqueadas" valor={n.bloqueadas} tom={n.bloqueadas ? "perigo" : "ok"} />
      </div>
      <div className={cn("grid gap-3", c.outros.length ? "lg:grid-cols-4" : "lg:grid-cols-3")}>
        <Coluna titulo="Em avaliação" cor="bg-[#7C3AED]" lista={c.avaliacao} vazio="Nenhuma demanda em avaliação">{c.avaliacao.map(cartao)}</Coluna>
        <Coluna titulo="Fila de trabalho" cor="bg-[#2563EB]" lista={c.fila} vazio="Nenhuma nota na fila">{c.fila.map(cartao)}</Coluna>
        <Coluna titulo="Encerradas (30 dias)" cor="bg-[#0F766E]" lista={c.encerradas} vazio="Nada encerrado nos últimos 30 dias">{c.encerradas.map(cartao)}</Coluna>
        {c.outros.length > 0 && <Coluna titulo="Outros status" cor="bg-[#6B7280]" lista={c.outros} vazio="">{c.outros.map(cartao)}</Coluna>}
      </div>
      {nova && <NovaDemanda snap={snap} aoFechar={() => setNova(false)} />}
      {editar && <EditarDemanda codigo={editar.codigoDemanda || editar.codigo}
        projetoCentral={projetos.find(p => p.id === vinculos[String(editar.id)])?.nome ?? ""} aoFechar={() => setEditar(null)} />}
    </div>
  )
}

function Coluna({ titulo, cor, lista, vazio, children }: { titulo: string; cor: string; lista: unknown[]; vazio: string; children: React.ReactNode }) {
  return (
    <section className="overflow-hidden rounded-lg border bg-card">
      <header className={cn("flex items-center justify-between px-3 py-2 text-sm font-semibold text-white", cor)}>
        {titulo}<span className="rounded-full bg-white/25 px-2 text-xs">{lista.length}</span>
      </header>
      <div className="space-y-2 p-2">{lista.length ? children : <p className="px-2 py-6 text-center text-xs text-muted-foreground">{vazio}</p>}</div>
    </section>
  )
}

export function CartaoDemanda({ d, projetoId, projetos, aoVincular, aoEditar }: {
  d: Demanda; projetoId: string; projetos: { id: string; nome: string }[]; aoVincular?: (projetoId: string) => void; aoEditar?: () => void
}) {
  return (
    <article className={cn("space-y-1 rounded-md border bg-background p-2.5 text-sm", d.bloqueado && "border-[var(--selo-perigo-texto,#9B1C21)]")}>
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <span className="font-mono">{d.codigo}</span>
        {d.criadoEm && <span>{new Date(d.criadoEm).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })}</span>}
        <span className="ml-auto rounded bg-muted px-1.5">{d.statusTexto}</span>
      </div>
      <p className="font-semibold leading-snug">{d.titulo}</p>
      <p className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
        {d.consultor && <span className="font-medium text-foreground">{d.consultor}</span>}<span>{d.tipo}</span>{d.sistema && <span className="font-mono">{d.sistema}</span>}
      </p>
      <p className="text-xs">
        {d.aguardandoEstimativa ? <span className="italic text-[var(--selo-aviso-texto)]">Aguardando estimativa do planejamento</span>
          : d.horasEstimadas != null && <span>Estimado <b>{String(d.horasEstimadas).replace(".", ",")}h</b>{d.horasApontadas ? ` · apontado ${String(d.horasApontadas).replace(".", ",")}h` : ""}</span>}
      </p>
      {d.bloqueado && <p className="text-xs font-semibold text-[var(--selo-perigo-texto,#9B1C21)]">Bloqueada: {d.bloqueio}</p>}
      {!d.bloqueado && d.motivoPausa && d.status === "pausada" && <p className="text-xs text-muted-foreground">Pausada: {d.motivoPausa}</p>}
      {d.motivoRecusa && d.status === "recusada" && <p className="text-xs text-muted-foreground">Recusada: {d.motivoRecusa}</p>}
      <div className="flex items-center gap-2 pt-1 text-xs">
        {d.coluna !== "encerrada" && (d.diasParado ?? 0) > 0 && <span className={cn((d.diasParado ?? 0) >= 7 && "font-semibold text-[var(--selo-aviso-texto)]")}>{d.diasParado} d sem movimento</span>}
        {aoEditar && d.status === "demanda" && (
          <button type="button" onClick={aoEditar} className="ml-auto inline-flex cursor-pointer items-center gap-1 rounded-md border px-1.5 py-0.5 hover:bg-muted"
            title={`Editar título, tipo, TAG e descrição na ${rotulo("demandas")}`}>
            <Pencil className="size-3" />Editar</button>
        )}
        {aoVincular && (
          <select className={cn(!(aoEditar && d.status === "demanda") && "ml-auto", "h-7 max-w-48 cursor-pointer rounded-md border bg-card px-1 text-xs")} aria-label={`Projeto da Central da ${d.codigo}`}
            value={projetoId} onChange={e => aoVincular(e.target.value)} title="Projeto da Central a que esta demanda pertence">
            <option value="">Projeto da Central...</option>
            {projetos.map(p => <option key={p.id} value={p.id}>{p.nome}</option>)}
          </select>
        )}
      </div>
    </article>
  )
}
