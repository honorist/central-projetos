// Documentos do GreenDocs para gerir até o fluxo concluir: o que está comigo,
// os termos que eu criei, os desenhos dos meus projetos e os demais.

import { useMemo } from "react"
import { useCentral } from "@/store/useCentral"
import { useShallow } from "zustand/react/shallow"
import type { GdItem } from "@/lib/tipos"
import { docParado, docsDoProjeto } from "@/lib/vinculos"
import { projetoAtivo } from "@/lib/projetoAtivo"
import { mapaParados, retrabalhoPorEmpresa, type Retrabalho } from "@/lib/greendocs"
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
import { Tabela } from "./tabela/Tabela"
import type { ColunaTabela } from "@/lib/tabela"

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

function ExploradorDocs() {
  const { snaps, projetos } = useCentral(useShallow(s => ({ snaps: s.snaps, projetos: s.projetos })))
  const itens = useMemo(() => snaps.greendocs?.itens ?? [], [snaps.greendocs])
  const BLOCOS = useMemo(() => {
    const meus = new Set(projetos.filter(projetoAtivo).flatMap(p => docsDoProjeto(p, snaps.greendocs)).map(d => `${d.item}|${d.rev ?? ""}`))
    return blocos(meus)
  }, [projetos, snaps.greendocs])
  const [bloco, setBloco] = useLembrado("docs-bloco", "A")

  const atual = BLOCOS.find(b => b.id === bloco) ?? BLOCOS[0]
  const abertos = useMemo(() => itens.filter(d => !d.concluido && !etapaEncerrada(d.etapa)), [itens])
  const contagens = useMemo(() => BLOCOS.map(b => {
    const doBloco = abertos.filter(b.filtro)
    return { total: doBloco.length, parados: doBloco.filter(d => docParado(d)).length }
  }), [BLOCOS, abertos])
  // a busca, o agrupar e a ordem ficam na tabela padrão; aqui só o recorte do bloco (a tabela ordena pelos mais parados)
  const lista = useMemo(() => abertos.filter(atual.filtro), [abertos, atual])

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
        <VisoesSalvas tela="documentos" atual={{ bloco }} aplicar={v => setBloco(v.bloco)} />
        <p className="ml-auto flex items-center gap-2 text-xs text-muted-foreground"><SeloColeta fonte="greendocs" /> ordenado pelos mais parados</p>
      </div>
      {!lista.length ? (
        <Vazio>{bloco === "C" ? "Nenhum documento em andamento nos seus projetos (eles são achados no GreenDocs pelo PEP)." : "Nada em aberto aqui."}</Vazio>
      ) : (
        <Secao titulo={`${atual.rotulo} (${lista.length})`}>
          <TabelaDocs docs={lista} mostrarAgrupamento chaveOrdem="docs-explorar" agruparPadrao="comQuem" />
        </Secao>
      )}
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
        { id: "retrabalho", titulo: "Retrabalho por empresa", conteudo: <RetrabalhoEmpresas /> },
        { id: "explorar", titulo: "Explorar todos (busca e tabela completa)", conteudo: <ExploradorDocs /> },
      ]} />
      {aberto && <PainelDoc d={aberto} onFechar={() => ir("/documentos")} />}
    </>
  )
}

/** Mapa de calor: quantos documentos parados com cada pessoa, em cada etapa (cor = o mais antigo). */
const corCalor = (dias: number) => (dias >= 30 ? "bg-[var(--selo-perigo-texto)] text-white" : dias >= 15 ? "bg-[#E8A1A4] text-[#5C1013]" : dias >= 7 ? "bg-[#FFE08A] text-[var(--selo-aviso-texto-forte)]" : "bg-[var(--green-100)] text-[var(--green-900)]")

