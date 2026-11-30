import { useMemo } from "react"
import { X } from "lucide-react"
import type { ColunaExport } from "@/lib/exportar"
import { agruparDocs, filtrarDocs, opcoesDosDocs, ROTULO_AGRUPAR, type AgruparDocs, type CampoDoc, type FiltrosDoc } from "@/lib/filtrosDocs"
import { useLembrado } from "@/lib/lembrar"
import type { GdItem, Projeto } from "@/lib/tipos"
import { docsDoProjeto } from "@/lib/vinculos"
import { useCentral } from "@/store/useCentral"
import { BotaoAtualizar } from "../Atualizar"
import { BotaoExportar } from "../BotaoExportar"
import { Secao, Vazio } from "../comum"
import { SeloColeta } from "../SeloColeta"
import { TabelaDocs } from "../TabelasDocs"
import { irParaCampo } from "./irParaCampo"
import { ProjetosGdDoProjeto } from "./ProjetosGdDoProjeto"

const COLUNAS_EXPORT: ColunaExport<GdItem>[] = [
  { titulo: "Item", valor: d => d.item }, { titulo: "Rev", valor: d => d.rev }, { titulo: "Título", valor: d => d.titulo },
  { titulo: "Projeto do GreenDocs", valor: d => d.agrupamento }, { titulo: "Disciplina", valor: d => d.disciplina }, { titulo: "Fornecedor", valor: d => d.fornecedor },
  { titulo: "Etapa", valor: d => d.etapa }, { titulo: "Com quem", valor: d => d.comQuem }, { titulo: "Empresa", valor: d => d.empresa },
  { titulo: "Desde", valor: d => d.desde?.slice(0, 10) }, { titulo: "Dias parado", valor: d => d.diasParado }, { titulo: "Prazo", valor: d => d.prazo?.slice(0, 10) },
]
const FILTROS: { campo: CampoDoc; rotulo: string }[] = [
  { campo: "comQuem", rotulo: "Com quem" }, { campo: "etapa", rotulo: "Etapa" }, { campo: "empresa", rotulo: "Empresa" },
  { campo: "disciplina", rotulo: "Disciplina" }, { campo: "projetoGd", rotulo: "Projeto do GreenDocs" },
]
const sel = "h-8 max-w-56 rounded-md border bg-card px-2 text-sm"

/**
 * Documentos do projeto: filtros por coluna (somam), agrupar por qualquer um deles ou pelo tempo parado, e exportar
 * (29/11/2026, pedido do usuário: "deixa eu poder filtrar, agrupar etc"). Filtros e agrupamento ficam lembrados por projeto.
 */
