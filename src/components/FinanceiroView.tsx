// Financeiro geral: carteira por projeto, RCs paradas e abertas, idade das RCs e a aba Contratos.
// Fica em arquivo próprio para a tela Hoje não carregar a biblioteca de gráficos que só esta tela usa.

import { useMemo } from "react"
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"
import { useCentral } from "@/store/useCentral"
import { useShallow } from "zustand/react/shallow"
import { diasEntre, financeiroDoProjeto, hojeISO, type Financeiro } from "@/lib/vinculos"
import type { Projeto } from "@/lib/tipos"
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
import { Tabela } from "./tabela/Tabela"
import type { ColunaTabela } from "@/lib/tabela"
import { SeloColeta } from "./SeloColeta"
import { projetoAtivo } from "@/lib/projetoAtivo"

type LinhaCarteira = { p: Projeto; f: Financeiro }

/** Colunas da carteira: dinheiro em US$ como a tela mostra (R$ pela PTAX do dia; sem câmbio fica vazio no Excel). */
function colunasCarteira(usdBrl?: number): ColunaTabela<LinhaCarteira>[] {
  const usd = (n: number, f: Financeiro) => emUsd(n, f.moeda ?? "USD", usdBrl)
  const soma = (l: LinhaCarteira[], campo: (f: Financeiro) => number, soComDados = false) =>
    somaUsd(l.filter(({ f }) => !soComDados || f.temDados).map(({ f }) => ({ valor: campo(f), moeda: f.moeda ?? "USD" })), usdBrl).usd
  const dinheiro = (id: string, titulo: string, campo: (f: Financeiro) => number, extra: Partial<ColunaTabela<LinhaCarteira>> = {}): ColunaTabela<LinhaCarteira> => ({
    id, titulo, valor: ({ f }) => usd(campo(f), f) ?? campo(f), exportar: ({ f }) => usd(campo(f), f), direita: true, descPrimeiro: true,
    celula: ({ f }) => <ValorUsd valor={campo(f)} moeda={f.moeda} usdBrl={usdBrl} />,
    total: l => <ValorUsd valor={soma(l, campo)} moeda="USD" usdBrl={usdBrl} />,
    ...extra,
  })
  return [
    {
      id: "projeto", titulo: "Projeto", valor: ({ p }) => p.nome, filtro: true, classe: "py-1",
      celula: ({ p }) => <button type="button" className="font-semibold hover:text-primary hover:underline" onClick={() => ir(`/projeto/${p.id}`)}>{p.nome}</button>,
    },
    { id: "pep", titulo: "PEP", valor: ({ p }) => p.pep ?? null, classe: "font-mono text-xs" },
    dinheiro("orcamento", "Orçamento", f => f.budget),
    dinheiro("realizado", "Realizado", f => f.real),
    dinheiro("compromissado", "Compromissado", f => f.compromisso),
    {
      // projeto sem coleta do SAP não tem saldo (e fica de fora da soma, como nos totais de cima)
      ...dinheiro("saldo", "Saldo", f => f.saldo, { classe: "font-semibold" }),
      valor: ({ f }) => (f.temDados ? usd(f.saldo, f) ?? f.saldo : null),
      exportar: ({ f }) => (f.temDados ? usd(f.saldo, f) : null),
      celula: ({ f }) => (f.temDados
        ? <span className={cn(f.saldo < 0 && "text-destructive")}><ValorUsd valor={f.saldo} moeda={f.moeda} usdBrl={usdBrl} /></span>
        : <span className="font-normal text-muted-foreground" title="PEP sem dado na última coleta do SAP">sem coleta</span>),
      total: l => <ValorUsd valor={soma(l, f => f.saldo, true)} moeda="USD" usdBrl={usdBrl} />,
    },
    {
      id: "consumo", titulo: "Consumo", valor: ({ f }) => Math.round(f.consumoPct * 1000) / 10, descPrimeiro: true, classe: "w-48",
      celula: ({ f }) => <Barra total={Math.max(f.budget, f.real + f.compromisso)} fatias={[{ valor: f.real, cor: "var(--marca-verde-escuro)" }, { valor: f.compromisso, cor: "var(--marca-lima)" }]} />,
    },
    {
      id: "rcs", titulo: "RCs abertas", valor: ({ f }) => f.rcsAbertas.length, descPrimeiro: true, classe: "text-center",
      celula: ({ p, f }) => (f.rcsAbertas.length ? <Elo rota={rotaProjeto(p.id, "financeiro")} title="Ver as RCs no Financeiro do projeto">{f.rcsAbertas.length}</Elo> : "-"),
      total: l => l.reduce((s, { f }) => s + f.rcsAbertas.length, 0),
    },
  ]
}

export function FinanceiroView() {
  const { projetos, snaps } = useCentral(useShallow(s => ({ projetos: s.projetos, snaps: s.snaps })))
  const [aba, setAba] = useLembrado<"carteira" | "pedidos" | "contratos">("fin-aba", "carteira")
  // a ordem (maior orçamento primeiro) vem da tabela padrão
  const linhas = useMemo(() => projetos
    .filter(p => projetoAtivo(p) && p.pep)
    .map(p => ({ p, f: financeiroDoProjeto(p, snaps.sap) })), [projetos, snaps.sap])
  // totais em US$ (29/11/2026): cada projeto convertido pela moeda dele, com a PTAX do dia; o que não
  // converte (sem câmbio) fica fora e é avisado, em vez de somar moedas diferentes
  const usdBrl = snaps.sap?.cambio?.usdBrl
  const cols = useMemo(() => colunasCarteira(usdBrl), [usdBrl])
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
      <Secao titulo="Carteira por projeto" acao={<SeloColeta fonte="sap" />}>
        <Tabela id="carteira-projetos" nome="Carteira por projeto" linhas={linhas} colunas={cols} chave={l => l.p.id}
          ordemPadrao={{ col: "orcamento", desc: true }} />
      </Secao>
      <Secao titulo="RCs paradas na liberação" acao={<span className="text-xs text-muted-foreground">há quantos dias cada uma está com o mesmo liberador, pelas coletas</span>}>
        <RcsParadasPorLiberador />
      </Secao>
      <div className="grid gap-4 lg:grid-cols-[1fr_20rem]">
        <Secao titulo={`RCs abertas (${abertas.length})`}>
          <TabelaRcs rcs={abertas} mostrarProjeto nome="RCs abertas" />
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
