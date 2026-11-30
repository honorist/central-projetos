// APP com IA (29/11/2026), pedido do usuário: "falar sobre a atividade e ela elencar riscos e medidas, ou eu
// colocar o risco e ela melhorar o texto e falar sobre medidas". Usa o Claude (pedido dele; sem o Claude no PC, o Groq) e só
// sugere: tudo passa por uma janela de revisão (decisão dele) e só entra com Inserir ou Aplicar. P e G vêm
// sugeridos com o motivo, para ele conferir. As medidas vão para Causa e Ação da Prevenção.

import { useState } from "react"
import { Loader2, Plus, Sparkles, X } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import * as api from "@/lib/api"
import { FASES_APP, type AnaliseApp, type LinhaApp } from "@/lib/tipos"

const campo = "w-full rounded-md border bg-background px-3 py-2 text-sm font-normal leading-relaxed"
const area = `${campo} min-h-28 resize-y`
// janela grande e responsiva: quase a tela toda, com o conteúdo rolando por dentro (29/11/2026, "tudo muito apertado")
const JANELA = "flex h-[92vh] w-[96vw] max-w-[96vw] flex-col gap-4 p-5 sm:max-w-[min(96vw,1400px)] sm:p-6"

/** Qual IA respondeu (o usuário pediu para ver): Claude ou Groq, no topo da janela. */
function SeloIa({ motor }: { motor?: "claude" | "groq" }) {
  if (!motor) return null
  return (
    <span className={motor === "claude" ? "rounded-full bg-[var(--marca-verde-escuro)]/12 px-2 py-0.5 text-xs font-semibold text-[var(--marca-verde-escuro)]" : "rounded-full bg-[var(--selo-aviso-fundo)] px-2 py-0.5 text-xs font-semibold text-[var(--selo-aviso-texto-forte)]"}
      title={motor === "claude" ? "Resposta do Claude deste PC" : "O Claude não está neste PC: a resposta veio do Groq (openai/gpt-oss-120b)"}>
      <Sparkles className="mr-1 inline size-3" />{motor === "claude" ? "Feito pelo Claude" : "Feito pelo Groq"}
    </span>
  )
}

function Nota({ rotulo, valor, aoMudar }: { rotulo: string; valor: number | null; aoMudar: (v: number | null) => void }) {
  return (
    <label className="flex items-center gap-1 text-xs">{rotulo}
      <select aria-label={rotulo} className="rounded-md border bg-background px-1 py-1 text-sm" value={valor ?? ""} onChange={e => aoMudar(e.target.value ? Number(e.target.value) : null)}>
        <option value="">-</option>{Array.from({ length: 10 }, (_, n) => <option key={n + 1} value={n + 1}>{n + 1}</option>)}
      </select>
    </label>
  )
}

