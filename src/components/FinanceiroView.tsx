// Financeiro geral: carteira por projeto, RCs paradas e abertas, idade das RCs e a aba Contratos.
// Fica em arquivo próprio para a tela Hoje não carregar a biblioteca de gráficos que só esta tela usa.

import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"
import { useCentral } from "@/store/useCentral"
import { useShallow } from "zustand/react/shallow"
import { diasEntre, financeiroDoProjeto, hojeISO } from "@/lib/vinculos"
import { data, emUsd, formatBRL, somaUsd } from "@/lib/format"
import { cn } from "@/lib/utils"
import { Barra, Kpi, Secao, ValorUsd, Vazio } from "./comum"
import { ir } from "@/lib/rota"
import { rotaProjeto } from "@/lib/links"
import { Elo } from "./Links"
import { BotaoAtualizar } from "./Atualizar"
import { ContratosView } from "./financeiro/Contratos"
import { PedidosAbertos } from "./financeiro/PedidosAbertos"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useLembrado } from "@/lib/lembrar"
import { TabelaRcs } from "./TabelaRcs"
import { RcsParadasPorLiberador } from "./PaineisNovos"
import { BotaoExportar } from "./BotaoExportar"
import { SeloColeta } from "./SeloColeta"
import { projetoAtivo } from "@/lib/projetoAtivo"