export function BlocoDocumentos({ p, docs: docsProp }: { p: Projeto; docs?: GdItem[] }) {
  const snaps = useCentral(s => s.snaps)
  const docs = useMemo(() => docsProp ?? docsDoProjeto(p, snaps.greendocs), [docsProp, p, snaps.greendocs])
  const [filtros, setFiltros] = useLembrado<FiltrosDoc>(`docs-projeto-filtros-${p.id}`, {})
  const [agrupar, setAgrupar] = useLembrado<AgruparDocs>(`docs-projeto-agrupar-${p.id}`, "nada")
  const opcoes = useMemo(() => opcoesDosDocs(docs), [docs])
  const filtrados = useMemo(() => filtrarDocs(docs, filtros), [docs, filtros])
  const grupos = useMemo(() => agruparDocs(filtrados, agrupar), [filtrados, agrupar])
  const agrupamentos = useMemo(() => new Set(docs.map(d => d.agrupamento ?? "")).size, [docs])
  const ativos = Object.values(filtros).filter(v => v !== undefined && v !== "" && v !== 0).length

  if (!p.pep && !p.greendocsChaves?.length && !p.greendocsProjetos?.length) return (
    <div className="space-y-4">
      <Vazio acao={{ rotulo: "Preencher o PEP", onClick: () => irParaCampo("PEP") }}>Cadastre o PEP do projeto ou ligue um projeto do GreenDocs abaixo.</Vazio>
      <ProjetosGdDoProjeto p={p} />
    </div>
  )
  if (!snaps.greendocs) return <Vazio acao={<BotaoAtualizar tarefa="greendocs" rotulo="Coletar o GreenDocs agora" compacto />}>Ainda não há coleta do GreenDocs.</Vazio>
  const muda = (x: Partial<FiltrosDoc>) => setFiltros({ ...filtros, ...x })

  return (
    <div className="space-y-4">
      <ProjetosGdDoProjeto p={p} />
      {/* filtros (somam) e agrupar; cada opção mostra quantos documentos tem */}
      <div className="flex flex-wrap items-center gap-2">
        {FILTROS.filter(f => opcoes[f.campo].length > 1 || filtros[f.campo]).map(f => (
          <select key={f.campo} aria-label={`Filtrar por ${f.rotulo.toLowerCase()}`} className={sel} value={filtros[f.campo] ?? ""} onChange={e => muda({ [f.campo]: e.target.value || undefined })}>
            <option value="">{f.rotulo}: todos</option>
            {opcoes[f.campo].map(o => <option key={o.valor} value={o.valor}>{o.valor} ({o.n})</option>)}
          </select>
        ))}
        <select aria-label="Filtrar pelo tempo parado" className={sel} value={filtros.parado ?? 0} onChange={e => muda({ parado: Number(e.target.value) || undefined })}>
          <option value={0}>Parado: qualquer tempo</option>
          <option value={7}>Parado 7 dias ou mais</option>
          <option value={15}>Parado 15 dias ou mais</option>
          <option value={30}>Parado 30 dias ou mais</option>
        </select>
        <select aria-label="Agrupar documentos por" className={sel} value={agrupar} onChange={e => setAgrupar(e.target.value as AgruparDocs)}>
          {(Object.keys(ROTULO_AGRUPAR) as AgruparDocs[]).map(k => <option key={k} value={k}>{k === "nada" ? "Sem agrupar" : `Agrupar por ${ROTULO_AGRUPAR[k].toLowerCase()}`}</option>)}
        </select>
        {ativos > 0 && <button type="button" className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-accent" onClick={() => setFiltros({})}><X className="size-3.5" />Limpar filtros ({ativos})</button>}
        <span className="ml-auto"><BotaoExportar nome={`Documentos ${p.nome}`} linhas={filtrados} colunas={COLUNAS_EXPORT} /></span>
      </div>
      <Secao titulo={`Pendentes no GreenDocs (${filtrados.length}${filtrados.length !== docs.length ? ` de ${docs.length}` : ""})`} acao={
        <span className="text-xs text-muted-foreground" title={p.greendocsChaves?.length ? `Chaves: ${p.greendocsChaves.join(", ")}` : "Sem chave cadastrada: os documentos são os do projeto do GreenDocs cujo nome contém o PEP"}>
          ligados {p.greendocsChaves?.length ? "pelas chaves" : p.greendocsProjetos?.length ? "pelo PEP e pelos projetos que você ligou" : "pelo PEP"} <SeloColeta fonte="greendocs" />
        </span>
      }>
        {!filtrados.length ? <Vazio>{docs.length ? "Nenhum documento com esses filtros." : "Nenhum documento pendente."}</Vazio>
          : agrupar === "nada" ? <TabelaDocs docs={filtrados} projetoId={p.id} mostrarAgrupamento={agrupamentos > 1} chaveOrdem="docs-projeto-ordem" />
          : (
            <div className="space-y-2">
              {grupos.map(g => (
                <details key={g.chave} open={grupos.length <= 6} className="rounded-lg border bg-muted/20 px-3 py-2">
                  <summary className="cursor-pointer text-sm font-semibold">{g.chave} <span className="font-normal text-muted-foreground">({g.itens.length})</span></summary>
                  <div className="mt-2"><TabelaDocs docs={g.itens} projetoId={p.id} mostrarAgrupamento={agrupamentos > 1 && agrupar !== "projetoGd"} chaveOrdem="docs-projeto-ordem" /></div>
                </details>
              ))}
            </div>
          )}
      </Secao>
    </div>
  )
}
