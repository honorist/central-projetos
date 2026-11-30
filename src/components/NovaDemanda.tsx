// Demanda nova no Quadro de Notas do sistema de demandas: os mesmos campos do site. Antes de gravar mostra a
// confirmação com o texto final; se já existe uma minha com o mesmo título há menos de 2 h, avisa
// e só cria de novo se eu pedir.

import { useState } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { criarDemanda, type CamposNovaDemanda as Campos } from "@/lib/api"
import { confirmar } from "@/lib/confirmar"
import { dispararAtualizacao } from "@/lib/execucoes"
import type { SnapshotDemandas } from "@/lib/tipos"
import { rotulo } from "@/lib/configPublica"

export function NovaDemanda({ snap, aoFechar }: { snap: SnapshotDemandas; aoFechar: () => void }) {
  const [c, setC] = useState<Campos>({ titulo: "", tipo: snap.tipos[0] ?? "", projetoId: "", sistema: "", descricao: "" })
  const [erro, setErro] = useState("")
  const [gravando, setGravando] = useState(false)
  const muda = (x: Partial<Campos>) => setC(v => ({ ...v, ...x }))
  const rotuloProjeto = snap.projetos.find(p => String(p.id) === c.projetoId)?.rotulo ?? "Projeto a definir"

  async function enviar(forcar = false) {
    if (!c.titulo.trim()) { setErro("Preencha o título."); return }
    setErro("")
    if (!forcar && !(await confirmar({
      titulo: `Criar esta demanda na ${rotulo("demandas")}?`,
      texto: [`Título: ${c.titulo.trim()}`, `Tipo: ${c.tipo}`, `Projeto: ${rotuloProjeto}`, c.sistema.trim() && `Sistema/TAG: ${c.sistema.trim()}`, c.descricao.trim() && `Descrição: ${c.descricao.trim()}`]
        .filter(Boolean).join(" · "),
      acao: "Criar demanda",
    }))) return
    setGravando(true)
    try {
      const r = await criarDemanda({ ...c, forcar })
      if (r.erro) { setErro(r.erro); return }
      if (r.duplicada) {
        if (await confirmar({ titulo: "Parece repetida", texto: `Você criou ${r.duplicada.codigo} "${r.duplicada.titulo}" há pouco. Criar outra mesmo assim?`, acao: "Criar outra" })) await enviar(true)
        return
      }
      toast.success(`Demanda ${r.demanda?.codigo ?? ""} criada na ${rotulo("demandas")}.`)
      dispararAtualizacao("demandas")
      aoFechar()
    } catch (e) {
      setErro((e as Error).message)
    } finally {
      setGravando(false)
    }
  }

  return (
    <Dialog open onOpenChange={a => !a && aoFechar()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Nova demanda na {rotulo("demandas")}</DialogTitle>
          <DialogDescription>Vai para a coluna "Em avaliação" do Quadro de Notas; o planejamento da {rotulo("demandas")} estima as horas.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3 text-sm">
          <label className="block space-y-1"><span className="font-medium">Título *</span>
            <Input value={c.titulo} onChange={e => muda({ titulo: e.target.value })} autoFocus /></label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block space-y-1"><span className="font-medium">Projeto (código {rotulo("sigla")} ↔ {rotulo("demandas")})</span>
              <select className="h-9 w-full rounded-md border bg-card px-2" value={c.projetoId} onChange={e => muda({ projetoId: e.target.value })}>
                <option value="">Projeto a definir (não está na lista)</option>
                {snap.projetos.map(p => <option key={p.id} value={String(p.id)}>{p.rotulo}</option>)}
              </select></label>
            <label className="block space-y-1"><span className="font-medium">Tipo</span>
              <select className="h-9 w-full rounded-md border bg-card px-2" value={c.tipo} onChange={e => muda({ tipo: e.target.value })}>
                {snap.tipos.map(t => <option key={t}>{t}</option>)}
              </select></label>
          </div>
          <label className="block space-y-1"><span className="font-medium">Sistema / TAG</span>
            <Input value={c.sistema} onChange={e => muda({ sistema: e.target.value })} placeholder="ex.: SDCD Caldeira 3, CLP 787-63-011" /></label>
          <label className="block space-y-1"><span className="font-medium">Descrição</span>
            <Textarea rows={5} value={c.descricao} onChange={e => muda({ descricao: e.target.value })} placeholder="O que precisa ser feito, onde, referências, contatos..." /></label>
          {erro && <p className="text-sm font-medium text-[var(--selo-perigo-texto,#9B1C21)]">{erro}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={aoFechar}>Cancelar</Button>
          <Button onClick={() => enviar()} disabled={gravando}>{gravando ? "Criando..." : "Criar demanda"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