export function FinanceiroView() {
  const { projetos, snaps } = useCentral(useShallow(s => ({ projetos: s.projetos, snaps: s.snaps })))
  const [aba, setAba] = useLembrado<"carteira" | "pedidos" | "contratos">("fin-aba", "carteira")
  const linhas = projetos
    .filter(p => projetoAtivo(p) && p.pep)
    .map(p => ({ p, f: financeiroDoProjeto(p, snaps.sap) }))
    .sort((a, b) => b.f.budget - a.f.budget)
  // totais em US$ (29/11/2026): cada projeto convertido pela moeda dele, com a PTAX do dia; o que não
  // converte (sem câmbio) fica fora e é avisado, em vez de somar moedas diferentes
  const usdBrl = snaps.sap?.cambio?.usdBrl
  const somaCampo = (campo: (f: (typeof linhas)[number]["f"]) => number, soComDados = false) =>
    somaUsd(linhas.filter(({ f }) => !soComDados || f.temDados).map(({ f }) => ({ valor: campo(f), moeda: f.moeda ?? "USD" })), usdBrl)
  const somas = {
    budget: somaCampo(f => f.budget), real: somaCampo(f => f.real), compromisso: somaCampo(f => f.compromisso),
    // Projeto sem coleta do SAP não entra no saldo (senão o budget inteiro viraria saldo).
    saldo: somaCampo(f => f.saldo, true),
  }
  const tot = { budget: somas.budget.usd, real: somas.real.usd, compromisso: somas.compromisso.usd, saldo: somas.saldo.usd }
  const foraDaSoma = linhas.filter(({ f }) => emUsd(1, f.moeda ?? "USD", usdBrl) === null).map(({ p }) => p.nome)
  // o R$ só no mouse (30/11/2026)
  const emReais = (s: ReturnType<typeof somaUsd>) => (s.brl ? `${formatBRL(s.brl)} pela PTAX do dia` : undefined)
  const abertas = linhas.flatMap(({ p, f }) => f.rcsAbertas.map(r => ({ ...r, projeto: p.nome })))
  const hoje = hojeISO()
  const aging = [
    { faixa: "até 15 d", n: 0 }, { faixa: "16 a 30 d", n: 0 }, { faixa: "31 a 60 d", n: 0 }, { faixa: "mais de 60 d", n: 0 },
  ]
  abertas.forEach(r => {
    if (!r.criadaEm) return
    const d = diasEntre(r.criadaEm, hoje)
    aging[d <= 15 ? 0 : d <= 30 ? 1 : d <= 60 ? 2 : 3].n++
  })

  if (!snaps.sap) return <div className="space-y-4"><Vazio acao={<BotaoAtualizar tarefa="sap" rotulo="Coletar o SAP agora" compacto />}>Ainda não há coleta do SAP.</Vazio></div>

  return (
    <div className="space-y-4">
      <Tabs value={aba} onValueChange={v => setAba(v as "carteira" | "pedidos" | "contratos")} className="gap-4">
        <TabsList>
          <TabsTrigger value="carteira">Carteira</TabsTrigger>
          <TabsTrigger value="pedidos">Pedidos abertos</TabsTrigger>
          <TabsTrigger value="contratos">Contratos</TabsTrigger>
        </TabsList>
        <TabsContent value="pedidos">
          <PedidosAbertos />
        </TabsContent>
        <TabsContent value="contratos">
          <ContratosView contratos={snaps.sap.contratos} rainbow={snaps.rainbow} />
        </TabsContent>
        <TabsContent value="carteira" className="space-y-4">
      <div className="cp-cascata grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi rotulo="Orçamento da carteira" valor={tot.budget} formato="usd" titulo={emReais(somas.budget)} detalhe={foraDaSoma.length ? `sem câmbio do dia: fora da soma ${foraDaSoma.join(", ")}` : undefined} />
        <Kpi rotulo="Realizado" valor={tot.real} formato="usd" titulo={emReais(somas.real)} detalhe={foraDaSoma.length ? "sem câmbio do dia: soma parcial" : undefined} />
        <Kpi rotulo="Compromissado" valor={tot.compromisso} formato="usd" titulo={emReais(somas.compromisso)} detalhe={foraDaSoma.length ? "sem câmbio do dia: soma parcial" : undefined} />
        <Kpi rotulo="Saldo" valor={tot.saldo} formato="usd" tom={tot.saldo < 0 ? "perigo" : "ok"} titulo={emReais(somas.saldo)}
          detalhe={`SAP de ${data(snaps.sap.data)}${snaps.sap.cambio ? ` · US$ 1 = R$ ${snaps.sap.cambio.usdBrl.toLocaleString("pt-BR", { minimumFractionDigits: 4 })} (PTAX ${data(snaps.sap.cambio.data)})` : ""}`} />
      </div>
      <Secao titulo="Carteira por projeto" acao={
        <div className="flex items-center gap-2">
          <SeloColeta fonte="sap" />
          <BotaoExportar nome="Carteira por projeto" rotulo="Excel: carteira" linhas={linhas} colunas={[
            { titulo: "Projeto", valor: l => l.p.nome }, { titulo: "PEP", valor: l => l.p.pep }, { titulo: "Moeda", valor: l => l.f.moeda },
            { titulo: "Orçamento", valor: l => l.f.budget }, { titulo: "Realizado", valor: l => l.f.real }, { titulo: "Compromissado", valor: l => l.f.compromisso },
            { titulo: "Saldo", valor: l => (l.f.temDados ? l.f.saldo : undefined) }, { titulo: "RCs abertas", valor: l => l.f.rcsAbertas.length },
          ]} />
          <BotaoExportar nome="RCs abertas" rotulo="Excel: RCs abertas" linhas={abertas} colunas={[
            { titulo: "Projeto", valor: r => r.projeto }, { titulo: "RC", valor: r => r.rc }, { titulo: "Item", valor: r => r.item }, { titulo: "PEP", valor: r => r.pep },
            { titulo: "Descrição", valor: r => r.descricao }, { titulo: "Valor", valor: r => r.valor }, { titulo: "Moeda", valor: r => r.moeda }, { titulo: "Valor US$", valor: r => r.valorUsd },
            { titulo: "Criada em", valor: r => r.criadaEm }, { titulo: "Liberadas", valor: r => r.liberadas }, { titulo: "Pendentes", valor: r => r.pendentes },
          ]} />
        </div>
      }>
        <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-xs uppercase text-muted-foreground">
            <tr><th className="py-1">Projeto</th><th>PEP</th><th className="text-right">Orçamento</th><th className="text-right">Realizado</th><th className="text-right">Compromissado</th><th className="text-right">Saldo</th><th className="w-48">Consumo</th><th className="text-center">RCs abertas</th></tr>
          </thead>
          <tbody className="cp-cascata">
            {linhas.map(({ p, f }) => (
              <tr key={p.id} className="border-t">
                <td className="py-1"><button type="button" className="font-semibold hover:text-primary hover:underline" onClick={() => ir(`/projeto/${p.id}`)}>{p.nome}</button></td>
                <td className="font-mono text-xs">{p.pep}</td>
                <td className="text-right tabular-nums whitespace-nowrap"><ValorUsd valor={f.budget} moeda={f.moeda} usdBrl={usdBrl} /></td>
                <td className="text-right tabular-nums whitespace-nowrap"><ValorUsd valor={f.real} moeda={f.moeda} usdBrl={usdBrl} /></td>
                <td className="text-right tabular-nums whitespace-nowrap"><ValorUsd valor={f.compromisso} moeda={f.moeda} usdBrl={usdBrl} /></td>
                <td className={cn("text-right tabular-nums font-semibold", f.temDados && f.saldo < 0 && "text-destructive")}>
                  {f.temDados ? <ValorUsd valor={f.saldo} moeda={f.moeda} usdBrl={usdBrl} /> : <span className="font-normal text-muted-foreground" title="PEP sem dado na última coleta do SAP">sem coleta</span>}
                </td>
                <td><Barra total={Math.max(f.budget, f.real + f.compromisso)} fatias={[{ valor: f.real, cor: "var(--marca-verde-escuro)" }, { valor: f.compromisso, cor: "var(--marca-lima)" }]} /></td>
                <td className="text-center">{f.rcsAbertas.length ? <Elo rota={rotaProjeto(p.id, "financeiro")} title="Ver as RCs no Financeiro do projeto">{f.rcsAbertas.length}</Elo> : "-"}</td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      </Secao>
      <Secao titulo="RCs paradas na liberação" acao={<span className="text-xs text-muted-foreground">há quantos dias cada uma está com o mesmo liberador, pelas coletas</span>}>
        <RcsParadasPorLiberador />
      </Secao>
      <div className="grid gap-4 lg:grid-cols-[1fr_20rem]">
        <Secao titulo={`RCs abertas (${abertas.length})`}>
          <TabelaRcs rcs={abertas} mostrarProjeto />
        </Secao>
        <Secao titulo="Idade das RCs abertas">
          <div className="h-56">
            <ResponsiveContainer>
              <BarChart data={aging}>
                <CartesianGrid stroke="var(--neutral-200)" vertical={false} />
                <XAxis dataKey="faixa" fontSize={11} stroke="var(--neutral-500)" />
                <YAxis allowDecimals={false} fontSize={11} stroke="var(--neutral-500)" width={30} />
                <Tooltip />
                <Bar dataKey="n" name="RCs" fill="var(--chart-1)" radius={[6, 6, 0, 0]} animationDuration={900} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Secao>
      </div>
        </TabsContent>
      </Tabs>
    </div>
  )
}
