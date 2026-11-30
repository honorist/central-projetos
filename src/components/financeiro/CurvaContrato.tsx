// Curva de medição do contrato: medido e falta medir (pedidos) a cada coleta do SAP contra o valor do
// contrato, e quando o saldo acaba no ritmo dos pedidos dos últimos 60 dias (previsaoEstouro).

import { Area, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"
import { previsaoEstouro, type PontoCurva } from "@/lib/sap-serie"
import { data, formatValor } from "@/lib/format"
import { cn } from "@/lib/utils"

export function CurvaContrato({ curva, moeda = "BRL" }: { curva: PontoCurva[]; moeda?: string }) {
  if (curva.length < 2) return <p className="text-xs text-muted-foreground">A curva aparece a partir da segunda coleta do SAP com este contrato.</p>
  const prev = previsaoEstouro(curva)
  const temValor = curva.some(c => c.budget > 0)
  return (
    <div className="space-y-2">
      {prev && temValor && (
        <p className={cn("rounded-lg px-3 py-2 text-xs", prev.jaEstourou ? "bg-[var(--selo-perigo-fundo)] text-[var(--selo-perigo-texto)]" : prev.data ? "bg-[var(--selo-aviso-fundo)] text-[var(--selo-aviso-texto-forte)]" : "bg-muted text-muted-foreground")}>
          {prev.jaEstourou ? <b>Os pedidos já passaram do valor do contrato.</b>
            : prev.data ? <>No ritmo dos pedidos dos últimos 60 dias ({formatValor(prev.porDia * 30, moeda)} por mês), <b>o saldo acaba por volta de {data(prev.data)}</b>{prev.emDias !== undefined && ` (em ${prev.emDias} dias)`}.</>
              : <>Sem pedido novo nos últimos 60 dias: sem previsão de o saldo acabar.</>}
        </p>
      )}
      <div className="h-52">
        <ResponsiveContainer>
          <ComposedChart data={curva} margin={{ left: 10, right: 10 }}>
            <CartesianGrid stroke="var(--neutral-200)" vertical={false} />
            <XAxis dataKey="data" tickFormatter={d => data(d).slice(0, 5)} stroke="var(--neutral-500)" fontSize={11} />
            <YAxis tickFormatter={v => `${(v / 1000).toLocaleString("pt-BR")} mil`} stroke="var(--neutral-500)" fontSize={11} width={70} />
            <Tooltip formatter={v => formatValor(Number(v), moeda)} labelFormatter={d => data(String(d))} />
            <Area type="monotone" dataKey="real" name="Medido" stackId="1" stroke="var(--chart-3)" fill="var(--chart-3)" fillOpacity={0.5} />
            <Area type="monotone" dataKey="compromisso" name="Falta medir" stackId="1" stroke="var(--chart-2)" fill="var(--chart-2)" fillOpacity={0.5} />
            {temValor && <Line type="stepAfter" dataKey="budget" name="Valor do contrato" stroke="var(--selo-perigo-texto)" strokeDasharray="6 4" dot={false} />}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <p className="text-2xs text-muted-foreground">{curva.length} coletas do SAP · verde escuro = medido, verde claro = falta medir, tracejado = valor do contrato</p>
    </div>
  )
}
