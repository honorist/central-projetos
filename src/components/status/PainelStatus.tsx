// Status Engenharia (slide da reunião de segunda): quadro, "Sem pendência" com todos os
// nomes, detalhe por pessoa, Apresentar e Baixar slide; e o editor da lista de nomes.
// Só recebe dados por props: usado pela aba da Central e pelo app "Status Engenharia"
// que vai para outra pessoa (sem o store da Central).

import { useState, type ReactNode } from "react"
import { CheckCircle2, Download, Maximize2, Minimize2, Plus, Trash2, Upload, Users } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import type { StatusEquipe, StatusPessoa } from "@/lib/tipos"
import { data } from "@/lib/format"
import { useTelaCheia } from "@/lib/telaCheia"
import { cn } from "@/lib/utils"
import { Contador, Vazio } from "../comum"

const FAIXAS = ["≤7 d", "8-30 d", "31-90 d", "91-365 d", "> 1 ano"]
// mesmas cores do slide: laranja em 31-90 com 20 ou mais; sempre nas faixas acima de 90 dias
const corFaixa = (i: number, v: number) =>
  !v ? "" : i === 4 ? "bg-[#C0392B] text-white font-bold" : i === 3 ? "bg-[#C76A2A] text-white font-bold" : i === 2 && v >= 20 ? "bg-[#E08A2B] text-white font-bold" : ""

/** Barra de botões (antes = o que vem à esquerda, ex.: Atualizar) + quadro + detalhe da pessoa. */
export function PainelStatus({ st, antes, urlSlide, vazio }: { st?: StatusEquipe | null; antes?: ReactNode; urlSlide?: string; vazio: ReactNode }) {
  const [aberta, setAberta] = useState<StatusPessoa | null>(null)
  const { ref, cheia, alternar } = useTelaCheia()
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {antes}
        <div className="ml-auto flex gap-2">
          {st?.arquivos?.slide && urlSlide && (
            <Button size="sm" variant="outline" asChild>
              <a href={urlSlide}><Download className="size-4" />Baixar slide</a>
            </Button>
          )}
          <Button size="sm" onClick={alternar} disabled={!st}><Maximize2 className="size-4" />Apresentar</Button>
        </div>
      </div>
      {!st ? <Vazio>{vazio}</Vazio> : (
        <div ref={ref} className={cn("rounded-xl border bg-card p-5", cheia && "overflow-auto rounded-none border-0 p-8")}>
          <Quadro st={st} cheia={cheia} aoAbrir={setAberta} />
          {cheia && (
            <Button size="sm" variant="ghost" className="fixed right-4 top-4" onClick={alternar}><Minimize2 className="size-4" />Sair</Button>
          )}
        </div>
      )}
      <DetalhePessoa p={aberta} dias={st?.dias ?? 7} aoFechar={() => setAberta(null)} />
    </div>
  )
}

