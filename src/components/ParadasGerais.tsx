// Paradas gerais de G1 e G2 (tela Hoje, alto da coluna da direita): anel regressivo, datas, janela de
// atividade e os projetos envolvidos; clique abre a edição. Dados em dados/paradas.json (server/paradas.mjs).

import { useMemo, useState } from "react"
import { toast } from "sonner"
import { useShallow } from "zustand/react/shallow"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { ErroConflito } from "@/lib/api"
import { DIAS_ANEL, UNIDADES, fimParada, fracaoAnel, janelaForaDaParada, situacaoParada, useParadas } from "@/lib/paradas"
import type { Parada, Unidade } from "@/lib/tipos"
import { hojeISO } from "@/lib/vinculos"
import { cn } from "@/lib/utils"
import { useCentral } from "@/store/useCentral"
import { Secao } from "./comum"

const ddmm = (iso?: string | null) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : "-")
const ddmmaaaa = (iso?: string | null) => (iso ? `${ddmm(iso)}/${iso.slice(0, 4)}` : "-")
const COR_UNIDADE: Record<Unidade, string> = { G1: "var(--marca-verde-escuro)", G2: "var(--chart-4)" }

function Anel({ fracao, cor, texto, sub }: { fracao: number; cor: string; texto: string; sub: string }) {
  const r = 30, c = 2 * Math.PI * r
  return (
    <svg width="76" height="76" viewBox="0 0 76 76" className="shrink-0" aria-hidden>
      <circle cx="38" cy="38" r={r} fill="none" stroke="var(--muted)" strokeWidth="7" />
      <circle cx="38" cy="38" r={r} fill="none" stroke={cor} strokeWidth="7" strokeLinecap="round" transform="rotate(-90 38 38)"
        strokeDasharray={c} strokeDashoffset={c * (1 - fracao)} className="transition-[stroke-dashoffset] duration-1000 ease-out" />
      <text x="38" y="38" textAnchor="middle" className="fill-foreground font-[family-name:var(--font-display)] text-[22px]">{texto}</text>
      <text x="38" y="52" textAnchor="middle" className="fill-muted-foreground text-[9px]">{sub}</text>
    </svg>
  )
}

export function ParadasGerais() {
  const { paradas } = useParadas()
  const projetos = useCentral(useShallow(s => s.projetos))
  const [editando, setEditando] = useState<Unidade | null>(null)
  const hoje = hojeISO()
  const nome = useMemo(() => new Map(projetos.map(p => [p.id, p.nome])), [projetos])

  return (
    <Secao titulo="Paradas gerais">
      <div className="space-y-2">
        {UNIDADES.map(u => {
          const p = paradas[u], s = situacaoParada(p, hoje), fim = fimParada(p)
          const nomes = p.projetoIds.map(id => nome.get(id)).filter((n): n is string => !!n)
          const texto = s.tipo === "futura" ? String(s.faltam) : s.tipo === "andamento" ? `${s.dia}/${s.de}` : "-"
          const sub = s.tipo === "futura" ? "dias" : s.tipo === "andamento" ? "em andamento" : ""
          return (
            <button key={u} type="button" onClick={() => setEditando(u)} title="Editar a parada"
              className="flex w-full items-center gap-3 rounded-lg border p-3 text-left transition-colors hover:border-[var(--marca-verde)] focus-visible:border-[var(--marca-verde)] focus-visible:outline-none">
              <Anel fracao={fracaoAnel(s)} cor={COR_UNIDADE[u]} texto={texto} sub={sub} />
              <div className="min-w-0 flex-1">
                <div className="font-[family-name:var(--font-display)] text-2xl leading-none" style={{ color: COR_UNIDADE[u] }}>{u}</div>
                {s.tipo === "sem-data" ? <p className="text-sm italic text-muted-foreground">sem data definida</p> : (
                  <>
                    <p className="text-sm font-semibold">{ddmmaaaa(p.inicio)} a {ddmmaaaa(fim)} <span className="font-normal text-muted-foreground">({p.duracaoDias} d)</span></p>
                    <p className="text-xs text-muted-foreground">
                      janela {p.janelaInicio && p.janelaFim ? `${ddmm(p.janelaInicio)} a ${ddmm(p.janelaFim)}` : "não definida"}
                      {janelaForaDaParada(p) && <span className="ml-1 font-semibold text-[var(--selo-perigo-texto)]">fora da parada, ajuste</span>}
                    </p>
                    {s.tipo === "encerrada" && <p className="mt-1 inline-block rounded-full bg-[var(--selo-aviso-fundo)] px-2 text-xs font-semibold text-[var(--selo-aviso-texto)]">encerrada há {s.ha} d, configure a próxima</p>}
                  </>
                )}
                {nomes.length > 0 && (
                  <div className="mt-1 flex flex-wrap gap-1">
                    {nomes.map(n => <span key={n} className="rounded-full bg-muted px-2 py-0.5 text-2xs font-semibold">{n}</span>)}
                  </div>
                )}
              </div>
            </button>
          )
        })}
        <p className="text-2xs text-muted-foreground">O anel começa cheio {DIAS_ANEL} dias antes e esvazia até o início da parada; durante ela, mostra o que falta. Clique para editar.</p>
      </div>
      {editando && <EditarParada unidade={editando} onFechar={() => setEditando(null)} />}
    </Secao>
  )
}

