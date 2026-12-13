// Segurança do contrato (Rainbow): a contratada e as subcontratadas, os prestadores de cada uma
// e os documentos de segurança faltando, vencidos ou a vencer. A cobrança é uma só por contrato, à
// contratada principal (ela responde pelas subcontratadas), e vira rascunho no Outlook (o Rainbow
// não tem o e-mail das empresas: o Para é digitado na janela).

import { ir } from "@/lib/rota"
import { useState } from "react"
import { ChevronDown, ChevronRight, Mail, ShieldAlert, ShieldCheck } from "lucide-react"
import { montarCobrancaSeguranca, type Cobranca } from "@/lib/cobranca"
import { resumoContrato } from "@/lib/terceiros"
import type { RainbowContrato, RainbowEmpresa, RainbowPendencia } from "@/lib/tipos"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { DialogEmail } from "../Cobranca"
import { BotaoAtualizar } from "../Atualizar"
import type { ColunaTabela } from "@/lib/tabela"
import { Tabela } from "../tabela/Tabela"

const contar = (ps: RainbowPendencia[]) => ({
  vencido: ps.filter(p => p.nivel === "vencido").length,
  falta: ps.filter(p => p.nivel === "falta").length,
  avencer: ps.filter(p => p.nivel === "avencer").length,
})
const COR = { vencido: "bg-[var(--selo-perigo-fundo)] text-[var(--selo-perigo-texto)]", falta: "bg-[var(--selo-perigo-fundo)] text-[var(--selo-perigo-texto)]", avencer: "bg-[#FFF3CD] text-[#8A6100]" } as const
const prazo = (p: RainbowPendencia) => (p.dias === undefined ? "" : p.dias < 0 ? `há ${-p.dias} d` : `em ${p.dias} d`)

export function Selo({ nivel, n, rotulo }: { nivel: keyof typeof COR; n: number; rotulo: string }) {
  if (!n) return null
  return <span className={cn("rounded-full px-2 py-0.5 text-2xs font-semibold", COR[nivel])}>{n} {rotulo}</span>
}

