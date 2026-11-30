// Contratos (aba Financeiro): os contratos escolhidos na tela com TODOS os pedidos de cada um,
// lidos no SAP pela ME2N do fornecedor (coleta do SAP). O valor do contrato vem da OS mais
// recente no Zeev (o contrato em si, ME33K, o usuário não tem autorização para abrir no SAP)
// ou do valor digitado aqui. Compromissado = o que ainda falta fornecer nos pedidos; realizado =
// o já fornecido; saldo = valor do contrato menos o total em pedidos. Pedido encerrado com saldo
// na ME23N (remessa/fatura final antes de entregar tudo) devolve o não entregue ao saldo.

import { useEffect, useMemo, useState } from "react"
import { toast } from "sonner"
import { ChevronDown, ChevronRight, Mail, Pencil, Plus, Search, X } from "lucide-react"
import * as api from "@/lib/api"
import { montarCobrancaMedicao, montarPedidoAditivo } from "@/lib/cobranca"
import { alertaContrato } from "@/lib/contratos"
import { curvaDoContrato } from "@/lib/sap-serie"
import { useSerieSap } from "@/lib/useSerieSap"
import { useCentral } from "@/store/useCentral"
import { CurvaContrato } from "./CurvaContrato"
import { DialogEmail } from "../Cobranca"
import type { RainbowContrato, SapContrato, SapItemContrato, SnapshotRainbow } from "@/lib/tipos"
import { ResumoSegurancaContrato } from "./SegurancaContrato"
import { SituacaoPedido } from "../SituacaoPedido"
import { LinkPedido, LinkRc, LinkZeev } from "../Links"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Barra, Carregando, KpiUsd, Secao, ValorUsd, Vazio } from "../comum"
import { dinheiroNaMoeda, textoUsd } from "@/lib/format"
import { VisoesSalvas } from "../VisoesSalvas"
import { BotaoExportar } from "../BotaoExportar"
import type { ColunaExport } from "@/lib/exportar"

type PedidoExport = ReturnType<typeof porPedido>[number] & { contrato: string; fornecedor?: string; moeda: string }
/**
 * Colunas do CSV em US$ (30/11/2026): contrato em R$ vai pela PTAX do dia, com a taxa numa coluna.
 * Sem câmbio do dia não há como converter: as colunas saem em R$ e o título diz isso (nunca inventa taxa).
 */
function colunasPedidos(usdBrl?: number): ColunaExport<PedidoExport>[] {
  const taxa = usdBrl && usdBrl > 0 ? usdBrl : undefined
  const un = taxa ? "US$" : "R$, sem câmbio do dia"
  const din = (n: number, moeda: string) => (moeda === "BRL" && taxa ? Math.round((n / taxa) * 100) / 100 : n)
  return [
    { titulo: "Contrato", valor: p => p.contrato }, { titulo: "Fornecedor", valor: p => p.fornecedor }, { titulo: "Pedido", valor: p => p.pedido },
    { titulo: "Data", valor: p => p.data }, { titulo: "RC", valor: p => p.rc }, { titulo: "Descrição", valor: p => p.textoRc || p.descricao },
    { titulo: `Valor (${un})`, valor: p => din(p.valor, p.moeda) }, { titulo: `Compromissado (${un})`, valor: p => din(p.compromissado, p.moeda) }, { titulo: `Realizado (${un})`, valor: p => din(p.realizado, p.moeda) },
    { titulo: "Eliminado", valor: p => p.eliminado },
    { titulo: "Situação (SAP)", valor: p => p.situacao ?? "não conferido" }, { titulo: `Devolvido ao contrato (${un})`, valor: p => (p.sobra ? din(p.sobra, p.moeda) : undefined) },
    ...(taxa ? [{ titulo: "PTAX do dia (R$ por US$)", valor: () => taxa }] : []),
  ]
}
const r2 = (n: number) => Math.round(n * 100) / 100
const lerNumero = (s: string) => { const t = s.trim(); if (!t) return undefined; const n = Number(/,/.test(t) ? t.replace(/\./g, "").replace(",", ".") : t); return Number.isFinite(n) && n > 0 ? n : undefined }

