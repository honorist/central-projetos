// Documentos do GreenDocs em tabela (TabelaDocs) e em lista para colunas estreitas (ListaDocs), com a
// cobrança que vira tarefa. Usadas no projeto, em Documentos e na Hoje; ficam fora da página do projeto
// para essas telas não carregarem a página inteira.

import { useMemo, useState } from "react"
import { ListPlus, Mail } from "lucide-react"
import { toast } from "sonner"
import { useShallow } from "zustand/react/shallow"
import { Button } from "@/components/ui/button"
import { useCentral } from "@/store/useCentral"
import { type GdItem } from "@/lib/tipos"
import { hojeISO } from "@/lib/vinculos"
import { useLembrado } from "@/lib/lembrar"
import { alternar, ordenarPor, type Ordem } from "@/lib/ordenar"
import { data } from "@/lib/format"
import { cn } from "@/lib/utils"
import { Dias, ThOrdenavel,
} from "./comum"
import { ir } from "@/lib/rota"
import { BotaoCobrarDoc } from "./BotaoCobrarDoc"
import { config, daEmpresa } from "@/lib/configPublica"
import { DialogCobranca, DialogCobrancaProjeto } from "./Cobranca"
import { pessoasDe } from "@/lib/cobranca"
import { marcarTodos, alternarMarcado } from "@/lib/marcados"

const LINHAS_POR_VEZ = 150 // o explorador do GreenDocs pode ter centenas de linhas: entram aos poucos
type ColunaDoc = "agrupamento" | "item" | "rev" | "titulo" | "disciplina" | "fornecedor" | "etapa" | "comQuem" | "desde" | "dias" | "prazo"
const chaveTarefaDoc = (d: GdItem) => `gd:${d.item}:${d.rev ?? ""}:${d.etapa ?? ""}`

/** Tarefa de cobrança de um documento parado: prazo sugerido em 2 dias, ligada ao projeto e ao item (não repete). */
function tarefaDeCobranca(d: GdItem, projetoId?: string) {
  const prazo = new Date(Date.parse(`${hojeISO()}T12:00:00`) + 2 * 86400000)
  return {
    titulo: `Cobrar ${d.comQuem ?? "aprovador"}: ${d.item}${d.titulo ? ` ${d.titulo}` : ""}`,
    projetoId, status: "A fazer" as const, origem: "manual" as const, chaveOrigem: chaveTarefaDoc(d), prazo: hojeISO(prazo),
  }
}
function avisarCobranca(d: GdItem, projetoId?: string) {
  toast.success(`Tarefa criada: cobrar ${d.comQuem ?? "aprovador"} (prazo em 2 dias)`, {
    action: { label: "Ver tarefas", onClick: () => ir(projetoId ? `/projeto/${projetoId}/tarefas` : "/tarefas") },
  })
}

/**
 * Tabela de documentos: ordenação por coluna lembrada (uma chave por tela, `chaveOrdem`), busca
 * dentro da tabela, colunas de disciplina e fornecedor quando existem, "mostrar mais" de 150 em 150.
 */