function MapaParados() {
  const { snaps } = useCentral(useShallow(s => ({ snaps: s.snaps })))
  const [min, setMin] = useLembrado("docs-mapa-min", 3)
  const itens = snaps.greendocs?.itens
  const m = useMemo(() => mapaParados(itens ?? [], min), [itens, min])
  // uma coluna por etapa (muda com o "parados há pelo menos"); o número da célula ordena e soma, o mais antigo vai na cor
  const colunas = useMemo<ColunaTabela<string>[]>(() => [
    { id: "pessoa", titulo: "Com quem", valor: p => p, classe: "whitespace-nowrap font-semibold text-xs", celula: p => <NomePessoa nome={p} /> },
    ...m.etapas.map<ColunaTabela<string>>(e => ({
      id: `etapa:${e}`, titulo: e, valor: p => m.celula(p, e)?.n ?? null, descPrimeiro: true, classe: "text-center text-xs",
      total: ps => ps.reduce((s, p) => s + (m.celula(p, e)?.n ?? 0), 0) || null,
      celula: p => {
        const c = m.celula(p, e)
        return c && <span className={cn("inline-block min-w-12 rounded px-1.5 py-0.5 font-bold tabular-nums", corCalor(c.maxDias))} title={`${c.n} documentos; o mais antigo há ${c.maxDias} dias`}>{c.n} · {c.maxDias}d</span>
      },
    })),
  ], [m])
  if (!m.pessoas.length) return <Vazio>Nenhum documento parado há {min} dias ou mais.</Vazio>
  const extras = (
    <label className="flex items-center gap-2 text-xs text-muted-foreground">
      parados há pelo menos
      <select aria-label="Parados há pelo menos (dias)" className="h-7 rounded border bg-card px-1" value={min} onChange={e => setMin(Number(e.target.value))}>{[1, 3, 7, 15, 30].map(n => <option key={n} value={n}>{n} dias</option>)}</select>
      · cor = o mais antigo da célula (verde &lt; 7, amarelo 7+, rosa 15+, vermelho 30+)
    </label>
  )
  return <Tabela id="documentos-mapa-parados" nome="Onde os documentos param" linhas={m.pessoas} colunas={colunas} chave={p => p} extras={extras} />
}

const COLUNAS_RETRABALHO: ColunaTabela<Retrabalho>[] = [
  { id: "empresa", titulo: "Empresa", valor: l => l.empresa, classe: "font-semibold" },
  { id: "itens", titulo: "Documentos", valor: l => l.itens, direita: true, descPrimeiro: true, total: ls => ls.reduce((s, l) => s + l.itens, 0).toLocaleString("pt-BR") },
  {
    id: "revMedia", titulo: "Revisão média", valor: l => l.revMedia, direita: true, descPrimeiro: true, classe: "font-semibold",
    celula: l => <span className={cn(l.revMedia >= 2 && "text-destructive")}>{l.revMedia.toLocaleString("pt-BR")}</span>,
  },
  {
    id: "comRevisao", titulo: "Já revisados", valor: l => l.comRevisao, direita: true, descPrimeiro: true,
    celula: l => `${l.comRevisao} (${Math.round((l.comRevisao / l.itens) * 100)}%)`,
    total: ls => ls.reduce((s, l) => s + l.comRevisao, 0).toLocaleString("pt-BR"),
  },
  {
    id: "reprovados", titulo: "Reprovados agora", valor: l => l.reprovados, direita: true, descPrimeiro: true,
    celula: l => <span className={cn(l.reprovados > 0 && "font-semibold text-[#B98900]")}>{l.reprovados}</span>,
    total: ls => ls.reduce((s, l) => s + l.reprovados, 0).toLocaleString("pt-BR"),
  },
  {
    id: "propRevisados", titulo: "% revisados", valor: l => Math.round((l.comRevisao / l.itens) * 100), descPrimeiro: true, classe: "w-40 pl-3",
    celula: l => <div className="h-2 rounded-full bg-secondary"><div className="h-2 rounded-full bg-[#B98900]" style={{ width: `${Math.min(100, (l.comRevisao / l.itens) * 100)}%` }} /></div>,
  },
]

/** Por empresa: média de revisões, quantos já passaram de uma revisão e quantos estão reprovados. */
function RetrabalhoEmpresas() {
  const { snaps } = useCentral(useShallow(s => ({ snaps: s.snaps })))
  const itens = snaps.greendocs?.itens
  const linhas = useMemo(() => retrabalhoPorEmpresa(itens ?? []), [itens])
  if (!linhas.length) return <Vazio>Sem empresa/fornecedor nos documentos da coleta.</Vazio>
  // a lista já vem da maior revisão média para a menor (a ordem de antes)
  return <Tabela id="documentos-retrabalho" nome="Retrabalho por empresa" linhas={linhas} colunas={COLUNAS_RETRABALHO} chave={l => l.empresa} />
}
