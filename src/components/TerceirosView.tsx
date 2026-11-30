// Terceiros: o painel das pessoas dos contratos acompanhados (Rainbow), separado dos valores
// (pedido do usuário, 05/11/2026: no Financeiro a segurança ficava misturada com o dinheiro).
// Topo: os números; depois um cartão por contrato e o que vence primeiro; embaixo a busca em todos
// os contratos. Clicar num contrato abre o detalhe dele (empresas, cobrança da contratada).

import { useEffect, useState, type ReactNode } from "react"
import { ArrowLeft, HardHat, Trash2 } from "lucide-react"
import { Trilha } from "./Trilha"
import { rainbowAvulsos, rainbowExcluidos, salvarRainbowAvulsos, salvarRainbowExcluidos, type ContratoAcompanhado } from "@/lib/api"
import { dispararAtualizacao } from "@/lib/execucoes"
import { useCentral } from "@/store/useCentral"
import { useShallow } from "zustand/react/shallow"
import { ir } from "@/lib/rota"
import { cn } from "@/lib/utils"
import { linhasPessoas, proximosVencimentos, resumoContrato, resumoTerceiros } from "@/lib/terceiros"
import type { RainbowContrato, SnapshotRainbow, SnapshotSap } from "@/lib/tipos"
import { Kpi, Secao, Vazio } from "./comum"
import { BotaoAtualizar, EstadoExecucao } from "./Atualizar"
import { BotaoExportar } from "./BotaoExportar"
import { LinhaDoc, SegurancaContrato, Selo } from "./financeiro/SegurancaContrato"

const nomeDoContrato = (rc: RainbowContrato, sap?: SnapshotSap | null) =>
  sap?.contratos?.find(c => c.contrato === rc.contrato)?.fornecedor
  ?? rc.empresas.find(e => e.papel === "principal")?.nome ?? rc.empresas[0]?.nome ?? ""