export function SegurancaContrato({ contrato, rc, dias = 60, coletadoEm }: { contrato: string; rc?: RainbowContrato; dias?: number; coletadoEm?: string }) {
  const [aberto, setAberto] = useState(true)
  const [email, setEmail] = useState<Cobranca | null>(null)
  const [visao, setVisao] = useState<"todos" | "empresas">("todos")
  if (!rc) {
    return (
      <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-dashed px-3 py-2 text-xs text-muted-foreground">
        <ShieldAlert className="size-4" />Segurança (Rainbow): ainda não lida para este contrato.
        <span className="ml-auto"><BotaoAtualizar tarefa="rainbow" rotulo="Ler no Rainbow" compacto titulo="Empresas, prestadores e documentos de segurança dos contratos escolhidos" /></span>
      </div>
    )
  }
  if (!rc.encontrado) {
    return <p className="mt-3 rounded-lg border border-dashed px-3 py-2 text-xs text-muted-foreground"><ShieldAlert className="mr-1 inline size-4" />Contrato {contrato} não encontrado no Rainbow (código {rc.codigoRainbow}).</p>
  }
  const todas = rc.empresas.flatMap(e => e.pendencias)
  const n = contar(todas)
  // empresa com lista parcial (só a contagem do pedido) também conta
  const prestadores = rc.empresas.reduce((s, e) => s + (e.listaParcial ? e.noPedido ?? 0 : e.prestadores.length), 0)
  const tudoOk = !todas.length && rc.empresas.every(e => !e.erro)
  const contratada = rc.empresas.find(e => e.papel === "principal")?.nome ?? rc.empresas[0]?.nome ?? `contrato ${contrato}`
  const cobrar = () => setEmail(montarCobrancaSeguranca({ contrato, contratada, empresas: rc.empresas }))
  return (
    <div className="mt-3 rounded-lg border px-3 py-2">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="flex items-center gap-1 text-sm font-semibold hover:text-primary" onClick={() => setAberto(a => !a)}>
          {aberto ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
          {tudoOk ? <ShieldCheck className="size-4 text-[var(--marca-verde-escuro)]" /> : <ShieldAlert className="size-4 text-[var(--selo-perigo-texto)]" />}
          Segurança (Rainbow)
        </button>
        <span className="text-xs text-muted-foreground">{rc.empresas.length} empresa(s) · {prestadores} prestador(es)</span>
        <Selo nivel="vencido" n={n.vencido} rotulo="vencido(s)" />
        <Selo nivel="falta" n={n.falta} rotulo="faltando" />
        <Selo nivel="avencer" n={n.avencer} rotulo={`a vencer (${dias} d)`} />
        {tudoOk && <span className="text-xs font-semibold text-[var(--marca-verde-escuro)]">documentação em dia</span>}
        {todas.length > 0 && (
          <Button size="sm" className="h-7 text-xs" onClick={cobrar} title={`Um email só, para a ${contratada}, com as pendências dela e das subcontratadas`}>
            <Mail className="size-4" />Cobrar contratada ({todas.length})
          </Button>
        )}
        <span className="ml-auto text-2xs text-muted-foreground">
          {rc.situacao && `contrato ${rc.situacao}`}{rc.fimVigencia && ` até ${rc.fimVigencia}`}
          {coletadoEm && ` · lido em ${new Date(coletadoEm).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}`}
        </span>
      </div>
      {email && (
        <DialogEmail titulo="Email: documentação de segurança pendente" descricao={`${contratada} · contrato ${contrato} · ${todas.length} documento(s) de ${rc.empresas.filter(e => e.pendencias.length).length} empresa(s)`}
          base={email} onFechar={() => setEmail(null)} />
      )}
      {aberto && (
        <div className="mt-2 space-y-2">
          {rc.semPrincipal && <p className="text-2xs text-[#8A6100]">Nenhuma empresa do Rainbow casou com o fornecedor do SAP: todas aparecem como subcontratadas.</p>}
          <div className="flex gap-1 text-xs">
            {([["todos", `Todos os colaboradores (${prestadores})`], ["empresas", `Por empresa (${rc.empresas.length})`]] as const).map(([v, t]) => (
              <button key={v} type="button" onClick={() => setVisao(v)}
                className={cn("rounded-full border px-3 py-1", visao === v ? "border-primary bg-primary/10 font-semibold" : "text-muted-foreground")}>{t}</button>
            ))}
          </div>
          {visao === "todos" ? <TodosColaboradores empresas={rc.empresas} /> : rc.empresas.map(e => <Empresa key={e.cnpj} e={e} />)}
        </div>
      )}
    </div>
  )
}

type LinhaColab = { chave: string; empresa: RainbowEmpresa; nome: string; funcao?: string; pendencias: RainbowPendencia[]; daEmpresa?: boolean }

const docsTxt = (l: { pendencias: RainbowPendencia[] }) => (l.pendencias.length ? `${l.pendencias.length} pendente(s)` : "em dia")
const docsBusca = (l: { pendencias: RainbowPendencia[] }) => l.pendencias.map(p => p.documento).join(" ")
const celulaDocs = (l: { pendencias: RainbowPendencia[] }) => (l.pendencias.length
  ? <ul className="space-y-0.5">{l.pendencias.map((p, i) => <LinhaDoc key={i} p={p} />)}</ul>
  : <span className="text-[var(--marca-verde-escuro)]">em dia</span>)
const docsExcel = (l: { pendencias: RainbowPendencia[] }) => l.pendencias.map(p => p.documento).join("; ")

const COLUNAS_COLAB: ColunaTabela<LinhaColab>[] = [
  {
    id: "empresa", titulo: "Empresa", valor: l => l.empresa.nome, filtro: true, agrupavel: true, classe: "py-1 pr-2",
    celula: l => (
      <>
        <span className="font-medium">{l.empresa.nome}</span>
        <span className={cn("ml-1 rounded px-1 text-[9px] font-bold uppercase", l.empresa.papel === "principal" ? "bg-[var(--green-100)] text-[var(--green-900)]" : "bg-secondary text-muted-foreground")}>
          {l.empresa.papel === "principal" ? "contratada" : "sub"}
        </span>
      </>
    ),
  },
  {
    id: "colaborador", titulo: "Colaborador", valor: l => l.nome, classe: "pr-2",
    celula: l => <span className={cn(l.daEmpresa ? "italic text-muted-foreground" : "font-medium")}>{l.nome}</span>,
  },
  { id: "funcao", titulo: "Função", valor: l => l.funcao ?? null, filtro: true, agrupavel: true, classe: "pr-2 text-muted-foreground" },
  {
    id: "vinculo", titulo: "Vínculo", valor: l => (l.daEmpresa ? null : l.empresa.papel === "principal" ? "próprio" : "terceirizado"), filtro: true, classe: "pr-2 text-muted-foreground",
  },
  { id: "documentos", titulo: "Documentos", valor: docsTxt, busca: docsBusca, exportar: docsExcel, filtro: true, celula: celulaDocs },
  { id: "xCnpj", titulo: "CNPJ", valor: l => l.empresa.cnpj ?? null, soExcel: true },
  { id: "xPendencias", titulo: "Pendências", valor: l => l.pendencias.length, soExcel: true },
]

/**
 * Todos os colaboradores do contrato numa tabela só (contratada e subcontratadas), com os
 * documentos pendentes de cada um e os da própria empresa: tudo à vista, sem abrir empresa por empresa.
 */
function TodosColaboradores({ empresas }: { empresas: RainbowEmpresa[] }) {
  const [soPendentes, setSoPendentes] = useState(false)
  const linhas: LinhaColab[] = empresas.flatMap(e => {
    const docsEmpresa = e.pendencias.filter(p => p.tipo === "Empresa")
    const porNome = (nome: string) => e.pendencias.filter(p => p.prestador === nome)
    const fora = [...new Set(e.pendencias.flatMap(p => (p.prestador && !e.prestadores.some(f => f.nome === p.prestador) ? [p.prestador] : [])))]
    return [
      ...(docsEmpresa.length ? [{ chave: `${e.cnpj}|empresa`, empresa: e, nome: "Documentos da empresa", pendencias: docsEmpresa, daEmpresa: true }] : []),
      ...e.prestadores.map(f => ({ chave: `${e.cnpj}|${f.nome}`, empresa: e, nome: f.nome, funcao: f.funcao, pendencias: porNome(f.nome) })),
      ...fora.map(nome => ({ chave: `${e.cnpj}|${nome}`, empresa: e, nome, pendencias: porNome(nome) })),
    ]
  })
  const mostradas = linhas.filter(l => !soPendentes || l.pendencias.length)
  const semNinguem = empresas.filter(e => !e.prestadores.length && !e.pendencias.length && !e.listaParcial)
  const parciais = empresas.filter(e => e.listaParcial)
  // este controle muda quais linhas entram; fora da tabela também, para não sumir quando a lista fica vazia
  const controles = (
    <>
      <label className="flex cursor-pointer items-center gap-1.5 text-xs">
        <input type="checkbox" className="size-3.5 accent-[var(--marca-verde-escuro)]" checked={soPendentes} onChange={e => setSoPendentes(e.target.checked)} />Só com pendência
      </label>
      <span className="text-xs text-muted-foreground">{mostradas.filter(l => !l.daEmpresa).length} colaborador(es)</span>
    </>
  )
  return (
    <div className="text-xs">
      {mostradas.length
        ? <Tabela id="seguranca-colaboradores" nome="Colaboradores do contrato" linhas={mostradas} colunas={COLUNAS_COLAB} chave={l => l.chave}
            classeLinha={l => (l.pendencias.some(p => p.nivel !== "avencer") ? "bg-[var(--selo-perigo-fundo)]/40" : undefined)} extras={controles} />
        : <div className="flex flex-wrap items-center gap-3">{controles}<span className="text-muted-foreground">Nenhum colaborador{soPendentes ? " com pendência" : ""}.</span></div>}
      {semNinguem.length > 0 && <p className="mt-1 text-2xs text-muted-foreground">Sem colaborador cadastrado: {semNinguem.map(e => e.nome).join(", ")}.</p>}
      {parciais.map(e => (
        <p key={e.cnpj} className="mt-1 text-2xs text-[#8A6100]">
          {e.nome}: {e.noPedido} prestador(es) no pedido {e.viaPedido?.join(", ")} (a empresa tem {e.ativosDaEmpresa} ativos; o Rainbow não informa quais): confira no Rainbow.
        </p>
      ))}
    </div>
  )
}

type LinhaPrestador = { nome: string; funcao?: string; papel: RainbowEmpresa["papel"]; pendencias: RainbowPendencia[] }

const COLUNAS_PRESTADOR: ColunaTabela<LinhaPrestador>[] = [
  { id: "nome", titulo: "Nome", valor: l => l.nome, classe: "py-1 font-medium" },
  { id: "funcao", titulo: "Função", valor: l => l.funcao ?? null, filtro: true, classe: "text-muted-foreground" },
  { id: "vinculo", titulo: "Vínculo", valor: l => (l.papel === "principal" ? "próprio" : "terceirizado"), filtro: true, classe: "text-muted-foreground" },
  { id: "pendentes", titulo: "Documentos pendentes", valor: docsTxt, busca: docsBusca, exportar: docsExcel, filtro: true, celula: celulaDocs },
]

function Empresa({ e }: { e: RainbowEmpresa }) {
  const [aberto, setAberto] = useState(e.pendencias.length > 0)
  const [verTodos, setVerTodos] = useState(false)
  const n = contar(e.pendencias)
  const daEmpresa = e.pendencias.filter(p => p.tipo === "Empresa")
  const porPrestador = new Map<string, RainbowPendencia[]>()
  for (const p of e.pendencias) if (p.prestador) porPrestador.set(p.prestador, [...(porPrestador.get(p.prestador) ?? []), p])
  const prestadores = verTodos ? e.prestadores : e.prestadores.filter(f => f.pendente)
  // pendência de prestador que não veio na lista (ex.: desligado com documento pendente) também aparece
  const fora = [...porPrestador.keys()].filter(nome => !e.prestadores.some(f => f.nome === nome))
  const linhas: LinhaPrestador[] = [...prestadores.map(f => ({ nome: f.nome, funcao: f.funcao })), ...fora.map(nome => ({ nome, funcao: undefined }))]
    .map(f => ({ ...f, papel: e.papel, pendencias: porPrestador.get(f.nome) ?? [] }))
  return (
    <div className={cn("rounded-md border bg-background p-2", e.pendencias.some(p => p.nivel !== "avencer") && "border-[#E8A1A4]")}>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="flex items-center gap-1 text-sm font-semibold hover:text-primary" onClick={() => setAberto(a => !a)}>
          {aberto ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}{e.nome}
        </button>
        <span className={cn("rounded px-1.5 text-3xs font-bold uppercase", e.papel === "principal" ? "bg-[var(--green-100)] text-[var(--green-900)]" : "bg-secondary text-muted-foreground")}>
          {e.papel === "principal" ? "contratada" : "subcontratada"}
        </span>
        {e.viaPedido?.length ? <span className="rounded bg-[#FFF4D6] px-1.5 text-3xs font-bold uppercase text-[#8A6100]" title="No Rainbow esta empresa está no pedido do contrato, não no contrato">via pedido {e.viaPedido.join(", ")}</span> : null}
        <span className="text-2xs text-muted-foreground">{e.cnpj} · {e.listaParcial ? e.noPedido : e.prestadores.length} prestador(es)</span>
        <Selo nivel="vencido" n={n.vencido} rotulo="vencido(s)" />
        <Selo nivel="falta" n={n.falta} rotulo="faltando" />
        <Selo nivel="avencer" n={n.avencer} rotulo="a vencer" />
        {e.erro && <span className="text-2xs text-destructive">não lida: {e.erro}</span>}
      </div>
      {aberto && (
        <div className="mt-2 space-y-2 text-xs">
          {e.listaParcial && (
            <p className="text-2xs text-[#8A6100]">
              {e.noPedido} prestador(es) no pedido {e.viaPedido?.join(", ")}, mas a empresa tem {e.ativosDaEmpresa} ativos no Rainbow e ele não informa quais estão no pedido: confira no Rainbow.
            </p>
          )}
          {daEmpresa.length > 0 && (
            <div>
              <p className="font-semibold">Documentos da empresa</p>
              <ul className="mt-1 space-y-0.5">{daEmpresa.map((p, i) => <LinhaDoc key={i} p={p} />)}</ul>
            </div>
          )}
          <div>
            <div className="flex items-center gap-2">
              <p className="font-semibold">Prestadores {verTodos ? `(${e.prestadores.length})` : `com pendência (${linhas.length} de ${e.prestadores.length})`}</p>
              {e.prestadores.length > 0 && (
                <button type="button" className="text-2xs text-primary hover:underline" onClick={() => setVerTodos(v => !v)}>{verTodos ? "só com pendência" : "ver todos"}</button>
              )}
            </div>
            {linhas.length ? (
              <div className="mt-1">
                <Tabela id="seguranca-prestadores" nome={`Prestadores ${e.nome}`} linhas={linhas} colunas={COLUNAS_PRESTADOR} chave={f => f.nome} />
              </div>
            ) : <p className="mt-1 text-muted-foreground">Nenhum prestador com documento pendente.</p>}
          </div>
        </div>
      )}
    </div>
  )
}

export function LinhaDoc({ p }: { p: RainbowPendencia }) {
  return (
    <li className="flex flex-wrap items-baseline gap-1.5">
      <span className={cn("rounded px-1.5 text-3xs font-semibold", COR[p.nivel])}
        title={p.situacaoRainbow ? `A validade já passou; o Rainbow ainda marca como "${p.situacaoRainbow}"` : undefined}>{p.situacao}{p.situacaoRainbow ? "*" : ""}</span>
      <span>{p.documento}</span>
      {p.validade && <span className="text-muted-foreground">· validade {p.validade}{prazo(p) && ` (${prazo(p)})`}</span>}
    </li>
  )
}

/**
 * No Financeiro → Contratos, só o resumo da segurança numa linha, com o link para o painel Terceiros
 * (pedido do usuário, 05/11/2026: pessoas fora dos valores do contrato).
 */
export function ResumoSegurancaContrato({ contrato, rc }: { contrato: string; rc?: RainbowContrato }) {
  const abrir = () => ir(`/terceiros/${contrato}`)
  if (!rc || !rc.encontrado) {
    return (
      <p className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-dashed px-3 py-1.5 text-xs text-muted-foreground">
        <ShieldAlert className="size-4" />Segurança (Rainbow): {rc ? "contrato não encontrado no Rainbow" : "ainda não lida para este contrato"}.
        <button type="button" className="ml-auto text-primary hover:underline" onClick={abrir}>ver em Terceiros</button>
      </p>
    )
  }
  const r = resumoContrato(rc)
  const ok = !r.vencido && !r.falta
  return (
    <p className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border px-3 py-1.5 text-xs">
      {ok ? <ShieldCheck className="size-4 text-[var(--marca-verde-escuro)]" /> : <ShieldAlert className="size-4 text-[var(--selo-perigo-texto)]" />}
      <span className="font-semibold">Segurança:</span>
      <span>{r.pessoas} pessoa(s) em {r.empresas} empresa(s)</span>
      <Selo nivel="vencido" n={r.vencido} rotulo="vencido(s)" />
      <Selo nivel="falta" n={r.falta} rotulo="faltando" />
      <Selo nivel="avencer" n={r.avencer} rotulo="a vencer" />
      {ok && !r.avencer && <span className="font-semibold text-[var(--marca-verde-escuro)]">documentação em dia</span>}
      <button type="button" className="ml-auto font-semibold text-primary hover:underline" onClick={abrir}>ver pessoas em Terceiros →</button>
    </p>
  )
}