function EditarParada({ unidade, onFechar }: { unidade: Unidade; onFechar: () => void }) {
  const { paradas, gravar, recarregar } = useParadas()
  const projetos = useCentral(useShallow(s => s.projetos))
  const [f, setF] = useState<Parada>(() => ({ ...paradas[unidade], projetoIds: [...paradas[unidade].projetoIds] }))
  const [busca, setBusca] = useState("")
  const [salvando, setSalvando] = useState(false)
  const ativos = useMemo(() => projetos.filter(p => !p.arquivado).sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR")), [projetos])
  const visiveis = ativos.filter(p => !busca || p.nome.toLowerCase().includes(busca.toLowerCase()))
  const fim = fimParada(f)
  const invertida = !!(f.janelaInicio && f.janelaFim && f.janelaFim < f.janelaInicio)
  // a janela fica sempre dentro da parada: as datas só aceitam de início a fim, e só depois da parada definida
  const fora = janelaForaDaParada(f)
  const semParada = !fim
  const travar = (v?: string) => (v && f.inicio && fim ? (v < f.inicio ? f.inicio : v > fim ? fim : v) : v)
  const mudar = (k: keyof Parada, v: string) => setF(x => ({ ...x, [k]: k === "duracaoDias" ? (v ? Number(v) : undefined) : v || undefined }))
  const marcar = (id: string) => setF(x => ({ ...x, projetoIds: x.projetoIds.includes(id) ? x.projetoIds.filter(i => i !== id) : [...x.projetoIds, id] }))

  const salvar = async () => {
    setSalvando(true)
    try {
      await gravar({ ...paradas, [unidade]: f })
      toast.success(`Parada ${unidade} salva`)
      onFechar()
    } catch (e) {
      toast.error((e as Error).message)
      if (e instanceof ErroConflito) await recarregar()
    } finally { setSalvando(false) }
  }

  const rotulo = "flex flex-col gap-1 text-xs font-semibold text-muted-foreground"
  return (
    <Dialog open onOpenChange={a => !a && onFechar()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Parada geral {unidade}</DialogTitle>
          <DialogDescription>Data, duração, janela de atividade de fato e os projetos envolvidos.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-3">
          <label className={rotulo}>Início da parada<Input type="date" value={f.inicio ?? ""} onChange={e => mudar("inicio", e.target.value)} /></label>
          <label className={rotulo}>Duração (dias)<Input type="number" min={1} max={365} value={f.duracaoDias ?? ""} onChange={e => mudar("duracaoDias", e.target.value)} /></label>
          <div className={rotulo}>Fim (calculado)<span className="rounded-md bg-muted px-3 py-2 text-sm font-semibold text-foreground">{ddmmaaaa(fim)}</span></div>
          <span />
          <label className={rotulo}>Janela de atividade: início<Input type="date" value={f.janelaInicio ?? ""} disabled={semParada} min={f.inicio} max={f.janelaFim ?? fim ?? undefined} onChange={e => mudar("janelaInicio", e.target.value)} onBlur={e => mudar("janelaInicio", travar(e.target.value) ?? "")} /></label>
          <label className={rotulo}>Janela de atividade: fim<Input type="date" value={f.janelaFim ?? ""} disabled={semParada} min={f.janelaInicio ?? f.inicio} max={fim ?? undefined} onChange={e => mudar("janelaFim", e.target.value)} onBlur={e => mudar("janelaFim", travar(e.target.value) ?? "")} /></label>
          {semParada ? <p className="col-span-2 text-xs text-muted-foreground">Preencha o início e a duração da parada para liberar a janela de atividade.</p>
            : <p className="col-span-2 text-xs text-muted-foreground">A janela fica dentro da parada: de {ddmmaaaa(f.inicio)} a {ddmmaaaa(fim)}.</p>}
          {invertida && <p className="col-span-2 rounded-md bg-[var(--selo-perigo-fundo)] px-3 py-1.5 text-xs font-semibold text-[var(--selo-perigo-texto)]">A janela de atividade termina antes de começar.</p>}
          {!invertida && fora && <p className="col-span-2 rounded-md bg-[var(--selo-perigo-fundo)] px-3 py-1.5 text-xs font-semibold text-[var(--selo-perigo-texto)]">A janela de atividade precisa ficar dentro da parada. Ajuste as datas da janela ou da parada.</p>}
          <div className={cn(rotulo, "col-span-2")}>
            Projetos envolvidos ({f.projetoIds.length})
            {ativos.length > 10 && <Input placeholder="Buscar projeto" value={busca} onChange={e => setBusca(e.target.value)} />}
            <div className="max-h-44 overflow-auto rounded-md border px-3 py-1">
              {visiveis.map(p => (
                <label key={p.id} className="flex items-center gap-2 py-1 text-sm font-medium text-foreground">
                  <input type="checkbox" checked={f.projetoIds.includes(p.id)} onChange={() => marcar(p.id)} className="accent-[var(--marca-verde)]" />{p.nome}
                </label>
              ))}
            </div>
          </div>
          <label className={cn(rotulo, "col-span-2")}>Observação<Textarea rows={2} value={f.obs ?? ""} onChange={e => mudar("obs", e.target.value)} /></label>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onFechar}>Cancelar</Button>
          <Button onClick={salvar} disabled={salvando || invertida || fora}>{salvando ? "Salvando..." : "Salvar"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
