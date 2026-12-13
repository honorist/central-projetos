// Editar a OS no portal oficial dos Alocados (da contratada) sem sair da Central: lê o que está no
// portal agora, o usuário muda os campos e, antes de gravar, revisa a lista "de -> para".
// Só o que mudou é gravado; a mudança aparece para a contratada e entra no histórico do portal.

import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { ArrowRight, Loader2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import * as api from "@/lib/api"
import { dispararAtualizacao } from "@/lib/execucoes"
import { data } from "@/lib/format"
import { assinaturaPortal, rotulo } from "@/lib/configPublica"

const ROTULO: Record<keyof api.CamposPortal, string> = {
  status: "Status", avanco: "Avanço", previsao: "Previsão (SLA)", entrega: "Data da contratada", projetista: "Projetista", disciplina: "Disciplina", solicitante: "Solicitante", comentario: "Comentário",
}
const CAMPOS = ["status", "avanco", "previsao", "entrega", "projetista", "disciplina", "solicitante"] as const

const mostrar = (campo: keyof api.CamposPortal, v?: string | number) =>
  v === undefined || v === "" ? "-" : campo === "previsao" || campo === "entrega" ? data(String(v)) : campo === "avanco" ? `${v}%` : String(v)

export function EditarOsPortal({ os, aoTerminar }: { os: string; aoTerminar: () => void }) {
  // lê o portal sempre de novo ao abrir (sem cache entre aberturas) e não refaz com o formulário em edição
  const leitura = useQuery({ queryKey: ["os-portal", os], queryFn: () => api.lerOsPortal(os), gcTime: 0, staleTime: Infinity })
  const opcoesQ = useQuery({ queryKey: ["opcoes-portal"], queryFn: () => api.opcoesPortal().catch(() => null), gcTime: 0, staleTime: Infinity })
  const atual = leitura.data ?? null
  const opcoes = opcoesQ.data ?? { status: [...api.statusPortal()], disciplinas: [], projetistas: [] }
  // o formulário é o que veio do portal com as edições do usuário por cima
  const [edicoes, setEdicoes] = useState<api.CamposPortal>({})
  const o = leitura.data
  const form: api.CamposPortal = { ...(o ? { status: o.status, avanco: o.avanco, previsao: o.previsao, entrega: o.entrega, projetista: o.projetista, disciplina: o.disciplina, solicitante: o.solicitante } : {}), comentario: "", ...edicoes }
  const erro = leitura.error ? leitura.error.message : ""
  const [revisando, setRevisando] = useState(false)
  const [gravando, setGravando] = useState(false)

  if (erro) return <p className="text-sm text-destructive">Não consegui ler a OS no portal: {erro}</p>
  if (!atual) return <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" />Lendo a OS no {rotulo("portalContratada")}...</p>

  const avancoFinal = form.status === "Concluído" ? 100 : Number(form.avanco ?? 0)
  const mudancas: api.MudancaPortal[] = [
    ...CAMPOS.filter(c => String(c === "avanco" ? avancoFinal : form[c] ?? "") !== String(atual[c] ?? ""))
      .map(c => ({ campo: c, de: atual[c], para: c === "avanco" ? avancoFinal : form[c] })),
    ...(form.comentario?.trim() ? [{ campo: "comentario" as const, para: form.comentario.trim() }] : []),
  ]
  const muda = (c: keyof api.CamposPortal, v: string | number) => { setEdicoes(f => ({ ...f, [c]: v })); setRevisando(false) }
  const lista = (itens: string[], valor?: string) => (valor && !itens.includes(valor) ? [valor, ...itens] : itens)

  async function gravar() {
    setGravando(true)
    try {
      const enviar: api.CamposPortal = Object.fromEntries(mudancas.map(m => [m.campo, m.para]))
      const r = await api.alterarCamposPortal(os, enviar)
      toast.success(r.semMudanca ? `OS ${r.id}: nada mudou no portal` : `Portal da ${rotulo("contratada")}: OS ${r.id} atualizada (${r.mudancas.length} ${r.mudancas.length === 1 ? "campo" : "campos"})`)
      dispararAtualizacao("alocados") // relê o portal para a Central mostrar o novo
      aoTerminar()
    } catch (e) {
      toast.error(`Não gravou no portal: ${(e as Error).message}`)
    } finally {
      setGravando(false)
    }
  }

  const campo = "mt-1 w-full rounded-md border bg-background px-2 py-1.5 text-sm text-foreground"
  return (
    <div className="space-y-3 rounded-lg border bg-muted/20 p-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-xs text-muted-foreground">Status
          <select className={campo} value={form.status ?? ""} onChange={e => muda("status", e.target.value)}>
            {lista(opcoes.status, atual.status).map(s => <option key={s} value={s}>{s}</option>)}
          </select>
        </label>
        <label className="text-xs text-muted-foreground">Avanço (%)
          <input type="number" min={0} max={100} className={campo} value={avancoFinal} disabled={form.status === "Concluído"} onChange={e => muda("avanco", Number(e.target.value))} />
        </label>
        <label className="text-xs text-muted-foreground">Previsão (SLA)
          <input type="date" className={campo} value={form.previsao ?? ""} onChange={e => muda("previsao", e.target.value)} />
        </label>
        <label className="text-xs text-muted-foreground">Data {rotulo("contratada")} (entrega)
          <input type="date" className={campo} value={form.entrega ?? ""} onChange={e => muda("entrega", e.target.value)} />
        </label>
        <label className="text-xs text-muted-foreground">Projetista
          <select className={campo} value={form.projetista ?? ""} onChange={e => muda("projetista", e.target.value)}>
            <option value="">A definir</option>
            {lista(opcoes.projetistas, atual.projetista).map(s => <option key={s} value={s}>{s}</option>)}
          </select>
        </label>
        <label className="text-xs text-muted-foreground">Disciplina
          <select className={campo} value={form.disciplina ?? ""} onChange={e => muda("disciplina", e.target.value)}>
            <option value="">-</option>
            {lista(opcoes.disciplinas, atual.disciplina).map(s => <option key={s} value={s}>{s}</option>)}
          </select>
        </label>
        <label className="text-xs text-muted-foreground sm:col-span-2">Solicitante
          <input className={campo} value={form.solicitante ?? ""} onChange={e => muda("solicitante", e.target.value)} />
        </label>
        <label className="text-xs text-muted-foreground sm:col-span-2">Comentário novo (entra datado nas observações do portal)
          <textarea rows={2} className={campo} value={form.comentario ?? ""} onChange={e => muda("comentario", e.target.value)} />
        </label>
      </div>

      {revisando && mudancas.length > 0 && (
        <div className="rounded-md border border-[#F2C94C] bg-[#FFF8E1] p-3 text-sm text-[var(--selo-aviso-texto-forte)]">
          <p className="mb-1 font-semibold">Vai mudar no {rotulo("portalContratada")}:</p>
          <ul className="space-y-0.5">
            {mudancas.map(m => (
              <li key={m.campo} className="flex flex-wrap items-center gap-1.5">
                <b>{ROTULO[m.campo]}:</b>
                {m.campo === "comentario" ? <span>"{m.para}"</span> : <><span className="line-through opacity-70">{mostrar(m.campo, m.de)}</span><ArrowRight className="size-3.5" /><span className="font-semibold">{mostrar(m.campo, m.para)}</span></>}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs">O portal é compartilhado com a {rotulo("contratada")}: a mudança aparece para eles e fica no histórico como "{assinaturaPortal()}".{form.status === "Concluído" && " Concluído põe o avanço em 100%."}</p>
        </div>
      )}

      <div className="flex justify-end gap-2">
        <Button size="sm" variant="outline" onClick={aoTerminar}>Cancelar</Button>
        {!revisando
          ? <Button size="sm" disabled={!mudancas.length} onClick={() => setRevisando(true)}>{mudancas.length ? `Revisar ${mudancas.length} ${mudancas.length === 1 ? "mudança" : "mudanças"}` : "Nada mudou"}</Button>
          : <Button size="sm" disabled={gravando} onClick={gravar}>{gravando ? <><Loader2 className="size-4 animate-spin" />Gravando...</> : "Gravar no portal"}</Button>}
      </div>
    </div>
  )
}
