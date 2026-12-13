// Tabela de RCs do SAP (na tabela padrão, com liberação, pedido e o botão de cobrar pelo WhatsApp).
// Usada no Financeiro do projeto e no Financeiro geral; fica fora da página do projeto para a tela
// que só precisa da tabela não carregar a página inteira.

import { useMemo, useState } from "react"
import { Copy, Mail, MessageCircle } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { type SapRc, type SnapshotSap } from "@/lib/tipos"
import { colunasExcelRc, hojeISO, parDaRc, rcAberta, valorUsdDaRc } from "@/lib/vinculos"
import type { ColunaTabela } from "@/lib/tabela"
import { LinkPedido, LinkProjetoDoPep, LinkRc } from "./Links"
import { mensagemWhatsRc, montarCobrancaRc, type Cobranca } from "@/lib/cobranca"
import { chaveRc } from "@/lib/cobrados"
import { useHistoricoCobranca } from "@/lib/useHistoricoCobranca"
import { useCentral } from "@/store/useCentral"
import { DialogEmail } from "./Cobranca"
import { HistoricoCobranca } from "./HistoricoCobranca"
import { data } from "@/lib/format"
import { cn } from "@/lib/utils"
import { ValorUsd } from "./comum"
import { Tabela } from "./tabela/Tabela"
import { BotaoAtualizar, EstadoExecucao } from "./Atualizar"

/** Status de processamento da RC na ME5A (coluna S). */
const STATUS_RC: Record<string, string> = {
  N: "N · não processada",
  A: "A · em cotação",
  B: "B · pedido criado",
}

