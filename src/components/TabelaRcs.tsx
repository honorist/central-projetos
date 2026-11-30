// Tabela de RCs do SAP (ordenável, com liberação, pedido e o botão de cobrar pelo WhatsApp).
// Usada no Financeiro do projeto e no Financeiro geral; fica fora da página do projeto para a tela
// que só precisa da tabela não carregar a página inteira.

import { useMemo, useState } from "react"
import { Copy, Mail, MessageCircle } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { type SapRc, type SnapshotSap } from "@/lib/tipos"
import { hojeISO, parDaRc, rcAberta, valorUsdDaRc } from "@/lib/vinculos"
import { useLembrado } from "@/lib/lembrar"
import { alternar, ordenarPor, type Ordem } from "@/lib/ordenar"
import { LinkPedido, LinkProjetoDoPep, LinkRc } from "./Links"
import { mensagemWhatsRc, montarCobrancaRc, type Cobranca } from "@/lib/cobranca"
import { chaveRc } from "@/lib/cobrados"
import { useHistoricoCobranca } from "@/lib/useHistoricoCobranca"
import { useCentral } from "@/store/useCentral"
import { DialogEmail } from "./Cobranca"
import { HistoricoCobranca } from "./HistoricoCobranca"
import { data } from "@/lib/format"
import { cn } from "@/lib/utils"
import { ThOrdenavel, ValorUsd, Vazio } from "./comum"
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
type ColunaRc = "rc" | "projeto" | "descricao" | "valorUsd" | "valor" | "statusMe5a" | "liberacao" | "pedido" | "fornecedor" | "criadaEm"

/** RCs com ordenação por coluna (lembrada); as eliminadas ficam sempre no fim. */
export function TabelaRcs({ rcs, mostrarProjeto, projeto }: { rcs: RcLinha[]; mostrarProjeto?: boolean; projeto?: string }) {
  const [ordem, setOrdem] = useLembrado<Ordem<ColunaRc>>("rcs-ordem", { col: "rc", desc: false })
  // valor em US$ com o R$ da ME5A no mouse (30/11/2026); RC só em R$ converte pela PTAX do dia
  const cambio = useCentral(s => s.snaps.sap?.cambio?.usdBrl)
  const ordenadas = useMemo(() => {
    const chave = (r: RcLinha, col: ColunaRc) =>
      col === "liberacao" ? (r.pendentes?.length ? `1 ${r.pendentes.join(",")}` : "2 liberada") : col === "valorUsd" ? valorUsdDaRc(r, cambio) ?? null : r[col] ?? null
    const vivas = ordenarPor(rcs.filter(r => !r.eliminada), ordem, chave)
    return [...vivas, ...ordenarPor(rcs.filter(r => r.eliminada), ordem, chave)]
  }, [rcs, ordem, cambio])
  if (!rcs.length) return <Vazio>Nenhuma RC neste PEP.</Vazio>
  const th = (col: ColunaRc, rotulo: string, classe = "", desc = false) => <ThOrdenavel className={classe} ativo={ordem.col === col} desc={ordem.desc} onClick={() => setOrdem(alternar(ordem, col, desc))}>{rotulo}</ThOrdenavel>
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="text-left text-xs uppercase text-muted-foreground">
          <tr>{th("rc", "RC", "py-1")}{mostrarProjeto && th("projeto", "Projeto")}{th("descricao", "Descrição")}{th("valorUsd", "Valor US$", "text-right", true)}{th("statusMe5a", "Status")}{th("liberacao", "Liberação")}{th("criadaEm", "Criada", "", true)}{th("pedido", "Pedido")}{th("fornecedor", "Fornecedor")}<th className="w-28 text-right">Conferir</th></tr>
        </thead>
        <tbody className="cp-cascata">
          {ordenadas.map(rc => (
            <tr key={`${rc.rc}-${rc.item ?? ""}`} className={cn("border-t", rc.liberadaDesdeOntem && "bg-accent", rc.eliminada && "text-muted-foreground")}>
              <td className={cn("py-1 font-mono text-xs font-semibold whitespace-nowrap", rc.eliminada && "line-through")}>
                <LinkRc rc={rc.rc} />
                {rc.item && <span className="font-normal text-muted-foreground">/{rc.item}</span>}
              </td>
              {mostrarProjeto && <td className="max-w-44 truncate text-xs font-semibold" title={rc.projeto}><LinkProjetoDoPep pep={rc.pep} sub="financeiro">{rc.projeto}</LinkProjetoDoPep></td>}
              <td className={cn("max-w-72 truncate", rc.eliminada && "line-through")} title={rc.descricao}>{rc.descricao}</td>
              <td className="text-right tabular-nums font-semibold whitespace-nowrap">
                <ValorUsd {...parDaRc(rc, cambio)} usdBrl={cambio} />
                {rc.valorUsdObs && <span className="ml-0.5 text-[#B98900]" title={rc.valorUsdObs}>*</span>}
              </td>
              <td className="whitespace-nowrap text-xs">
                {rc.eliminada
                  ? <span className="rounded bg-[var(--selo-perigo-fundo)] px-1.5 py-0.5 font-bold text-[var(--selo-perigo-texto)]" title="Item marcado para eliminação na ME53N">eliminada</span>
                  : (STATUS_RC[rc.statusMe5a ?? ""] ?? rc.statusMe5a ?? "-")}
              </td>
              <td className="whitespace-nowrap">
                {rc.liberadas?.map(e => <span key={e} className="mr-1 rounded bg-[var(--green-100)] px-1 text-xs font-bold text-[var(--green-900)]">{e}</span>)}
                {rc.pendentes?.map(e => <span key={e} className="mr-1 rounded bg-[var(--selo-aviso-fundo)] px-1 text-xs font-bold text-[var(--selo-aviso-texto)]" title="Falta liberar">{e}</span>)}
                {rc.liberadaDesdeOntem && <span className="text-xs font-bold text-[var(--marca-verde-escuro)]">liberada hoje</span>}
                {rc.aguardando && <span className="block text-xs text-muted-foreground">{rc.aguardando}</span>}
              </td>
              <td className="whitespace-nowrap text-xs text-muted-foreground" title={rc.criadaEm ? `Criada em ${data(rc.criadaEm)}` : "Data de criação não veio na coleta"}>{data(rc.criadaEm) || "-"}</td>
              <td className="font-mono text-xs">{rc.pedido ? <LinkPedido pedido={rc.pedido} /> : "-"}</td>
              <td className="max-w-48 truncate text-xs" title={rc.fornecedor}>{rc.fornecedor ?? "-"}</td>
              <td className="py-1 text-right align-middle">
                {!rc.eliminada && (
                  <span className="inline-flex items-center justify-end gap-1.5">
                    {rcAberta(rc) && <><BotaoWhatsRc rc={rc} projeto={rc.projeto ?? projeto} /><BotaoEmailRc rc={rc} projeto={rc.projeto ?? projeto} /></>}
                    <EstadoExecucao tarefa={`rc:${rc.rc}`} curto />
                    <BotaoAtualizar tarefa={`rc:${rc.rc}`} variante="ghost" compacto titulo={`Conferir a liberação da RC ${rc.rc} no SAP (ME53N, via Claude)`} />
                  </span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