/** Itens agrupados por pedido (um pedido pode ter vários itens: mão de obra, mobilização...). */
function porPedido(itens: SapItemContrato[]) {
  const m = new Map<string, SapItemContrato[]>()
  for (const i of itens) m.set(i.pedido, [...(m.get(i.pedido) ?? []), i])
  return [...m].map(([pedido, its]) => {
    const validos = its.filter(i => !i.eliminado)
    const total = validos.reduce((s, i) => s + i.valor, 0), aFornecer = validos.reduce((s, i) => s + i.aFornecer, 0)
    // pedido encerrado com saldo (ME23N): o não entregue voltou ao contrato e não é realizado
    const sobra = r2(validos.reduce((s, i) => s + (i.sobra ?? 0), 0))
    // o que é o pedido: o texto do item de maior valor (mão de obra, não o deslocamento)
    const principal = [...(validos.length ? validos : its)].sort((a, b) => b.valor - a.valor)[0]
    // o texto de cabeçalho da RC que gerou o pedido diz mais (serviço, PEP, consultor); sem ele, o do item
    const comRc = its.find(i => i.rc)
    return {
      pedido, data: its[0].data, itens: its, rc: comRc?.rc, textoRc: its.find(i => i.textoRc)?.textoRc,
      descricao: principal?.texto || "(sem texto no SAP)", eliminado: !validos.length, valor: total, compromissado: aFornecer, realizado: r2(total - sobra - aFornecer),
      sobra, situacao: its.find(i => i.situacao)?.situacao,
    }
  })
}

/** Busca sem acento e sem caixa: "medicao" acha "Medição". */
const normalizar = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
type PedidoLinha = ReturnType<typeof porPedido>[number]
/** O pedido tem todas as palavras da busca no número, na RC, no texto da RC ou nos itens. */
function casaBusca(p: PedidoLinha, busca: string) {
  const palavras = normalizar(busca).split(/\s+/).filter(Boolean)
  if (!palavras.length) return true
  const alvo = normalizar([p.pedido, p.rc, p.textoRc, p.data, ...p.itens.map(i => i.texto)].filter(Boolean).join(" "))
  return palavras.every(w => alvo.includes(w))
}
const temSaldo = (p: PedidoLinha) => !p.eliminado && p.compromissado > 0
const passaFiltro = (p: PedidoLinha, busca: string, soComSaldo: boolean) => (!soComSaldo || temSaldo(p)) && casaBusca(p, busca)

/** Números de um contrato: valor (digitado ou da OS), compromissado, realizado e saldo. */
function numerosDoContrato(c: SapContrato, valorDigitado?: number) {
  // o Val.fixado do SAP vale primeiro; o digitado e o da OS do Zeev ficam para quando o SAP não deixa abrir
  const valorContrato = c.valorFixado ?? valorDigitado ?? c.limite
  const compromissado = c.aFornecer
  const realizado = r2(c.totalPedidos - c.aFornecer)
  const saldo = valorContrato !== undefined ? r2(valorContrato - c.totalPedidos) : undefined
  return { valorContrato, compromissado, realizado, saldo, pct: valorContrato && saldo !== undefined ? saldo / valorContrato : undefined }
}