/** Mensagem pronta para cobrar a liberação de uma RC pelo WhatsApp (só copia; nada é enviado). */
function BotaoWhatsRc({ rc, projeto }: { rc: SapRc; projeto?: string }) {
  const [aberto, setAberto] = useState(false)
  const [texto, setTexto] = useState("")
  function abrir() {
    setTexto(mensagemWhatsRc(rc, projeto).texto)
    setAberto(true)
  }
  async function copiar() {
    await navigator.clipboard.writeText(texto)
    toast.success("Mensagem copiada. Cole no WhatsApp.")
    setAberto(false)
  }
  const para = mensagemWhatsRc(rc, projeto).para
  return (
    <>
      <Button variant="ghost" size="sm" className="h-7 px-1.5" onClick={abrir} title="Mensagem de WhatsApp para cobrar a liberação">
        <MessageCircle className="size-4 text-[#1F8F4E]" />
      </Button>
      {aberto && (
        <Dialog open onOpenChange={a => !a && setAberto(false)}>
          <DialogContent className="sm:max-w-lg">
            <DialogHeader>
              <DialogTitle>Mensagem de WhatsApp</DialogTitle>
              <DialogDescription>RC {rc.rc}{para ? ` · para ${para}` : " · aprovador não identificado na coleta"}</DialogDescription>
            </DialogHeader>
            <textarea aria-label="Mensagem de cobrança" className="min-h-48 w-full rounded-md border bg-background p-3 text-sm leading-relaxed" value={texto} onChange={e => setTexto(e.target.value)} />
            <div className="flex items-center gap-2">
              <Button onClick={copiar}><Copy className="size-4" />Copiar mensagem</Button>
              <p className="ml-auto text-xs text-muted-foreground">Edite se quiser e cole no WhatsApp.</p>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </>
  )
}

/** E-mail de cobrança da RC (29/11/2026): a mesma janela de todas as cobranças (ver, copiar, rascunho; registra). */
function BotaoEmailRc({ rc, projeto }: { rc: SapRc; projeto?: string }) {
  const cadastro = useCentral(s => s.pessoas)
  const { anterior, historico } = useHistoricoCobranca()
  const [base, setBase] = useState<Cobranca | null>(null)
  const chave = chaveRc(rc)
  return (
    <>
      <Button variant="ghost" size="sm" className="h-7 px-1.5" onClick={() => setBase(montarCobrancaRc(rc, { projeto, cadastro, anterior: anterior([chave]) }))} title="E-mail de cobrança da liberação (ver, copiar ou criar o rascunho; não envia)">
        <Mail className="size-4" />
      </Button>
      <HistoricoCobranca h={historico(chave)} hoje={hojeISO()} />
      {base && <DialogEmail titulo="Email de cobrança da RC" descricao={`RC ${rc.rc}${projeto ? ` · ${projeto}` : ""}`} base={base} cobranca={{ itens: [chave], quem: base.para || "?" }} onFechar={() => setBase(null)} />}
    </>
  )
}

type RcLinha = SnapshotSap["rcs"][number] & { projeto?: string }

/** Texto da liberação para ordenar e filtrar: o que falta liberar ou "liberada" (mesma regra da ordem de antes). */
const liberacaoTxt = (r: RcLinha) => (r.pendentes?.length ? `falta ${r.pendentes.join(", ")}` : "liberada")
const statusTxt = (r: RcLinha) => (r.eliminada ? "eliminada" : (STATUS_RC[r.statusMe5a ?? ""] ?? r.statusMe5a ?? null))

/** Colunas das RCs; o projeto só aparece no Financeiro geral. Eliminadas ficam riscadas, como antes. */
function colunas(cambio: number | undefined, mostrarProjeto: boolean, projeto?: string): ColunaTabela<RcLinha>[] {
  return [
    {
      id: "rc", titulo: "RC", valor: r => (r.item ? `${r.rc}/${r.item}` : r.rc), classe: "font-mono text-xs font-semibold whitespace-nowrap",
      celula: r => (
        <span className={cn(r.eliminada && "line-through")}>
          <LinkRc rc={r.rc} />
          {r.item && <span className="font-normal text-muted-foreground">/{r.item}</span>}
        </span>
      ),
    },
    ...(mostrarProjeto ? [{
      id: "projeto", titulo: "Projeto", valor: (r: RcLinha) => r.projeto ?? null, filtro: true, agrupavel: true, classe: "max-w-44 truncate text-xs font-semibold",
      celula: (r: RcLinha) => <span title={r.projeto}><LinkProjetoDoPep pep={r.pep} sub="financeiro">{r.projeto}</LinkProjetoDoPep></span>,
    }] : []),
    {
      id: "descricao", titulo: "Descrição", valor: r => r.descricao, classe: "max-w-72 truncate",
      celula: r => <span className={cn(r.eliminada && "line-through")} title={r.descricao}>{r.descricao}</span>,
    },
    {
      id: "valorUsd", titulo: "Valor US$", valor: r => valorUsdDaRc(r, cambio) ?? null, direita: true, descPrimeiro: true, classe: "font-semibold",
      celula: r => (
        <>
          <ValorUsd {...parDaRc(r, cambio)} usdBrl={cambio} />
          {r.valorUsdObs && <span className="ml-0.5 text-[#B98900]" title={r.valorUsdObs}>*</span>}
        </>
      ),
      total: l => <ValorUsd usd={l.reduce((s, r) => s + (valorUsdDaRc(r, cambio) ?? 0), 0)} usdBrl={cambio} />,
    },
    {
      id: "status", titulo: "Status", valor: statusTxt, filtro: true, agrupavel: true, classe: "whitespace-nowrap text-xs",
      celula: r => r.eliminada
        ? <span className="rounded bg-[var(--selo-perigo-fundo)] px-1.5 py-0.5 font-bold text-[var(--selo-perigo-texto)]" title="Item marcado para eliminação na ME53N">eliminada</span>
        : (STATUS_RC[r.statusMe5a ?? ""] ?? r.statusMe5a ?? "-"),
    },
    {
      id: "liberacao", titulo: "Liberação", valor: liberacaoTxt, filtro: true, agrupavel: true, classe: "whitespace-nowrap",
      busca: r => [liberacaoTxt(r), ...(r.liberadas ?? []), r.aguardando].filter(Boolean).join(" "),
      celula: r => (
        <>
          {r.liberadas?.map(e => <span key={e} className="mr-1 rounded bg-[var(--green-100)] px-1 text-xs font-bold text-[var(--green-900)]">{e}</span>)}
          {r.pendentes?.map(e => <span key={e} className="mr-1 rounded bg-[var(--selo-aviso-fundo)] px-1 text-xs font-bold text-[var(--selo-aviso-texto)]" title="Falta liberar">{e}</span>)}
          {r.liberadaDesdeOntem && <span className="text-xs font-bold text-[var(--marca-verde-escuro)]">liberada hoje</span>}
          {r.aguardando && <span className="block text-xs text-muted-foreground">{r.aguardando}</span>}
        </>
      ),
    },
    {
      id: "criadaEm", titulo: "Criada", valor: r => r.criadaEm ?? null, descPrimeiro: true, classe: "whitespace-nowrap text-xs text-muted-foreground",
      celula: r => <span title={r.criadaEm ? `Criada em ${data(r.criadaEm)}` : "Data de criação não veio na coleta"}>{data(r.criadaEm) || "-"}</span>,
    },
    {
      id: "pedido", titulo: "Pedido", valor: r => r.pedido ?? null, classe: "font-mono text-xs",
      celula: r => (r.pedido ? <LinkPedido pedido={r.pedido} /> : "-"),
    },
    {
      id: "fornecedor", titulo: "Fornecedor", valor: r => r.fornecedor ?? null, filtro: true, agrupavel: true, classe: "max-w-48 truncate text-xs",
      celula: r => <span title={r.fornecedor}>{r.fornecedor ?? "-"}</span>,
    },
    {
      // só botões: sem dado para ordenar, buscar ou exportar
      id: "conferir", titulo: "Conferir", valor: () => null, semOrdem: true, semExcel: true, direita: true, classe: "w-28 align-middle",
      celula: r => !r.eliminada && (
        <span className="inline-flex items-center justify-end gap-1.5">
          {rcAberta(r) && <><BotaoWhatsRc rc={r} projeto={r.projeto ?? projeto} /><BotaoEmailRc rc={r} projeto={r.projeto ?? projeto} /></>}
          <EstadoExecucao tarefa={`rc:${r.rc}`} curto />
          <BotaoAtualizar tarefa={`rc:${r.rc}`} variante="ghost" compacto titulo={`Conferir a liberação da RC ${r.rc} no SAP (ME53N, via Claude)`} />
        </span>
      ),
    },
    // só no Excel, como a planilha de antes
    { id: "xPep", titulo: "PEP", valor: r => r.pep ?? null, soExcel: true },
    // valor na moeda do SAP e o detalhe da liberação, também só no Excel (a tela não muda)
    ...colunasExcelRc<RcLinha>(),
  ]
}

/**
 * RCs na tabela padrão (13/12/2026): busca, filtro, agrupar, Excel e lote vêm da Tabela. Eliminadas e liberadas
 * hoje ganham a cor da linha; id e nome mudam quando a mesma tabela aparece em outro lugar (RCs eliminadas).
 */
export function TabelaRcs({ rcs, mostrarProjeto, projeto, id, nome = "RCs" }: { rcs: RcLinha[]; mostrarProjeto?: boolean; projeto?: string; id?: string; nome?: string }) {
  // valor em US$ com o R$ da ME5A no mouse (30/11/2026); RC só em R$ converte pela PTAX do dia
  const cambio = useCentral(s => s.snaps.sap?.cambio?.usdBrl)
  const cols = useMemo(() => colunas(cambio, !!mostrarProjeto, projeto), [cambio, mostrarProjeto, projeto])
  return (
    <Tabela id={id ?? (mostrarProjeto ? "rcs-abertas" : "rcs-projeto")} nome={nome} linhas={rcs} colunas={cols}
      chave={r => `${r.rc}-${r.item ?? ""}`} ordemPadrao={{ col: "rc", desc: false }} vazio="Nenhuma RC neste PEP."
      classeLinha={r => cn(r.liberadaDesdeOntem && "bg-accent", r.eliminada && "text-muted-foreground")} />
  )
}
