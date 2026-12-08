// Formulário de pedido de visita da página pública (07/12/2026). Grava um pedido na Central (POST
// /api/publico/visita); quem recebe prepara o Acesso Visitantes no Zeev. Só fetch direto: este arquivo vai no
// bundle público e não pode puxar a API da Central.

import { useState, type FormEvent } from "react"
import { CheckCircle2, ClipboardList, Loader2, Plus, Send, Trash2 } from "lucide-react"
import type { NovoPedidoVisita, Visitante } from "@/lib/orientacoes"
import { cn } from "@/lib/utils"

const vazio = (): Visitante => ({ nome: "", nascimento: "", estrangeiro: false, documento: "", email: "" })
/** 000.000.000-00 enquanto digita (só a máscara; quem confere os dígitos é o servidor) */
const mascaraCpf = (t: string) => t.replace(/\D/g, "").slice(0, 11).replace(/(\d{3})(\d)/, "$1.$2").replace(/(\d{3})(\d)/, "$1.$2").replace(/(\d{3})(\d{1,2})$/, "$1-$2")
const hojeLocal = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10) }

const rotulo = "mb-1 block text-sm font-bold"
const campo = "h-11 w-full rounded-md border bg-background px-3 text-[15px] outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"

export function FormVisita({ previa = false, opcoesEpi = [] }: {
  /** na aba interna: mostra o formulário, mas não envia */
  previa?: boolean
  /** opções do tipo da EPI (dos padrões do Zeev); vazio = não pergunta */
  opcoesEpi?: string[]
}) {
  const [f, setF] = useState({ empresa: "", tipoEpi: "", dataInicio: "", dataFim: "", horarioEntrada: "08:00", horarioSaida: "17:00", refeicao: true, internet: false, motivo: "", isca: "" })
  const [visitantes, setVisitantes] = useState<Visitante[]>([vazio()])
  const [estado, setEstado] = useState<"editando" | "enviando" | "enviado">("editando")
  const [erro, setErro] = useState("")
  const hoje = hojeLocal()

  const muda = (k: keyof typeof f) => (e: { target: { value: string } }) => setF(x => ({ ...x, [k]: e.target.value }))
  const mudaVisitante = (i: number, v: Partial<Visitante>) => setVisitantes(vs => vs.map((x, j) => (j === i ? { ...x, ...v } : x)))

  async function enviar(e: FormEvent) {
    e.preventDefault()
    if (previa) { setErro("Pré-visualização: na página pública o pedido é enviado para você."); return }
    setErro("")
    setEstado("enviando")
    const corpo: NovoPedidoVisita = {
      empresa: f.empresa, ...(opcoesEpi.length ? { tipoEpi: f.tipoEpi } : {}),
      dataInicio: f.dataInicio, dataFim: f.dataFim || f.dataInicio, horarioEntrada: f.horarioEntrada, horarioSaida: f.horarioSaida,
      refeicao: f.refeicao, internet: f.internet, motivo: f.motivo, visitantes, site: f.isca,
    }
    try {
      const res = await fetch("/api/publico/visita", { method: "POST", headers: { "Content-Type": "application/json", "X-Central": "1" }, body: JSON.stringify(corpo) })
      const r = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(r.erro ?? `Não foi possível enviar (erro ${res.status})`)
      setEstado("enviado")
    } catch (x) {
      setErro(x instanceof Error ? x.message : String(x))
      setEstado("editando")
    }
  }

  if (estado === "enviado") {
    return (
      <section className="rounded-xl border-2 border-[var(--marca-verde)] bg-[var(--green-050)] p-5 text-center dark:bg-card">
        <CheckCircle2 className="mx-auto size-10 text-[var(--marca-verde)]" />
        <h2 className="mt-2 text-xl font-black">Pedido enviado</h2>
        <p className="mt-1 text-[15px]">Pedido recebido. A equipe vai abrir o acesso no sistema da empresa e avisar pelo email informado quando estiver aprovado.</p>
        <p className="mt-2 text-sm text-muted-foreground">Enquanto isso, confira abaixo os EPIs necessários para o dia da visita.</p>
      </section>
    )
  }

  return (
    <section id="formulario" aria-labelledby="titulo-form" className="rounded-xl border-2 border-[var(--marca-verde)] bg-card p-4 shadow-sm sm:p-5">
      <h2 id="titulo-form" className="flex items-center gap-2 text-xl font-black"><ClipboardList className="size-5 text-[var(--marca-verde-escuro)]" />Solicitar visita</h2>
      <p className="mt-1 text-sm text-muted-foreground">Preencha com antecedência. Cada visitante precisa de nome completo, data de nascimento, CPF (ou passaporte, se for estrangeiro) e email.</p>
      <form onSubmit={enviar} className="mt-4 space-y-4" noValidate={false}>
        {/* isca para robôs: invisível para pessoas. 08/12/2026: nome e rótulo sem sentido para o autofill do
            navegador não preencher (pedido preenchido por ele ia marcado como suspeito). */}
        <div aria-hidden className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
          <label>Código interno <input name="cp-x7q-isca" tabIndex={-1} autoComplete="off" data-lpignore="true" data-1p-ignore value={f.isca} onChange={muda("isca")} /></label>
        </div>

        <fieldset className="grid gap-3 sm:grid-cols-2">
          <legend className="mb-2 text-sm font-black uppercase tracking-wide text-muted-foreground">Quem visita</legend>
          <label className="sm:col-span-2"><span className={rotulo}>Empresa ou instituição</span><input required className={campo} value={f.empresa} onChange={muda("empresa")} autoComplete="organization" /></label>
        </fieldset>

        <fieldset className="grid gap-3 sm:grid-cols-2">
          <legend className="mb-2 text-sm font-black uppercase tracking-wide text-muted-foreground">Quando</legend>
          <label><span className={rotulo}>Data da visita</span><input required type="date" min={hoje} className={campo} value={f.dataInicio} onChange={muda("dataInicio")} /></label>
          <label><span className={rotulo}>Até (se for mais de um dia)</span><input type="date" min={f.dataInicio || hoje} className={campo} value={f.dataFim} onChange={muda("dataFim")} /></label>
          <label><span className={rotulo}>Entrada</span><input required type="time" className={campo} value={f.horarioEntrada} onChange={muda("horarioEntrada")} /></label>
          <label><span className={rotulo}>Saída</span><input required type="time" className={campo} value={f.horarioSaida} onChange={muda("horarioSaida")} /></label>
          <label className="flex items-center gap-2 sm:col-span-2"><input type="checkbox" className="size-5 accent-[var(--marca-verde)]" checked={f.refeicao} onChange={e => setF(x => ({ ...x, refeicao: e.target.checked }))} /><span className="text-[15px] font-semibold">Vai precisar de refeição</span></label>
          <label className="flex items-center gap-2 sm:col-span-2"><input type="checkbox" className="size-5 accent-[var(--marca-verde)]" checked={f.internet} onChange={e => setF(x => ({ ...x, internet: e.target.checked }))} /><span className="text-[15px] font-semibold">Vai precisar de internet</span></label>
          {opcoesEpi.length > 0 && (
            <label className="sm:col-span-2"><span className={rotulo}>Tipo da EPI</span>
              <select required className={campo} value={f.tipoEpi} onChange={muda("tipoEpi")}>
                <option value="">Escolha uma opção</option>
                {opcoesEpi.map(o => <option key={o} value={o}>{o}</option>)}
              </select>
            </label>
          )}
          <label className="sm:col-span-2"><span className={rotulo}>Motivo da visita</span><textarea required rows={3} className={cn(campo, "h-auto py-2")} value={f.motivo} onChange={muda("motivo")} /></label>
        </fieldset>

        <fieldset className="space-y-3">
          <legend className="mb-2 text-sm font-black uppercase tracking-wide text-muted-foreground">Visitantes</legend>
          {visitantes.map((v, i) => (
            <div key={i} className="rounded-lg border bg-background/60 p-3">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-sm font-black">Visitante {i + 1}</span>
                {visitantes.length > 1 && <button type="button" onClick={() => setVisitantes(vs => vs.filter((_, j) => j !== i))} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-destructive"><Trash2 className="size-4" />Tirar</button>}
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="sm:col-span-2"><span className={rotulo}>Nome completo</span><input required className={campo} value={v.nome} onChange={e => mudaVisitante(i, { nome: e.target.value })} /></label>
                <label><span className={rotulo}>Data de nascimento</span><input required type="date" max={hoje} className={campo} value={v.nascimento} onChange={e => mudaVisitante(i, { nascimento: e.target.value })} /></label>
                <label><span className={rotulo}>Email</span><input required type="email" className={campo} value={v.email} onChange={e => mudaVisitante(i, { email: e.target.value })} /></label>
                <label className="flex items-center gap-2 sm:col-span-2"><input type="checkbox" className="size-5 accent-[var(--marca-verde)]" checked={v.estrangeiro} onChange={e => mudaVisitante(i, { estrangeiro: e.target.checked, documento: "" })} /><span className="text-[15px] font-semibold">Estrangeiro</span></label>
                {v.estrangeiro
                  ? <label><span className={rotulo}>Nº do passaporte ou RNE</span><input required className={campo} value={v.documento} onChange={e => mudaVisitante(i, { documento: e.target.value })} autoComplete="off" /></label>
                  : <label><span className={rotulo}>CPF</span><input required inputMode="numeric" pattern="\d{3}\.\d{3}\.\d{3}-\d{2}" title="CPF com 11 números" placeholder="000.000.000-00" className={campo} value={mascaraCpf(v.documento)} onChange={e => mudaVisitante(i, { documento: e.target.value.replace(/\D/g, "").slice(0, 11) })} autoComplete="off" /></label>}
              </div>
            </div>
          ))}
          {visitantes.length < 20 && <button type="button" onClick={() => setVisitantes(vs => [...vs, vazio()])} className="inline-flex items-center gap-1.5 rounded-md border px-3 py-2 text-sm font-semibold hover:border-primary hover:text-primary"><Plus className="size-4" />Incluir visitante</button>}
        </fieldset>

        <p className="text-xs text-muted-foreground">Os dados são usados só para liberar o acesso.</p>
        {erro && <p role="alert" className="rounded-md bg-[var(--selo-perigo-fundo)] p-3 text-sm font-semibold text-[var(--selo-perigo-texto)]">{erro}</p>}
        <button type="submit" disabled={estado === "enviando"} className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-md bg-primary px-6 text-base font-black text-primary-foreground hover:opacity-90 disabled:opacity-60 sm:w-auto">
          {estado === "enviando" ? <Loader2 className="size-5 animate-spin" /> : <Send className="size-5" />}Enviar pedido
        </button>
      </form>
    </section>
  )
}