export function ContratosView({ contratos = [], rainbow }: { contratos?: SapContrato[]; rainbow?: SnapshotRainbow | null }) {
  const [lista, setLista] = useState<api.ContratoAcompanhado[] | null | undefined>(undefined)
  const [escolher, setEscolher] = useState(false)
  const [busca, setBusca] = useState("")
  const [soComSaldo, setSoComSaldo] = useState(false)
  // valores em US$ com o R$ no mouse (30/11/2026): contrato em R$ converte pela PTAX do dia
  const usdBrl = useCentral(s => s.snaps.sap?.cambio?.usdBrl)
  useEffect(() => { api.contratosAcompanhados().then(r => setLista(r.lista)).catch(e => { toast.error(`Contratos escolhidos não carregaram: ${e.message}`); setLista(null) }) }, [])

  const salvar = async (nova: api.ContratoAcompanhado[]) => {
    try { setLista((await api.salvarContratosAcompanhados(nova)).lista) } catch (e) { toast.error(`Não gravou: ${(e as Error).message}`) }
  }
  if (lista === undefined) return <Carregando tipo="tabela" rotulo="Carregando os contratos" />

  const porNumero = new Map(contratos.map(c => [c.contrato, c]))
  const seguranca = new Map((rainbow?.contratos ?? []).map(r => [r.contrato, r]))
  // sem escolha gravada: todos os que a coleta trouxe
  const escolhidos: api.ContratoAcompanhado[] = lista ?? contratos.map(c => ({ contrato: c.contrato }))
  const comDados = escolhidos.flatMap(e => { const c = porNumero.get(e.contrato); return c ? [{ e, c, n: numerosDoContrato(c, e.valor) }] : [] })
  const semDados = escolhidos.filter(e => !porNumero.has(e.contrato))
  const soma = (f: (n: ReturnType<typeof numerosDoContrato>) => number | undefined) => comDados.reduce((s, x) => s + (f(x.n) ?? 0), 0)
  const mudar = (contrato: string, campos: Partial<api.ContratoAcompanhado>) =>
    salvar(escolhidos.map(e => (e.contrato === contrato ? { ...e, ...campos } : e)))

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-xs text-muted-foreground">Pedidos de cada contrato pela ME2N do fornecedor (coleta do SAP). Compromissado = falta fornecer; realizado = já fornecido.</p>
        <Button size="sm" variant="outline" className="ml-auto" onClick={() => setEscolher(v => !v)}><Pencil className="size-4" />Escolher contratos</Button>
      </div>
      {escolher && <Escolha contratos={contratos} escolhidos={escolhidos} salvar={salvar} />}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative min-w-64 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input className="pl-8" value={busca} onChange={e => setBusca(e.target.value)}
            placeholder="Buscar no descritivo dos pedidos: texto da RC, item, nº do pedido ou da RC, consultor, PEP…" />
          {busca && <button type="button" title="Limpar" className="absolute top-1/2 right-2 -translate-y-1/2 text-muted-foreground hover:text-foreground" onClick={() => setBusca("")}><X className="size-4" /></button>}
        </div>
        <label className="flex cursor-pointer items-center gap-2 text-sm" title="Mostra só os pedidos que ainda têm compromissado (falta medir) e esconde os contratos sem nenhum">
          <input type="checkbox" className="size-4 accent-[var(--marca-verde-escuro)]" checked={soComSaldo} onChange={e => setSoComSaldo(e.target.checked)} />
          Só com saldo a medir
        </label>
        <VisoesSalvas tela="contratos" atual={{ busca, soComSaldo }} aplicar={v => { setBusca(v.busca); setSoComSaldo(v.soComSaldo) }} />
        <BotaoExportar nome="Pedidos dos contratos" colunas={colunasPedidos(usdBrl)}
          linhas={comDados.flatMap(({ c }) => porPedido(c.itens).filter(p => passaFiltro(p, busca, soComSaldo)).map(p => ({ ...p, contrato: c.contrato, fornecedor: c.fornecedor, moeda: c.moeda ?? "BRL" })))} />
      </div>

      {comDados.length > 0 && (
        <div className="cp-cascata grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
          <KpiUsd rotulo="Valor dos contratos" valor={soma(n => n.valorContrato)} moeda="BRL" usdBrl={usdBrl} />
          <KpiUsd rotulo="Compromissado" valor={soma(n => n.compromissado)} moeda="BRL" usdBrl={usdBrl} />
          <KpiUsd rotulo="Realizado" valor={soma(n => n.realizado)} moeda="BRL" usdBrl={usdBrl} />
          <KpiUsd rotulo="Compromissado + realizado" valor={soma(n => n.compromissado + n.realizado)} moeda="BRL" usdBrl={usdBrl} />
          <KpiUsd rotulo="Saldo" valor={soma(n => n.saldo)} moeda="BRL" usdBrl={usdBrl} tom={soma(n => n.saldo) < 0 ? "perigo" : "ok"} />
        </div>
      )}
      {!escolhidos.length && <Vazio>Nenhum contrato escolhido. Clique em "Escolher contratos".</Vazio>}
      {comDados.map(({ e, c, n }) => <Contrato key={c.contrato} c={c} n={n} rc={seguranca.get(c.contrato)} busca={busca} soComSaldo={soComSaldo} valorDigitado={e.valor} mudarValor={v => mudar(c.contrato, { valor: v })} />)}
      {(busca || soComSaldo) && comDados.every(({ c }) => !porPedido(c.itens).some(p => passaFiltro(p, busca, soComSaldo))) && (
        <Vazio>Nenhum pedido{soComSaldo ? " com saldo a medir" : ""}{busca ? ` com "${busca}"` : ""} nos contratos escolhidos.</Vazio>
      )}
      {semDados.map(e => (
        <div key={e.contrato} className="rounded-xl border border-dashed bg-card p-4 text-sm">
          <p className="font-semibold">{e.fornecedor || (e.fornecedorCodigo ? `Fornecedor ${e.fornecedorCodigo}` : "Contrato")} <span className="text-xs font-normal text-muted-foreground">contrato {e.contrato}</span></p>
          <p className="mt-1 text-xs text-muted-foreground">
            {e.fornecedorCodigo ? "Os pedidos aparecem na próxima atualização do SAP." : "Sem OS no Zeev e sem o código do fornecedor: a coleta do SAP não tem como achar os pedidos. Adicione de novo com o fornecedor."}
          </p>
        </div>
      ))}
    </div>
  )
}

