// Emails importantes sem resposta (com sugestão de resposta para copiar) e
// agenda do Outlook: hoje na tela Hoje e do mês atual a +6 meses na aba Agenda.

import { useEffect, useState } from "react"
import { Check, ChevronDown, ChevronRight, Copy, EyeOff, Loader2, Mail, MessageSquareText, Paperclip, Undo2, Video } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { useCentral } from "@/store/useCentral"
import { useShallow } from "zustand/react/shallow"
import * as api from "@/lib/api"
import type { Compromisso, EmailImportante } from "@/lib/tipos"
import { diasEntre, hojeISO } from "@/lib/vinculos"
import { data, hhmm } from "@/lib/format"
import { usePolling } from "@/lib/usePolling"
import { cn } from "@/lib/utils"
import { Pilula, Vazio } from "./comum"
import { BotaoFazerAta } from "./BotaoFazerAta"

// formatação de data num lugar só (lib/format): aqui ficam só os apelidos usados nesta tela
const hora = hhmm
const diaBr = data
const SEMANA = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"]

// --- Emails -----------------------------------------------------------------

function SugestaoResposta({ email }: { email: EmailImportante }) {
  const [s, setS] = useState<api.Sugestao>({ estado: "parado" })
  const [copiado, setCopiado] = useState(false)
  useEffect(() => {
    if (s.estado !== "rodando") return
    const t = setInterval(async () => setS(await api.sugestaoResposta(email.id)), 2500)
    return () => clearInterval(t)
  }, [s.estado, email.id])
  async function pedir() {
    setS({ estado: "rodando" })
    try { setS(await api.pedirSugestao(email.id)) } catch (e) { setS({ estado: "erro", erro: (e as Error).message }) }
  }
  async function copiar() {
    await navigator.clipboard.writeText(s.texto ?? "")
    setCopiado(true)
    toast.success("Resposta copiada")
    setTimeout(() => setCopiado(false), 2000)
  }
  if (s.estado === "parado") {
    return <Button size="sm" onClick={pedir}><MessageSquareText className="size-4" />Sugerir resposta</Button>
  }
  if (s.estado === "rodando") {
    return <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" />Lendo o email no Outlook e escrevendo a sugestão...</p>
  }
  if (s.estado === "erro") {
    return <p className="text-sm text-destructive">Não deu para sugerir: {s.erro}. <button className="underline" onClick={pedir}>tentar de novo</button></p>
  }
  return (
    <div className="space-y-2">
      <textarea aria-label="Texto da resposta" className="min-h-56 w-full rounded-md border bg-background p-3 text-sm leading-relaxed" value={s.texto} onChange={e => setS({ ...s, texto: e.target.value })} />
      <div className="flex gap-2">
        <Button size="sm" onClick={copiar}>{copiado ? <Check className="size-4" /> : <Copy className="size-4" />}{copiado ? "Copiado" : "Copiar resposta"}</Button>
        <Button size="sm" variant="ghost" onClick={pedir}>Gerar outra</Button>
        <p className="ml-auto self-center text-xs text-muted-foreground">Sugestão para você revisar. Nada foi enviado.</p>
      </div>
    </div>
  )
}

