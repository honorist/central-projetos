import { useMemo, useState } from "react"
import { useShallow } from "zustand/react/shallow"
import { Button } from "@/components/ui/button"
import { data } from "@/lib/format"
import { useLembrado } from "@/lib/lembrar"
import { eventosDoProjeto, NOME_FONTE_EVENTO, type FonteEvento } from "@/lib/linhaTempo"
import { ir } from "@/lib/rota"
import type { Projeto } from "@/lib/tipos"
import { cn } from "@/lib/utils"
import { useCentral } from "@/store/useCentral"
import { Secao, Vazio } from "../comum"

const COR_FONTE: Record<FonteEvento, string> = {
  marco: "bg-primary text-primary-foreground",
  nota: "bg-[var(--selo-info-fundo)] text-[var(--selo-info-texto)]",
  tarefa: "bg-secondary",
  sap: "bg-[var(--selo-perigo-fundo)] text-[var(--selo-perigo-texto)]",
  zeev: "bg-accent text-accent-foreground",
  greendocs: "bg-[var(--selo-aviso-fundo)] text-[var(--selo-aviso-texto)]",
  engv10: "bg-[var(--green-100)] text-[var(--green-900)]",
  alocados: "bg-[#EDE7F6] text-[#4527A0]",
  outlook: "bg-[#E0F2F1] text-[#00695C]",
}
const EVENTOS_POR_VEZ = 150

/** Tudo o que aconteceu no projeto, em todos os sistemas, do mais recente para o mais antigo; filtro por fonte e clique abre o item. */
export function LinhaDoTempoProjeto({ p }: { p: Projeto }) {
  const { snaps, tarefas, notas } = useCentral(useShallow(s => ({ snaps: s.snaps, tarefas: s.tarefas, notas: s.notas })))
  const eventos = useMemo(() => eventosDoProjeto(p, snaps, tarefas, notas), [p, snaps, tarefas, notas])
  const [ocultas, setOcultas] = useLembrado<FonteEvento[]>("projeto-linha-ocultas", [])
  const [limite, setLimite] = useState(EVENTOS_POR_VEZ)
  const porFonte = useMemo(() => { const m = new Map<FonteEvento, number>(); for (const e of eventos) m.set(e.fonte, (m.get(e.fonte) ?? 0) + 1); return m }, [eventos])
  const visiveis = eventos.filter(e => !ocultas.includes(e.fonte))
  if (!eventos.length) return <Vazio>Nada registrado ainda: notas, tarefas, RCs, etapas do Zeev, documentos, FAST, Alocados e e-mails aparecem aqui.</Vazio>
  return (
    <Secao titulo={`Linha do tempo (${visiveis.length}${visiveis.length !== eventos.length ? ` de ${eventos.length}` : ""})`} acao={
      <div className="flex flex-wrap gap-1" role="group" aria-label="Fontes mostradas">
        {(Object.keys(NOME_FONTE_EVENTO) as FonteEvento[]).filter(f => porFonte.has(f)).map(f => {
          const ligada = !ocultas.includes(f)
          return (
            <button key={f} type="button" aria-pressed={ligada} title={ligada ? `Esconder ${NOME_FONTE_EVENTO[f]}` : `Mostrar ${NOME_FONTE_EVENTO[f]}`}
              className={cn("rounded px-1.5 py-0.5 text-xs font-bold uppercase", ligada ? COR_FONTE[f] : "bg-muted text-muted-foreground line-through")}
              onClick={() => setOcultas(ligada ? [...ocultas, f] : ocultas.filter(x => x !== f))}>
              {NOME_FONTE_EVENTO[f]} {porFonte.get(f)}
            </button>
          )
        })}
      </div>
    }>
      <ol className="space-y-1">
        {visiveis.slice(0, limite).map((e, i) => {
          const m = e.data.slice(0, 7)
          // cabeçalho do mês quando muda de um evento para o outro
          const cab = i === 0 || visiveis[i - 1].data.slice(0, 7) !== m ? m : null
          const Linha = e.rota ? "button" : "div"
          return (
            <li key={e.id}>
              {cab && <p className="sobretitulo mb-1 mt-4 first:mt-0">{new Date(`${cab}-15T12:00:00`).toLocaleDateString("pt-BR", { month: "long", year: "numeric" })}</p>}
              <Linha {...(e.rota ? { type: "button" as const, onClick: () => ir(e.rota!), title: "Abrir na Central" } : {})}
                className={cn("flex w-full items-start gap-3 rounded-lg px-2 py-1.5 text-left", e.rota && "hover:bg-muted/50 focus-visible:bg-muted/50")}>
                <span className="w-20 shrink-0 text-xs tabular-nums text-muted-foreground">{data(e.data)}</span>
                <span className={cn("shrink-0 rounded px-1.5 py-0.5 text-xs font-bold uppercase", COR_FONTE[e.fonte])}>{NOME_FONTE_EVENTO[e.fonte]}</span>
                <span className="min-w-0 text-sm">{e.texto}{e.detalhe && <span className="block text-xs text-muted-foreground">{e.detalhe}</span>}</span>
              </Linha>
            </li>
          )
        })}
      </ol>
      {visiveis.length > limite && (
        <div className="border-t p-2 text-center">
          <Button size="sm" variant="ghost" onClick={() => setLimite(l => l + EVENTOS_POR_VEZ)}>Mostrar mais {Math.min(EVENTOS_POR_VEZ, visiveis.length - limite)} de {visiveis.length}</Button>
        </div>
      )}
    </Secao>
  )
}
