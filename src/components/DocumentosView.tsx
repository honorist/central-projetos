// Documentos do GreenDocs para gerir até o fluxo concluir: o que está comigo,
// os termos que eu criei, os desenhos dos meus projetos e os demais.

import { useDeferredValue, useMemo } from "react"
import { Search } from "lucide-react"
import { useCentral } from "@/store/useCentral"
import { useShallow } from "zustand/react/shallow"
import type { GdItem } from "@/lib/tipos"
import { docParado, docsDoProjeto } from "@/lib/vinculos"
import { projetoAtivo } from "@/lib/projetoAtivo"
import { mapaParados, retrabalhoPorEmpresa } from "@/lib/greendocs"
import { etapaEncerrada } from "@/lib/documentosPainel"
import { useLembrado } from "@/lib/lembrar"
import { ir } from "@/lib/rota"
import { cn } from "@/lib/utils"
import { PainelDoc } from "./PainelDoc"
import { Secao, Vazio } from "./comum"
import { TabelaDocs } from "./TabelasDocs"
import { PaineisEmpilhados } from "./Colunas"
import { PainelCobrancaDocs } from "./PainelCobrancaDocs"
import { NomePessoa } from "./NomePessoa"
import { VisoesSalvas } from "./VisoesSalvas"
import { SeloColeta } from "./SeloColeta"
import { BotaoExportar } from "./BotaoExportar"
import type { ColunaExport } from "@/lib/exportar"

const COLUNAS_EXPORT: ColunaExport<GdItem>[] = [
  { titulo: "Item", valor: d => d.item }, { titulo: "Rev", valor: d => d.rev }, { titulo: "Título", valor: d => d.titulo },
  { titulo: "Projeto", valor: d => d.agrupamento }, { titulo: "Tipo", valor: d => d.tipo }, { titulo: "Etapa", valor: d => d.etapa },
  { titulo: "Com quem", valor: d => d.comQuem }, { titulo: "Empresa", valor: d => d.empresa }, { titulo: "Desde", valor: d => d.desde?.slice(0, 10) },
  { titulo: "Dias parado", valor: d => d.diasParado }, { titulo: "Prazo", valor: d => d.prazo?.slice(0, 10) }, { titulo: "Criador", valor: d => d.criador },
]

type Bloco = { id: string; rotulo: string; dica: string; filtro: (d: GdItem) => boolean }

/** Só o que é do usuário: comigo, termos que criei e itens dos meus projetos. */
function blocos(dosMeusProjetos: Set<string>): Bloco[] {
  return [
    { id: "A", rotulo: "Comigo para avaliar", dica: "pendentes no seu nome", filtro: d => d.bloco === "A" },
    { id: "B", rotulo: "Termos que criei", dica: "TAP, TEP, TRP, TRD e SM criados por você", filtro: d => d.bloco === "B" },
    {
      id: "C", rotulo: "Desenhos dos meus projetos", dica: "em avaliação por alguém ou terceiro",
      filtro: d => d.bloco === "C" || (!d.bloco && dosMeusProjetos.has(`${d.item}|${d.rev ?? ""}`)),
    },
  ]
}

type Agrupar = "nada" | "comQuem" | "agrupamento" | "tipo"