export function TerceirosView({ contrato }: { contrato?: string }) {
  const { snaps } = useCentral(useShallow(s => ({ snaps: s.snaps })))
  const rb = snaps.rainbow
  const av = useAvulsos()
  const lerRainbow = <BotaoAtualizar tarefa="rainbow" rotulo="Ler no Rainbow" compacto titulo="Empresas, prestadores e documentos de segurança dos contratos escolhidos na aba Contratos" />
  if (!rb) return <Vazio acao={lerRainbow}>Ainda não há leitura do Rainbow.</Vazio>

  const dias = rb.dias ?? 60
  // avulsos ficam junto dos outros; o que foi excluído some já, sem esperar a próxima leitura
  const naLista = new Set((av.lista ?? []).map(a => a.contrato))
  const fora = new Set(av.excluidos.map(a => a.contrato))
  const principal: SnapshotRainbow = { ...rb, contratos: rb.contratos.filter(c => c.avulso ? av.lista === null || naLista.has(c.contrato) : !fora.has(c.contrato)) }
  const n = resumoTerceiros(principal)
  const lidos = new Set(principal.contratos.map(c => c.contrato))
  const pendentes = (av.lista ?? []).filter(a => !lidos.has(a.contrato))
  const fornecedorAvulso = (c: string) => av.lista?.find(a => a.contrato === c)?.fornecedor
  const selecionado = contrato ? rb.contratos.find(c => c.contrato === contrato) : undefined

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="flex items-center gap-2 font-[var(--font-brand)] text-xl font-extrabold"><HardHat className="size-5" />Rainbow</h1>
        <span className="text-xs text-muted-foreground">
          pessoas e documentos de segurança dos contratos (Rainbow)
          {rb.coletadoEm && ` · lido em ${new Date(rb.coletadoEm).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}`}
        </span>
        <span className="ml-auto flex items-center gap-2"><EstadoExecucao tarefa="rainbow" curto />{lerRainbow}</span>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <Kpi rotulo="Pessoas ativas" valor={n.pessoas} detalhe={`em ${n.empresas} empresas`} />
        <Kpi rotulo="Contratos" valor={n.contratos} detalhe={n.naoEncontrados ? `${n.naoEncontrados} não está no Rainbow` : "todos no Rainbow"} />
        <Kpi rotulo="Vencidos" valor={n.vencido} tom={n.vencido ? "perigo" : "ok"} detalhe="documentos" />
        <Kpi rotulo="Faltando" valor={n.falta} tom={n.falta ? "perigo" : "ok"} detalhe="documentos" />
        <Kpi rotulo={`A vencer (${dias} d)`} valor={n.avencer} tom={n.avencer ? "alerta" : "ok"} detalhe="documentos" />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Secao titulo="Por contrato">
          <AdicionarContrato av={av} />
          <ul className="mt-2 space-y-1.5 text-sm">
            {principal.contratos.map(rc => (
              <LinhaContrato key={rc.contrato} excluir={() => (rc.avulso ? av.excluir(rc.contrato) : av.tirarAcompanhado(rc.contrato))}>
                <CartaoContrato rc={rc} nome={(rc.avulso && fornecedorAvulso(rc.contrato)) || nomeDoContrato(rc, snaps.sap)} ativo={rc.contrato === contrato} />
              </LinhaContrato>
            ))}
            {pendentes.map(a => (
              <LinhaContrato key={a.contrato} excluir={() => av.excluir(a.contrato)}>
                <li className="rounded-md border border-dashed px-3 py-1.5 text-muted-foreground"><span className="font-mono text-xs">{a.contrato}</span> {a.fornecedor ?? ""} · aguardando a leitura do Rainbow</li>
              </LinhaContrato>
            ))}
          </ul>
        </Secao>
        <VencePrimeiro snap={principal} />
      </div>

      {selecionado && <Trilha passos={[{ rotulo: "Rainbow", rota: "/terceiros" }, { rotulo: `Contrato ${selecionado.contrato}` }]} />}
      {selecionado ? (
        <Secao titulo={`Contrato ${selecionado.contrato} · ${nomeDoContrato(selecionado, snaps.sap)}`} acao={
          <button type="button" className="flex items-center gap-1 text-xs text-primary hover:underline" onClick={() => ir("/terceiros")}><ArrowLeft className="size-3.5" />todos os contratos</button>
        }>
          <SegurancaContrato contrato={selecionado.contrato} rc={selecionado} dias={dias} coletadoEm={rb.coletadoEm} />
        </Secao>
      ) : <TodasAsPessoas />}
    </div>
  )
}

function CartaoContrato({ rc, nome, ativo }: { rc: RainbowContrato; nome: string; ativo: boolean }) {
  if (!rc.encontrado) {
    return <li className="rounded-md border border-dashed px-3 py-1.5 text-muted-foreground"><span className="font-mono text-xs">{rc.contrato}</span> {nome} · não encontrado no Rainbow</li>
  }
  const r = resumoContrato(rc)
  const parciais = rc.empresas.filter(e => e.listaParcial)
  return (
    <li>
      <button type="button" onClick={() => ir(ativo ? "/terceiros" : `/terceiros/${rc.contrato}`)}
        className={cn("w-full rounded-md border px-3 py-1.5 text-left hover:border-primary", ativo && "border-primary bg-primary/5")}>
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-xs">{rc.contrato}</span>
          <span className="font-semibold">{nome}</span>
          <span className="text-xs text-muted-foreground">{r.pessoas} pessoa(s) · {r.empresas} empresa(s)</span>
          <Selo nivel="vencido" n={r.vencido} rotulo="vencido(s)" />
          <Selo nivel="falta" n={r.falta} rotulo="faltando" />
          <Selo nivel="avencer" n={r.avencer} rotulo="a vencer" />
        </span>
        {parciais.map(e => (
          <span key={e.cnpj} className="mt-0.5 block text-2xs text-[#8A6100]">
            inclui {e.noPedido} no pedido {e.viaPedido?.join(", ")} ({e.nome}); o Rainbow não informa os nomes
          </span>
        ))}
      </button>
    </li>
  )
}

/**
 * O que vence primeiro, compacto (pedido do usuário: o quadro estava grande demais): uma linha por
 * documento, com quando, documento, quem e contrato; o texto cortado aparece inteiro ao passar o mouse.
 * Mostra 6; "ver mais" abre o resto ali mesmo.
 */
