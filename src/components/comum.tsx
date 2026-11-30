// Peças pequenas reaproveitadas pelas telas: cartões, números que contam,
// barras que crescem, pílulas de status e campos editáveis no lugar.

import { useEffect, useRef, useState, type ReactNode } from "react"
import { cn } from "@/lib/utils"
import { Skeleton } from "@/components/ui/skeleton"
import { ComSiglas } from "./Sigla"
import { dinheiroNaMoeda, dinheiroUsd, formatBRL, formatUSD, numeroDeReais, type DinheiroTela } from "@/lib/format"
import { lerNumero, mostrarNumero } from "@/lib/numero"

export function Secao({ titulo, acao, children, className }: {
  titulo: string
  acao?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section className={cn("rounded-xl border bg-card p-4", className)}>
      <div className="mb-3 flex items-center gap-2">
        <h2 className="titulo-secao text-xs"><ComSiglas texto={titulo} /></h2>
        <div className="ml-auto">{acao}</div>
      </div>
      {children}
    </section>
  )
}

/** Número que conta do zero até o valor quando aparece ou muda. */
export function Contador({ valor, formato = "numero", duracao = 900 }: {
  valor: number
  formato?: "numero" | "brl" | "usd" | "pct"
  duracao?: number
}) {
  const [atual, setAtual] = useState(0)
  const de = useRef(0)
  useEffect(() => {
    const inicio = performance.now()
    const origem = de.current
    let quadro = 0
    const passo = (t: number) => {
      const k = Math.min(1, (t - inicio) / duracao)
      const suave = 1 - Math.pow(1 - k, 3)
      setAtual(origem + (valor - origem) * suave)
      if (k < 1) quadro = requestAnimationFrame(passo)
      else de.current = valor
    }
    quadro = requestAnimationFrame(passo)
    return () => cancelAnimationFrame(quadro)
  }, [valor, duracao])
  if (formato === "brl") return <>{formatBRL(atual)}</>
  if (formato === "usd") return <>{formatUSD(atual)}</>
  if (formato === "pct") return <>{Math.round(atual * 100)}%</>
  return <>{Math.round(atual).toLocaleString("pt-BR")}</>
}

export function Kpi({ rotulo, valor, formato, detalhe, tom = "padrao", titulo }: {
  rotulo: string
  valor: number
  formato?: "numero" | "brl" | "usd" | "pct"
  detalhe?: ReactNode
  tom?: "padrao" | "alerta" | "perigo" | "ok"
  /** texto do mouse sobre o número (ex.: o R$ de um valor em US$) */
  titulo?: string
}) {
  const cor = {
    padrao: "text-foreground",
    ok: "text-[var(--marca-verde-escuro)]",
    alerta: "text-[#B98900]",
    perigo: "text-destructive",
  }[tom]
  return (
    <div className="rounded-xl border bg-card p-4">
      <p className="sobretitulo">{rotulo}</p>
      <p className={cn("mt-1 font-[var(--font-brand)] text-2xl font-extrabold tabular-nums", cor)} title={titulo}>
        <Contador valor={valor} formato={formato} />
      </p>
      {detalhe && <p className="mt-1 text-xs text-muted-foreground">{detalhe}</p>}
    </div>
  )
}

/** Barra horizontal que cresce da esquerda; aceita várias fatias somadas. */
export function Barra({ fatias, total, altura = "h-2.5" }: {
  fatias: { valor: number; cor: string; rotulo?: string }[]
  total: number
  altura?: string
}) {
  const base = total > 0 ? total : fatias.reduce((s, f) => s + f.valor, 0) || 1
  return (
    <div className={cn("flex w-full overflow-hidden rounded-full bg-secondary", altura)}>
      {fatias.map((f, i) => (
        <div
          key={i}
          title={f.rotulo}
          className="cp-barra h-full"
          style={{ width: `${Math.max(0, Math.min(100, (f.valor / base) * 100))}%`, background: f.cor, animationDelay: `${i * 120}ms` }}
        />
      ))}
    </div>
  )
}