/** Marca quais contratos aparecem e adiciona um que não está em nenhuma OS do Zeev. */
function Escolha({ contratos, escolhidos, salvar }: { contratos: SapContrato[]; escolhidos: api.ContratoAcompanhado[]; salvar: (l: api.ContratoAcompanhado[]) => void }) {
  const [novo, setNovo] = useState({ contrato: "", fornecedorCodigo: "", fornecedor: "", valor: "" })
  const marcados = new Set(escolhidos.map(e => e.contrato))
  const alternar = (c: SapContrato) => salvar(marcados.has(c.contrato) ? escolhidos.filter(e => e.contrato !== c.contrato) : [...escolhidos, { contrato: c.contrato }])
  const extras = escolhidos.filter(e => !contratos.some(c => c.contrato === e.contrato))
  const adicionar = () => {
    const contrato = novo.contrato.replace(/\D/g, "")
    if (!contrato) return toast.error("Informe o número do contrato")
    const conhecido = contratos.some(c => c.contrato === contrato)
    if (!conhecido && !novo.fornecedorCodigo.replace(/\D/g, "")) return toast.error("Contrato fora das OS do Zeev: informe o código do fornecedor no SAP")
    salvar([...escolhidos.filter(e => e.contrato !== contrato), { contrato, fornecedorCodigo: novo.fornecedorCodigo, fornecedor: novo.fornecedor, valor: lerNumero(novo.valor) }])
    setNovo({ contrato: "", fornecedorCodigo: "", fornecedor: "", valor: "" })
  }
  return (
    <Secao titulo="Escolher contratos">
      <div className="flex flex-wrap gap-2">
        {contratos.map(c => (
          <button key={c.contrato} type="button" onClick={() => alternar(c)}
            className={cn("rounded-full border px-3 py-1 text-xs", marcados.has(c.contrato) ? "border-primary bg-primary/10 font-semibold" : "text-muted-foreground")}>
            {marcados.has(c.contrato) ? "✓ " : ""}{c.fornecedor || c.fornecedorCodigo} · {c.contrato}
          </button>
        ))}
        {extras.map(e => (
          <span key={e.contrato} className="flex items-center gap-1 rounded-full border border-primary bg-primary/10 px-3 py-1 text-xs font-semibold">
            ✓ {e.fornecedor || e.fornecedorCodigo || "?"} · {e.contrato}
            <button type="button" title="Tirar da lista" onClick={() => salvar(escolhidos.filter(x => x.contrato !== e.contrato))}><X className="size-3" /></button>
          </span>
        ))}
      </div>
      <div className="mt-3 grid gap-2 sm:grid-cols-[repeat(4,minmax(0,1fr))_auto]">
        <Input placeholder="Nº do contrato (46...)" value={novo.contrato} onChange={e => setNovo({ ...novo, contrato: e.target.value })} />
        <Input placeholder="Código do fornecedor no SAP" value={novo.fornecedorCodigo} onChange={e => setNovo({ ...novo, fornecedorCodigo: e.target.value })} />
        <Input placeholder="Nome do fornecedor" value={novo.fornecedor} onChange={e => setNovo({ ...novo, fornecedor: e.target.value })} />
        <Input placeholder="Valor do contrato (R$)" value={novo.valor} onChange={e => setNovo({ ...novo, valor: e.target.value })} />
        <Button size="sm" onClick={adicionar}><Plus className="size-4" />Adicionar</Button>
      </div>
      <p className="mt-1 text-2xs text-muted-foreground">Contrato que já aparece numa OS do Zeev só precisa do número; os outros precisam do código do fornecedor (a coleta do SAP lê a ME2N dele).</p>
    </Secao>
  )
}