function VencePrimeiro({ snap }: { snap: SnapshotRainbow }) {
  const [todos, setTodos] = useState(false)
  const lista = proximosVencimentos(snap, 1000)
  const mostradas = todos ? lista : lista.slice(0, 6)
  const quando = (d?: number) => (d === undefined ? "-" : d < 0 ? `há ${-d} d` : d === 0 ? "hoje" : `em ${d} d`)
  return (
    <Secao titulo="O que vence primeiro" acao={lista.length > 6 ? (
      <button type="button" className="text-xs text-primary hover:underline" onClick={() => setTodos(v => !v)}>{todos ? "mostrar menos" : `ver mais (${lista.length - 6})`}</button>
    ) : undefined}>
      {lista.length ? (
        <div className="overflow-x-auto">
        <table className="w-full table-fixed text-xs">
          <thead className="text-left text-3xs uppercase text-muted-foreground">
            <tr><th className="w-16 py-0.5">Quando</th><th>Documento</th><th className="w-[30%]">Quem</th><th className="w-24">Contrato</th></tr>
          </thead>
          <tbody>
            {mostradas.map((v, i) => {
              const vencido = v.pendencia.nivel === "vencido"
              const quem = v.quem !== v.empresa.nome ? `${v.quem} (${v.empresa.nome})` : v.quem
              return (
                <tr key={i} className="border-t">
                  <td className={cn("whitespace-nowrap py-1 font-semibold tabular-nums", vencido ? "text-[var(--selo-perigo-texto)]" : "text-[#8A6100]")}
                    title={v.pendencia.validade ? `validade ${v.pendencia.validade}` : undefined}>{quando(v.pendencia.dias)}</td>
                  <td className="truncate pr-2" title={v.pendencia.documento}>{v.pendencia.documento}</td>
                  <td className="truncate pr-2 text-muted-foreground" title={quem}>{quem}</td>
                  <td><button type="button" className="font-mono hover:underline" onClick={() => ir(`/terceiros/${v.contrato}`)}>{v.contrato}</button></td>
                </tr>
              )
            })}
          </tbody>
        </table>
        </div>
      ) : <p className="text-sm text-muted-foreground">Nenhum documento vencido ou a vencer.</p>}
    </Secao>
  )
}

/**
 * Contratos pesquisados na tela (pedido do usuário, 10/11/2026): o número digitado fica salvo em
 * dados/rainbow-avulsos.json e entra no "Por contrato", verificado em toda leitura do Rainbow, até ser
 * excluído (com confirmação). Não entra na aba Contratos do Financeiro.
 */
function useAvulsos() {
  const [lista, setLista] = useState<ContratoAcompanhado[] | null>(null)
  const [excluidos, setExcluidos] = useState<ContratoAcompanhado[]>([])
  const [erro, setErro] = useState("")
  useEffect(() => {
    rainbowAvulsos().then(r => setLista(r.lista)).catch(e => setErro(String(e.message ?? e)))
    rainbowExcluidos().then(r => setExcluidos(r.lista)).catch(e => setErro(String(e.message ?? e)))
  }, [])
  const salvarExcluidos = async (nova: ContratoAcompanhado[]) => {
    setErro("")
    try { setExcluidos((await salvarRainbowExcluidos(nova)).lista) } catch (e) { setErro(String((e as Error).message ?? e)) }
  }
  const salvar = async (nova: ContratoAcompanhado[], ler: boolean) => {
    setErro("")
    try { setLista((await salvarRainbowAvulsos(nova)).lista); if (ler) dispararAtualizacao("rainbow") } catch (e) { setErro(String((e as Error).message ?? e)) }
  }
  return {
    lista, excluidos, erro,
    // pesquisar um que tinha sido tirado traz ele de volta
    adicionar: async (contrato: string, fornecedor: string) => {
      if (excluidos.some(x => x.contrato === contrato)) await salvarExcluidos(excluidos.filter(x => x.contrato !== contrato))
      await salvar([...(lista ?? []).filter(x => x.contrato !== contrato), { contrato, ...(fornecedor ? { fornecedor } : {}) }], true)
    },
    /** contrato da aba Contratos: sai só da verificação do Rainbow, continua no Financeiro */
    tirarAcompanhado: (contrato: string) => salvarExcluidos([...excluidos.filter(x => x.contrato !== contrato), { contrato }]),
    excluir: (contrato: string) => salvar((lista ?? []).filter(x => x.contrato !== contrato), false),
  }
}