const CORES_PILULA: Record<string, string> = {
  "Em andamento": "bg-accent text-accent-foreground",
  Planejado: "bg-secondary text-secondary-foreground",
  Atenção: "bg-[var(--selo-aviso-fundo)] text-[var(--selo-aviso-texto)]",
  Parado: "bg-[var(--selo-perigo-fundo)] text-[var(--selo-perigo-texto)]",
  Concluído: "bg-[var(--green-100)] text-[var(--green-900)]",
  Cancelado: "bg-secondary text-muted-foreground line-through",
  Alta: "bg-[var(--selo-perigo-fundo)] text-[var(--selo-perigo-texto)]",
  Média: "bg-[var(--selo-aviso-fundo)] text-[var(--selo-aviso-texto)]",
  Baixa: "bg-secondary text-secondary-foreground",
  "A fazer": "bg-secondary text-secondary-foreground",
  Fazendo: "bg-accent text-accent-foreground",
  Aguardando: "bg-[var(--selo-aviso-fundo)] text-[var(--selo-aviso-texto)]",
  Feito: "bg-[var(--green-100)] text-[var(--green-900)]",
}

export function Pilula({ texto, className }: { texto?: string; className?: string }) {
  if (!texto) return <span className="text-muted-foreground">-</span>
  return (
    <span className={cn("inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold", CORES_PILULA[texto] ?? "bg-secondary", className)}>
      {texto}
    </span>
  )
}

/** Caixa de "nada aqui". Com `acao`, traz junto o botão que resolve (ex.: "sem cronograma" → ligar). */
export function Vazio({ children, acao }: { children: ReactNode; acao?: { rotulo: string; onClick: () => void } | ReactNode }) {
  if (!acao) return <p className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">{children}</p>
  const simples = typeof acao === "object" && acao !== null && "rotulo" in acao && "onClick" in acao ? (acao as { rotulo: string; onClick: () => void }) : null
  return (
    <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">
      <p>{children}</p>
      {simples
        ? <button type="button" onClick={simples.onClick} className="rounded-full border bg-card px-3 py-1 text-xs font-semibold text-foreground hover:bg-accent">{simples.rotulo}</button>
        : acao as ReactNode}
    </div>
  )
}

/** Enquanto carrega: o contorno do que vem (linhas, cartões ou tabela), em vez de tela branca. */
export function Carregando({ tipo = "linhas", n = 4, rotulo = "Carregando" }: { tipo?: "linhas" | "cartoes" | "tabela"; n?: number; rotulo?: string }) {
  return (
    <div role="status" aria-live="polite" aria-label={rotulo} className={tipo === "cartoes" ? "grid gap-3 sm:grid-cols-2 lg:grid-cols-4" : "space-y-2"}>
      {Array.from({ length: n }, (_, i) =>
        tipo === "cartoes" ? <Skeleton key={i} className="h-24 rounded-xl" />
          : tipo === "tabela" ? <div key={i} className="flex gap-3"><Skeleton className="h-6 w-1/4" /><Skeleton className="h-6 flex-1" /><Skeleton className="h-6 w-20" /></div>
            : <Skeleton key={i} className="h-5" style={{ width: `${92 - ((i * 17) % 35)}%` }} />)}
      <span className="sr-only">{rotulo}...</span>
    </div>
  )
}

export function Dias({ dias }: { dias?: number }) {
  if (dias === undefined) return <span className="text-muted-foreground">-</span>
  const cor = dias >= 15 ? "bg-destructive text-white cp-pulso" : dias >= 7 ? "bg-[var(--selo-aviso-fundo)] text-[var(--selo-aviso-texto)]" : "bg-secondary"
  return <span className={cn("inline-flex rounded-full px-2 py-0.5 text-xs font-bold tabular-nums", cor)}>{dias} d</span>
}

// --- Campos editáveis no lugar --------------------------------------------

const campoBase = "w-full rounded-md border border-transparent bg-transparent px-1.5 py-0.5 text-sm hover:border-input focus:border-input focus:bg-background focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"

