// Curva de medição do contrato: medido e falta medir (pedidos) a cada coleta do SAP contra o valor do
// contrato, e quando o saldo acaba no ritmo dos pedidos dos últimos 60 dias (previsaoEstouro).

import { Area, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"
import { curvaEmUsd, previsaoEstouro, type PontoCurva } from "@/lib/sap-serie"
import { data, formatBRL, formatUSD } from "@/lib/format"
import { cn } from "@/lib/utils"
import { ValorUsd } from "../comum"

/** Em US$ com o R$ no mouse (30/11/2026): cada coleta pela PTAX dela; sem câmbio, a curva fica em R$ com o aviso. */
export function CurvaContrato({ curva, moeda = "BRL", usdBrl }: { curva: PontoCurva[]; moeda?: string; usdBrl?: number }) {
  if (curva.length < 2) return <p className="text-xs text-muted-foreground">A curva aparece a partir da segunda coleta do SAP com este contrato.</p>
  const prev = previsaoEstouro(curva)
  const temValor = curva.some(c => c.budget > 0)
  const grafico = curvaEmUsd(curva, moeda, usdBrl)
  const rotulo = (v: number, taxa?: number) => (!grafico.emUsd ? `${formatBRL(v)} (sem câmbio)` : taxa ? `${formatUSD(v)} (${formatBRL(v * taxa)})` : formatUSD(v))
  return (
    <div className="space-y-2">
      {prev && temValor && (
        <p className={cn("rounded-lg px-3 py-2 text-xs", prev.jaEstourou ? "bg-[var(--selo-perigo-fundo)] text-[var(--selo-perigo-texto)]" : prev.data ? "bg-[var(--selo-aviso-fundo)] text-[var(--selo-aviso-texto-forte)]" : "bg-muted text-muted-foreground")}>
          {prev.jaEstourou ? <b>Os pedidos já passaram do valor do contrato.</b>
            : prev.data ? <>No ritmo dos pedidos dos últimos 60 dias (<ValorUsd valor={prev.porDia * 30} moeda={moeda} usdBrl={usdBrl} /> por mês), <b>o saldo acaba por volta de {data(prev.data)}</b>{prev.emDias !== undefined && ` (em ${prev.emDias} dias)`}.</>
              : <>Sem pedido novo nos últimos 60 dias: sem previsão de o saldo acabar.</>}
        </p>
      )}
      <div className="h-52">
        <ResponsiveContainer>
          <ComposedChart data={grafico.pontos} margin={{ left: 10, right: 10 }}>
            <CartesianGrid stroke="var(--neutral-200)" vertical={false} />
            <XAxis dataKey="data" tickFormatter={d => data(d).slice(0, 5)} stroke="var(--neutral-500)" fontSize={11} />
            <YAxis tickFormatter={v => `${grafico.emUsd ? "US$" : "R$"} ${(v / 1000).toLocaleString("pt-BR")} mil`} stroke="var(--neutral-500)" fontSize={11} width={84} />
            <Tooltip formatter={(v, _n, item) => rotulo(Number(v), (item.payload as { cambio?: number } | undefined)?.cambio ?? usdBrl)} labelFormatter={d => data(String(d))} />
            <Area type="monotone" dataKey="real" name="Medido" stackId="1" stroke="var(--chart-3)" fill="var(--chart-3)" fillOpacity={0.5} />
            <Area type="monotone" dataKey="compromisso" name="Falta medir" stackId="1" stroke="var(--chart-2)" fill="var(--chart-2)" fillOpacity={0.5} />
            {temValor && <Line type="stepAfter" dataKey="budget" name="Valor do contrato" stroke="var(--selo-perigo-texto)" strokeDasharray="6 4" dot={false} />}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <p className="text-2xs text-muted-foreground">{curva.length} coletas do SAP{grafico.emUsd ? " · em US$ pela PTAX de cada coleta" : " · em R$: sem câmbio do dia"} · verde escuro = medido, verde claro = falta medir, tracejado = valor do contrato</p>
    </div>
  )
}
