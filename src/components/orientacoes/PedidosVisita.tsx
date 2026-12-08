// Pedidos de visita que chegaram pelo formulário público (07/12/2026) e os padrões do Acesso Visitantes no Zeev.
// "Conferir no Zeev" lê o formulário ao vivo e mostra o que vai; "Preparar no Zeev" abre o Chrome do PC com tudo
// preenchido e PARA antes do envio: quem envia é o usuário.

import { useEffect, useState } from "react"
import { CheckCircle2, ClipboardCheck, Loader2, RotateCcw, Trash2, UsersRound, Workflow } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Vazio } from "@/components/comum"
import { lerOrientacao, salvarOrientacao, visitaNoZeev } from "@/lib/api"
import { confirmar } from "@/lib/confirmar"
import { ID_PADROES_ZEEV, contatoDoPedido, dataBr, diasAte, opcoesDeTexto, quandoVisita, type PadroesZeev, type PedidoVisita } from "@/lib/orientacoes"
import { useCentral } from "@/store/useCentral"
import { useShallow } from "zustand/react/shallow"
import { cn } from "@/lib/utils"

const cpfBr = (d?: string) => (d && d.length === 11 ? `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}` : "não informado")
const hojeLocal = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10) }

function PadroesDoZeev() {
  const [p, setP] = useState<PadroesZeev | null>(null)
  const [salvando, setSalvando] = useState(false)
  const [textoEpi, setTextoEpi] = useState("")
  useEffect(() => { lerOrientacao<PadroesZeev>(ID_PADROES_ZEEV).then(r => { setP(r ?? { id: ID_PADROES_ZEEV, criadoEm: "", atualizadoEm: "" }); setTextoEpi((r?.opcoesEpi ?? []).join("\n")) }).catch(e => toast.error(e.message)) }, [])
  if (!p) return null
  const set = (v: Partial<PadroesZeev>) => setP({ ...p, ...v })
  // as opções ficam em texto (uma por linha) enquanto digita; vão como lista ao salvar
  async function salvar() {
    if (!p) return
    setSalvando(true)
    try { setP(await salvarOrientacao({ ...p, opcoesEpi: opcoesDeTexto(textoEpi) })); toast.success("Padrões do Zeev salvos") } catch (e) { toast.error(e instanceof Error ? e.message : String(e)) } finally { setSalvando(false) }
  }
  return (
    <details className="rounded-xl border bg-card p-4" open={!p.matricula || !p.aprovador1}>
      <summary className="cursor-pointer text-sm font-bold">Padrões do Acesso Visitantes no Zeev (quem abre e quem aprova)</summary>
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        <label className="text-xs font-bold text-muted-foreground">Seu nome no Zeev<Input value={p.nomeSolicitante ?? ""} onChange={e => set({ nomeSolicitante: e.target.value })} /></label>
        <label className="text-xs font-bold text-muted-foreground">Matrícula<Input value={p.matricula ?? ""} onChange={e => set({ matricula: e.target.value })} /></label>
        <label className="text-xs font-bold text-muted-foreground">Aprovador 1 (gerente ou coordenador)<Input value={p.aprovador1 ?? ""} onChange={e => set({ aprovador1: e.target.value })} placeholder="Nome como está no Zeev" /></label>
        <label className="text-xs font-bold text-muted-foreground">Aprovador 2 (opcional)<Input value={p.aprovador2 ?? ""} onChange={e => set({ aprovador2: e.target.value })} /></label>
        <label className="text-xs font-bold text-muted-foreground">Tipo da EPI<Input value={p.tipoEpi ?? ""} onChange={e => set({ tipoEpi: e.target.value })} placeholder="Opção como aparece no Zeev" /></label>
        <label className="text-xs font-bold text-muted-foreground sm:col-span-2">Opções do Tipo da EPI (uma por linha)<textarea rows={3} className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm font-normal text-foreground" value={textoEpi} onChange={e => setTextoEpi(e.target.value)} placeholder="Como aparecem no Zeev. Com opções, o formulário público pergunta o tipo da EPI; sem opções, vale o Tipo da EPI acima." /></label>
        <label className="text-xs font-bold text-muted-foreground">Centros de custo (com refeição; vários separados por ; alternam a cada pedido)<Input value={p.centroCusto ?? ""} onChange={e => set({ centroCusto: e.target.value })} placeholder="Ex.: 2BR0000001; 2BR0000002" /></label>
      </div>
      <p className="mt-2 text-[11px] text-muted-foreground">O tipo de acesso vai sempre como "Visitantes". Refeição, internet, datas, horários, motivo e visitantes (com CPF ou passaporte) vêm do pedido. Use "Conferir no Zeev" para ver se os nomes batem com as opções do formulário.</p>
      <Button className="mt-3" size="sm" onClick={() => void salvar()} disabled={salvando}>{salvando && <Loader2 className="animate-spin" />}Salvar padrões</Button>
    </details>
  )
}