function ExploradorDocs() {
  const { snaps, projetos } = useCentral(useShallow(s => ({ snaps: s.snaps, projetos: s.projetos })))
  const itens = useMemo(() => snaps.greendocs?.itens ?? [], [snaps.greendocs])
  const BLOCOS = useMemo(() => {
    const meus = new Set(projetos.filter(projetoAtivo).flatMap(p => docsDoProjeto(p, snaps.greendocs)).map(d => `${d.item}|${d.rev ?? ""}`))
    return blocos(meus)
  }, [projetos, snaps.greendocs])
  const [bloco, setBloco] = useLembrado("docs-bloco", "A")
  const [texto, setTexto] = useLembrado("docs-texto", "")
  const [agrupar, setAgrupar] = useLembrado<Agrupar>("docs-agrupar", "comQuem")

  // filtro, agrupamento e contagens só quando algo muda (antes refazia tudo a cada tecla); a busca espera a digitação assentar
  const textoAdiado = useDeferredValue(texto)
  const atual = BLOCOS.find(b => b.id === bloco) ?? BLOCOS[0]
  const abertos = useMemo(() => itens.filter(d => !d.concluido && !etapaEncerrada(d.etapa)), [itens])
  const contagens = useMemo(() => BLOCOS.map(b => {
    const doBloco = abertos.filter(b.filtro)
    return { total: doBloco.length, parados: doBloco.filter(d => docParado(d)).length }
  }), [BLOCOS, abertos])
  const lista = useMemo(() => {
    const t = textoAdiado.toLowerCase().trim()
    return abertos
      .filter(atual.filtro)
      .filter(d => !t || [d.item, d.titulo, d.comQuem, d.empresa, d.agrupamento, d.etapa].some(x => x?.toLowerCase().includes(t)))
      .sort((a, b) => (b.diasParado ?? 0) - (a.diasParado ?? 0))
  }, [abertos, atual, textoAdiado])
  const grupos = useMemo(() => (agrupar === "nada"
    ? [{ chave: "", itens: lista }]
    : [...lista.reduce((m, d) => {
        const k = (agrupar === "comQuem" ? d.comQuem : agrupar === "agrupamento" ? d.agrupamento : d.tipo) || "Sem informação"
        m.set(k, [...(m.get(k) ?? []), d])
        return m
      }, new Map<string, GdItem[]>()).entries()]
        .map(([chave, itens]) => ({ chave, itens }))
        .sort((a, b) => b.itens.length - a.itens.length)), [lista, agrupar])

  if (!snaps.greendocs) return <Vazio>Ainda não há coleta do GreenDocs. Use Atualizar em Configurar.</Vazio>

  return (
    <div className="space-y-4">
      <div className="cp-cascata grid gap-3 sm:grid-cols-3">
        {BLOCOS.map((b, i) => {
          const { total, parados } = contagens[i]
          return (
            <button key={b.id} type="button" aria-pressed={bloco === b.id} onClick={() => setBloco(b.id)}
              className={cn("rounded-xl border bg-card p-4 text-left transition hover:-translate-y-0.5", bloco === b.id && "border-primary ring-2 ring-primary/20")}>
              <p className="sobretitulo">{b.rotulo}</p>
              <p className="text-2xl font-extrabold tabular-nums">{total}</p>
              <p className="text-xs text-muted-foreground">{b.dica}{parados > 0 && <span className="ml-1 font-bold text-destructive">· {parados} parados 7+ dias</span>}</p>
            </button>
          )
        })}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative">
          <Search className="absolute left-2.5 top-2 size-4 text-muted-foreground" />
          <input className="h-8 w-full rounded-md border bg-card pl-8 pr-2 text-sm sm:w-72" aria-label="Buscar documento" placeholder="Buscar item, título, pessoa, empresa" value={texto} onChange={e => setTexto(e.target.value)} />
        </div>
        <select aria-label="Agrupar documentos por" className="h-8 rounded-md border bg-card px-2 text-sm" value={agrupar} onChange={e => setAgrupar(e.target.value as Agrupar)}>
          <option value="comQuem">Agrupar por com quem está</option>
          <option value="agrupamento">Agrupar por projeto</option>
          <option value="tipo">Agrupar por tipo</option>
          <option value="nada">Sem agrupar</option>
        </select>
        <VisoesSalvas tela="documentos" atual={{ bloco, texto, agrupar }} aplicar={v => { setBloco(v.bloco); setTexto(v.texto); setAgrupar(v.agrupar) }} />
        <p className="ml-auto flex items-center gap-2 text-xs text-muted-foreground"><SeloColeta fonte="greendocs" /> ordenado pelos mais parados</p>
        <BotaoExportar nome={`Documentos ${atual.rotulo}`} linhas={lista} colunas={COLUNAS_EXPORT} />
      </div>
      {!lista.length ? (
        <Vazio>{bloco === "C" ? "Nenhum documento em andamento nos seus projetos (eles são achados no GreenDocs pelo PEP)." : "Nada em aberto aqui."}</Vazio>
      ) : grupos.map(g => (
        <Secao key={g.chave || "_"} titulo={g.chave ? `${g.chave} (${g.itens.length})` : `${atual.rotulo} (${g.itens.length})`}>
          <TabelaDocs docs={g.itens} mostrarAgrupamento={agrupar !== "agrupamento"} />
        </Secao>
      ))}
    </div>
  )
}

/** docId: a rota /documentos/<docId> (clique no item, busca, fixados) abre o painel com o PDF. */
export function DocumentosView({ docId }: { docId?: string }) {
  const { snaps } = useCentral(useShallow(s => ({ snaps: s.snaps })))
  const aberto = docId ? snaps.greendocs?.itens.find(d => String(d.docId) === docId) : undefined
  return (
    <>
      {/* painel de cobrança (05/11/2026) no lugar das listas aninhadas projeto → empresa → pessoa → documento */}
      <PainelCobrancaDocs />
      <p className="sobretitulo mb-2 mt-6">Mais análises</p>
      <PaineisEmpilhados chave="central-documentos-paineis-2" paineis={[
        { id: "mapa", titulo: "Onde os documentos param (pessoa × etapa)", conteudo: <MapaParados /> },
        { id: "retrabalho", titulo: "Retrabalho por empresa", conteudo: <Retrabalho /> },
        { id: "explorar", titulo: "Explorar todos (busca e tabela completa)", conteudo: <ExploradorDocs /> },
      ]} />
      {aberto && <PainelDoc d={aberto} onFechar={() => ir("/documentos")} />}
    </>
  )
}