/** Modo 1: descreve a atividade, a IA propõe as linhas, o usuário revisa e insere no fim da tabela. */
export function SugerirRiscos({ a, aoInserir }: { a: AnaliseApp; aoInserir: (s: api.RiscoSugerido[]) => void }) {
  const [aberto, setAberto] = useState(false)
  const [atividade, setAtividade] = useState("")
  const [carregando, setCarregando] = useState(false)
  const [linhas, setLinhas] = useState<api.RiscoSugerido[] | null>(null)
  const [motor, setMotor] = useState<"claude" | "groq">()
  const abrir = () => { setAtividade(a.servico ?? ""); setLinhas(null); setAberto(true) }
  const muda = (i: number, x: Partial<api.RiscoSugerido>) => setLinhas(ls => ls && ls.map((l, k) => (k === i ? { ...l, ...x } : l)))
  async function sugerir() {
    setCarregando(true)
    try {
      const r = await api.riscosDaAtividade({ atividade, appId: a.id })
      if (!r.linhas.length) toast.error("A IA não trouxe nenhum risco. Descreva a atividade com mais detalhe e tente de novo.")
      else if (r.motor === "groq") toast.info("O Claude não está neste PC: a sugestão veio do Groq.")
      setLinhas(r.linhas)
      setMotor(r.motor)
    } catch (e) {
      toast.error(`Não deu para sugerir: ${(e as Error).message}`)
    } finally {
      setCarregando(false)
    }
  }
  function inserir() {
    const boas = (linhas ?? []).filter(l => l.problema.trim())
    aoInserir(boas)
    toast.success(`${boas.length} ${boas.length === 1 ? "linha inserida" : "linhas inseridas"} no fim da análise. Confira P e G.`)
    setAberto(false)
  }
  return (
    <>
      <Button size="sm" variant="outline" onClick={abrir}><Sparkles className="size-4" />Sugerir pela atividade</Button>
      {aberto && (
        <Dialog open onOpenChange={o => !o && !carregando && setAberto(false)}>
          <DialogContent className={JANELA}>
            <DialogHeader>
              <DialogTitle className="flex flex-wrap items-center gap-2 text-lg">Riscos e medidas pela atividade {linhas && <SeloIa motor={motor} />}</DialogTitle>
              <DialogDescription>Conte o que vai ser feito. A IA sugere etapas, problemas potenciais, P e G, causa e medidas. Você revisa antes de inserir.</DialogDescription>
            </DialogHeader>
            {!linhas ? (
              <>
                <textarea aria-label="Atividade" className={`${campo} min-h-0 flex-1 text-base`} value={atividade} onChange={e => setAtividade(e.target.value)}
                  placeholder="Ex.: troca da válvula de bloqueio de GN da caldeira 2, com a linha despressurizada, içamento com munck, trabalho a 4 m de altura, durante a parada." />
                <div className="flex items-center gap-2">
                  <Button onClick={sugerir} disabled={!atividade.trim() || atividade.length > 12000 || carregando}>{carregando ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}Sugerir riscos e medidas</Button>
                  {atividade.length > 12000 && <span className="text-xs text-[#9B1C21]">Texto longo demais (máximo 12.000 caracteres).</span>}
                </div>
              </>
            ) : (
              <>
                <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-2">
                  {linhas.map((l, i) => (
                    <div key={i} className="grid gap-3 rounded-xl border bg-muted/30 p-3 sm:p-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_15rem]">
                      <div className="space-y-1">
                        <input aria-label={`Etapa ${i + 1}`} className={campo} placeholder="Etapa" value={l.etapa ?? ""} onChange={e => muda(i, { etapa: e.target.value || null })} />
                        <textarea aria-label={`Problema potencial ${i + 1}`} className={area} placeholder="Problema potencial" value={l.problema} onChange={e => muda(i, { problema: e.target.value })} />
                      </div>
                      <div className="space-y-1">
                        <input aria-label={`Causa ${i + 1}`} className={campo} placeholder="Causa" value={l.causa ?? ""} onChange={e => muda(i, { causa: e.target.value || null })} />
                        <textarea aria-label={`Ação preventiva ${i + 1}`} className={`${area} min-h-36`} placeholder="Ação preventiva (medidas)" value={l.acao ?? ""} onChange={e => muda(i, { acao: e.target.value || null })} />
                      </div>
                      <div className="flex flex-col gap-1">
                        <select aria-label={`Fase ${i + 1}`} className="rounded-md border bg-background px-1 py-1 text-sm" value={l.fase ?? ""} onChange={e => muda(i, { fase: (e.target.value || null) as api.RiscoSugerido["fase"] })}>
                          <option value="">Fase</option>{FASES_APP.map(f => <option key={f} value={f}>{f}</option>)}
                        </select>
                        <div className="flex gap-2"><Nota rotulo="P" valor={l.p} aoMudar={v => muda(i, { p: v })} /><Nota rotulo="G" valor={l.g} aoMudar={v => muda(i, { g: v })} /></div>
                        {l.p && l.g ? <span className="text-xs font-semibold tabular-nums">PxG {l.p * l.g}</span> : null}
                        {l.motivo && <span className="text-xs leading-snug text-muted-foreground" title="Por que a IA sugeriu esse P e G">{l.motivo}</span>}
                        <Button size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={() => setLinhas(ls => ls && ls.filter((_, k) => k !== i))}><X className="size-3.5" />Tirar</Button>
                      </div>
                    </div>
                  ))}
                  <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => setLinhas(ls => [...(ls ?? []), { etapa: null, fase: null, problema: "", p: null, g: null, motivo: null, causa: null, acao: null }])}><Plus className="size-3.5" />adicionar</Button>
                </div>
                <div className="flex items-center gap-2">
                  <Button onClick={inserir} disabled={!linhas.some(l => l.problema.trim())}>Inserir {linhas.filter(l => l.problema.trim()).length} na análise</Button>
                  <Button variant="outline" onClick={() => setLinhas(null)}>Voltar ao texto</Button>
                  <p className="ml-auto text-xs text-muted-foreground">P e G são sugestões: confira. Responsável e prazo da Prevenção ficam com você.</p>
                </div>
              </>
            )}
          </DialogContent>
        </Dialog>
      )}
    </>
  )
}