const tamanho = (b?: number) => (!b ? "" : b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`)

/** O e-mail inteiro (lido do Outlook na hora) com a sugestão de resposta. Usado pela busca e pela linha do tempo, pelo endereço #/email/<id>. */
export function EmailDaRota({ id, onFechar }: { id: string; onFechar: () => void }) {
  const email = useCentral(s => s.snaps.outlook?.emails.find(e => e.id === id))
  if (email) return <EmailCompletoDialog email={email} onFechar={onFechar} />
  return (
    <Dialog open onOpenChange={a => !a && onFechar()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>E-mail fora da última coleta</DialogTitle>
          <DialogDescription>Este e-mail não está mais na última coleta do Outlook (a coleta traz os não lidos). Procure por ele no Outlook.</DialogDescription>
        </DialogHeader>
      </DialogContent>
    </Dialog>
  )
}

function EmailCompletoDialog({ email, onFechar }: { email: EmailImportante; onFechar: () => void }) {
  const [dados, setDados] = useState<api.EmailCompleto | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  useEffect(() => {
    let vivo = true
    api.lerEmail(email.id).then(r => vivo && setDados(r)).catch(e => vivo && setErro((e as Error).message))
    return () => { vivo = false }
  }, [email.id])
  return (
    <Dialog open onOpenChange={a => !a && onFechar()}>
      <DialogContent className="flex max-h-[90vh] flex-col gap-3 sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle className="pr-6 text-lg leading-snug">{email.assunto}</DialogTitle>
          <DialogDescription asChild>
            <div className="space-y-0.5 text-xs">
              <p><b>De:</b> {email.de} {email.email_de && `<${email.email_de}>`} · {diaBr(email.recebido)} {hora(email.recebido)}</p>
              <p><b>Para:</b> {dados?.para ?? email.para}</p>
              {(dados?.cc ?? email.cc) && <p><b>Cc:</b> {dados?.cc ?? email.cc}</p>}
            </div>
          </DialogDescription>
        </DialogHeader>
        {erro ? <p className="text-sm text-destructive">Não deu para ler no Outlook: {erro}</p> : !dados ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" />Lendo o email no Outlook...</p>
        ) : (
          <>
            {dados.lista_anexos.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {dados.lista_anexos.map(a => (
                  <a key={a.nome} href={api.urlAnexo(email.id, a.nome)} target="_blank" rel="noreferrer"
                    className="flex items-center gap-1.5 rounded-full border bg-card px-3 py-1 text-xs font-semibold hover:bg-accent">
                    <Paperclip className="size-3.5" />{a.nome}<span className="font-normal text-muted-foreground">{tamanho(a.bytes)}</span>
                  </a>
                ))}
              </div>
            )}
            <div className="min-h-0 flex-1 overflow-y-auto whitespace-pre-wrap rounded-md border bg-background p-4 text-sm leading-relaxed">
              {dados.corpo?.trim() || "(email sem texto)"}
            </div>
          </>
        )}
        <SugestaoResposta email={email} />
      </DialogContent>
    </Dialog>
  )
}

export function EmailsImportantes() {
  const { snaps, descartes, criar, remover } = useCentral(useShallow(s => ({ snaps: s.snaps, descartes: s.descartes, criar: s.criar, remover: s.remover })))
  const [aberto, setAberto] = useState<string | null>(null)
  const [verIgnorados, setVerIgnorados] = useState(false)
  const [completo, setCompleto] = useState<EmailImportante | null>(null)
  const [busca, setBusca] = useState("")
  const ol = snaps.outlook
  if (!ol) return <Vazio>Sem coleta do Outlook ainda. Use Atualizar (o Outlook precisa estar aberto).</Vazio>
  const ignorados = new Map(descartes.filter(d => d.tipo === "email").map(d => [d.chave, d]))
  const b = busca.toLowerCase().trim()
  const lista = ol.emails.filter(e => !ignorados.has(e.id)).filter(e => !b || [e.assunto, e.de, e.email_de].some(x => x?.toLowerCase().includes(b)))
  const ignoradosAtuais = ol.emails.filter(e => ignorados.has(e.id))
  async function desconsiderar(e: EmailImportante) {
    if (aberto === e.id) setAberto(null)
    const r = await criar("descartes", { tipo: "email", chave: e.id, titulo: e.assunto, de: e.de })
    if (r) toast.success("Email tirado da lista", { action: { label: "Desfazer", onClick: () => remover("descartes", r.id) } })
  }
  const hoje = hojeISO()
  return (
    <div className="space-y-2">
    {(ol.emails.length > 5 || b) && (
      <input className="h-8 w-full max-w-sm rounded-md border bg-card px-2 text-sm" placeholder="Buscar por assunto ou remetente" aria-label="Buscar e-mail" value={busca} onChange={e => setBusca(e.target.value)} />
    )}
    {!lista.length ? <Vazio>{b ? "Nenhum e-mail com esse texto." : "Nenhum email não lido sem resposta na Entrada."}</Vazio> : (
    <ul className="cp-cascata divide-y rounded-xl border">
      {lista.map(e => {
        const dias = e.recebido ? diasEntre(e.recebido.slice(0, 10), hoje) : undefined
        const ab = aberto === e.id
        return (
          <li key={e.id} className="group relative">
            <button type="button" title="Desconsiderar: tirar este email da lista"
              onClick={() => desconsiderar(e)}
              className="absolute right-2 top-7 z-10 flex items-center gap-1 rounded-full border bg-card px-2 py-0.5 text-xs text-muted-foreground opacity-0 shadow-sm hover:text-foreground focus:opacity-100 group-hover:opacity-100">
              <EyeOff className="size-3.5" />desconsiderar
            </button>
            <button type="button" onClick={() => setAberto(ab ? null : e.id)} className={cn("flex w-full items-start gap-2 px-3 py-2 text-left hover:bg-muted/60", ab && "bg-accent")}>
              {ab ? <ChevronDown className="mt-0.5 size-4 shrink-0" /> : <ChevronRight className="mt-0.5 size-4 shrink-0" />}
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-2 text-sm">
                  <b className={cn("truncate", !e.lido && "text-foreground")}>{e.de}</b>
                  {e.anexos ? <Paperclip className="size-3.5 text-muted-foreground" /> : null}
                  <span className="ml-auto whitespace-nowrap text-xs text-muted-foreground">{diaBr(e.recebido)} {hora(e.recebido)}{dias !== undefined && dias > 0 && ` · ${dias} d`}</span>
                </p>
                <p className={cn("truncate text-sm", !e.lido && "font-semibold")}>{e.assunto}</p>
                <p className="mt-0.5 flex flex-wrap gap-1">
                  {e.motivos?.map(m => (
                    <span key={m} className={cn("rounded px-1.5 text-3xs font-bold",
                      /prioritário|alta|sinalizado/.test(m) ? "bg-[var(--selo-perigo-fundo)] text-[var(--selo-perigo-texto)]" : "bg-secondary text-muted-foreground")}>{m}</span>
                  ))}
                </p>
              </div>
            </button>
            {ab && (
              <div className="space-y-3 border-t bg-card px-9 py-3">
                <p className="text-xs text-muted-foreground">Para: {e.para}{e.cc && ` · Cc: ${e.cc}`}</p>
                <p className="whitespace-pre-line text-sm text-muted-foreground">{e.previa}{(e.previa?.length ?? 0) >= 250 && "..."}</p>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" onClick={() => setCompleto(e)}><Mail className="size-4" />Ver email completo{e.anexos ? ` e anexos (${e.anexos})` : ""}</Button>
                  <Button size="sm" variant="outline" onClick={() => desconsiderar(e)}><EyeOff className="size-4" />Desconsiderar este email</Button>
                </div>
                <SugestaoResposta email={e} />
              </div>
            )}
          </li>
        )
      })}
    </ul>
    )}
    {completo && <EmailCompletoDialog key={completo.id} email={completo} onFechar={() => setCompleto(null)} />}
    {ignoradosAtuais.length > 0 && (
      <div className="text-xs text-muted-foreground">
        <button type="button" className="underline" onClick={() => setVerIgnorados(v => !v)}>
          {ignoradosAtuais.length} desconsiderado{ignoradosAtuais.length > 1 ? "s" : ""} {verIgnorados ? "(ocultar)" : "(ver)"}
        </button>
        {verIgnorados && (
          <ul className="mt-1 divide-y rounded-lg border">
            {ignoradosAtuais.map(e => (
              <li key={e.id} className="flex items-center gap-2 px-3 py-1.5">
                <span className="min-w-0 flex-1 truncate"><b>{e.de}</b> · {e.assunto}</span>
                <button type="button" className="flex items-center gap-1 underline hover:text-foreground"
                  onClick={() => { const d = ignorados.get(e.id); if (d) remover("descartes", d.id) }}>
                  <Undo2 className="size-3.5" />voltar para a lista
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    )}
    </div>
  )
}

// --- Agenda -----------------------------------------------------------------

function Evento({ c, agora }: { c: Compromisso; agora: string }) {
  const recusado = c.minha_resposta === "recusado"
  const agoraSim = !recusado && acontecendo(c, agora)
  return (
    <li className={cn("group flex items-start gap-3 py-1.5 text-sm", recusado && "opacity-50 line-through",
      agoraSim && "-mx-2 rounded-lg border-l-4 border-[#E8590C] bg-[#FFE8D6] px-2 text-[#7A2E00] cp-pulso")}>
      <span className={cn("w-24 shrink-0 font-mono text-xs tabular-nums", agoraSim ? "font-bold text-[#B54300]" : "text-muted-foreground")}>
        {c.dia_inteiro ? "dia inteiro" : `${hora(c.inicio)} ${hora(c.fim)}`}
      </span>
      <span className="min-w-0 flex-1">
        {agoraSim && <span className="mr-1.5 rounded bg-[#E8590C] px-1.5 py-0.5 text-3xs font-bold uppercase text-white">agora</span>}
        <span className="font-semibold">{c.assunto}</span>
        {c.teams && <Video className="ml-1.5 inline size-3.5 text-[#4B53BC]" aria-label="Teams" />}
        <span className="block truncate text-xs text-muted-foreground">
          {[c.local, c.organizador && `org. ${c.organizador}`].filter(Boolean).join(" · ")}
        </span>
      </span>
      {c.minha_resposta && !["organizador", "aceito", "nenhuma"].includes(c.minha_resposta) && (
        <Pilula texto={c.minha_resposta} className={c.minha_resposta === "nao respondido" ? "bg-[var(--selo-aviso-fundo)] text-[var(--selo-aviso-texto)]" : "bg-secondary"} />
      )}
      {!recusado && <BotaoFazerAta c={c} />}
    </li>
  )
}

const agoraTexto = () => {
  const d = new Date()
  return `${isoDia(d)} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`
}

/** "AAAA-MM-DD HH:MM" de agora, renovado a cada 30 s (para destacar o que está acontecendo). */
function useAgora() {
  const [agora, setAgora] = useState(agoraTexto)
  usePolling(() => setAgora(agoraTexto()), 30000) // para com a aba oculta
  return agora
}

const acontecendo = (c: Compromisso, agora: string) => !c.dia_inteiro && c.inicio <= agora && agora < (c.fim ?? c.inicio)

const isoDia = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`

/** Agrupa os compromissos por dia (AAAA-MM-DD), na ordem. */
function agruparPorDia(lista: Compromisso[], filtro: (dia: string, c: Compromisso) => boolean) {
  const m = new Map<string, Compromisso[]>()
  for (const c of lista) {
    const d = c.inicio.slice(0, 10)
    if (!filtro(d, c)) continue
    m.set(d, [...(m.get(d) ?? []), c])
  }
  return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]))
}

