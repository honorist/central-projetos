import { useEffect, useRef, useState } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import * as api from "@/lib/api"
import { mudancaDaEquipe, valorDoHistorico, versoesParaComparar } from "@/lib/historicoProjeto"
import type { Projeto } from "@/lib/tipos"
import { useCentral } from "@/store/useCentral"
import { Carregando, Secao, Vazio } from "../comum"

/** "2026-10-24T12-47-01-507Z" (nome do arquivo em _versoes) -> ISO de verdade. */
const isoDaVersao = (v: string) => v.replace(/^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z$/, "$1T$2:$3:$4.$5Z")
const CARIMBOS = new Set(["id", "criadoEm", "atualizadoEm"])

/** Campos que diferem entre duas versões (sem os carimbos), com o valor de cada lado. */
function diferencas(antes: Record<string, unknown>, depois: Record<string, unknown>) {
  return [...new Set([...Object.keys(antes), ...Object.keys(depois)])]
    .filter(k => !CARIMBOS.has(k) && JSON.stringify(antes[k]) !== JSON.stringify(depois[k]))
    .map(k => ({ campo: k, de: antes[k], para: depois[k] }))
}

type ItemVersao = { versao: string; tamanho: number }

/**
 * Histórico do projeto: as versões anteriores guardadas pelo servidor (dados/_versoes, as 20 últimas).
 * A lista chega sem os registros; ao abrir uma versão, a tela lê ela e a seguinte e mostra o que mudou,
 * com "Restaurar" que grava a versão antiga como uma nova.
 */
export function HistoricoProjeto({ p }: { p: Projeto }) {
  // outro projeto começa do zero (lista, abertas e versões lidas)
  return <HistoricoDoProjeto key={p.id} p={p} />
}

function HistoricoDoProjeto({ p }: { p: Projeto }) {
  const salvar = useCentral(s => s.salvar)
  const pessoas = useCentral(s => s.pessoas)
  const [versoes, setVersoes] = useState<ItemVersao[] | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [abertas, setAbertas] = useState<Set<string>>(() => new Set())
  const [registros, setRegistros] = useState<Map<string, Projeto>>(() => new Map())
  // versões já pedidas ao servidor (cada cópia é imutável: o nome é a data dela)
  const pedidas = useRef(new Set<string>())
  useEffect(() => {
    let vivo = true
    api.versoesDe("projetos", p.id).then(v => { if (vivo) { setVersoes(v); setErro(null) } }).catch(e => { if (vivo) setErro((e as Error).message) })
    return () => { vivo = false }
  }, [p.id, p.atualizadoEm])
  // lê o que falta das versões abertas (também quando uma edição nova empurra a lista)
  useEffect(() => {
    if (!versoes) return
    const faltam = new Set<string>()
    versoes.forEach((v, i) => {
      if (!abertas.has(v.versao)) return
      for (const n of versoesParaComparar(versoes, i)) if (!pedidas.current.has(n)) faltam.add(n)
    })
    for (const n of faltam) {
      pedidas.current.add(n)
      api.versaoDe<Projeto>("projetos", p.id, n)
        .then(r => setRegistros(m => new Map(m).set(n, r)))
        .catch(e => {
          pedidas.current.delete(n)
          setAbertas(a => { const b = new Set(a); b.delete(n); return b })
          toast.error(`Não deu para ler esta versão: ${(e as Error).message}`)
        })
    }
  }, [versoes, abertas, p.id])
  if (erro) return <Vazio>Não deu para ler o histórico: {erro}</Vazio>
  if (!versoes) return <Carregando tipo="tabela" rotulo="Carregando o histórico" />
  if (!versoes.length) return <Vazio>Nenhuma versão anterior ainda: a primeira entra na próxima edição de qualquer campo.</Vazio>
  return (
    <ListaHistorico p={p} versoes={versoes} abertas={abertas} registros={registros} pessoas={pessoas}
      aoAbrir={v => setAbertas(a => { const b = new Set(a); if (b.has(v)) b.delete(v); else b.add(v); return b })}
      aoRestaurar={r => salvar("projetos", { ...r, id: p.id, criadoEm: p.criadoEm, atualizadoEm: p.atualizadoEm })} />
  )
}

/** A lista de versões; só a aberta (com ela e a seguinte já lidas) mostra o que mudou e o Restaurar. */
export function ListaHistorico({ p, versoes, abertas, registros, pessoas, aoAbrir, aoRestaurar }: {
  p: Projeto
  versoes: ItemVersao[]
  abertas: Set<string>
  registros: Map<string, Projeto>
  pessoas: { id: string; nome: string }[]
  aoAbrir: (versao: string) => void
  aoRestaurar: (registro: Projeto) => void
}) {
  return (
    <Secao titulo={`Histórico (${versoes.length} versões anteriores)`} acao={<span className="text-xs text-muted-foreground">o servidor guarda as 20 últimas; restaurar grava a antiga como nova versão</span>}>
      <ol className="space-y-2">
        {versoes.map((v, i) => {
          const aberta = abertas.has(v.versao)
          const registro = registros.get(v.versao)
          // cada versão é comparada com a que veio depois dela (a mais nova, com o projeto como está hoje)
          const seguinte = i === 0 ? p : registros.get(versoes[i - 1].versao)
          const lida = aberta && registro && seguinte
          const difs = lida ? diferencas(registro as unknown as Record<string, unknown>, seguinte as unknown as Record<string, unknown>) : []
          const quando = new Date(isoDaVersao(v.versao))
          return (
            <li key={v.versao} className="rounded-lg border bg-card p-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <b className="tabular-nums">{Number.isNaN(quando.getTime()) ? v.versao : quando.toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}</b>
                <span className="text-xs text-muted-foreground tabular-nums">{Math.max(1, Math.round(v.tamanho / 1024))} KB</span>
                {lida && <span className="text-xs text-muted-foreground">{difs.length ? `${difs.length} campo(s) mudaram depois desta versão` : "igual à seguinte"}</span>}
                <div className="ml-auto flex gap-2">
                  {lida && (
                    <Button size="sm" variant="outline" title="Grava esta versão como a atual (a de agora vai para o histórico)"
                      onClick={() => aoRestaurar(registro)}>Restaurar esta versão</Button>
                  )}
                  <Button size="sm" variant="ghost" aria-expanded={aberta} onClick={() => aoAbrir(v.versao)}>{aberta ? "Fechar" : "Abrir"}</Button>
                </div>
              </div>
              {aberta && !lida && <p className="mt-2 text-xs text-muted-foreground">Lendo esta versão…</p>}
              {lida && difs.length > 0 && (
                <ul className="mt-2 space-y-0.5 text-xs">
                  {difs.map(d => (
                    <li key={d.campo} className="flex flex-wrap gap-1">
                      <span className="w-32 shrink-0 font-semibold text-muted-foreground">{d.campo}</span>
                      {d.campo === "equipe" ? (
                        <span className="min-w-0 flex-1 font-semibold">{mudancaDaEquipe(d.de, d.para, pessoas)}</span>
                      ) : (
                        <>
                          <span className="max-w-[40ch] truncate" title={valorDoHistorico(d.de)}>{valorDoHistorico(d.de)}</span>
                          <span className="text-muted-foreground">→</span>
                          <span className="max-w-[40ch] truncate font-semibold" title={valorDoHistorico(d.para)}>{valorDoHistorico(d.para)}</span>
                        </>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          )
        })}
      </ol>
    </Secao>
  )
}
