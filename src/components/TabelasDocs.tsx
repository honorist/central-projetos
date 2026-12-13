// Documentos do GreenDocs em tabela (TabelaDocs) e em lista para colunas estreitas (ListaDocs), com a
// cobrança que vira tarefa. Usadas no projeto, em Documentos e na Hoje; ficam fora da página do projeto
// para essas telas não carregarem a página inteira.

import { useMemo, useState } from "react"
import { ListPlus } from "lucide-react"
import { toast } from "sonner"
import { useShallow } from "zustand/react/shallow"
import { Button } from "@/components/ui/button"
import { useCentral } from "@/store/useCentral"
import { type GdItem } from "@/lib/tipos"
import { hojeISO } from "@/lib/vinculos"
import { data } from "@/lib/format"
import { cn } from "@/lib/utils"
import type { ColunaTabela } from "@/lib/tabela"
import { Dias } from "./comum"
import { Tabela } from "./tabela/Tabela"
import { ir } from "@/lib/rota"
import { BotaoCobrarDoc } from "./BotaoCobrarDoc"
import { config, daEmpresa } from "@/lib/configPublica"
import { DialogCobranca, DialogCobrancaProjeto } from "./Cobranca"
import { pessoasDe } from "@/lib/cobranca"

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

/** Colunas da tabela de documentos; disciplina, fornecedor e projeto só entram quando fazem sentido na lista. */
function colunasDocs(o: { agrupamento: boolean; disciplina: boolean; fornecedor: boolean; chaves: ReadonlySet<string | undefined>; cobrar: (d: GdItem) => void }): ColunaTabela<GdItem>[] {
  return [
    ...(o.agrupamento ? [{
      id: "agrupamento", titulo: "Projeto (GreenDocs)", valor: (d: GdItem) => d.agrupamento ?? null, filtro: true, agrupavel: true, classe: "max-w-48 truncate text-xs font-semibold",
      celula: (d: GdItem) => <span title={d.agrupamento}>{d.agrupamento || "-"}</span>,
    }] : []),
    {
      id: "item", titulo: "Item", valor: d => d.item, classe: "font-mono text-xs font-semibold",
      celula: d => d.docId
        ? <button type="button" data-linha className="hover:text-primary hover:underline" title="Abrir o documento (PDF) aqui" onClick={() => ir(`/documentos/${d.docId}`)}>{d.item}</button>
        : d.item,
    },
    { id: "rev", titulo: "Rev", valor: d => d.rev ?? null, classe: "text-xs" },
    {
      id: "titulo", titulo: "Título", valor: d => d.titulo ?? null, busca: d => [d.titulo, d.tipo].filter(Boolean).join(" "), classe: "max-w-80 truncate",
      celula: d => <span title={d.titulo}>{d.titulo}{d.tipo && <span className="ml-1 text-xs text-muted-foreground">({d.tipo})</span>}</span>,
    },
    ...(o.disciplina ? [{ id: "disciplina", titulo: "Disciplina", valor: (d: GdItem) => d.disciplina ?? null, filtro: true, agrupavel: true, classe: "text-xs" }] : []),
    ...(o.fornecedor ? [{
      id: "fornecedor", titulo: "Fornecedor", valor: (d: GdItem) => d.fornecedor ?? null, filtro: true, agrupavel: true, classe: "max-w-40 truncate text-xs",
      celula: (d: GdItem) => <span title={d.fornecedor}>{d.fornecedor ?? "-"}</span>,
    }] : []),
    { id: "etapa", titulo: "Etapa", valor: d => d.etapa ?? null, filtro: true, agrupavel: true, classe: "text-xs" },
    {
      id: "comQuem", titulo: "Com quem", valor: d => d.comQuem ?? null, busca: d => [d.comQuem, d.empresa].filter(Boolean).join(" "), filtro: true, agrupavel: true, classe: "text-xs font-semibold",
      celula: d => <>{d.comQuem ?? "-"}{d.empresa && !daEmpresa(d.empresa) && <span className="ml-1 rounded bg-[var(--selo-info-fundo)] px-1 text-xs font-bold text-[var(--selo-info-texto)]">{d.empresa}</span>}</>,
    },
    { id: "desde", titulo: "Desde", valor: d => d.desde?.slice(0, 10) ?? null, descPrimeiro: true, classe: "text-xs", celula: d => data(d.desde) },
    { id: "dias", titulo: "Dias", valor: d => d.diasParado ?? null, descPrimeiro: true, classe: "text-center", celula: d => <Dias dias={d.diasParado} /> },
    {
      id: "prazo", titulo: "Prazo", valor: d => d.prazo?.slice(0, 10) ?? null, descPrimeiro: true, classe: "text-xs",
      celula: d => <span className={cn((d.atrasoDias ?? 0) > 0 && "font-bold text-destructive")}>{data(d.prazo)}</span>,
    },
    {
      // o botão de cobrar por e-mail e o de criar a tarefa; o valor ("tarefa criada") deixa buscar e filtrar quem já tem
      id: "cobranca", titulo: "Cobrança", valor: d => (o.chaves.has(chaveTarefaDoc(d)) ? "tarefa criada" : ""), direita: true, filtro: true,
      celula: d => (
        <>
          <BotaoCobrarDoc d={d} />
          {o.chaves.has(chaveTarefaDoc(d))
            ? <span className="text-xs text-muted-foreground">tarefa criada</span>
            : <Button variant="ghost" size="sm" className="h-7" onClick={() => o.cobrar(d)} title="Criar tarefa de cobrança"><ListPlus className="size-4" /></Button>}
        </>
      ),
    },
    // só no Excel, como a planilha de antes
    { id: "xTipo", titulo: "Tipo", valor: d => d.tipo ?? null, soExcel: true },
    { id: "xEmpresa", titulo: "Empresa", valor: d => d.empresa ?? null, soExcel: true },
    { id: "xCriador", titulo: "Criador", valor: d => d.criador ?? null, soExcel: true },
  ]
}