function DiaLista({ d, evs, hoje }: { d: string; evs: Compromisso[]; hoje: string }) {
  const dt = new Date(d + "T12:00:00")
  const ehHoje = d === hoje
  const agora = useAgora()
  return (
    <section id={`dia-${d}`} className={cn("scroll-mt-4 rounded-xl border bg-card p-3", ehHoje && "border-primary ring-2 ring-primary/20", d < hoje && "opacity-70")}>
      <h3 className="mb-1 flex items-baseline gap-2 text-sm">
        <span className="font-[var(--font-display)] text-2xl leading-none">{dt.getDate()}</span>
        <span className="sobretitulo">{SEMANA[dt.getDay()]}{ehHoje && " · hoje"}</span>
        <span className="ml-auto text-xs text-muted-foreground">{evs.length}</span>
      </h3>
      <ul className="divide-y">{evs.map(c => <Evento key={c.id + c.inicio} c={c} agora={agora} />)}</ul>
    </section>
  )
}

/** De hoje até domingo: o dia que passou sai da lista. */
export function AgendaSemana() {
  const { snaps } = useCentral(useShallow(s => ({ snaps: s.snaps })))
  if (!snaps.outlook) return <Vazio>Sem coleta do Outlook ainda.</Vazio>
  const hoje = hojeISO()
  const dom = new Date(hoje + "T12:00:00")
  dom.setDate(dom.getDate() + ((7 - dom.getDay()) % 7))
  const fim = isoDia(dom)
  const dias = agruparPorDia(snaps.outlook.agenda, (d, c) => d >= hoje && d <= fim && c.minha_resposta !== "recusado")
  if (!dias.length) return <Vazio>Nada na agenda até domingo.</Vazio>
  return (
    <div className="cp-cascata space-y-3">
      {dias.map(([d, evs]) => <DiaLista key={d} d={d} evs={evs} hoje={hoje} />)}
    </div>
  )
}


/** Coluna direita da tela Hoje: agenda da semana (de hoje até domingo). */
export function CalendarioLateral() {
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <h2 className="titulo-secao text-xs">Agenda da semana</h2>
      </div>
      <AgendaSemana />
    </div>
  )
}