function CartaoPedido({ p, hoje }: { p: PedidoVisita; hoje: string }) {
  const salvar = useCentral(s => s.salvar)
  const [ocupado, setOcupado] = useState<"" | "conferir" | "preparar">("")
  const [resultado, setResultado] = useState<{ ok: boolean; erros?: string[]; avisos?: string[]; resumo?: { rotulo: string; valor: string }[]; vazios?: string[]; aviso_final?: string } | null>(null)
  const dias = diasAte(p.dataInicio, hoje)
  const contato = contatoDoPedido(p)

  async function zeev(validar: boolean) {
    setOcupado(validar ? "conferir" : "preparar")
    setResultado(null)
    try {
      const r = await visitaNoZeev(p.id, validar)
      setResultado(r)
      if (!validar && r.ok) toast.success("Formulário preenchido no Chrome do PC. Confira e envie por lá.")
    } catch (e) { toast.error(e instanceof Error ? e.message : String(e)) } finally { setOcupado("") }
  }
  const mudarEstado = async (estado: PedidoVisita["estado"]) => { await salvar("visitas", { ...p, estado }) }
  // liberado (08/12/2026): o gestor aprovou no Zeev; guarda quando, e o pedido sai das Pendências
  const marcarLiberado = async () => { await salvar("visitas", { ...p, estado: "liberado", zeev: { ...p.zeev, liberadoEm: new Date().toISOString() } }) }

  return (
    <article className={cn("rounded-xl border bg-card p-4", (p.estado === "liberado" || p.estado === "descartado") && "opacity-75")}>
      <div className="flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="text-lg font-extrabold">{p.empresa}</div>
          <div className="text-sm text-muted-foreground">{quandoVisita(p)}{p.refeicao ? " · com refeição" : ""}{p.internet ? " · com internet" : ""}{p.centroCusto ? ` · centro de custo ${p.centroCusto}` : ""}</div>
        </div>
        {p.suspeito && <span className="rounded-full bg-[var(--selo-perigo-fundo)] px-2.5 py-0.5 text-xs font-bold text-[var(--selo-perigo-texto)]" title="O campo escondido do formulário veio preenchido: pode ser robô ou o preenchimento automático do navegador. Confira e descarte se não fizer sentido.">Possível robô</span>}
        <span className={cn("rounded-full px-2.5 py-0.5 text-xs font-bold",
          (p.estado === "preparado" || p.estado === "liberado") ? "bg-[var(--green-050)] text-[var(--marca-verde-escuro)] dark:bg-secondary"
            : p.estado === "descartado" ? "bg-secondary text-muted-foreground"
              : dias <= 2 ? "bg-[var(--selo-perigo-fundo)] text-[var(--selo-perigo-texto)]" : "bg-[var(--selo-aviso-fundo)] text-[var(--selo-aviso-texto)]")}>
          {p.estado === "preparado" ? "Aguardando liberação" : p.estado === "liberado" ? "Liberado" : p.estado === "descartado" ? "Descartado" : dias < 0 ? "Data já passou" : dias === 0 ? "Visita hoje" : `Visita em ${dias} dia${dias === 1 ? "" : "s"}`}
        </span>
      </div>
      <p className="mt-2 whitespace-pre-wrap text-sm">{p.motivo}</p>
      <div className="mt-2 text-sm"><span className="font-semibold">Contato:</span> {contato.nome ? `${contato.nome} · ` : ""}{contato.emails.map((e, i) => <span key={e}>{i > 0 && ", "}<a className="underline" href={`mailto:${e}`}>{e}</a></span>)}{contato.telefone ? ` · ${contato.telefone}` : ""}{p.tipoEpi ? ` · EPI: ${p.tipoEpi}` : ""}</div>
      <div className="mt-3 rounded-md border">
        <div className="flex items-center gap-1.5 border-b bg-secondary/50 px-2 py-1 text-xs font-bold"><UsersRound className="size-3.5" />{p.visitantes.length} visitante{p.visitantes.length === 1 ? "" : "s"}</div>
        <ul className="divide-y text-sm">
          {p.visitantes.map((v, i) => <li key={i} className="flex flex-wrap gap-x-3 px-2 py-1"><span className="font-semibold">{v.nome}</span><span className="text-muted-foreground">{dataBr(v.nascimento)}</span><span className="text-muted-foreground">{v.estrangeiro ? `Passaporte/RNE ${v.documento ?? ""}` : `CPF ${cpfBr(v.documento)}`}</span><span className="text-muted-foreground">{v.email}</span>{v.estrangeiro && <span className="text-xs font-bold">estrangeiro</span>}</li>)}
        </ul>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {p.estado === "novo" && <>
          <Button size="sm" variant="outline" onClick={() => void zeev(true)} disabled={!!ocupado}>{ocupado === "conferir" ? <Loader2 className="animate-spin" /> : <ClipboardCheck />}Conferir no Zeev</Button>
          <Button size="sm" onClick={() => void zeev(false)} disabled={!!ocupado} title="Abre o Chrome do PC com o Acesso Visitantes preenchido e para antes do envio">{ocupado === "preparar" ? <Loader2 className="animate-spin" /> : <Workflow />}Preparar no Zeev</Button>
          <Button size="sm" variant="ghost" onClick={async () => { if (await confirmar({ titulo: "Descartar este pedido?", texto: "Ele sai de O que pede ação; dá para voltar depois.", acao: "Descartar" })) await mudarEstado("descartado") }}><Trash2 />Descartar</Button>
        </>}
        {p.estado === "preparado" && <>
          <Button size="sm" onClick={() => void marcarLiberado()} title="Use quando o gestor liberar o pedido no Zeev: ele sai das Pendências"><CheckCircle2 />Marcar liberado</Button>
          <Button size="sm" variant="ghost" onClick={() => void mudarEstado("novo")}><RotateCcw />Preparar de novo</Button>
        </>}
        {p.estado === "descartado" && <Button size="sm" variant="ghost" onClick={() => void mudarEstado("novo")}><RotateCcw />Voltar para a lista</Button>}
      </div>
      {resultado && (
        <div className={cn("mt-3 rounded-md border p-3 text-sm", resultado.ok ? "border-[var(--marca-verde)]" : "border-[var(--status-danger)]")}>
          <div className="flex items-center gap-1.5 font-bold">{resultado.ok ? <><CheckCircle2 className="size-4 text-[var(--marca-verde)]" />Tudo certo com o formulário do Zeev</> : "O Zeev não aceitou alguns valores"}</div>
          {!!resultado.erros?.length && <ul className="mt-1 list-disc pl-5 text-[var(--selo-perigo-texto)]">{resultado.erros.map((e, i) => <li key={i}>{e}</li>)}</ul>}
          {!!resultado.avisos?.length && <ul className="mt-1 list-disc pl-5 text-muted-foreground">{resultado.avisos.map((e, i) => <li key={i}>{e}</li>)}</ul>}
          {!!resultado.vazios?.length && <p className="mt-1 text-muted-foreground">Ficaram em branco: {resultado.vazios.join(", ")}</p>}
          {resultado.aviso_final && <p className="mt-1 font-semibold">{resultado.aviso_final}</p>}
          {!!resultado.resumo?.length && (
            <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">{resultado.resumo.map((r, i) => <div key={i} className="contents"><dt className="text-muted-foreground">{r.rotulo}</dt><dd className="whitespace-pre-wrap">{r.valor}</dd></div>)}</dl>
          )}
        </div>
      )}
    </article>
  )
}

