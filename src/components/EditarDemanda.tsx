// Editar uma demanda já criada no Quadro de Notas do sistema de demandas. Mesma regra do site: o consultor só edita a
// própria demanda enquanto está "Em avaliação" (depois de virar nota, só o fornecedor). "Melhorar com Claude"
// pede ao Claude (sem ferramentas) uma descrição reescrita para orçar e executar; a sugestão aparece ao lado,
// editável, e só entra no campo se eu clicar em "Usar". Antes de gravar mostra o antes x depois e pede Confirmar.

import { useEffect, useState } from "react"
import { Sparkles } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import {
  detalheDemanda, editarDemanda, melhorarDemanda,
  type DetalheDemanda, type EdicaoDemanda, type MudancaDemanda,
} from "@/lib/api"
import { dispararAtualizacao } from "@/lib/execucoes"
import { cn } from "@/lib/utils"
import { rotulo } from "@/lib/configPublica"

const NOME_CAMPO: Record<string, string> = { titulo: "Título", tipo: "Tipo", projeto: "Projeto", sistema: "Sistema / TAG", descricao: "Descrição" }

export function EditarDemanda({ codigo, projetoCentral, aoFechar }: { codigo: string; projetoCentral: string; aoFechar: () => void }) {
  const [det, setDet] = useState<DetalheDemanda | null>(null)
  const [c, setC] = useState<EdicaoDemanda | null>(null)
  const [erro, setErro] = useState("")
  const [sugestao, setSugestao] = useState<string | null>(null)
  const [pensando, setPensando] = useState(false)
  const [previa, setPrevia] = useState<MudancaDemanda[] | null>(null)
  const [gravando, setGravando] = useState(false)
  const muda = (x: Partial<EdicaoDemanda>) => { setC(v => (v ? { ...v, ...x } : v)); setPrevia(null) }

  useEffect(() => {
    detalheDemanda(codigo).then(d => {
      if (d.erro) { setErro(d.erro); return }
      setDet(d)
      setC({ titulo: d.demanda.titulo, tipo: d.demanda.tipo, projetoId: d.projetoId, sistema: d.demanda.sistema, descricao: d.demanda.descricao })
    }).catch(e => setErro((e as Error).message))
  }, [codigo])

  async function melhorar() {
    if (!c || !det) return
    setPensando(true); setErro("")
    try {
      const r = await melhorarDemanda(codigo, { ...c, informacoes: det.informacoes, projeto: projetoCentral })
      setSugestao(r.descricao)
    } catch (e) { setErro((e as Error).message) } finally { setPensando(false) }
  }

  async function revisar() {
    if (!c) return
    if (!c.titulo.trim()) { setErro("Preencha o título."); return }
    setErro("")
    try {
      const r = await editarDemanda(codigo, c, false)
      if (r.erro) { setErro(r.erro); return }
      setPrevia(r.mudancas ?? [])
    } catch (e) { setErro((e as Error).message) }
  }

  async function gravar() {
    if (!c) return
    setGravando(true)
    try {
      const r = await editarDemanda(codigo, c, true)
      if (r.erro || !r.editada) { setErro(r.erro ?? "Não gravou."); return }
      if (r.conferido) toast.success(`${codigo} atualizada na ${rotulo("demandas")}.`)
      else toast.warning(`${codigo} foi enviada, mas a releitura não bateu com o que mandei. Confira no site.`)
      dispararAtualizacao("demandas")
      aoFechar()
    } catch (e) { setErro((e as Error).message) } finally { setGravando(false) }
  }

  const lim = det?.limites
  const bloqueado = det?.motivoNaoEditar
  return (
    <Dialog open onOpenChange={a => !a && aoFechar()}>
      <DialogContent className={cn("max-h-[92vh] overflow-y-auto", sugestao !== null ? "sm:max-w-6xl" : "sm:max-w-2xl")}>
        <DialogHeader>
          <DialogTitle>Editar {codigo} na {rotulo("demandas")}</DialogTitle>
          <DialogDescription>Os mesmos campos do "Editar dados" do Quadro de Notas. Nada é gravado antes do Confirmar.</DialogDescription>
        </DialogHeader>
        {!det || !c ? (
          <p className="py-6 text-center text-sm text-muted-foreground">{erro || `Lendo a demanda na ${rotulo("demandas")}...`}</p>
        ) : bloqueado ? (
          <p className="py-4 text-sm">{bloqueado}</p>
        ) : previa ? (
          <div className="max-h-[60vh] space-y-3 overflow-auto text-sm">
            <p className="font-medium">Vai mudar na {rotulo("demandas")}:</p>
            {previa.map(m => (
              <div key={m.campo} className="rounded-md border p-2">
                <p className="mb-1 text-xs font-semibold uppercase text-muted-foreground">{NOME_CAMPO[m.campo] ?? m.campo}</p>
                <div className="grid gap-2 md:grid-cols-2">
                  <pre className="whitespace-pre-wrap rounded bg-muted p-2 font-sans text-xs text-muted-foreground line-through decoration-1">{m.antes || "(vazio)"}</pre>
                  <pre className="whitespace-pre-wrap rounded bg-[var(--selo-ok-fundo,#E7F6EC)] p-2 font-sans text-xs">{m.depois || "(vazio)"}</pre>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className={sugestao !== null ? "grid gap-4 md:grid-cols-2" : ""}>
            <div className="space-y-3 text-sm">
              <label className="block space-y-1"><span className="font-medium">Título *</span>
                <Input value={c.titulo} maxLength={lim?.titulo} onChange={e => muda({ titulo: e.target.value })} /></label>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block space-y-1"><span className="font-medium">Projeto ({rotulo("sigla")} ↔ {rotulo("demandas")})</span>
                  <select className="h-9 w-full rounded-md border bg-card px-2" value={c.projetoId} onChange={e => muda({ projetoId: e.target.value })}>
                    <option value="">Projeto a definir</option>
                    {det.projetos.map(p => <option key={p.id} value={p.id}>{p.rotulo}</option>)}
                  </select></label>
                <label className="block space-y-1"><span className="font-medium">Tipo</span>
                  <select className="h-9 w-full rounded-md border bg-card px-2" value={c.tipo} onChange={e => muda({ tipo: e.target.value })}>
                    {[...new Set([...det.tipos, c.tipo])].map(t => <option key={t}>{t}</option>)}
                  </select></label>
              </div>
              <label className="block space-y-1"><span className="font-medium">Sistema / TAG</span>
                <Input value={c.sistema} maxLength={lim?.sistema} onChange={e => muda({ sistema: e.target.value })} /></label>
              <label className="block space-y-1">
                <span className="flex items-center font-medium">Descrição
                  <span className="ml-auto text-xs font-normal text-muted-foreground">{c.descricao.length}/{lim?.descricao}</span></span>
                <Textarea rows={12} value={c.descricao} maxLength={lim?.descricao} onChange={e => muda({ descricao: e.target.value })} /></label>
              <Button variant="outline" size="sm" onClick={melhorar} disabled={pensando}>
                <Sparkles className="size-4" />{pensando ? "Claude escrevendo (até 2 min)..." : "Melhorar com Claude"}
              </Button>
            </div>
            {sugestao !== null && (
              <div className="space-y-2 text-sm">
                <p className="font-medium">Sugestão do Claude <span className="text-xs font-normal text-muted-foreground">(revise; o que estiver "[a informar pela {rotulo("empresa")}]" é seu)</span></p>
                <Textarea rows={17} value={sugestao} onChange={e => setSugestao(e.target.value)} />
                <div className="flex gap-2">
                  <Button size="sm" onClick={() => { muda({ descricao: sugestao.slice(0, lim?.descricao ?? 8000) }); setSugestao(null) }}>Usar na descrição</Button>
                  <Button size="sm" variant="outline" onClick={() => setSugestao(null)}>Descartar</Button>
                </div>
              </div>
            )}
          </div>
        )}
        {erro && det && <p className="text-sm font-medium text-[var(--selo-perigo-texto,#9B1C21)]">{erro}</p>}
        <DialogFooter>
          {previa ? (
            <>
              <Button variant="outline" onClick={() => setPrevia(null)}>Voltar</Button>
              <Button onClick={gravar} disabled={gravando || !previa.length}>{gravando ? "Gravando..." : "Confirmar e gravar"}</Button>
            </>
          ) : (
            <>
              <Button variant="outline" onClick={aoFechar}>Cancelar</Button>
              {det && c && !bloqueado && <Button onClick={revisar}>Revisar alterações</Button>}
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
