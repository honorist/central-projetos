// Visões salvas de qualquer tabela: guarda o jeito que a tabela está (busca, filtros, ordem, agrupamento)
// com um nome e volta a ele num clique. Valem nos dois PCs: ficam na coleção "visoes" com a "tela" de
// cada tabela (lib/preferencias). As que estavam só no navegador deste PC sobem sozinhas na primeira vez.
// As da lista de Projetos são outro tipo de registro (ProjetosView): trocam também a vista e as colunas.

import { useEffect, useMemo, useRef, useState } from "react"
import { Bookmark, BookmarkPlus, X } from "lucide-react"
import { toast } from "sonner"
import { useLembrado } from "@/lib/lembrar"
import { useCentral } from "@/store/useCentral"
import { visoesDaTela, visoesQueFaltamSubir } from "@/lib/preferencias"
import { cn } from "@/lib/utils"

export interface VisaoTabela<E> { nome: string; estado: E }

/** Mesmo estado = mesma assinatura (as chaves em ordem), para marcar a visão em uso. */
const assinatura = (e: unknown) => JSON.stringify(e, (_, v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b))) : v))

export function VisoesSalvas<E>({ tela, atual, aplicar, className }: { tela: string; atual: E; aplicar: (e: E) => void; className?: string }) {
  const todas = useCentral(s => s.visoes)
  const carregado = useCentral(s => s.carregado && !s.falhaCarga)
  const criar = useCentral(s => s.criar), salvar = useCentral(s => s.salvar), remover = useCentral(s => s.remover)
  const registros = useMemo(() => visoesDaTela(todas, tela), [todas, tela])
  const visoes = useMemo(() => registros.map(r => ({ id: r.id, nome: r.nome, estado: r.estado as E })), [registros])
  // as visões que estavam só no navegador deste PC sobem uma vez (as de mesmo nome já sincronizadas ficam)
  const [locais, setLocais] = useLembrado<VisaoTabela<E>[]>(`visoes:${tela}`, [])
  const subindo = useRef(false)
  useEffect(() => {
    if (!carregado || !locais.length || subindo.current) return
    subindo.current = true
    ;(async () => {
      let ok = true
      for (const l of visoesQueFaltamSubir(locais, useCentral.getState().visoes, tela)) ok = !!(await criar("visoes", { nome: l.nome, tipo: "tabela", tela, estado: l.estado })) && ok
      if (ok) setLocais([]) // se alguma não gravou, ficam no navegador e sobem na próxima vez
      subindo.current = false
    })()
  }, [carregado, locais, tela, criar, setLocais])
  const [nomeando, setNomeando] = useState<string | null>(null)
  const ativa = visoes.find(v => assinatura(v.estado) === assinatura(atual))
  const cancelou = useRef(false)
  function guardar() {
    const nome = (nomeando ?? "").trim()
    setNomeando(null)
    // Esc fecha o campo e o blur que vem junto não pode salvar
    if (cancelou.current) { cancelou.current = false; return }
    if (!nome) return
    const existente = registros.find(r => r.nome === nome)
    const gravou = existente ? salvar("visoes", { ...existente, estado: atual }) : criar("visoes", { nome, tipo: "tabela", tela, estado: atual })
    gravou.then(r => { if (r) toast.success(`Visão "${nome}" salva`) })
  }
  // o aviso com "Desfazer" é o da própria exclusão (a visão vai para a lixeira e volta com o mesmo id)
  const apagar = (v: { id: string }) => remover("visoes", v.id)
  return (
    <div className={cn("flex flex-wrap items-center gap-1.5", className)}>
      {visoes.map(v => (
        <span key={v.id} className={cn("group inline-flex items-center rounded-full border text-xs", ativa === v ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-accent")}>
          <button type="button" className="flex items-center gap-1 py-0.5 pr-1 pl-2 font-semibold" onClick={() => aplicar(v.estado)} title="Voltar a esta visão">
            <Bookmark className="size-3" />{v.nome}
          </button>
          <button type="button" className="rounded-full p-0.5 pr-1.5 opacity-60 hover:opacity-100" onClick={() => apagar(v)} aria-label={`Apagar a visão ${v.nome}`}><X className="size-3" /></button>
        </span>
      ))}
      {nomeando === null ? (
        !ativa && (
          <button type="button" onClick={() => setNomeando("")} title="Guardar a busca, os filtros e a ordem de agora com um nome"
            className="inline-flex items-center gap-1 rounded-full border border-dashed px-2 py-0.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground">
            <BookmarkPlus className="size-3" />Salvar visão
          </button>
        )
      ) : (
        <input autoFocus value={nomeando} placeholder="Nome da visão" aria-label="Nome da visão"
          onChange={e => setNomeando(e.target.value)} onBlur={guardar}
          onKeyDown={e => { if (e.key === "Enter") guardar(); if (e.key === "Escape") { cancelou.current = true; e.currentTarget.blur() } }}
          className="h-6 w-40 rounded-full border bg-background px-2 text-xs focus:outline-none focus:ring-2 focus:ring-ring" />
      )}
    </div>
  )
}