export function PedidosVisita() {
  const { visitas } = useCentral(useShallow(s => ({ visitas: s.visitas })))
  const [verTodos, setVerTodos] = useState(false)
  const hoje = hojeLocal()
  const ordenados = [...visitas].sort((a, b) => (a.estado === "novo" || a.estado === "preparado" ? 0 : 1) - (b.estado === "novo" || b.estado === "preparado" ? 0 : 1) || a.dataInicio.localeCompare(b.dataInicio))
  const lista = verTodos ? ordenados : ordenados.filter(p => p.estado === "novo" || p.estado === "preparado")
  return (
    <div className="space-y-4">
      <PadroesDoZeev />
      <div className="flex items-center gap-2">
        <h2 className="text-lg font-extrabold">Pedidos de visita</h2>
        <label className="ml-auto flex items-center gap-1.5 text-sm"><input type="checkbox" checked={verTodos} onChange={e => setVerTodos(e.target.checked)} />Mostrar liberados e descartados</label>
      </div>
      {!lista.length ? <Vazio>Nenhum pedido aberto. Os pedidos do formulário da página de visita aparecem aqui e em O que pede ação, na tela Hoje.</Vazio>
        : <div className="grid gap-3 lg:grid-cols-2">{lista.map(p => <CartaoPedido key={p.id} p={p} hoje={hoje} />)}</div>}
    </div>
  )
}
