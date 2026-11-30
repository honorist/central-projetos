// Situação do pedido na ME23N (aberto, concluído, encerrado com saldo) e o botão de conferir só ele.
// Usado no contrato (Financeiro), nas compras do projeto e onde mais o pedido aparece.

import type { LiberacaoPedido, SituacaoPedido as Situacao, StatusPedido } from "@/lib/tipos"
import { data, dinheiroNaMoeda, textoUsd } from "@/lib/format"
import { useCentral } from "@/store/useCentral"
import { ValorUsd } from "./comum"
import { cn } from "@/lib/utils"
import { BotaoAtualizar, EstadoExecucao } from "./Atualizar"

const ESTILO: Record<Situacao, { rotulo: string; classe: string; dica: string }> = {
  aberto: { rotulo: "aberto", classe: "bg-[#E3F1E7] text-[var(--marca-verde-escuro)]", dica: "Ainda há o que entregar e o pedido não tem remessa final nem fatura final" },
  concluido: { rotulo: "concluído", classe: "bg-secondary text-muted-foreground", dica: "Entregue por inteiro" },
  encerrado: { rotulo: "encerrado com saldo", classe: "bg-[var(--selo-aviso-fundo)] text-[var(--selo-aviso-texto-forte)]", dica: "Marcado com remessa final ou fatura final antes de entregar tudo: o não entregue deixou de ser compromisso" },
  eliminado: { rotulo: "eliminado", classe: "bg-secondary text-muted-foreground line-through", dica: "Todos os itens eliminados no SAP" },
}

const dataBR = (iso: string) => iso.split("-").reverse().join("/")

/** Selo da situação; sem situação conhecida, "não conferido". */
export function SeloSituacao({ situacao, sobra, moeda, conferidoEm, fonte }: { situacao?: Situacao; sobra?: number; moeda?: string; conferidoEm?: string; fonte?: "ME2N" | "ME2N-ALLES" }) {
  // o devolvido em US$ com o R$ no mouse (30/11/2026); pedido sem moeda é R$ (como na ME2N)
  const usdBrl = useCentral(s => s.snaps.sap?.cambio?.usdBrl)
  if (!situacao) return <span className="whitespace-nowrap rounded-full border border-dashed px-2 py-0.5 text-2xs text-muted-foreground" title="Ainda não conferido no SAP">não conferido</span>
  const e = ESTILO[situacao]
  const din = sobra && sobra > 0 ? dinheiroNaMoeda(sobra, moeda ?? "BRL", usdBrl) : undefined
  const devolveu = din ? `devolveu ${textoUsd(din)}${din.titulo ? ` (${din.titulo})` : ""}` : ""
  return (
    <span className={cn("inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-2xs font-semibold", e.classe)}
      title={`${e.dica}${devolveu ? `; ${devolveu} ao saldo` : ""}${conferidoEm ? ` (${fonte === "ME2N" ? "pela ME2N do contrato" : fonte === "ME2N-ALLES" ? "SAP, ME2N completa" : "ME23N"} em ${dataBR(conferidoEm)})` : ""}${fonte === "ME2N" ? ". Pedido de contrato: a ME2N não mostra remessa final; o botão ao lado confere a remessa final no SAP" : ""}`}>
      {e.rotulo}{devolveu && situacao !== "encerrado" ? " · parte encerrada" : ""}
      {din && <span className="block font-normal">devolveu <ValorUsd valor={sobra ?? 0} moeda={moeda ?? "BRL"} usdBrl={usdBrl} /></span>}
    </span>
  )
}

/** Selo a partir do statusPedidos do snapshot, com o botão de conferir o pedido na ME23N. */
export function SituacaoPedido({ pedido, status, comBotao = true }: { pedido: string; status?: StatusPedido; comBotao?: boolean }) {
  return (
    <span className="inline-flex items-center gap-1">
      <SeloSituacao situacao={status?.situacao} sobra={status?.sobra} moeda={status?.moeda} conferidoEm={status?.conferidoEm} fonte={status?.fonte} />
      {comBotao && /^\d{10}$/.test(pedido) && (
        <>
          <EstadoExecucao tarefa={`pedido:${pedido}`} curto />
          <BotaoAtualizar tarefa={`pedido:${pedido}`} variante="ghost" compacto titulo={`Conferir no SAP se o pedido ${pedido} está aberto ou encerrado`} />
        </>
      )}
    </span>
  )
}

/** "Verificar todos" do cabeçalho da coluna Situação (compras do projeto): a ME23N de todos os pedidos dos projetos em aberto ou não conferidos, sem o prazo da coleta. */
export function VerificarTodosPedidos() {
  return (
    <BotaoAtualizar tarefa="sap-pedidos" rotulo="Verificar todos" variante="ghost" compacto
      titulo="Conferir no SAP todos os pedidos dos projetos em aberto ou ainda não conferidos (concluídos e cancelados não; os de contrato vêm da ME2N). O SAP abre na tela e fecha sozinho no fim" />
  )
}

/** Liberação do pedido (ME23N): memorizado ou o que falta liberar; liberado por inteiro não mostra nada. */
export function LiberacaoDoPedido({ lib }: { lib?: LiberacaoPedido }) {
  if (!lib) return null
  const quando = `conferido no SAP em ${data(lib.conferidaEm)}`
  if (lib.memorizado) return (
    <span className="mt-0.5 block w-fit rounded bg-[var(--selo-aviso-fundo)] px-1.5 py-0.5 text-2xs text-[var(--selo-aviso-texto-forte)]"
      title={`Pedido memorizado: o comprador salvou sem concluir. O SAP só lança o compromisso no PEP quando o pedido for gravado de vez; até lá a Central soma o valor da RC no compromisso do projeto (${quando}).`}>
      memorizado · falta o comprador concluir
    </span>
  )
  if (lib.pendentes.length) return (
    <span className="mt-0.5 block w-fit rounded bg-[var(--selo-aviso-fundo)] px-1.5 py-0.5 text-2xs text-[var(--selo-aviso-texto-forte)]"
      title={`Etapas de liberação do pedido: feitas ${lib.liberadas.join(", ") || "nenhuma"}; pendentes ${lib.pendentes.join(", ")} (${quando})`}>
      falta liberar {lib.aguardando ?? lib.pendentes.join(", ")}
    </span>
  )
  return null
}
