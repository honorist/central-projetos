// Texto do business case como documento: parágrafos com respiro, lista com marcador,
// "Rótulo: texto" em quadro de definição e tabela de verdade (cabeçalho, números à direita,
// linha de total em destaque). Nas atas, #tag e @Pessoa viram etiquetas clicáveis (rede de reuniões).

import { createContext, useContext, useMemo } from "react"
import { blocosDeTexto, type Bloco } from "@/lib/texto"
import { segmentar } from "@/lib/rede"
import { cn } from "@/lib/utils"

const numerico = (s: string) => /^(US\$|R\$)?\s*-?[\d.,]+\s*%?$/.test(s.trim()) && /\d/.test(s)

type AoClicar = (tipo: "tag" | "pessoa", valor: string) => void
const Etiquetas = createContext<{ conhecidos: string[]; aoClicar?: AoClicar } | null>(null)

/** Etiqueta da rede de reuniões: #tema em âmbar, @pessoa em azul. */
export function Etiqueta({ tipo, texto, onClick }: { tipo: "tag" | "pessoa"; texto: string; onClick?: () => void }) {
  return (
    <button type="button" onClick={onClick} disabled={!onClick}
      className={cn("mx-px inline rounded px-1 font-semibold leading-[inherit] transition-colors",
        tipo === "tag" ? "bg-[#FFF1C7] text-[#7A5600] hover:bg-[#FFE49A]" : "bg-[#E3ECFF] text-[#1D4ED8] hover:bg-[#C9DAFF]",
        !onClick && "cursor-default")}>
      {texto}
    </button>
  )
}

function Rico({ texto }: { texto: string }) {
  const ctx = useContext(Etiquetas)
  if (!ctx) return <>{texto}</>
  return <>{segmentar(texto, ctx.conhecidos).map((s, i) => s.tipo === "texto" ? <span key={i}>{s.texto}</span>
    : <Etiqueta key={i} tipo={s.tipo} texto={s.texto} onClick={ctx.aoClicar && (() => ctx.aoClicar!(s.tipo as "tag" | "pessoa", s.valor))} />)}</>
}

export function TextoLegivel({ texto, className, conhecidos, aoClicar }: { texto?: string; className?: string; conhecidos?: string[]; aoClicar?: AoClicar }) {
  const blocos = useMemo(() => blocosDeTexto(texto), [texto])
  const ctx = useMemo(() => (conhecidos ? { conhecidos, aoClicar } : null), [conhecidos, aoClicar])
  if (!blocos.length) return <p className="text-sm text-muted-foreground">-</p>
  return (
    <Etiquetas.Provider value={ctx}>
      <div className={cn("space-y-4 text-[15px] leading-7 text-foreground/90", className)}>
        {blocos.map((b, i) => <BlocoTexto key={i} b={b} />)}
      </div>
    </Etiquetas.Provider>
  )
}

function BlocoTexto({ b }: { b: Bloco }) {
  if (b.tipo === "p") return <p><Rico texto={b.texto} /></p>
  if (b.tipo === "lista") {
    return (
      <ul className="space-y-2">
        {b.itens.map((t, i) => (
          <li key={i} className="flex gap-3">
            <span className="mt-[0.7em] size-1.5 shrink-0 rounded-full bg-[var(--marca-verde-escuro)]" />
            <span><Rico texto={t} /></span>
          </li>
        ))}
      </ul>
    )
  }
  if (b.tipo === "campos") {
    return (
      <dl className="divide-y overflow-hidden rounded-lg border bg-muted/20">
        {b.itens.map((c, i) => (
          <div key={i} className="grid gap-x-5 gap-y-0.5 px-4 py-2.5 sm:grid-cols-[minmax(9rem,13rem)_1fr]">
            <dt className="text-sm font-semibold leading-7 text-foreground">{c.rotulo}</dt>
            <dd><Rico texto={c.texto} /></dd>
          </div>
        ))}
      </dl>
    )
  }
  const largura = Math.max(b.cabecalho?.length ?? 0, ...b.linhas.map(l => l.length))
  return (
    <div className="overflow-x-auto rounded-lg border">
      <table className="w-full text-sm leading-6">
        {b.cabecalho && (
          <thead>
            <tr className="border-b bg-muted/60 text-left text-xs uppercase tracking-wide text-muted-foreground">
              {b.cabecalho.map((c, i) => <th key={i} className={cn("px-3 py-2 font-semibold", i > 0 && numerico(b.linhas[0]?.[i] ?? "") && "text-right")}>{c}</th>)}
            </tr>
          </thead>
        )}
        <tbody>
          {b.linhas.map((l, i) => {
            const total = /^total/i.test(l[0] ?? "")
            // linha com menos colunas (a de total): a 1ª célula ocupa o que falta
            const falta = largura - l.length
            return (
              <tr key={i} className={cn("border-b align-top last:border-0", total ? "bg-muted/50 font-semibold" : "even:bg-muted/20")}>
                {l.map((c, j) => (
                  <td key={j} colSpan={j === 0 && falta > 0 ? falta + 1 : undefined}
                    className={cn("px-3 py-2", j > 0 && numerico(c) && "whitespace-nowrap text-right tabular-nums", j === 0 && !b.cabecalho && "font-semibold text-foreground")}>
                    {c}
                  </td>
                ))}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