export function CampoTexto({ valor, aoSalvar, placeholder, className, multilinha }: {
  valor?: string
  aoSalvar: (v: string) => void
  placeholder?: string
  className?: string
  multilinha?: boolean
}) {
  const [v, setV] = useState(valor ?? "")
  // Valor mudou por fora (outro PC, outra aba): acompanha sem efeito.
  const [anterior, setAnterior] = useState(valor)
  if (valor !== anterior) {
    setAnterior(valor)
    setV(valor ?? "")
  }
  const confirmar = () => {
    if (v !== (valor ?? "")) aoSalvar(v)
  }
  if (multilinha) {
    return (
      <textarea aria-label={placeholder}
        className={cn(campoBase, "min-h-24 resize-y", className)}
        value={v}
        placeholder={placeholder}
        onChange={e => setV(e.target.value)}
        onBlur={confirmar}
        onKeyDown={e => { if (e.key === "Escape") setV(valor ?? "") }} // Esc desfaz o que ainda não foi salvo, como no campo de uma linha
      />
    )
  }
  return (
    <input aria-label={placeholder}
      className={cn(campoBase, className)}
      value={v}
      placeholder={placeholder}
      onChange={e => setV(e.target.value)}
      onBlur={confirmar}
      onKeyDown={e => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur()
        if (e.key === "Escape") setV(valor ?? "")
      }}
    />
  )
}

/**
 * Número editável. `inteiro` mostra sem separador de milhar (FAST 1234, não "1.234"). Aceita "1.234,56",
 * "1234.56", "1.234" e "1,5" (lib/numero). O que não é número fica marcado (aria-invalid) sem apagar o que
 * foi digitado; Esc volta ao valor salvo; Enter confirma.
 */
export function CampoNumero({ valor, aoSalvar, className, inteiro }: {
  valor?: number
  aoSalvar: (v: number | undefined) => void
  className?: string
  inteiro?: boolean
}) {
  const fmt = (n?: number) => mostrarNumero(n, inteiro)
  const [v, setV] = useState(fmt(valor))
  const [anterior, setAnterior] = useState(valor)
  if (valor !== anterior) {
    setAnterior(valor)
    setV(fmt(valor))
  }
  const invalido = v.trim() !== "" && lerNumero(v) === null
  const confirmar = () => {
    if (v.trim() === "") { if (valor !== undefined) aoSalvar(undefined); return }
    const n = lerNumero(v)
    if (n === null) return // fica marcado; o usuário corrige ou aperta Esc
    if (n !== valor) aoSalvar(n)
    else setV(fmt(valor))
  }
  return (
    <input
      inputMode="decimal"
      className={cn(campoBase, "tabular-nums", invalido && "border-destructive text-destructive", className)}
      value={v}
      aria-invalid={invalido || undefined}
      title={invalido ? `"${v}" não é um número: corrija ou aperte Esc para voltar` : undefined}
      onChange={e => setV(e.target.value)}
      onBlur={confirmar}
      onKeyDown={e => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur()
        if (e.key === "Escape") setV(fmt(valor))
      }}
    />
  )
}

/**
 * Salva ao sair do campo (ou Enter), não a cada tecla: digitando a data pelo teclado, cada
 * dígito virava um PUT e podia dar conflito de versão.
 */
export function CampoData({ valor, aoSalvar, className }: {
  valor?: string
  aoSalvar: (v: string | undefined) => void
  className?: string
}) {
  const [v, setV] = useState(valor ?? "")
  // valor novo vindo de fora (outro PC salvou): o campo acompanha (estado derivado da prop, padrão do React)
  const [valorAnterior, setValorAnterior] = useState(valor)
  if (valor !== valorAnterior) { setValorAnterior(valor); setV(valor ?? "") }
  const confirmar = () => { if ((v || undefined) !== (valor || undefined)) aoSalvar(v || undefined) }
  return (
    <input
      type="date"
      className={cn(campoBase, className)}
      value={v}
      onChange={e => setV(e.target.value)}
      onBlur={confirmar}
      onKeyDown={e => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
    />
  )
}

/** Cabeçalho de coluna clicável para ordenar (seta no ativo; aria-sort para leitor de tela). */
export function ThOrdenavel({ ativo, desc, onClick, children, className }: {
  ativo: boolean
  desc: boolean
  onClick: () => void
  children: ReactNode
  className?: string
}) {
  return (
    <th className={cn("cursor-pointer select-none hover:text-foreground", className)} aria-sort={ativo ? (desc ? "descending" : "ascending") : "none"}
      onClick={onClick} onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onClick() } }} tabIndex={0} title="Ordenar por esta coluna">
      {children}{ativo && <span className="ml-0.5" aria-hidden>{desc ? "▼" : "▲"}</span>}
    </th>
  )
}

