// Painel de um pedido do SAP, aberto pelo endereço #/pedido/<número>: situação e liberação (ME23N),
// o valor em cada elemento PEP (partidas da S_ALR), as RCs que o geraram, o contrato e as
// solicitações do Zeev dessas RCs. Só mostra o que a coleta já tem; nada é calculado aqui.

import { useCentral } from "@/store/useCentral"
import { dadosDoPedido } from "@/lib/links"
import { data } from "@/lib/format"
import { ValorUsd } from "./comum"
import { PainelLateral, SecaoPainel } from "./PainelLateral"
import { LiberacaoDoPedido, SituacaoPedido } from "./SituacaoPedido"
import { LinkProjetoDoPep, LinkRc, LinkZeev } from "./Links"

export function PainelPedido({ pedido, onFechar }: { pedido: string; onFechar: () => void }) {
  const sap = useCentral(s => s.snaps.sap)
  const zeevSnap = useCentral(s => s.snaps.zeev)
  const d = dadosDoPedido(sap, pedido)
  const zeev = (zeevSnap?.historico ?? zeevSnap?.solicitacoes ?? []).filter(z => z.rc && d.rcs.includes(z.rc))
  // tudo em US$ com o R$ no mouse (30/11/2026); valor só em R$ converte pela PTAX do dia
  const usdBrl = sap?.cambio?.usdBrl
  const lib = d.liberacao
  return (
    <PainelLateral onFechar={onFechar}
      titulo={<span className="font-mono">Pedido {pedido}</span>}
      subtitulo={d.conhecido ? <>{d.fornecedor ?? "fornecedor não informado na coleta"}{d.contrato && ` · contrato ${d.contrato.contrato}`}</> : "Não está na última coleta do SAP"}>
      {!d.conhecido && <p className="text-sm text-muted-foreground">A última coleta do SAP não trouxe nada deste pedido: ele não está nos PEPs dos projetos nem nos contratos acompanhados pela Central.</p>}
      {d.conhecido && (
        <SecaoPainel titulo="Situação e liberação">
          <SituacaoPedido pedido={pedido} status={d.status} />
          <LiberacaoDoPedido lib={lib} />
          {lib && !lib.memorizado && !lib.pendentes.length && (
            <p className="mt-1 text-xs text-muted-foreground">
              {lib.semEstrategia ? "Pedido sem estratégia de liberação" : `Liberado${lib.liberadas.length ? ` (${lib.liberadas.join(", ")})` : ""}`} · conferido no SAP em {data(lib.conferidaEm)}
            </p>
          )}
          {!lib && <p className="mt-1 text-xs text-muted-foreground">Liberação não conferida na ME23N.</p>}
        </SecaoPainel>
      )}
      {d.partidas.length > 0 && (
        <SecaoPainel titulo="No PEP">
          <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="text-left text-muted-foreground"><tr><th className="py-1">Elemento PEP</th><th>Projeto</th><th>Descrição</th><th className="text-right">Realizado</th><th className="text-right">Compromissado</th></tr></thead>
            <tbody>
              {d.partidas.map(p => (
                <tr key={p.pep ?? "-"} className="border-t align-top">
                  <td className="py-1 font-mono">{p.pep ?? "-"}</td>
                  <td className="font-semibold"><LinkProjetoDoPep pep={p.pep} sub="financeiro">{undefined}</LinkProjetoDoPep></td>
                  <td>{p.descricao ?? "-"}</td>
                  <td className="text-right tabular-nums whitespace-nowrap"><ValorUsd usd={p.realUsd} brl={p.realBrl} usdBrl={usdBrl} /></td>
                  <td className="text-right tabular-nums whitespace-nowrap"><ValorUsd usd={p.compromissoUsd} brl={p.compromissoBrl} usdBrl={usdBrl} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </SecaoPainel>
      )}
      {d.rcs.length > 0 && (
        <SecaoPainel titulo={`RCs (${d.rcs.length})`}>
          <ul className="flex flex-wrap gap-x-3 gap-y-1 font-mono text-xs font-semibold">
            {d.rcs.map(rc => <li key={rc}><LinkRc rc={rc}>RC {rc}</LinkRc></li>)}
          </ul>
        </SecaoPainel>
      )}
      {d.status && d.status.itens.length > 0 && (
        <SecaoPainel titulo={`Itens (${d.status.itens.length}) · ${d.status.fonte ? "pela ME2N" : "pela ME23N"}`}>
          <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="text-left text-muted-foreground"><tr><th className="py-1">Item</th><th className="text-right">Valor</th><th className="text-right">Entregue</th><th>Marcas</th></tr></thead>
            <tbody>
              {d.status.itens.map(i => (
                <tr key={i.item} className="border-t">
                  <td className="py-1 font-mono">{i.item}</td>
                  <td className="text-right tabular-nums whitespace-nowrap"><ValorUsd valor={i.valor} moeda={d.status?.moeda ?? "BRL"} usdBrl={usdBrl} /></td>
                  <td className="text-right tabular-nums whitespace-nowrap"><ValorUsd valor={i.entregue} moeda={d.status?.moeda ?? "BRL"} usdBrl={usdBrl} /></td>
                  <td>{[i.eliminado && "eliminado", i.remessaFinal && "remessa final", i.faturaFinal && "fatura final"].filter(Boolean).join(" · ") || "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </SecaoPainel>
      )}
      {d.contrato && (
        <SecaoPainel titulo={`Contrato ${d.contrato.contrato}`} acao={<a href="#/financeiro" className="text-xs text-primary hover:underline">ver em Financeiro</a>}>
          <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="text-left text-muted-foreground"><tr><th className="py-1">Item</th><th>Data</th><th>Texto</th><th className="text-right">Valor</th><th className="text-right">A fornecer</th></tr></thead>
            <tbody>
              {d.itensContrato.map(i => (
                <tr key={i.item} className={i.eliminado ? "border-t align-top text-muted-foreground line-through" : "border-t align-top"}>
                  <td className="py-1 font-mono">{i.item}</td>
                  <td className="whitespace-nowrap">{i.data}</td>
                  <td>{i.texto}</td>
                  <td className="text-right tabular-nums whitespace-nowrap"><ValorUsd valor={i.valor} moeda={i.moeda ?? d.contrato?.moeda ?? "BRL"} usdBrl={usdBrl} /></td>
                  <td className="text-right tabular-nums whitespace-nowrap"><ValorUsd valor={i.aFornecer} moeda={i.moeda ?? d.contrato?.moeda ?? "BRL"} usdBrl={usdBrl} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </SecaoPainel>
      )}
      {zeev.length > 0 && (
        <SecaoPainel titulo="No Zeev">
          <ul className="space-y-1">
            {zeev.map(z => <li key={z.id}><LinkZeev id={z.id}><b>#{z.id}</b> {z.processo} · {z.aberta !== false ? z.etapa : z.situacao}</LinkZeev></li>)}
          </ul>
        </SecaoPainel>
      )}
    </PainelLateral>
  )
}
