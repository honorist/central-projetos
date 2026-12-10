// Painel de uma RC do SAP: valores, liberação (feita e pendente, com quem), há quantos
// dias está com o mesmo liberador (pelas coletas), pedido e as solicitações do Zeev dela.

import { useState } from "react"
import { Button } from "@/components/ui/button"
import { useCentral } from "@/store/useCentral"
import { useShallow } from "zustand/react/shallow"
import { useSerieSap } from "@/lib/useSerieSap"
import type { SapRc } from "@/lib/tipos"
import { rcsParadas } from "@/lib/sap-serie"
import { hojeISO, parDaRc } from "@/lib/vinculos"
import { data, formatPct, formatValor } from "@/lib/format"
import { compararRcPedido, valorMudou } from "@/lib/valorPedido"
import { projetoDoPep, rotaRc } from "@/lib/links"
import { LinkPedido, LinkZeev } from "./Links"
import { BotaoFixar, PainelLateral, SecaoPainel } from "./PainelLateral"
import { SituacaoPedido } from "./SituacaoPedido"
import { ValorUsd } from "./comum"

export function PainelRc({ rc, onFechar }: { rc: SapRc & { projeto?: string }; onFechar: () => void }) {
  const { snaps } = useCentral(useShallow(s => ({ snaps: s.snaps })))
  const { dados: serie, erro: erroSerie } = useSerieSap(snaps.sap?.coletadoEm ?? "")
  const itens = (snaps.sap?.rcs ?? []).filter(r => r.rc === rc.rc)
  const pedidos = (snaps.sap?.pedidos ?? []).filter(p => p.rcs?.includes(rc.rc) || itens.some(i => i.pedido === p.pedido))
  // valor do pedido x valor da RC (10/12/2026): o que vale depois que vira pedido é o do pedido
  const comparados = [...new Set(itens.filter(i => i.pedido && !i.eliminada).map(i => i.pedido as string))]
    .map(p => ({ pedido: p, c: compararRcPedido(itens.filter(i => i.pedido === p && !i.eliminada), snaps.sap?.statusPedidos?.[p]) }))
    .filter(x => x.c)
  const zeev = (snaps.zeev?.historico ?? snaps.zeev?.solicitacoes ?? []).filter(z => z.rc === rc.rc)
  const parada = rcsParadas(serie, hojeISO()).filter(p => p.rc === rc.rc)
  // linha do tempo da liberação: cada vez que mudou quem segura a RC
  const historico = serie.reduce<{ data: string; com: string }[]>((acc, d) => {
    const r = d.rcs.find(x => x.rc === rc.rc)
    const com = r ? (r.pedido ? `pedido ${r.pedido}` : r.aguardando || (r.pendentes?.length ? `pendente ${r.pendentes.join(", ")}` : "liberada")) : ""
    if (com && acc.at(-1)?.com !== com) acc.push({ data: d.data, com })
    return acc
  }, [])
  return (
    <PainelLateral onFechar={onFechar}
      titulo={<span className="font-mono">RC {rc.rc}</span>}
      subtitulo={<>{rc.descricao}{rc.projeto && ` · ${rc.projeto}`}{rc.pep && ` · PEP ${rc.pep}`}</>}
      acoes={<BotaoFixar item={{ tipo: "rc", chave: rc.rc, titulo: `RC ${rc.rc} ${rc.descricao ?? ""}`.trim(), rota: rotaRc(rc.rc) }} />}>
      <SecaoPainel titulo={`Itens (${itens.length || 1})`}>
        <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="text-left text-muted-foreground"><tr><th className="py-1">Item</th><th>Descrição</th><th className="text-right">Valor US$</th><th>Liberação</th><th>Pedido</th></tr></thead>
          <tbody>
            {(itens.length ? itens : [rc]).map(i => (
              <tr key={`${i.rc}-${i.item}`} className="border-t align-top">
                <td className="py-1 font-mono">{i.item ?? "-"}</td>
                <td>{i.descricao}</td>
                <td className="text-right tabular-nums whitespace-nowrap"><ValorUsd {...parDaRc(i, snaps.sap?.cambio?.usdBrl)} usdBrl={snaps.sap?.cambio?.usdBrl} /></td>
                <td>
                  {i.liberadas?.map(e => <span key={e} className="mr-1 rounded bg-[var(--green-100)] px-1 font-bold text-[var(--green-900)]">{e}</span>)}
                  {i.pendentes?.map(e => <span key={e} className="mr-1 rounded bg-[var(--selo-aviso-fundo)] px-1 font-bold text-[var(--selo-aviso-texto)]">{e}</span>)}
                  {i.aguardando && <span className="block text-muted-foreground">{i.aguardando}</span>}
                  {i.eliminada && <span className="font-bold text-destructive">eliminada</span>}
                </td>
                <td className="font-mono">{i.pedido ? <LinkPedido pedido={i.pedido} /> : "-"}</td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
        {comparados.map(({ pedido, c }) => (
          <p key={pedido} className={`mt-2 rounded-lg px-3 py-1.5 text-xs ${valorMudou(c) ? "bg-[var(--selo-aviso-fundo)] text-[var(--selo-aviso-texto)]" : "bg-muted"}`}>
            Pedido <b className="font-mono">{pedido}</b>: <b>{formatValor(c!.pedido.valor, c!.pedido.moeda)}</b>
            {valorMudou(c)
              ? <> (a RC era {formatValor(c!.rc.valor, c!.rc.moeda)}; {c!.diferenca! > 0 ? "+" : ""}{formatValor(c!.diferenca!, c!.pedido.moeda)}{c!.pct !== undefined ? ` · ${c!.pct > 0 ? "+" : ""}${formatPct(c!.pct, 1)}` : ""})</>
              : c!.diferenca !== undefined ? <> · igual à RC</> : <> · moeda diferente da RC ({formatValor(c!.rc.valor, c!.rc.moeda)})</>}
          </p>
        ))}
        {parada[0] && <p className="mt-2 rounded-lg bg-[var(--selo-aviso-fundo)] px-3 py-1.5 text-xs text-[var(--selo-aviso-texto)]">Com <b>{parada[0].com}</b> há <b>{parada[0].dias} dias</b> (desde {data(parada[0].desde)}, pelas coletas).</p>}
      </SecaoPainel>
      {erroSerie && <p className="rounded-lg bg-[var(--selo-perigo-fundo)] px-3 py-1.5 text-xs text-[var(--selo-perigo-texto)]">O histórico das coletas do SAP não carregou ({erroSerie}): não dá para dizer há quantos dias a RC está com o mesmo liberador.</p>}
      {historico.length > 1 && (
        <SecaoPainel titulo="Liberação ao longo das coletas">
          <ol className="space-y-1 border-l pl-4 text-xs">
            {historico.map(h => <li key={h.data}><span className="font-semibold tabular-nums">{data(h.data)}</span> · {h.com}</li>)}
          </ol>
        </SecaoPainel>
      )}
      {pedidos.length > 0 && (
        <SecaoPainel titulo="Pedidos">
          <ul className="space-y-1">
            {pedidos.map(p => (
              <li key={p.pedido}>
                <LinkPedido pedido={p.pedido} className="font-mono font-semibold" />{p.fornecedor && ` · ${p.fornecedor}`}{(p.compromissoUsd || p.realUsd) ? <> · <ValorUsd valor={(p.compromissoUsd ?? 0) + (p.realUsd ?? 0)} moeda="USD" usdBrl={snaps.sap?.cambio?.usdBrl} /></> : ""}
                <span className="ml-1"><SituacaoPedido pedido={p.pedido} status={snaps.sap?.statusPedidos?.[p.pedido]} /></span>
              </li>
            ))}
          </ul>
        </SecaoPainel>
      )}
      {zeev.length > 0 && (
        <SecaoPainel titulo="No Zeev">
          <ul className="space-y-1">
            {zeev.map(z => (
              <li key={z.id}><LinkZeev id={z.id}><b>#{z.id}</b> {z.processo} · {z.aberta !== false ? z.etapa : z.situacao}</LinkZeev></li>
            ))}
          </ul>
        </SecaoPainel>
      )}
    </PainelLateral>
  )
}

/**
 * A RC pelo endereço #/rc/<número>. RC dos PEPs dos projetos: o painel completo. RC que só aparece num
 * contrato (ME5A do fornecedor): o texto e os pedidos que a coleta guardou. Fora disso, avisa que não veio.
 */
export function PainelRcDaRota({ numero, onFechar }: { numero: string; onFechar: () => void }) {
  const sap = useCentral(s => s.snaps.sap)
  const projetos = useCentral(s => s.projetos)
  const rc = sap?.rcs.find(r => String(r.rc) === numero)
  if (rc) return <PainelRc rc={{ ...rc, projeto: projetoDoPep(projetos, rc.pep)?.nome }} onFechar={onFechar} />
  const doContrato = (sap?.contratos ?? []).flatMap(c => (c.rcs ?? []).filter(r => r.rc === numero).map(r => ({ c, r })))
  return (
    <PainelLateral onFechar={onFechar} titulo={<span className="font-mono">RC {numero}</span>}
      subtitulo={doContrato.length ? `RC de contrato · ${doContrato[0].c.fornecedor ?? `fornecedor ${doContrato[0].c.fornecedorCodigo}`}` : "Não está na última coleta do SAP"}>
      {!doContrato.length && <p className="text-sm text-muted-foreground">A última coleta do SAP não trouxe esta RC: ela não está nos PEPs dos projetos nem nos contratos acompanhados pela Central.</p>}
      {doContrato.map(({ c, r }) => (
        <SecaoPainel key={c.contrato} titulo={`Contrato ${c.contrato}`} acao={<a href="#/financeiro" className="text-xs text-primary hover:underline">ver em Financeiro</a>}>
          <p className="whitespace-pre-wrap text-sm">{r.texto || <span className="text-muted-foreground">Texto de cabeçalho não lido na ME53N.</span>}</p>
          {r.pedidos.length > 0 && (
            <p className="mt-2 text-xs">Pedidos: {r.pedidos.map((p, i) => <span key={p} className="font-mono font-semibold">{i > 0 && ", "}<LinkPedido pedido={p} /></span>)}</p>
          )}
          {!r.pedidos.length && <ReleituraDaRc rc={numero} />}
        </SecaoPainel>
      ))}
    </PainelLateral>
  )
}

/**
 * RC de contrato ainda sem pedido: a coleta do SAP abre a RC na ME53N toda vez para ver se o pedido saiu.
 * O botão para essa releitura (e volta a ligar); a coleta lê a escolha da coleção "descartes".
 */
function ReleituraDaRc({ rc }: { rc: string }) {
  const parada = useCentral(s => s.descartes.find(d => d.tipo === "rc-contrato" && d.chave === rc))
  const criar = useCentral(s => s.criar), remover = useCentral(s => s.remover)
  const [gravando, setGravando] = useState(false)
  const alternar = async () => {
    if (gravando) return
    setGravando(true)
    try { await (parada ? remover("descartes", parada.id) : criar("descartes", { tipo: "rc-contrato", chave: rc, titulo: `RC ${rc}` })) } finally { setGravando(false) }
  }
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg bg-muted/60 px-3 py-2 text-xs">
      <span className="min-w-56 flex-1 text-muted-foreground">
        {parada
          ? "A releitura desta RC está parada: a coleta do SAP não abre mais ela na ME53N e fica o que a Central já tem."
          : "Esta RC ainda não tem pedido: a coleta do SAP abre ela na ME53N toda vez para ver se o pedido saiu."}
      </span>
      <Button size="sm" variant={parada ? "default" : "outline"} disabled={gravando} onClick={alternar}>{parada ? "Voltar a ler no SAP" : "Parar a leitura no SAP"}</Button>
    </div>
  )
}