export function CampoOpcao<T extends string>({ valor, opcoes, aoSalvar, className, vazio = "-" }: {
  valor?: T
  opcoes: readonly T[]
  aoSalvar: (v: T | undefined) => void
  className?: string
  vazio?: string
}) {
  return (
    <select
      className={cn(campoBase, "cursor-pointer", className)}
      value={valor ?? ""}
      onChange={e => aoSalvar((e.target.value || undefined) as T | undefined)}
    >
      <option value="">{vazio}</option>
      {opcoes.map(o => <option key={o} value={o}>{o}</option>)}
    </select>
  )
}

export function CampoLista({ valor, aoSalvar, placeholder, className }: {
  valor?: string[]
  aoSalvar: (v: string[]) => void
  placeholder?: string
  className?: string
}) {
  return (
    <CampoTexto
      className={className}
      placeholder={placeholder}
      valor={(valor ?? []).join(", ")}
      aoSalvar={t => aoSalvar(t.split(",").map(x => x.trim()).filter(Boolean))}
    />
  )
}

/**
 * Dinheiro na tela (30/11/2026): sempre em US$, com o R$ só no mouse (title). Recebe o valor e a
 * moeda (valor + moeda) ou o par já conhecido (usd/brl, ex.: RC com US$ do SAP e R$ da ME5A).
 * Sem câmbio do dia, mostra o R$ com o aviso "sem câmbio" (nunca inventa taxa). Conta em lib/format.
 */
export function ValorUsd({ valor, moeda, usd, brl, usdBrl, formatoUsd, fonteTaxa, className }: {
  valor?: number
  moeda?: string
  usd?: number
  brl?: number
  usdBrl?: number
  formatoUsd?: (n: number) => string
  /** nome do câmbio no title (padrão "PTAX do dia") */
  fonteTaxa?: string
  className?: string
}) {
  const d: DinheiroTela = valor !== undefined
    ? dinheiroNaMoeda(valor, moeda, usdBrl, formatoUsd, fonteTaxa)
    : dinheiroUsd({ usd, brl }, usdBrl, formatoUsd, fonteTaxa)
  return (
    <span className={className} title={d.titulo}>
      {d.texto}
      {d.semCambio && <span className="ml-1 rounded bg-[var(--selo-aviso-fundo)] px-1 text-3xs font-semibold whitespace-nowrap text-[var(--selo-aviso-texto-forte)]">sem câmbio</span>}
    </span>
  )
}

/** Kpi de dinheiro em US$ com o R$ no mouse; sem câmbio do dia, o R$ com o aviso "sem câmbio" (30/11/2026). */
export function KpiUsd({ rotulo, valor, moeda, usdBrl, detalhe, tom }: {
  rotulo: string
  valor: number
  moeda?: string
  usdBrl?: number
  detalhe?: ReactNode
  tom?: "padrao" | "alerta" | "perigo" | "ok"
}) {
  const d = dinheiroNaMoeda(valor, moeda, usdBrl)
  const aviso = d.semCambio ? <span className="font-semibold text-[var(--selo-aviso-texto-forte)]">sem câmbio do dia: valor em {moeda === "BRL" ? "R$" : moeda}</span> : null
  return (
    <Kpi rotulo={rotulo} valor={d.usd ?? valor} formato={d.usd !== null ? "usd" : moeda === "BRL" ? "brl" : "numero"} tom={tom} titulo={d.titulo}
      detalhe={aviso || detalhe ? <>{aviso}{aviso && detalhe ? " · " : null}{detalhe}</> : undefined} />
  )
}

/** Valor em R$ que veio como texto (formulário do Zeev) em US$ com o R$ no mouse; texto livre fica como veio. */
export function ValorReaisTexto({ texto, usdBrl, className }: { texto?: string; usdBrl?: number; className?: string }) {
  const n = numeroDeReais(texto)
  if (n === undefined) return <span className={className}>{texto || "-"}</span>
  return <ValorUsd className={className} valor={n} moeda="BRL" usdBrl={usdBrl} />
}