/** Mapa de calor: quantos documentos parados com cada pessoa, em cada etapa (cor = o mais antigo). */
function MapaParados() {
  const { snaps } = useCentral(useShallow(s => ({ snaps: s.snaps })))
  const [min, setMin] = useLembrado("docs-mapa-min", 3)
  const m = mapaParados(snaps.greendocs?.itens ?? [], min)
  if (!m.pessoas.length) return <Vazio>Nenhum documento parado há {min} dias ou mais.</Vazio>
  const cor = (dias: number) => (dias >= 30 ? "bg-[var(--selo-perigo-texto)] text-white" : dias >= 15 ? "bg-[#E8A1A4] text-[#5C1013]" : dias >= 7 ? "bg-[#FFE08A] text-[var(--selo-aviso-texto-forte)]" : "bg-[var(--green-100)] text-[var(--green-900)]")
  return (
    <div className="space-y-2">
      <label className="flex items-center gap-2 text-xs text-muted-foreground">
        parados há pelo menos
        <select aria-label="Parados há pelo menos (dias)" className="h-7 rounded border bg-card px-1" value={min} onChange={e => setMin(Number(e.target.value))}>{[1, 3, 7, 15, 30].map(n => <option key={n} value={n}>{n} dias</option>)}</select>
        · cor = o mais antigo da célula (verde &lt; 7, amarelo 7+, rosa 15+, vermelho 30+)
      </label>
      <div className="overflow-x-auto rounded-lg border">
        <table className="text-xs">
          <thead><tr className="border-b bg-muted/40"><th className="sticky left-0 bg-muted px-2 py-1.5 text-left">Com quem</th>{m.etapas.map(e => <th key={e} className="max-w-28 px-2 py-1.5 text-left font-medium" title={e}><span className="line-clamp-2">{e}</span></th>)}</tr></thead>
          <tbody>
            {m.pessoas.map(p => (
              <tr key={p} className="border-b last:border-0">
                <td className="sticky left-0 whitespace-nowrap bg-card px-2 py-1 font-semibold"><NomePessoa nome={p} /></td>
                {m.etapas.map(e => {
                  const c = m.celula(p, e)
                  return <td key={e} className="px-1 py-1 text-center">{c && <span className={cn("inline-block min-w-12 rounded px-1.5 py-0.5 font-bold tabular-nums", cor(c.maxDias))} title={`${c.n} documentos; o mais antigo há ${c.maxDias} dias`}>{c.n} · {c.maxDias}d</span>}</td>
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

/** Por empresa: média de revisões, quantos já passaram de uma revisão e quantos estão reprovados. */
function Retrabalho() {
  const { snaps } = useCentral(useShallow(s => ({ snaps: s.snaps })))
  const linhas = retrabalhoPorEmpresa(snaps.greendocs?.itens ?? [])
  if (!linhas.length) return <Vazio>Sem empresa/fornecedor nos documentos da coleta.</Vazio>
  return (
    <div className="overflow-x-auto">
    <table className="w-full text-sm">
      <thead className="text-left text-xs uppercase text-muted-foreground"><tr><th className="py-1">Empresa</th><th className="text-right">Documentos</th><th className="text-right">Revisão média</th><th className="text-right">Já revisados</th><th className="text-right">Reprovados agora</th><th className="w-40" /></tr></thead>
      <tbody>
        {linhas.map(l => (
          <tr key={l.empresa} className="border-t">
            <td className="py-1 font-semibold">{l.empresa}</td>
            <td className="text-right tabular-nums">{l.itens}</td>
            <td className={cn("text-right font-semibold tabular-nums", l.revMedia >= 2 && "text-destructive")}>{l.revMedia.toLocaleString("pt-BR")}</td>
            <td className="text-right tabular-nums">{l.comRevisao} ({Math.round((l.comRevisao / l.itens) * 100)}%)</td>
            <td className={cn("text-right tabular-nums", l.reprovados > 0 && "font-semibold text-[#B98900]")}>{l.reprovados}</td>
            <td className="pl-3"><div className="h-2 rounded-full bg-secondary"><div className="h-2 rounded-full bg-[#B98900]" style={{ width: `${Math.min(100, (l.comRevisao / l.itens) * 100)}%` }} /></div></td>
          </tr>
        ))}
      </tbody>
    </table>
    </div>
  )
}