function Quadro({ st, cheia, aoAbrir }: { st: StatusEquipe; cheia: boolean; aoAbrir: (p: StatusPessoa) => void }) {
  const comPend = st.pessoas.filter(p => p.situacao === "pendente")
  const zerados = st.pessoas.filter(p => p.situacao === "zerado")
  const parados = st.pessoas.filter(p => p.situacao === "sem movimento")
  const grupos = comPend.filter(p => p.grupo)
  return (
    <>
      <div className="mb-4 flex flex-wrap items-start gap-4">
        <div>
          <h2 className={cn("font-[var(--font-brand)] font-extrabold text-[var(--marca-verde-escuro)]", cheia ? "text-4xl" : "text-2xl")}>Status Engenharia - Pendências GreenDocs</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Multi Projetos · posição {new Date(st.posicao).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })} · concluídos de {st.periodo} · {st.totalItens.toLocaleString("pt-BR")} itens lidos
          </p>
        </div>
        <div className="ml-auto flex gap-3">
          <Numero rotulo="com pendência" valor={st.pessoasComPendencia} total={st.pessoasTotal} />
          <Numero rotulo="zeraram com entregas" valor={st.pessoasZeradas} total={st.pessoasTotal} tom="ok" />
          <Numero rotulo={`concluídos ${st.dias} d`} valor={st.pessoas.reduce((s, p) => s + p.concluidos, 0)} tom="ok" />
        </div>
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
        <div className="overflow-x-auto">
          <table className={cn("w-full border-collapse", cheia ? "text-base" : "text-sm")}>
            <thead>
              <tr className="bg-[var(--marca-verde-escuro)] text-white">
                <th className="px-2 py-1.5 text-left">Pessoa</th>
                <th className="px-2 py-1.5">Concluídos {st.dias} d</th>
                <th className="px-2 py-1.5">Pendentes</th>
                {FAIXAS.map(f => <th key={f} className="px-2 py-1.5">{f}</th>)}
                <th className="px-2 py-1.5">Mais antigo</th>
                <th className="px-2 py-1.5 text-left">Onde está concentrado</th>
              </tr>
            </thead>
            <tbody className="cp-cascata">
              {comPend.map((p, i) => (
                <tr key={p.nome} className={cn("cursor-pointer border-b border-[#DDE3DF] hover:bg-accent/60", i % 2 && "bg-[#F3F7F4] dark:bg-muted/40")} onClick={() => aoAbrir(p)}>
                  <td className="px-2 py-1 font-bold">{p.nome}</td>
                  <td className={cn("px-2 py-1 text-center tabular-nums", p.concluidos ? "bg-[#DCEFD8] font-bold text-[var(--marca-verde-escuro)] dark:bg-[var(--green-900)] dark:text-white" : "text-muted-foreground")}>
                    {p.concluidos ? <Contador valor={p.concluidos} /> : "-"}
                  </td>
                  <td className="px-2 py-1 text-center font-bold tabular-nums text-[var(--marca-verde-escuro)]"><Contador valor={p.pendentes} /></td>
                  {p.faixas.map((v, k) => (
                    <td key={k} className={cn("px-2 py-1 text-center tabular-nums", corFaixa(k, v), !v && "text-muted-foreground/60")}>{v || "-"}</td>
                  ))}
                  <td className={cn("px-2 py-1 text-center tabular-nums", (p.maisAntigo ?? 0) > 365 ? "bg-[#F6D5D1] font-bold text-[#C0392B]" : (p.maisAntigo ?? 0) > 90 ? "bg-[#FBE7D6] font-bold text-[#C0392B]" : "")}>
                    {p.maisAntigo ?? "-"} d
                  </td>
                  <td className="px-2 py-1">{p.onde}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <aside className="rounded-lg border bg-[#F3F7F4] dark:bg-muted/40">
          <p className="rounded-t-lg bg-[var(--marca-verde-escuro)] px-3 py-1.5 text-sm font-bold text-white">
            Sem pendência ({zerados.length + parados.length})
          </p>
          <div className="space-y-3 p-3">
            {zerados.length > 0 && (
              <div>
                <p className="text-xs italic text-muted-foreground">Zeraram, com entregas no período</p>
                <ul className="cp-cascata mt-1 space-y-1">
                  {zerados.map(p => (
                    <li key={p.nome}>
                      <button type="button" onClick={() => aoAbrir(p)} className="flex w-full items-center gap-2 rounded px-1 py-0.5 text-left hover:bg-accent">
                        <CheckCircle2 className="size-4 shrink-0 text-[var(--marca-verde-escuro)]" />
                        <span className="font-bold">{p.nome}</span>
                        <span className="ml-auto font-bold tabular-nums text-[var(--marca-verde-escuro)]"><Contador valor={p.concluidos} /> concl.</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {parados.length > 0 && (
              <div>
                <p className="text-xs italic text-muted-foreground">Sem movimento no período</p>
                <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{parados.map(p => p.nome).join(", ")}</p>
              </div>
            )}
          </div>
        </aside>
      </div>

      <p className="mt-3 text-xs italic text-muted-foreground">
        {grupos.length > 0 && `* ${grupos.map(g => g.membros.join(", ")).join("; ")} dividem os mesmos itens pendentes. `}
        Nas etapas de comentários (Múltipla), o item conta para cada revisor até ele concluir a parte dele. Laranja/vermelho: parados há mais de 30 / 90 / 365 dias.
        "Concluídos {st.dias} d": documentos com etapa concluída pela pessoa de {st.periodo}. Clique no nome para ver os itens. Fonte: GreenDocs.
      </p>
    </>
  )
}

function Numero({ rotulo, valor, total, tom }: { rotulo: string; valor: number; total?: number; tom?: "ok" }) {
  return (
    <div className="rounded-lg border px-3 py-2 text-center">
      <p className={cn("font-[var(--font-brand)] text-2xl font-extrabold tabular-nums", tom === "ok" && "text-[var(--marca-verde-escuro)]")}>
        <Contador valor={valor} />{total !== undefined && <span className="text-base text-muted-foreground"> de {total}</span>}
      </p>
      <p className="text-2xs text-muted-foreground">{rotulo}</p>
    </div>
  )
}

function DetalhePessoa({ p, dias, aoFechar }: { p: StatusPessoa | null; dias: number; aoFechar: () => void }) {
  return (
    <Dialog open={!!p} onOpenChange={o => !o && aoFechar()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-4xl">
        {p && (
          <>
            <DialogHeader>
              <DialogTitle>{p.nome}{p.grupo && <span className="ml-2 text-sm font-normal text-muted-foreground">({p.membros.join(", ")})</span>}</DialogTitle>
              <p className="text-sm text-muted-foreground">{p.pendentes} pendentes · {p.concluidos} concluídos nos últimos {dias} dias</p>
            </DialogHeader>
            <Lista titulo={`Pendentes (${p.itensPendentes.length})`} vazio="Nenhum item pendente.">
              {p.itensPendentes.map(i => (
                <li key={`${i.docId}-${i.etapa}`} className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 py-1.5">
                  <div className="min-w-0">
                    <p className="truncate"><b>{i.item}</b>{i.rev && ` rev ${i.rev}`} · {i.titulo}</p>
                    <p className="truncate text-xs text-muted-foreground">{i.projeto} · {i.etapa}{i.comQuem && ` · com ${i.comQuem}`}</p>
                  </div>
                  <span className={cn("self-center rounded-full px-2 py-0.5 text-xs font-bold tabular-nums", i.dias > 90 ? "bg-[#C0392B] text-white" : i.dias > 30 ? "bg-[#E08A2B] text-white" : "bg-secondary")}>{i.dias} d</span>
                </li>
              ))}
            </Lista>
            <Lista titulo={`Concluídos em ${dias} dias (${p.itensConcluidos.length})`} vazio="Nenhuma etapa concluída no período.">
              {p.itensConcluidos.map(i => (
                <li key={`${i.docId}-${i.etapa}-${i.em}`} className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 py-1.5">
                  <div className="min-w-0">
                    <p className="truncate"><b>{i.item}</b>{i.rev && ` rev ${i.rev}`} · {i.titulo}</p>
                    <p className="truncate text-xs text-muted-foreground">{i.projeto} · {i.etapa}{i.acao && ` · ${i.acao}`}{i.etapaAtual && ` · agora em ${i.etapaAtual}`}</p>
                  </div>
                  <span className="self-center text-xs tabular-nums text-muted-foreground">{data(i.em?.slice(0, 10))}</span>
                </li>
              ))}
            </Lista>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

function Lista({ titulo, vazio, children }: { titulo: string; vazio: string; children: ReactNode[] }) {
  return (
    <div>
      <h3 className="titulo-secao mt-2 text-xs">{titulo}</h3>
      {children.length ? <ul className="divide-y text-sm">{children}</ul> : <p className="py-2 text-sm text-muted-foreground">{vazio}</p>}
    </div>
  )
}

// ---------------------------------------------------------------- lista de nomes

export interface PessoaEquipe { nome: string; cargo?: string; nomesGreenDocs?: string[] }

/**
 * Botão "Equipe (nomes)" + janela para editar quem entra no status: incluir, tirar, nome
 * no GreenDocs, sugestões de quem aparece no GreenDocs e não está na lista, exportar e importar.
 */
export function EquipeStatus({ carregar, salvar, naoListados = [] }: {
  carregar: () => Promise<PessoaEquipe[]>
  salvar: (l: PessoaEquipe[]) => Promise<PessoaEquipe[]>
  naoListados?: { nome: string; pendentes: number }[]
}) {
  const [aberto, setAberto] = useState(false)
  const [lista, setLista] = useState<PessoaEquipe[]>([])
  const [gravando, setGravando] = useState(false)
  async function abrir() {
    try { setLista(await carregar()); setAberto(true) } catch (e) { toast.error(`Não abriu a lista: ${(e as Error).message}`) }
  }
  const mudar = (i: number, p: Partial<PessoaEquipe>) => setLista(l => l.map((x, k) => (k === i ? { ...x, ...p } : x)))
  const tem = new Set(lista.flatMap(p => [p.nome, ...(p.nomesGreenDocs ?? [])].map(s => s.toLowerCase())))
  const sugestoes = naoListados.filter(s => !tem.has(s.nome.toLowerCase())).slice(0, 15)
  async function gravar() {
    setGravando(true)
    try {
      setLista(await salvar(lista))
      toast.success("Lista salva. Vale a partir da próxima atualização.")
      setAberto(false)
    } catch (e) {
      toast.error(`Não salvou: ${(e as Error).message}`)
    } finally { setGravando(false) }
  }
  function exportar() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(lista, null, 1)], { type: "application/json" }))
    Object.assign(document.createElement("a"), { href: url, download: "equipe-status.json" }).click()
    URL.revokeObjectURL(url)
  }
  async function importar(f?: File) {
    if (!f) return
    try {
      const l = JSON.parse(await f.text())
      if (!Array.isArray(l)) throw new Error("o arquivo não é uma lista de nomes")
      setLista(l.filter((p: PessoaEquipe) => p?.nome))
      toast.success(`${l.length} nomes carregados do arquivo. Clique em Salvar para valer.`)
    } catch (e) {
      toast.error(`Arquivo inválido: ${(e as Error).message}`)
    }
  }
  return (
    <>
      <Button size="sm" variant="outline" onClick={abrir} title="Quem entra no status (as pessoas entram e saem da equipe)"><Users className="size-4" />Equipe (nomes)</Button>
      <Dialog open={aberto} onOpenChange={setAberto}>
        <DialogContent className="max-h-[88vh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader><DialogTitle>Equipe do status ({lista.length} nomes)</DialogTitle></DialogHeader>
          <p className="text-sm text-muted-foreground">
            Quem está aqui aparece no quadro, com ou sem pendência. "Como aparece no GreenDocs" só precisa ser preenchido quando o nome lá for diferente
            ou quando a pessoa tiver um nome só (separe vários com ponto e vírgula).
          </p>
          <div className="divide-y rounded-lg border">
            {lista.map((p, i) => (
              <div key={i} className="grid grid-cols-[1fr_1fr_auto] items-center gap-2 px-2 py-1.5">
                <input className="rounded border bg-background px-2 py-1 text-sm" value={p.nome} placeholder="Nome" onChange={e => mudar(i, { nome: e.target.value })} />
                <input className="rounded border bg-background px-2 py-1 text-sm" value={(p.nomesGreenDocs ?? []).join("; ")} placeholder="Como aparece no GreenDocs (opcional)"
                  onChange={e => mudar(i, { nomesGreenDocs: e.target.value.split(";").map(s => s.trim()).filter(Boolean) })} />
                <Button size="icon" variant="ghost" className="size-7" title="Tirar da equipe" onClick={() => {
                  setLista(l => l.filter((_, k) => k !== i))
                  toast(`${p.nome || "Nome"} tirado da lista`, { action: { label: "Desfazer", onClick: () => setLista(l => [...l.slice(0, i), p, ...l.slice(i)]) } })
                }}><Trash2 className="size-4" /></Button>
              </div>
            ))}
          </div>
          <Button size="sm" variant="outline" className="w-fit" onClick={() => setLista(l => [...l, { nome: "", nomesGreenDocs: [] }])}><Plus className="size-4" />Incluir nome</Button>
          {sugestoes.length > 0 && (
            <div className="rounded-lg border bg-muted/30 p-2">
              <p className="mb-1 text-xs font-semibold">Aparecem com pendência no GreenDocs e não estão na equipe:</p>
              <div className="flex flex-wrap gap-1.5">
                {sugestoes.map(s => (
                  <button key={s.nome} type="button" className="rounded-full border bg-background px-2 py-0.5 text-xs hover:bg-accent"
                    onClick={() => setLista(l => [...l, { nome: s.nome, nomesGreenDocs: [s.nome] }])}>+ {s.nome} ({s.pendentes})</button>
                ))}
              </div>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="ghost" onClick={exportar}><Download className="size-4" />Exportar</Button>
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 text-sm hover:bg-accent">
              <Upload className="size-4" />Importar
              <input type="file" accept=".json,application/json" className="hidden" onChange={e => importar(e.target.files?.[0])} />
            </label>
            <div className="ml-auto flex gap-2">
              <Button size="sm" variant="outline" onClick={() => setAberto(false)}>Cancelar</Button>
              <Button size="sm" onClick={gravar} disabled={gravando}>{gravando ? "Salvando..." : "Salvar"}</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
