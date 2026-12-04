// Situação por frente no Resumo (04/12/2026): uma linha por frente, com a cor e o que dizer dela.
// A frente dos documentos abre aqui mesmo a lista das pastas da norma; as outras levam à aba onde se resolve.

import { useState } from "react"
import { ChevronDown, ChevronRight } from "lucide-react"
import type { Frente, IdFrente, NormaLida, TomFrente } from "@/lib/frentesProjeto"
import { ETAPAS_NORMA, type LinhaNorma, type SituacaoPasta } from "@/lib/normaProjeto"
import { data } from "@/lib/format"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Secao } from "../comum"

const COR: Record<TomFrente, string> = { ok: "bg-[var(--marca-verde)]", aviso: "bg-[var(--status-warning)]", perigo: "bg-[var(--status-danger)]", vazio: "bg-[var(--neutral-300)]" }
const DIZ: Record<TomFrente, string> = { ok: "em dia", aviso: "atenção", perigo: "precisa de ação", vazio: "sem dados" }
const SITUACAO: Record<SituacaoPasta, { texto: string; classe: string }> = {
  ok: { texto: "tem arquivo", classe: "text-[var(--marca-verde-escuro)]" },
  falta: { texto: "vazia, etapa já passou", classe: "font-bold text-[var(--selo-perigo-texto)]" },
  pendente: { texto: "vazia, etapa atual", classe: "text-[var(--selo-aviso-texto)]" },
  futuro: { texto: "etapa futura", classe: "text-muted-foreground" },
  nsa: { texto: "não se aplica", classe: "text-muted-foreground line-through" },
}

export function FrentesProjeto({ frentes, norma, naoSeAplica, aoMarcar, aoAbrir }: {
  frentes: Frente[]; norma: NormaLida | null
  /** Pastas da norma que o projeto não precisa ter. */
  naoSeAplica: string[]
  aoMarcar: (chaves: string[]) => void
  /** Leva à aba onde a frente se resolve; a dos documentos abre o detalhe aqui. */
  aoAbrir: (id: IdFrente) => void
}) {
  const [aberto, setAberto] = useState(false)
  return (
    <Secao titulo="Situação por frente">
      <ul className="cp-cascata divide-y">
        {frentes.map(f => {
          const docs = f.id === "documentos" && !!norma
          const clicavel = f.tom !== "vazio" || f.id === "tags"
          const Seta = docs && aberto ? ChevronDown : ChevronRight
          return (
            <li key={f.id}>
              <button type="button" disabled={!clicavel} aria-expanded={docs ? aberto : undefined}
                onClick={() => (docs ? setAberto(a => !a) : aoAbrir(f.id))}
                className={cn("flex w-full items-center gap-3 py-2.5 text-left text-sm", clicavel && "hover:bg-muted focus-visible:outline-2")}>
                <span aria-hidden className={cn("size-3 shrink-0 rounded-full", COR[f.tom])} />
                <span className="w-44 shrink-0 font-bold">{f.rotulo}<span className="sr-only">: {DIZ[f.tom]}</span></span>
                <span className={cn("min-w-0 flex-1", f.tom === "vazio" && "text-muted-foreground")}>{f.texto}</span>
                {clicavel && <Seta aria-hidden className="size-4 shrink-0 text-muted-foreground" />}
              </button>
              {docs && aberto && <PastasDaNorma linhas={norma!.linhas} naoSeAplica={naoSeAplica} aoMarcar={aoMarcar} aoAbrirPastas={() => aoAbrir("documentos")} />}
            </li>
          )
        })}
      </ul>
    </Secao>
  )
}

function PastasDaNorma({ linhas, naoSeAplica, aoMarcar, aoAbrirPastas }: { linhas: LinhaNorma[]; naoSeAplica: string[]; aoMarcar: (c: string[]) => void; aoAbrirPastas: () => void }) {
  const alternar = (chave: string) => aoMarcar(naoSeAplica.includes(chave) ? naoSeAplica.filter(c => c !== chave) : [...naoSeAplica, chave])
  return (
    <div className="mb-3 ml-6 rounded-lg border bg-muted/40 p-3">
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-xs uppercase text-muted-foreground">
            <tr><th className="py-1">Etapa</th><th>Pasta</th><th>Situação</th><th className="text-right">Arquivos</th><th>Mais recente</th><th /></tr>
          </thead>
          <tbody>
            {ETAPAS_NORMA.flatMap(etapa => linhas.filter(l => l.etapa === etapa).map((l, i) => (
              <tr key={l.chave} className="border-t align-top">
                <td className="py-1.5 pr-2 text-xs font-semibold text-muted-foreground">{i === 0 ? etapa : ""}</td>
                <td className="pr-2"><span className="font-mono text-xs">{l.chave.replace("/", ".")}</span> {l.rotulo}</td>
                <td className={cn("pr-2 text-xs", SITUACAO[l.situacao].classe)}>{l.origem ? "feito no EngV10" : SITUACAO[l.situacao].texto}</td>
                <td className="text-right tabular-nums">{l.arquivos || "-"}</td>
                <td className="whitespace-nowrap pl-3 text-xs text-muted-foreground">{l.ultimo ? data(l.ultimo) : ""}</td>
                <td className="text-right">
                  {(l.situacao === "nsa" || !l.arquivos) && !l.origem && (
                    <button type="button" className="text-xs underline hover:text-primary" onClick={() => alternar(l.chave)}>
                      {l.situacao === "nsa" ? "voltar a contar" : "não se aplica"}
                    </button>
                  )}
                </td>
              </tr>
            )))}
          </tbody>
        </table>
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">A Central confere se há arquivo em cada pasta do projeto. O conteúdo do arquivo não é lido.</p>
        <Button variant="ghost" size="sm" onClick={aoAbrirPastas}>abrir as pastas</Button>
      </div>
    </div>
  )
}
