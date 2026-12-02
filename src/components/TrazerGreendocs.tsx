// Botão "Trazer do GreenDocs" da aba Arquivos: mostra os desenhos e documentos na revisão atual (liberados, no Meridian ou,
// desde 02/12/2026, com o fluxo ainda em andamento) dos projetos do
// GreenDocs deste projeto (o que é novo, o que tem revisão nova, o que já foi baixado) e baixa só os marcados
// para "05 – Desenhos e Projetos\<Disciplina>". Revisão nova manda a anterior para "Superados".

import { useState } from "react"
import { toast } from "sonner"
import { Download } from "lucide-react"
import * as api from "@/lib/api"
import type { Projeto } from "@/lib/tipos"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Carregando, Vazio } from "./comum"

const ROTULO = { novo: "novo", revisao: "revisão nova", baixado: "já baixado" } as const
/** Onde o documento está no fluxo: final (Liberado ou Meridian) ou a etapa em andamento, sem o prefixo [DE]/[DOC]. */
const etapaCurta = (i: api.DesenhoGd) => (/Migrado/i.test(i.etapa) ? "Meridian" : /Liberado/i.test(i.etapa) ? "Liberado" : `em andamento: ${i.etapa.replace(/^\[(DE|DOC)\]\s*/i, "")}`)

/** Como a pasta vai ficar: quantos marcados caem em cada subpasta da 05 (e quais subpastas serão criadas). */
function ResumoDestinos({ itens, marcados }: { itens: api.DesenhoGd[]; marcados: Set<number> }) {
  const por = new Map<string, { n: number; nova: boolean }>()
  for (const i of itens) {
    if (!marcados.has(i.docId)) continue
    const k = i.destino ?? `05 – Desenhos e Projetos › ${i.disciplina || "Sem disciplina"}`
    const atual = por.get(k) ?? { n: 0, nova: !!i.pastaNova }
    por.set(k, { ...atual, n: atual.n + 1 })
  }
  if (!por.size) return null
  const lista = [...por].sort((a, b) => a[0].localeCompare(b[0], "pt-BR"))
  return (
    <div className="mb-3 rounded-md border bg-muted/40 p-2 text-xs">
      <p className="mb-1 font-semibold">Como vai ficar na pasta</p>
      <ul className="grid grid-cols-2 gap-x-6 gap-y-0.5 sm:grid-cols-3">
        {lista.map(([k, v]) => <li key={k} className="truncate" title={k}>{k}: <b className="tabular-nums">{v.n}</b>{v.nova && <span className="text-muted-foreground"> (pasta nova)</span>}</li>)}
      </ul>
    </div>
  )
}

