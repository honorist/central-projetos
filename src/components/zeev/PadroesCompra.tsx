// Padrões da compra no Zeev (03/12/2026): os campos da RC-CAPEX que a Central preenche sozinha. Equipamento tem
// um jogo só; serviço tem um por empresa (contrato), porque o contrato muda a organização, a conta, o código do
// serviço e o final do PEP. O que estiver vazio fica em amarelo e o Zeev acusa na hora de conferir.

import { useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Loader2, Plus, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import * as api from "@/lib/api"
import { cn } from "@/lib/utils"

const CAMPOS_SERVICO: [string, string][] = [["contrato_sap", "Contrato SAP"], ["organizacao_compra", "Organização de compra"], ["conta_contabil", "Conta contábil"], ["codigo_servico", "Código do serviço"], ["grupo_mercadoria", "Grupo de mercadoria"], ["gestor_tecnico", "Gestor técnico"], ["gestor_contrato", "Gestor do contrato (matrícula)"], ["orgao", "Órgão"], ["atividade", "Atividade"], ["processo_area", "Processo / área"], ["projeto", "Projeto (lista do Zeev)"]]
const CAMPOS_EQUIPAMENTO: [string, string][] = [["gestor_tecnico", "Gestor técnico"], ["conta_contabil", "Conta contábil"], ["organizacao_compra", "Organização de compra"], ["projeto", "Projeto (lista do Zeev)"]]
const FINAIS: [string, string][] = [["01", "01 Engenharia"], ["04", "04 Serviços"], ["05", "05 Gerenciamento"]]
const amarelo = (v?: string) => cn(!v?.trim() && "border-[var(--selo-aviso-texto)] bg-[var(--selo-aviso-fundo)]")

export function PadroesCompra({ onFechar }: { onFechar: () => void }) {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ["padroes-compra"], queryFn: api.lerPadroesCompra, staleTime: 0, gcTime: 0 })
  // rascunho da edição: vale a partir da primeira mudança; antes disso vale o que veio do servidor
  const [rascunho, setRascunho] = useState<api.PadroesCompra | null>(null)
  const p = rascunho ?? q.data ?? null
  // atualizador funcional: duas mudanças no mesmo instante (digitar rápido, colar) partem do rascunho mais novo, não
  // do capturado no desenho, que perdia a primeira
  const servidor = q.data ?? null
  const setP = (f: api.PadroesCompra | ((x: api.PadroesCompra | null) => api.PadroesCompra | null) | null) =>
    setRascunho(r => (typeof f === "function" ? f(r ?? servidor) : f))
  const [erroGravar, setErro] = useState("")
  const erro = erroGravar || (q.error ? (q.error as Error).message : "")
  const [ocupado, setOcupado] = useState(false)
  const mudaEmpresa = (i: number, k: string, v: string) => setP(x => (x ? { ...x, servicos: x.servicos.map((e, j) => (j === i ? { ...e, [k]: v } : e)) } : x))
  const mudaEquip = (k: string, v: string) => setP(x => (x ? { ...x, equipamento: { ...x.equipamento, [k]: v } } : x))
  return (
    <Dialog open onOpenChange={a => !a && onFechar()}>
      <DialogContent className="max-h-[94vh] overflow-y-auto sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>Padrões da compra</DialogTitle>
          <DialogDescription>Os campos da RC que a Central preenche sozinha. Escreva como aparecem nas listas do Zeev (basta o começo do texto, se ele for único).</DialogDescription>
        </DialogHeader>
        {!p && !erro && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" />Carregando...</p>}
        {p && (
          <div className="space-y-6">
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-extrabold">Serviço (ZRSV): uma por empresa / contrato</h3>
                <Button size="sm" variant="outline" onClick={() => setP(x => (x ? { ...x, servicos: [...x.servicos, { nome: "", final: "04" }] } : x))}><Plus className="size-4" />Empresa</Button>
              </div>
              {!p.servicos.length && <p className="text-sm text-muted-foreground">Nenhuma empresa cadastrada.</p>}
              {p.servicos.map((e, i) => (
                <fieldset key={i} className="rounded-lg border p-3">
                  <div className="mb-2 grid gap-2 sm:grid-cols-[1fr_12rem_auto]">
                    <label className="text-sm"><span className="mb-0.5 block text-xs text-muted-foreground">Empresa</span>
                      <Input value={e.nome} onChange={ev => mudaEmpresa(i, "nome", ev.target.value)} className={amarelo(e.nome)} placeholder="Nome da empresa" /></label>
                    <label className="text-sm"><span className="mb-0.5 block text-xs text-muted-foreground">Final do PEP</span>
                      <select className="h-9 w-full rounded-md border bg-transparent px-2 text-sm" value={e.final} onChange={ev => mudaEmpresa(i, "final", ev.target.value)}>
                        {FINAIS.map(([v, r]) => <option key={v} value={v}>{r}</option>)}
                      </select></label>
                    <Button variant="ghost" size="icon" className="self-end" aria-label={`Tirar a empresa ${e.nome || i + 1}`} onClick={() => setP(x => (x ? { ...x, servicos: x.servicos.filter((_, j) => j !== i) } : x))}><Trash2 className="size-4" /></Button>
                  </div>
                  <div className="grid gap-2 sm:grid-cols-3">
                    {CAMPOS_SERVICO.map(([k, r]) => (
                      <label key={k} className="block text-sm"><span className="mb-0.5 block text-xs text-muted-foreground">{r}</span>
                        <Input value={e[k] ?? ""} onChange={ev => mudaEmpresa(i, k, ev.target.value)} className={amarelo(e[k])} /></label>
                    ))}
                  </div>
                </fieldset>
              ))}
            </section>
            <section className="space-y-2">
              <h3 className="text-sm font-extrabold">Equipamento / material (ZRDT)</h3>
              <div className="grid gap-2 sm:grid-cols-2">
                {CAMPOS_EQUIPAMENTO.map(([k, r]) => (
                  <label key={k} className="block text-sm"><span className="mb-0.5 block text-xs text-muted-foreground">{r}</span>
                    <Input value={p.equipamento[k] ?? ""} onChange={ev => mudaEquip(k, ev.target.value)} className={amarelo(p.equipamento[k])} /></label>
                ))}
              </div>
            </section>
          </div>
        )}
        {erro && <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">{erro}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onFechar}>Cancelar</Button>
          <Button disabled={!p || ocupado} onClick={async () => {
            if (!p) return
            setOcupado(true); setErro("")
            try { const g = await api.gravarPadroesCompra(p); setP(g); qc.setQueryData(["padroes-compra"], g); toast.success("Padrões gravados."); onFechar() } catch (e) { setErro((e as Error).message) } finally { setOcupado(false) }
          }}>{ocupado && <Loader2 className="size-4 animate-spin" />}Gravar</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