export function TabelaDocs({ docs, projetoId, mostrarAgrupamento, chaveOrdem = "docs-ordem" }: { docs: GdItem[]; projetoId?: string; mostrarAgrupamento?: boolean; chaveOrdem?: string }) {
  const { criar, tarefas } = useCentral(useShallow(s => ({ criar: s.criar, tarefas: s.tarefas })))
  const chaves = useMemo(() => new Set(tarefas.map(t => t.chaveOrigem)), [tarefas])
  const [limite, setLimite] = useState(LINHAS_POR_VEZ)
  const [busca, setBusca] = useState("")
  // a lista mudou (outro projeto, outro filtro): o "mostrar mais" volta ao começo
  const assinaturaDocs = `${docs.length}|${docs[0]?.item ?? ""}|${docs.at(-1)?.item ?? ""}`
  const [assinaturaAnterior, setAssinaturaAnterior] = useState(assinaturaDocs)
  // marcados para cobrar juntos num e-mail só (05/12/2026); a lista mudou = desmarca, para não cobrar o que saiu da tela
  const [marcados, setMarcados] = useState<ReadonlySet<string>>(new Set())
  const [cobrandoJuntos, setCobrandoJuntos] = useState(false)
  if (assinaturaDocs !== assinaturaAnterior) { setAssinaturaAnterior(assinaturaDocs); setLimite(LINHAS_POR_VEZ); setMarcados(new Set()) }
  // ordenação por coluna, lembrada (padrão: os mais parados primeiro)
  const [ordem, setOrdem] = useLembrado<Ordem<ColunaDoc>>(chaveOrdem, { col: "dias", desc: true })
  const temDisciplina = docs.some(d => d.disciplina)
  const temFornecedor = docs.some(d => d.fornecedor)
  const ordenados = useMemo(() => {
    const t = busca.trim().toLowerCase()
    const filtrados = t ? docs.filter(d => [d.item, d.titulo, d.etapa, d.comQuem, d.disciplina, d.fornecedor, d.agrupamento].some(x => x?.toLowerCase().includes(t))) : docs
    return ordenarPor(filtrados, ordem, (d, col) => (col === "dias" ? d.diasParado ?? null : d[col] ?? null))
  }, [docs, ordem, busca])
  const th = (col: ColunaDoc, rotulo: string, classe = "", desc = false) => <ThOrdenavel className={classe} ativo={ordem.col === col} desc={ordem.desc} onClick={() => setOrdem(alternar(ordem, col, desc))}>{rotulo}</ThOrdenavel>
  const chavesNaTela = ordenados.map(chaveTarefaDoc)
  const escolhidos = ordenados.filter(d => marcados.has(chaveTarefaDoc(d)))
  const todosMarcados = chavesNaTela.length > 0 && escolhidos.length === chavesNaTela.length
  const empresaDe = (d: GdItem) => d.empresa ?? config().empresa.sigla
  async function cobrar(d: GdItem) {
    if (await criar("tarefas", tarefaDeCobranca(d, projetoId))) avisarCobranca(d, projetoId)
  }
  return (
    <div className="overflow-x-auto">
      {docs.length > 10 && (
        <div className="mb-2 flex items-center gap-2">
          <input className="h-8 w-full rounded-md border bg-card px-2 text-sm sm:w-72" aria-label="Buscar nesta lista de documentos" placeholder="Buscar item, título, etapa, pessoa..." value={busca} onChange={e => setBusca(e.target.value)} />
          {busca && <span className="text-xs text-muted-foreground">{ordenados.length} de {docs.length}</span>}
        </div>
      )}
      {escolhidos.length > 0 && (
        <div className="mb-2 flex flex-wrap items-center gap-2 rounded-lg border bg-muted/40 px-3 py-1.5 text-sm">
          <b>{escolhidos.length} marcado{escolhidos.length === 1 ? "" : "s"}</b>
          <Button size="sm" onClick={() => setCobrandoJuntos(true)} title="Um e-mail só com todos os marcados (ver, copiar ou criar o rascunho; não envia)"><Mail className="size-4" />Cobrar</Button>
          <Button size="sm" variant="ghost" onClick={() => setMarcados(new Set())}>Desmarcar</Button>
        </div>
      )}
      {cobrandoJuntos && escolhidos.length > 0 && (() => {
        const projeto = [...new Set(escolhidos.map(d => d.agrupamento ?? d.projeto).filter(Boolean))].join(", ")
        const fechar = () => { setCobrandoJuntos(false); setMarcados(new Set()) }
        const empresas = new Set(escolhidos.map(empresaDe))
        // uma empresa só: o mesmo e-mail do botão da linha, com todos os documentos; mais de uma: um e-mail para todos os responsáveis
        if (empresas.size === 1) {
          const empresa = [...empresas][0]
          const pessoas = daEmpresa(empresa) ? [...new Set(escolhidos.flatMap(d => pessoasDe(d.comQuem)))] : []
          return <DialogCobranca projeto={projeto} empresa={empresa} pessoas={pessoas} docs={escolhidos} onFechar={fechar} />
        }
        return <DialogCobrancaProjeto projeto={projeto} docs={escolhidos} comEmpresa={d => daEmpresa(empresaDe(d))} onFechar={fechar} />
      })()}
      <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="text-left text-xs uppercase text-muted-foreground">
          <tr><th className="w-6 py-1"><input type="checkbox" className="size-4 accent-[var(--marca-verde-escuro)]" aria-label="Marcar todos os documentos da lista" checked={todosMarcados} onChange={e => setMarcados(marcarTodos(marcados, chavesNaTela, e.target.checked))} /></th>{mostrarAgrupamento && th("agrupamento", "Projeto (GreenDocs)", "py-1")}{th("item", "Item", "py-1")}{th("rev", "Rev")}{th("titulo", "Título")}{temDisciplina && th("disciplina", "Disciplina")}{temFornecedor && th("fornecedor", "Fornecedor")}{th("etapa", "Etapa")}{th("comQuem", "Com quem")}{th("desde", "Desde")}{th("dias", "Dias", "text-center", true)}{th("prazo", "Prazo")}<th><span className="sr-only">Cobrar</span></th></tr>
        </thead>
        <tbody className="cp-cascata">
          {ordenados.slice(0, limite).map(d => {
            const chave = chaveTarefaDoc(d)
            return (
              <tr key={chave} className={cn("border-t", marcados.has(chave) && "bg-muted/40")}>
                <td className="py-1"><input type="checkbox" className="size-4 accent-[var(--marca-verde-escuro)]" aria-label={`Marcar ${d.item} para cobrar`} checked={marcados.has(chave)} onChange={() => setMarcados(alternarMarcado(marcados, chave))} /></td>
                {mostrarAgrupamento && <td className="max-w-48 truncate py-1 text-xs font-semibold" title={d.agrupamento}>{d.agrupamento || "-"}</td>}
                <td className="py-1 font-mono text-xs font-semibold">
                  {d.docId ? <button type="button" data-linha className="hover:text-primary hover:underline" title="Abrir o documento (PDF) aqui" onClick={() => ir(`/documentos/${d.docId}`)}>{d.item}</button> : d.item}
                </td>
                <td className="text-xs">{d.rev ?? "-"}</td>
                <td className="max-w-80 truncate" title={d.titulo}>{d.titulo}{d.tipo && <span className="ml-1 text-xs text-muted-foreground">({d.tipo})</span>}</td>
                {temDisciplina && <td className="text-xs">{d.disciplina ?? "-"}</td>}
                {temFornecedor && <td className="max-w-40 truncate text-xs" title={d.fornecedor}>{d.fornecedor ?? "-"}</td>}
                <td className="text-xs">{d.etapa ?? "-"}</td>
                <td className="text-xs font-semibold">
                  {d.comQuem ?? "-"}
                  {d.empresa && !daEmpresa(d.empresa) && <span className="ml-1 rounded bg-[var(--selo-info-fundo)] px-1 text-xs font-bold text-[var(--selo-info-texto)]">{d.empresa}</span>}
                </td>
                <td className="text-xs">{data(d.desde)}</td>
                <td className="text-center"><Dias dias={d.diasParado} /></td>
                <td className={cn("text-xs", (d.atrasoDias ?? 0) > 0 && "font-bold text-destructive")}>{data(d.prazo)}</td>
                <td className="text-right">
                  <BotaoCobrarDoc d={d} />
                  {chaves.has(chave)
                    ? <span className="text-xs text-muted-foreground">tarefa criada</span>
                    : <Button variant="ghost" size="sm" className="h-7" onClick={() => cobrar(d)} title="Criar tarefa de cobrança"><ListPlus className="size-4" /></Button>}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      </div>
      {ordenados.length > limite && (
        <div className="border-t p-2 text-center">
          <Button size="sm" variant="ghost" onClick={() => setLimite(l => l + LINHAS_POR_VEZ)}>Mostrar mais {Math.min(LINHAS_POR_VEZ, ordenados.length - limite)} de {ordenados.length}</Button>
        </div>
      )}
    </div>
  )
}

/** Versão em lista da TabelaDocs para colunas estreitas: título inteiro em cima, andamento embaixo. */
export function ListaDocs({ docs, projetoId }: { docs: GdItem[]; projetoId?: string }) {
  const { criar, tarefas } = useCentral(useShallow(s => ({ criar: s.criar, tarefas: s.tarefas })))
  const chaves = useMemo(() => new Set(tarefas.map(t => t.chaveOrigem)), [tarefas])
  return (
    <ul className="cp-cascata divide-y rounded-xl border">
      {docs.map(d => {
        const chave = chaveTarefaDoc(d)
        return (
          <li key={chave} className="flex items-start gap-3 px-3 py-2">
            <div className="min-w-0 flex-1">
              <p className="text-sm leading-snug">
                {d.docId
                  ? <button type="button" data-linha className="mr-1.5 font-mono text-xs font-bold hover:text-primary hover:underline" title="Abrir o documento (PDF) aqui" onClick={() => ir(`/documentos/${d.docId}`)}>{d.item}{d.rev ? ` rev ${d.rev}` : ""}</button>
                  : <span className="mr-1.5 font-mono text-xs font-bold">{d.item}{d.rev ? ` rev ${d.rev}` : ""}</span>}
                <span className="font-semibold">{d.titulo}</span>
                {d.tipo && <span className="ml-1 text-xs text-muted-foreground">({d.tipo})</span>}
              </p>
              <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                {d.etapa && <span>{d.etapa}</span>}
                <span>com <b className="text-foreground">{d.comQuem ?? "?"}</b>
                  {d.empresa && !daEmpresa(d.empresa) && <span className="ml-1 rounded bg-[var(--selo-info-fundo)] px-1 text-xs font-bold text-[var(--selo-info-texto)]">{d.empresa}</span>}
                </span>
                {d.desde && <span>desde {data(d.desde)}</span>}
                {d.prazo && <span className={cn((d.atrasoDias ?? 0) > 0 && "font-bold text-destructive")}>prazo {data(d.prazo)}</span>}
                {d.agrupamento && <span className="truncate">· {d.agrupamento}</span>}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <Dias dias={d.diasParado} />
              <BotaoCobrarDoc d={d} />
              {chaves.has(chave)
                ? <span className="text-xs text-muted-foreground">tarefa criada</span>
                : <Button variant="ghost" size="sm" className="h-7" title="Criar tarefa de cobrança (prazo em 2 dias)"
                    onClick={async () => { if (await criar("tarefas", tarefaDeCobranca(d, projetoId))) avisarCobranca(d, projetoId) }}><ListPlus className="size-4" /></Button>}
            </div>
          </li>
        )
      })}
    </ul>
  )
}