function Contrato({ c, n, rc, busca, soComSaldo, valorDigitado, mudarValor }: {
  c: SapContrato; n: ReturnType<typeof numerosDoContrato>; rc?: RainbowContrato; busca: string; soComSaldo: boolean; valorDigitado?: number; mudarValor: (v: number | undefined) => void
}) {
  const [aberto, setAberto] = useState(true)
  const [editando, setEditando] = useState(false)
  const [texto, setTexto] = useState("")
  const [marcados, setMarcados] = useState<Set<string>>(new Set())
  const [email, setEmail] = useState<ReturnType<typeof montarCobrancaMedicao> | null>(null)
  const [aditivo, setAditivo] = useState<ReturnType<typeof montarPedidoAditivo> | null>(null)
  // curva de medição (uma coleta do SAP por ponto) e o alerta de contrato acabando
  const { dados: serie } = useSerieSap(useCentral(s => s.snaps.sap?.coletadoEm) ?? "")
  const statusPedidos = useCentral(s => s.snaps.sap?.statusPedidos)
  const curva = useMemo(() => curvaDoContrato(serie, c.contrato, n.valorContrato), [serie, c.contrato, n.valorContrato])
  const moeda = c.moeda ?? "BRL"
  const usdBrl = useCentral(s => s.snaps.sap?.cambio?.usdBrl)
  // na tela em US$ com o R$ no mouse; o rascunho do aditivo segue em R$, a moeda do contrato (30/11/2026)
  const alerta = useMemo(() => alertaContrato(c, { curva, digitado: valorDigitado, emUsd: true, usdBrl }), [c, curva, valorDigitado, usdBrl])
  const alertaEmail = useMemo(() => alertaContrato(c, { curva, digitado: valorDigitado }), [c, curva, valorDigitado])
  // US$ com o R$ no mouse (30/11/2026); sem câmbio do dia, o R$ com o aviso
  const valor = (n: number | undefined, m = moeda) => (n === undefined ? "-" : <ValorUsd valor={n} moeda={m} usdBrl={usdBrl} />)
  const valorTexto = (n: number) => textoUsd(dinheiroNaMoeda(n, moeda, usdBrl))
  const baixo = n.pct !== undefined && n.pct < 0.15
  const todos = porPedido(c.itens)
  const filtrando = !!busca || soComSaldo
  const pedidos = todos.filter(p => passaFiltro(p, busca, soComSaldo))
  if (filtrando && !pedidos.length) return null
  const comSaldo = pedidos.filter(temSaldo)
  // "marcar todos" vale para os pedidos da lista mostrada (respeita a busca e o filtro de saldo)
  const todosMarcados = pedidos.length > 0 && pedidos.every(p => marcados.has(p.pedido))
  const algumMarcado = pedidos.some(p => marcados.has(p.pedido))
  const alternar = (pedido: string) => setMarcados(m => { const x = new Set(m); if (x.has(pedido)) x.delete(pedido); else x.add(pedido); return x })
  const cobrar = () => setEmail(montarCobrancaMedicao({
    fornecedor: c.fornecedor || `Fornecedor ${c.fornecedorCodigo}`, contrato: c.contrato,
    pedidos: todos.filter(p => marcados.has(p.pedido)).map(p => ({ pedido: p.pedido, rc: p.rc, data: p.data, descricao: p.textoRc ?? p.descricao, valor: p.valor, realizado: p.realizado, compromissado: p.compromissado })),
  }))
  return (
    <div className={cn("rounded-xl border bg-card p-4", baixo && "border-[#E8A1A4]")}>
      <div className="flex flex-wrap items-baseline gap-2">
        <p className="font-semibold">{c.fornecedor || `Fornecedor ${c.fornecedorCodigo}`}</p>
        <span className="text-xs text-muted-foreground">contrato {c.contrato} · fornecedor {c.fornecedorCodigo}</span>
        {baixo && <span className="ml-auto rounded-full bg-[var(--selo-perigo-fundo)] px-2 py-0.5 text-xs font-semibold text-[var(--selo-perigo-texto)]">saldo baixo</span>}
      </div>
      {alerta && (
        <div className={cn("mt-2 flex flex-wrap items-start gap-2 rounded-lg px-3 py-2 text-xs", alerta.nivel === "vermelho" ? "bg-[var(--selo-perigo-fundo)] text-[var(--selo-perigo-texto)]" : "bg-[var(--selo-aviso-fundo)] text-[var(--selo-aviso-texto-forte)]")}>
          <ul className="min-w-60 flex-1 list-disc pl-4">{alerta.motivos.map(m => <li key={m}>{m}</li>)}</ul>
          <Button size="sm" variant="outline" className="h-7 bg-card text-xs text-foreground" title="Rascunho no Outlook pedindo o aditivo (nada é enviado)"
            onClick={() => setAditivo(montarPedidoAditivo({ fornecedor: c.fornecedor || `Fornecedor ${c.fornecedorCodigo}`, contrato: c.contrato, valor: n.valorContrato, totalPedidos: c.totalPedidos, aMedir: c.aFornecer, validadeFim: c.validadeFim, motivos: (alertaEmail ?? alerta).motivos }))}>
            <Mail className="size-3.5" />Rascunho do aditivo
          </Button>
        </div>
      )}
      {n.valorContrato !== undefined && (
        <div className="mt-3">
          <Barra altura="h-3" total={Math.max(n.valorContrato, c.totalPedidos)} fatias={[
            { valor: n.realizado, cor: "var(--marca-verde-escuro)", rotulo: "realizado" },
            { valor: n.compromissado, cor: "var(--marca-lima)", rotulo: "compromissado" },
          ]} />
        </div>
      )}
      <dl className="mt-2 grid grid-cols-2 gap-2 text-xs sm:grid-cols-5">
        <div>
          <dt className="text-muted-foreground" title={c.valorFixado !== undefined ? "Val.fixado do cabeçalho do contrato no SAP (ME33K)" : c.origemValor === "zeev" ? "O SAP não deixou abrir este contrato (autorização do grupo de compradores): vale o limite da OS" : undefined}>
            Valor do contrato {c.valorFixado !== undefined ? "(SAP)" : valorDigitado !== undefined ? "(digitado)" : c.limite !== undefined ? "(OS do Zeev)" : ""}
          </dt>
          {c.valorFixado !== undefined ? (
            <dd className="font-semibold tabular-nums">
              {valor(n.valorContrato, moeda)}
              {c.validadeFim && <span className="block text-2xs font-normal text-muted-foreground">validade {c.validadeInicio ? `${c.validadeInicio} a ` : "até "}{c.validadeFim}</span>}
            </dd>
          ) : editando ? (
            <dd className="flex gap-1">
              <Input autoFocus className="h-7 text-xs" value={texto} onChange={e => setTexto(e.target.value)} placeholder="vazio = o da OS"
                onKeyDown={e => { if (e.key === "Enter") { mudarValor(lerNumero(texto)); setEditando(false) } if (e.key === "Escape") setEditando(false) }} />
              <Button size="sm" className="h-7" onClick={() => { mudarValor(lerNumero(texto)); setEditando(false) }}>OK</Button>
            </dd>
          ) : (
            <dd className="flex items-center gap-1 font-semibold tabular-nums">
              {valor(n.valorContrato, moeda)}
              <button type="button" title="Corrigir o valor do contrato" className="text-muted-foreground hover:text-primary"
                onClick={() => { setTexto(n.valorContrato !== undefined ? String(n.valorContrato).replace(".", ",") : ""); setEditando(true) }}><Pencil className="size-3" /></button>
            </dd>
          )}
        </div>
        <div><dt className="text-muted-foreground">Compromissado (falta fornecer)</dt><dd className="font-semibold tabular-nums">{valor(n.compromissado, moeda)}</dd></div>
        <div><dt className="text-muted-foreground">Realizado</dt><dd className="font-semibold tabular-nums">{valor(n.realizado, moeda)}</dd></div>
        <div><dt className="text-muted-foreground">Compromissado + realizado</dt><dd className="font-semibold tabular-nums">{valor(r2(n.compromissado + n.realizado), moeda)}</dd></div>
        <div><dt className="text-muted-foreground">Saldo</dt><dd className={cn("font-semibold tabular-nums", (baixo || (n.saldo ?? 0) < 0) && "text-destructive")}>{valor(n.saldo, moeda)}{n.pct !== undefined && ` (${Math.round(n.pct * 100)}%)`}
          {(c.devolvido ?? 0) > 0 && <span className="block text-2xs font-normal text-[var(--selo-aviso-texto-forte)]" title="Pedidos encerrados com saldo no SAP (remessa final ou fatura final antes de entregar tudo): o não entregue voltou ao contrato">inclui {valor(c.devolvido, moeda)} de pedidos encerrados</span>}
        </dd></div>
      </dl>
      <details className="mt-2 rounded-lg border px-3 py-2">
        <summary className="cursor-pointer text-xs font-semibold">Curva de medição</summary>
        <div className="mt-2"><CurvaContrato curva={curva} moeda={moeda} usdBrl={usdBrl} /></div>
      </details>
      <p className="mt-1 text-2xs text-muted-foreground">
        {c.pedidos} pedido(s){c.os.length > 0 && <> · OS no Zeev: {c.os.slice().reverse().map((o, i) => <span key={o}>{i > 0 && ", "}<LinkZeev id={o} /></span>)}</>}
      </p>
      <ResumoSegurancaContrato contrato={c.contrato} rc={rc} />

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" className="flex items-center gap-1 text-sm font-semibold hover:text-primary" onClick={() => setAberto(a => !a)}>
          {aberto ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
          {filtrando
            ? `Pedidos${soComSaldo ? " com saldo a medir" : ""}${busca ? ` com "${busca}"` : ""} (${pedidos.length} de ${todos.length}${soComSaldo ? ` · ${valorTexto(r2(pedidos.reduce((s, p) => s + p.compromissado, 0)))} a medir` : ""})`
            : `Todos os pedidos (${todos.length})`}
        </button>
        {(aberto || filtrando) && comSaldo.length > 0 && (
          <Button size="sm" variant="ghost" className="ml-auto h-7 text-xs" title="Marca os pedidos (da lista mostrada) que ainda têm saldo a medir"
            onClick={() => setMarcados(new Set(comSaldo.map(p => p.pedido)))}>Marcar os com saldo a medir ({comSaldo.length})</Button>
        )}
        {marcados.size > 0 && (
          <>
            <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setMarcados(new Set())}>Desmarcar</Button>
            <Button size="sm" className="h-7 text-xs" onClick={cobrar}><Mail className="size-4" />Cobrar medição ({marcados.size})</Button>
          </>
        )}
      </div>
      {aditivo && (
        <DialogEmail titulo="Email: aditivo do contrato" descricao={`${c.fornecedor || c.fornecedorCodigo} · contrato ${c.contrato}`} base={aditivo} onFechar={() => setAditivo(null)} />
      )}
      {email && (
        <DialogEmail titulo="Email: o serviço será medido por completo?" descricao={`${c.fornecedor || c.fornecedorCodigo} · contrato ${c.contrato} · ${marcados.size} pedido(s)`}
          base={email} onFechar={() => setEmail(null)} />
      )}
      {(aberto || filtrando) && (
        pedidos.length ? (
          <div className="overflow-x-auto">
          <table className="mt-2 w-full text-sm">
            <thead className="text-left text-xs uppercase text-muted-foreground">
              <tr>
                <th className="w-6 py-1">
                  <input type="checkbox" className="size-4 accent-[var(--marca-verde-escuro)]" title="Marcar ou desmarcar todos os pedidos da lista deste contrato"
                    aria-label={`Marcar todos os pedidos do contrato ${c.contrato}`}
                    checked={todosMarcados} ref={el => { if (el) el.indeterminate = !todosMarcados && algumMarcado }}
                    onChange={() => setMarcados(todosMarcados ? new Set([...marcados].filter(x => !pedidos.some(p => p.pedido === x))) : new Set([...marcados, ...pedidos.map(p => p.pedido)]))} />
                </th>
                <th className="py-1">Pedido</th><th>Data</th><th title="Situação pela ME2N do contrato; o botão de cada pedido confere na ME23N">Situação</th><th>O que é</th><th className="text-right">Valor</th><th className="text-right">Realizado</th><th className="text-right">Compromissado</th></tr>
            </thead>
            <tbody>
              {pedidos.map(p => (
                <tr key={p.pedido} className={cn("border-t align-top", p.eliminado && "text-muted-foreground line-through", marcados.has(p.pedido) && "bg-primary/5")}>
                  <td className="py-1"><input type="checkbox" className="mt-0.5 size-4 accent-[var(--marca-verde-escuro)]" checked={marcados.has(p.pedido)} onChange={() => alternar(p.pedido)} aria-label={`Marcar o pedido ${p.pedido}`} /></td>
                  <td className="py-1 font-mono text-xs"><LinkPedido pedido={p.pedido} /></td>
                  <td className="tabular-nums text-xs">{p.data}</td>
                  <td className="py-1 text-xs"><SituacaoPedido pedido={p.pedido} status={statusPedidos?.[p.pedido]} /></td>
                  <td className="max-w-xl text-xs">
                    {p.textoRc ? <p className="whitespace-pre-line font-medium">{p.textoRc}</p> : <p className="font-medium">{p.descricao}</p>}
                    {p.rc && <p className="text-2xs text-muted-foreground"><LinkRc rc={p.rc}>RC {p.rc}</LinkRc></p>}
                    {p.itens.length > 1 && (
                      <ul className="mt-0.5 text-2xs text-muted-foreground">
                        {p.itens.map(i => <li key={i.item} className={cn(i.eliminado && "line-through")}>{i.texto} · {valor(i.valor, i.moeda || moeda)}</li>)}
                      </ul>
                    )}
                  </td>
                  <td className="text-right tabular-nums">{valor(p.valor, moeda)}</td>
                  <td className="text-right tabular-nums">{p.realizado ? valor(p.realizado, moeda) : "-"}</td>
                  <td className="text-right tabular-nums">{p.compromissado ? valor(p.compromissado, moeda) : "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        ) : <p className="mt-2 text-xs text-muted-foreground">Nenhum pedido nesse contrato na ME2N do fornecedor.</p>
      )}
    </div>
  )
}