/**
 * Tabela de documentos na tabela padrão (13/12/2026): busca, filtro e agrupar por coluna, Excel e marcar para
 * cobrar vários num e-mail só. `chaveOrdem` é o id da tabela (as preferências ficam por tela). Disciplina e
 * fornecedor só aparecem quando algum documento tem.
 */
export function TabelaDocs({ docs, projetoId, mostrarAgrupamento, chaveOrdem = "docs-ordem", agruparPadrao }: { docs: GdItem[]; projetoId?: string; mostrarAgrupamento?: boolean; chaveOrdem?: string; agruparPadrao?: string }) {
  const { criar, tarefas } = useCentral(useShallow(s => ({ criar: s.criar, tarefas: s.tarefas })))
  const chaves = useMemo(() => new Set(tarefas.map(t => t.chaveOrigem)), [tarefas])
  // os marcados que vão no e-mail de cobrança (a tabela guarda a marcação; aqui só quem abriu o diálogo)
  const [cobrandoJuntos, setCobrandoJuntos] = useState<GdItem[] | null>(null)
  const temDisciplina = docs.some(d => d.disciplina)
  const temFornecedor = docs.some(d => d.fornecedor)
  const colunas = useMemo(() => colunasDocs({
    agrupamento: !!mostrarAgrupamento, disciplina: temDisciplina, fornecedor: temFornecedor, chaves,
    cobrar: async d => { if (await criar("tarefas", tarefaDeCobranca(d, projetoId))) avisarCobranca(d, projetoId) },
  }), [mostrarAgrupamento, temDisciplina, temFornecedor, chaves, criar, projetoId])
  const empresaDe = (d: GdItem) => d.empresa ?? config().empresa.sigla
  return (
    <>
      <Tabela id={chaveOrdem} nome="Documentos" linhas={docs} colunas={colunas} chave={chaveTarefaDoc} ordemPadrao={{ col: "dias", desc: true }} agruparPadrao={agruparPadrao}
        vazio="Nenhum documento."
        acoes={[{ rotulo: "Cobrar por e-mail", executar: setCobrandoJuntos }]} />
      {cobrandoJuntos && cobrandoJuntos.length > 0 && (() => {
        const escolhidos = cobrandoJuntos
        const projeto = [...new Set(escolhidos.map(d => d.agrupamento ?? d.projeto).filter(Boolean))].join(", ")
        const fechar = () => setCobrandoJuntos(null)
        const empresas = new Set(escolhidos.map(empresaDe))
        // uma empresa só: o mesmo e-mail do botão da linha, com todos os documentos; mais de uma: um e-mail para todos os responsáveis
        if (empresas.size === 1) {
          const empresa = [...empresas][0]
          const pessoas = daEmpresa(empresa) ? [...new Set(escolhidos.flatMap(d => pessoasDe(d.comQuem)))] : []
          return <DialogCobranca projeto={projeto} empresa={empresa} pessoas={pessoas} docs={escolhidos} onFechar={fechar} />
        }
        return <DialogCobrancaProjeto projeto={projeto} docs={escolhidos} comEmpresa={d => daEmpresa(empresaDe(d))} onFechar={fechar} />
      })()}
    </>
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