function AdicionarContrato({ av }: { av: ReturnType<typeof useAvulsos> }) {
  const [numero, setNumero] = useState("")
  const [fornecedor, setFornecedor] = useState("")
  const limpo = numero.replace(/D/g, "")
  return (
    <div className="text-sm">
      <form className="flex flex-wrap items-center gap-2" onSubmit={e => { e.preventDefault(); if (!limpo) return; av.adicionar(limpo, fornecedor.trim()); setNumero(""); setFornecedor("") }}>
        <input className="h-8 w-36 rounded-md border bg-background px-2 font-mono text-sm" placeholder="Nº do contrato" inputMode="numeric" value={numero} onChange={e => setNumero(e.target.value)} />
        <input className="h-8 min-w-40 flex-1 rounded-md border bg-background px-2 text-sm" placeholder="Fornecedor (opcional)" title="Ajuda a achar a contratada entre as empresas do contrato" value={fornecedor} onChange={e => setFornecedor(e.target.value)} />
        <button type="submit" disabled={!limpo} className="h-8 rounded-md bg-primary px-3 text-xs font-semibold text-primary-foreground disabled:opacity-50">Pesquisar no Rainbow</button>
      </form>
      <p className="mt-1 text-2xs text-muted-foreground">O contrato pesquisado fica salvo nesta lista e é verificado em toda leitura do Rainbow (não entra na aba Contratos do Financeiro).</p>
      {av.erro && <p className="text-xs text-[var(--selo-perigo-texto)]">{av.erro}</p>}
    </div>
  )
}

/** Cartão do contrato com o botão de excluir, que pede confirmação na própria linha. */
function LinhaContrato({ excluir, children }: { excluir?: () => void; children: ReactNode }) {
  const [confirmar, setConfirmar] = useState(false)
  if (!excluir) return <>{children}</>
  return (
    <li className="flex items-start gap-1.5">
      <ul className="min-w-0 flex-1">{children}</ul>
      {confirmar ? (
        <span className="flex shrink-0 items-center gap-1 rounded-md border border-[var(--selo-perigo-texto)]/40 bg-[var(--selo-perigo-fundo)]/60 px-2 py-1 text-xs">
          Excluir da lista?
          <button type="button" className="rounded bg-[var(--selo-perigo-texto)] px-2 py-0.5 font-semibold text-white" onClick={() => { setConfirmar(false); excluir() }}>Sim</button>
          <button type="button" className="rounded px-2 py-0.5 hover:bg-secondary" onClick={() => setConfirmar(false)}>Não</button>
        </span>
      ) : (
        <button type="button" title="Excluir este contrato da verificação" className="mt-1 shrink-0 rounded p-1 text-muted-foreground hover:bg-[var(--selo-perigo-fundo)] hover:text-[var(--selo-perigo-texto)]"
          onClick={() => setConfirmar(true)}><Trash2 className="size-3.5" /></button>
      )}
    </li>
  )
}