export function TrazerGreendocs({ p, aoTerminar, naNuvem = false }: { p: Projeto; aoTerminar: () => void; naNuvem?: boolean }) {
  const [aberto, setAberto] = useState(false)
  const [itens, setItens] = useState<api.DesenhoGd[] | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [marcados, setMarcados] = useState<Set<number>>(new Set())
  const [baixando, setBaixando] = useState(false)

  function abrir() {
    setAberto(true)
    setItens(null)
    setErro(null)
    api.desenhosGreendocs(p.id).then(r => {
      setItens(r.itens)
      // já vem marcado o que é novo ou tem revisão nova
      setMarcados(new Set(r.itens.filter(i => i.situacao !== "baixado").map(i => i.docId)))
    }).catch(e => setErro((e as Error).message))
  }

  async function baixar() {
    setBaixando(true)
    const id = toast.loading(naNuvem ? `O PC do trabalho está baixando ${marcados.size} do GreenDocs para a pasta...` : `Baixando ${marcados.size} do GreenDocs...`)
    try {
      const r = await api.baixarDesenhosGreendocs(p.id, [...marcados])
      if (r.emAndamento) {
        // nuvem, muitos documentos: o PC segue baixando sozinho (uns 30 por minuto); não precisa esperar aqui
        toast.success(`O PC do trabalho está baixando ${r.total} documento(s) para a pasta`, { id, duration: 12000, description: `Uns 30 por minuto; eles vão chegando em "05 – Desenhos e Projetos". A lista da aba Arquivos se atualiza quando o PC terminar. Pode fechar esta tela.` })
        setAberto(false)
        return
      }
      const sup = r.feitos.filter(f => f.superado).length
      toast.success(`${r.feitos.length} gravado(s) em ${r.pasta}`, { id, description: [sup && `${sup} revisão(ões) anterior(es) foram para "Superados"`, r.falhas.length && `${r.falhas.length} falharam: ${r.falhas.map(f => f.item).join(", ")}`, naNuvem && "A lista da aba Arquivos se atualiza em 1 minuto (o PC manda de novo)"].filter(Boolean).join(". ") || undefined })
      setAberto(false)
      aoTerminar()
    } catch (e) {
      toast.error(`GreenDocs: ${(e as Error).message}`, { id })
    } finally {
      setBaixando(false)
    }
  }

  const alternar = (docId: number) => setMarcados(s => { const n = new Set(s); if (n.has(docId)) n.delete(docId); else n.add(docId); return n })
  const todos = itens ?? []

  return (
    <>
      <Button size="sm" variant="outline" onClick={abrir} title="Última revisão dos desenhos e documentos do GreenDocs (liberados ou em andamento), para a 05, por disciplina"><Download className="size-4" />Trazer do GreenDocs</Button>
      <Dialog open={aberto} onOpenChange={v => !baixando && setAberto(v)}>
        <DialogContent className="sm:max-w-5xl">
          <DialogHeader>
            <DialogTitle>Trazer do GreenDocs</DialogTitle>
            <DialogDescription>A última revisão de cada desenho e documento vai para "05 – Desenhos e Projetos", na subpasta da disciplina, mesmo com o fluxo ainda em andamento. Revisão nova (ou a versão final da mesma revisão) manda a anterior para "Superados".{naNuvem && " Quem lê o GreenDocs e grava na pasta é o PC do trabalho: ele precisa estar ligado."}</DialogDescription>
          </DialogHeader>
          {erro ? <Vazio>Não deu para ler o GreenDocs: {erro}</Vazio>
            : !itens ? <Carregando tipo="tabela" rotulo="Lendo o GreenDocs (pode levar 1 minuto)" />
            : !todos.length ? <Vazio>Nenhum desenho ou documento nos projetos do GreenDocs ligados a este projeto. Confira se o projeto do GreenDocs está ligado nas Propriedades.</Vazio>
            : (
              <div className="max-h-[55vh] overflow-y-auto">
                <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
                  <span><b className="tabular-nums">{todos.filter(i => !i.naPasta).length}</b> de {todos.length} faltam na pasta</span>
                  <Button size="sm" variant="outline" onClick={() => setMarcados(new Set(todos.filter(i => !i.naPasta).map(i => i.docId)))}>Marcar só o que falta</Button>
                  <Button size="sm" variant="ghost" onClick={() => setMarcados(new Set(todos.filter(i => i.situacao !== "baixado").map(i => i.docId)))}>Marcar tudo que não foi baixado</Button>
                </div>
                <ResumoDestinos itens={todos} marcados={marcados} />
                <table className="w-full text-sm">
                  <thead className="sticky top-0 bg-card text-left text-xs text-muted-foreground">
                    <tr>
                      <th className="w-6 py-1"><input type="checkbox" aria-label="Marcar todos" checked={marcados.size === todos.length} onChange={e => setMarcados(new Set(e.target.checked ? todos.map(i => i.docId) : []))} /></th>
                      <th>Item</th><th>Rev.</th><th>Título</th><th>Vai para</th><th>Situação</th>
                    </tr>
                  </thead>
                  <tbody>
                    {todos.map(i => (
                      <tr key={i.docId} className="border-t">
                        <td className="py-1"><input type="checkbox" aria-label={`Baixar ${i.item}`} checked={marcados.has(i.docId)} onChange={() => alternar(i.docId)} /></td>
                        <td className="whitespace-nowrap pr-2 font-mono text-xs">{i.item}<span className="ml-1 text-muted-foreground">{i.tipo} · <span className={i.final === false ? "text-[var(--selo-aviso-texto-forte)]" : ""}>{etapaCurta(i)}</span></span></td>
                        <td className="pr-2 tabular-nums">{i.rev}</td>
                        <td className="max-w-96 truncate pr-2" title={i.titulo}>{i.titulo}</td>
                        <td className="whitespace-nowrap pr-2 text-xs" title={i.destino}>{i.destino?.split(" › ").at(-1) ?? (i.disciplina || "Sem disciplina")}{i.pastaNova && <span className="ml-1 text-muted-foreground">(pasta nova)</span>}</td>
                        <td className="text-xs">{ROTULO[i.situacao]}{i.situacao === "revisao" && i.anterior && (String(i.anterior.rev) === String(i.rev) ? " (versão final; a baixada em andamento vai para Superados)" : ` (rev ${i.anterior.rev} vai para Superados)`)}
                          {i.naPasta ? <span className="ml-1 text-muted-foreground">· já está na pasta</span> : <span className="ml-1 font-semibold text-[var(--selo-aviso-texto-forte)]">· falta na pasta</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setAberto(false)} disabled={baixando}>Cancelar</Button>
            <Button onClick={baixar} disabled={!marcados.size || baixando}>Baixar {marcados.size} para a pasta</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
