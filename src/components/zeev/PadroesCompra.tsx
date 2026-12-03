// Padrões da compra no Zeev (03/12/2026): os campos da RC-CAPEX que dependem da pessoa e do contrato
// (gestor, conta, órgão...), um jogo para serviço e outro para equipamento. A Nova compra usa estes valores;
// o que estiver vazio fica em amarelo e o Zeev acusa na hora de conferir.

import { useEffect, useState } from "react"
import { Loader2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import * as api from "@/lib/api"
import { cn } from "@/lib/utils"

const CAMPOS: Record<"servico" | "equipamento", [string, string][]> = {
  servico: [["gestor_tecnico", "Gestor técnico"], ["conta_contabil", "Conta contábil"], ["grupo_mercadoria", "Grupo de mercadoria"], ["gestor_contrato", "Gestor do contrato (matrícula)"], ["orgao", "Órgão"], ["atividade", "Atividade"], ["processo_area", "Processo / área"], ["codigo_servico", "Código do serviço"], ["contrato_sap", "Contrato SAP"], ["projeto", "Projeto (lista do Zeev)"]],
  equipamento: [["gestor_tecnico", "Gestor técnico"], ["conta_contabil", "Conta contábil"], ["organizacao_compra", "Organização de compra"], ["projeto", "Projeto (lista do Zeev)"]],
}

export function PadroesCompra({ onFechar }: { onFechar: () => void }) {
  const [p, setP] = useState<api.PadroesCompra | null>(null)
  const [erro, setErro] = useState("")
  const [ocupado, setOcupado] = useState(false)
  useEffect(() => { api.lerPadroesCompra().then(setP).catch(e => setErro((e as Error).message)) }, [])
  const muda = (tipo: "servico" | "equipamento", k: string, v: string) => setP(x => (x ? { ...x, [tipo]: { ...x[tipo], [k]: v } } : x))
  return (
    <Dialog open onOpenChange={a => !a && onFechar()}>
      <DialogContent className="max-h-[94vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Padrões da compra</DialogTitle>
          <DialogDescription>Os campos da RC que a Central preenche sozinha. Escreva como aparecem nas listas do Zeev (basta o começo do texto, se ele for único).</DialogDescription>
        </DialogHeader>
        {!p && !erro && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" />Carregando...</p>}
        {p && (
          <div className="grid gap-6 sm:grid-cols-2">
            {(["servico", "equipamento"] as const).map(tipo => (
              <fieldset key={tipo} className="space-y-2">
                <legend className="mb-1 text-sm font-extrabold">{tipo === "servico" ? "Serviço (ZRSV)" : "Equipamento / material (ZRDT)"}</legend>
                {CAMPOS[tipo].map(([k, r]) => (
                  <label key={k} className="block text-sm">
                    <span className="mb-0.5 block text-xs text-muted-foreground">{r}</span>
                    <Input value={p[tipo][k] ?? ""} onChange={e => muda(tipo, k, e.target.value)}
                      className={cn(!p[tipo][k]?.trim() && "border-[var(--selo-aviso-texto)] bg-[var(--selo-aviso-fundo)]")} />
                  </label>
                ))}
              </fieldset>
            ))}
          </div>
        )}
        {erro && <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">{erro}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onFechar}>Cancelar</Button>
          <Button disabled={!p || ocupado} onClick={async () => {
            if (!p) return
            setOcupado(true); setErro("")
            try { setP(await api.gravarPadroesCompra(p)); toast.success("Padrões gravados."); onFechar() } catch (e) { setErro((e as Error).message) } finally { setOcupado(false) }
          }}>{ocupado && <Loader2 className="size-4 animate-spin" />}Gravar</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