/** Modo 2: o risco já escrito; a IA melhora o texto e sugere causa, medidas, P e G; o usuário confere e aplica. */
export function MelhorarRisco({ a, linha, aoAplicar }: { a: AnaliseApp; linha: LinhaApp; aoAplicar: (m: api.MelhoriaRisco) => void }) {
  const [carregando, setCarregando] = useState(false)
  const [m, setM] = useState<(api.MelhoriaRisco & { motor?: "claude" | "groq" }) | null>(null)
  async function pedir() {
    setCarregando(true)
    try {
      const r = await api.melhorarRisco({ appId: a.id, linha: { etapa: linha.etapa, problema: linha.problema, causa: linha.causa, acao: linha.acao } })
      if (r.motor === "groq") toast.info("O Claude não está neste PC: a sugestão veio do Groq.")
      setM(r)
    } catch (e) {
      toast.error(`Não deu para melhorar: ${(e as Error).message}`)
    } finally {
      setCarregando(false)
    }
  }
  const muda = (x: Partial<api.MelhoriaRisco>) => setM(v => v && { ...v, ...x })
  return (
    <>
      <button type="button" className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-30" disabled={carregando || !linha.problema?.trim()}
        title="Melhorar o texto deste risco e sugerir causa, medidas, P e G" aria-label="Melhorar este risco com IA" onClick={pedir}>
        {carregando ? <Loader2 className="size-3.5 animate-spin" /> : <Sparkles className="size-3.5" />}
      </button>
      {m && (
        <Dialog open onOpenChange={o => !o && setM(null)}>
          <DialogContent className={JANELA}>
            <DialogHeader>
              <DialogTitle className="flex flex-wrap items-center gap-2 text-lg">Melhorar o risco <SeloIa motor={m.motor} /></DialogTitle>
              <DialogDescription>Antes: &quot;{linha.problema}&quot;. Confira e ajuste antes de aplicar.</DialogDescription>
            </DialogHeader>
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-2">
              <label className="block space-y-1 text-sm font-semibold">Problema potencial<textarea className={area} value={m.problema} onChange={e => muda({ problema: e.target.value })} /></label>
              <label className="block space-y-1 text-sm font-semibold">Causa<textarea className={area} value={m.causa ?? ""} onChange={e => muda({ causa: e.target.value || null })} /></label>
              <label className="block space-y-1 text-sm font-semibold">Ação preventiva (medidas)<textarea className={`${area} min-h-48`} value={m.acao ?? ""} onChange={e => muda({ acao: e.target.value || null })} /></label>
              <div className="flex flex-wrap items-center gap-3">
                <Nota rotulo="P" valor={m.p} aoMudar={v => muda({ p: v })} /><Nota rotulo="G" valor={m.g} aoMudar={v => muda({ g: v })} />
                {m.p && m.g ? <span className="text-xs font-semibold tabular-nums">PxG {m.p * m.g}</span> : null}
                {m.motivo && <span className="text-xs text-muted-foreground">{m.motivo}</span>}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Button onClick={() => { aoAplicar(m); setM(null); toast.success("Risco atualizado. Confira P e G.") }} disabled={!m.problema.trim()}>Aplicar na linha</Button>
              <Button variant="outline" onClick={() => setM(null)}>Cancelar</Button>
              <p className="ml-auto text-xs text-muted-foreground">Responsável e prazo da Prevenção não mudam.</p>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </>
  )
}