/** Todas as pessoas de todos os contratos: busca, filtro por contrato e "só com pendência". */
function TodasAsPessoas() {
  const { snaps } = useCentral(useShallow(s => ({ snaps: s.snaps })))
  const [busca, setBusca] = useState("")
  const [soPendentes, setSoPendentes] = useState(false)
  const [filtroContrato, setFiltroContrato] = useState("")
  const sem = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
  const palavras = sem(busca).split(/\s+/).filter(Boolean)
  const linhas = linhasPessoas(snaps.rainbow)
  const mostradas = linhas.filter(l => (!filtroContrato || l.contrato === filtroContrato) && (!soPendentes || l.pendencias.length) &&
    palavras.every(w => sem([l.nome, l.funcao, l.empresa.nome, l.contrato, ...l.pendencias.map(p => p.documento)].filter(Boolean).join(" ")).includes(w)))
  const contratos = (snaps.rainbow?.contratos ?? []).filter(c => c.encontrado)
  return (
    <Secao titulo="Todas as pessoas">
      <div className="text-xs">
        <div className="flex flex-wrap items-center gap-3">
          <input className="h-8 min-w-64 flex-1 rounded-md border bg-background px-2 text-sm" placeholder="Buscar pessoa, função, empresa, contrato ou documento…" value={busca} onChange={e => setBusca(e.target.value)} />
          <select className="h-8 rounded-md border bg-background px-2" value={filtroContrato} onChange={e => setFiltroContrato(e.target.value)} aria-label="Contrato">
            <option value="">Todos os contratos</option>
            {contratos.map(c => <option key={c.contrato} value={c.contrato}>{c.contrato} · {nomeDoContrato(c, snaps.sap)}</option>)}
          </select>
          <label className="flex cursor-pointer items-center gap-1.5">
            <input type="checkbox" className="size-3.5 accent-[var(--marca-verde-escuro)]" checked={soPendentes} onChange={e => setSoPendentes(e.target.checked)} />Só com pendência
          </label>
          <span className="text-muted-foreground">{mostradas.filter(l => !l.daEmpresa).length} pessoa(s)</span>
          <BotaoExportar nome="Terceiros - pessoas dos contratos" className="ml-auto h-7 text-xs" linhas={mostradas} colunas={[
            { titulo: "Contrato", valor: l => l.contrato }, { titulo: "Empresa", valor: l => l.empresa.nome }, { titulo: "CNPJ", valor: l => l.empresa.cnpj },
            { titulo: "Pessoa", valor: l => l.nome }, { titulo: "Função", valor: l => l.funcao }, { titulo: "Pendências", valor: l => l.pendencias.length },
            { titulo: "Documentos pendentes", valor: l => l.pendencias.map(p => p.documento) },
          ]} />
        </div>
        {mostradas.length ? (
          <div className="overflow-x-auto">
          <table className="mt-2 w-full">
            <thead className="text-left text-3xs uppercase text-muted-foreground">
              <tr><th className="py-0.5">Pessoa</th><th>Função</th><th>Empresa</th><th>Contrato</th><th>Documentos</th></tr>
            </thead>
            <tbody>
              {mostradas.map(l => (
                <tr key={l.chave} className={cn("border-t align-top", l.pendencias.some(p => p.nivel !== "avencer") && "bg-[var(--selo-perigo-fundo)]/40")}>
                  <td className={cn("py-1 pr-2", l.daEmpresa ? "italic text-muted-foreground" : "font-medium")}>{l.nome}</td>
                  <td className="pr-2 text-muted-foreground">{l.funcao ?? "-"}</td>
                  <td className="pr-2">
                    {l.empresa.nome}
                    <span className={cn("ml-1 rounded px-1 text-[9px] font-bold uppercase", l.empresa.papel === "principal" ? "bg-[var(--green-100)] text-[var(--green-900)]" : "bg-secondary text-muted-foreground")}>
                      {l.empresa.papel === "principal" ? "contratada" : "sub"}
                    </span>
                    {l.empresa.viaPedido?.length ? <span className="ml-1 text-3xs text-[#8A6100]">via pedido {l.empresa.viaPedido.join(", ")}</span> : null}
                  </td>
                  <td className="pr-2"><button type="button" className="font-mono hover:underline" onClick={() => ir(`/terceiros/${l.contrato}`)}>{l.contrato}</button></td>
                  <td>{l.pendencias.length
                    ? <ul className="space-y-0.5">{l.pendencias.map((p, i) => <LinhaDoc key={i} p={p} />)}</ul>
                    : <span className="text-[var(--marca-verde-escuro)]">em dia</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        ) : <p className="mt-2 text-muted-foreground">Ninguém{soPendentes ? " com pendência" : ""}{busca ? ` com "${busca}"` : ""}.</p>}
      </div>
    </Secao>
  )
}
