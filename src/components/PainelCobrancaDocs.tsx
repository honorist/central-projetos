// Engenharia → Documentos como painel de cobrança (pedido do usuário, 05/11/2026: as listas aninhadas
// projeto → empresa → pessoa → documento eram difíceis de ler e o que dependia da empresa sumia no meio
// dos 147 de um fornecedor). Topo: números e o seletor empresa/fornecedores; quem segura mais (com Cobrar);
// idade por projeto em faixas; uma tabela só com filtros; os termos que criei numa linha.

import { useDeferredValue, useMemo, useState } from "react"
import { Mail, Search, X } from "lucide-react"
import { useCentral } from "@/store/useCentral"
import { useShallow } from "zustand/react/shallow"
import { DIAS_DOC_PARADO, docParado, documentosDoUsuario, hojeISO } from "@/lib/vinculos"
import { chaveDoc } from "@/lib/cobrados"
import { useHistoricoCobranca } from "@/lib/useHistoricoCobranca"
import { HistoricoCobranca } from "./HistoricoCobranca"
import { FAIXAS, ROTULO_FAIXA, ROTULO_PAPEL, idadePorProjeto, linhasDocs, rankingSegura, type Faixa, type LinhaDoc, type Papel } from "@/lib/documentosPainel"
import { useLembrado } from "@/lib/lembrar"
import { ir } from "@/lib/rota"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Kpi, Secao, Vazio } from "./comum"
import { BotaoAtualizar } from "./Atualizar"
import { DialogCobranca, DialogCobrancaProjeto } from "./Cobranca"
import { rotulo } from "@/lib/configPublica"
import { acharPessoa } from "@/lib/pessoas"

const COR_FAIXA: Record<Faixa, string> = { "0-7": "bg-[#9BC53D]", "7-15": "bg-[#FFD24D]", "15-30": "bg-[#F29B8C]", "30+": "bg-[var(--selo-perigo-texto)]" }
const corDias = (dias = 0) => (dias >= 30 ? "text-[var(--selo-perigo-texto)]" : dias >= 15 ? "text-[#C2410C]" : dias >= 7 ? "text-[#8A6100]" : "text-[var(--green-900)]")
// abas pelo papel de quem segura (30/11/2026): contratada criando x empresa verificando
type Lado = Exclude<Papel, "outras"> | "todos"

export function PainelCobrancaDocs() {
  const { projetos, snaps, cadastro } = useCentral(useShallow(s => ({ projetos: s.projetos, snaps: s.snaps, cadastro: s.pessoas })))
  const { meusDocs, docsAbertos } = useMemo(() => documentosDoUsuario(projetos, snaps.greendocs), [projetos, snaps.greendocs])
  const comigo = meusDocs.filter(d => d.bloco === "A")
  const termos = meusDocs.filter(d => d.bloco === "B")
  // apelidos do GreenDocs (outrosNomes no cadastro) viram uma pessoa só (30/11/2026)
  const linhas = useMemo(() => linhasDocs(comigo, docsAbertos, n => acharPessoa(n, cadastro)?.nome ?? n), [comigo, docsAbertos, cadastro])
  const [ladoLembrado, setLado] = useLembrado<string>("docs-lado", "verificando")
  // valores antigos lembrados neste PC: "forn" era fornecedor (criando); "empresa" e o resto, verificando
  const lado: Lado = ladoLembrado === "criando" || ladoLembrado === "forn" ? "criando" : ladoLembrado === "todos" ? "todos" : "verificando"
  const [filtro, setFiltro] = useState<{ quem?: string; projeto?: string; faixa?: Faixa; etapa?: string }>({})
  const [busca, setBusca] = useState("")
  const buscaAdiada = useDeferredValue(busca)
  const [cobrar, setCobrar] = useState<{ quem: string; papel: Papel } | null>(null)
  const [cobrarProjeto, setCobrarProjeto] = useState<string | null>(null)
  const { historicoDeVarios } = useHistoricoCobranca()

  if (!snaps.greendocs) return <Vazio acao={<BotaoAtualizar tarefa="greendocs" rotulo="Ler o GreenDocs" compacto />}>Ainda não há coleta do GreenDocs.</Vazio>

  const doLado = linhas.filter(l => lado === "todos" || l.papel === lado)
  const semGrupo = linhas.filter(l => l.papel === "outras")
  const sem = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
  const palavras = sem(buscaAdiada).split(/\s+/).filter(Boolean)
  const mostradas = doLado
    .filter(l => (!filtro.quem || l.quens.includes(filtro.quem)) && (!filtro.projeto || l.projeto === filtro.projeto) && (!filtro.faixa || l.faixa === filtro.faixa) && (!filtro.etapa || l.d.etapa === filtro.etapa))
    .filter(l => palavras.every(w => sem([l.d.item, l.d.titulo, l.d.etapa, l.d.comQuem, l.d.empresa, l.projeto].filter(Boolean).join(" ")).includes(w)))
    .sort((a, b) => (b.d.diasParado ?? 0) - (a.d.diasParado ?? 0))
  const ranking = rankingSegura(doLado)
  const maxN = ranking[0]?.n ?? 1
  const idades = idadePorProjeto(doLado)
  const etapas = [...new Set(doLado.map(l => l.d.etapa).filter(Boolean) as string[])].sort()
  const maisAntigo = Math.max(0, ...linhas.map(l => l.d.diasParado ?? 0))
  const algumFiltro = Object.values(filtro).some(Boolean) || !!busca
  const docsDe = (quem: string) => linhas.filter(l => l.quens.includes(quem))
  const parados = (papel: Papel) => linhas.filter(l => l.papel === papel && docParado(l.d)).length
  const paradosDe = (quem: string) => doLado.filter(l => l.quens.includes(quem) && docParado(l.d)).length

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="grid flex-1 grid-cols-2 gap-3 md:grid-cols-4">
          {/* qualquer idade, e quantos desses estão parados (a regra do "Docs parados" da Hoje), para não confundir os dois números (07/12/2026) */}
          <Kpi rotulo="Criando" valor={linhas.filter(l => l.papel === "criando").length} detalhe={`contratadas emitindo, qualquer idade · ${parados("criando")} parados ${DIAS_DOC_PARADO}+ dias`} />
          <Kpi rotulo="Verificando" valor={linhas.filter(l => l.papel === "verificando").length} tom={linhas.some(l => l.papel === "verificando") ? "alerta" : "ok"} detalhe={`${comigo.length} comigo para avaliar · ${parados("verificando")} parados ${DIAS_DOC_PARADO}+ dias`} />
          <Kpi rotulo="Termos que criei" valor={termos.length} detalhe="em aprovação" />
          <Kpi rotulo="Mais antigo" valor={maisAntigo} tom={maisAntigo >= 30 ? "perigo" : "padrao"} detalhe="dias parado" />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {([["criando", "Criando"], ["verificando", "Verificando"], ["todos", "Todos"]] as const).map(([v, t]) => (
          <button key={v} type="button" onClick={() => { setLado(v); setFiltro({}) }}
            className={cn("rounded-full border px-3 py-1 text-sm", lado === v ? "border-primary bg-primary text-primary-foreground font-semibold" : "text-muted-foreground hover:bg-accent")}>{t}</button>
        ))}
        {semGrupo.length > 0 && (
          <button type="button" className="rounded-full bg-[#FFF3CD] px-2 py-0.5 text-xs font-semibold text-[#8A6100] hover:underline" title={[...new Set(semGrupo.map(l => l.d.etapa ?? "sem etapa"))].join("\n")}
            onClick={() => { setLado("todos"); setFiltro(semGrupo[0].d.etapa ? { etapa: semGrupo[0].d.etapa } : {}) }}>{semGrupo.length} em etapa sem grupo</button>
        )}
        <span className="ml-auto"><BotaoAtualizar tarefa="greendocs" rotulo="Atualizar" compacto titulo="Lê o GreenDocs direto: comigo, termos que criei e documentos dos meus projetos" /></span>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Secao titulo="Quem segura mais">
          {ranking.length ? (
            <ul className="space-y-1.5 text-sm">
              {ranking.slice(0, 8).map(r => (
                <li key={r.quem} className="flex items-center gap-2">
                  <button type="button" className={cn("w-40 text-left hover:underline", filtro.quem === r.quem && "font-semibold text-primary")} title={`Ver os documentos de ${r.quem}${r.equipe.length ? `\nEquipe:${r.equipe.join(", ")}` : ""}`}
                    onClick={() => setFiltro(f => ({ ...f, quem: f.quem === r.quem ? undefined : r.quem }))}>
                    <span className="block truncate">{r.quem}</span>
                    {r.equipe.length > 0 && <span className="block truncate text-2xs font-normal text-muted-foreground">{r.equipe.slice(0, 3).join(", ")}{r.equipe.length > 3 && ` +${r.equipe.length - 3}`}</span>}
                  </button>
                  {/* reunião com as empresas (07/12/2026): em destaque o que está parado há 7+ dias (a regra da Hoje); o resto da barra é o em aberto */}
                  <div className="relative h-2.5 flex-1 overflow-hidden rounded-full bg-secondary" title={`${r.n} em aberto, ${paradosDe(r.quem)} parados há ${DIAS_DOC_PARADO} dias ou mais`}>
                    <div className="absolute inset-y-0 left-0 rounded-full bg-muted-foreground/25" style={{ width: `${Math.max(3, (r.n / maxN) * 100)}%` }} />
                    <div className={cn("absolute inset-y-0 left-0 rounded-full", COR_FAIXA[r.maxDias >= 30 ? "30+" : r.maxDias >= 15 ? "15-30" : r.maxDias >= 7 ? "7-15" : "0-7"])} style={{ width: `${(paradosDe(r.quem) / maxN) * 100}%` }} />
                  </div>
                  <span className="w-40 text-right text-xs tabular-nums"><b>{paradosDe(r.quem)}</b> parados de {r.n} · <span className={corDias(r.maxDias)}>{r.maxDias} d</span></span>
                  {r.quem !== "Comigo" && r.quem !== "Sem responsável" && (
                    <span className="flex flex-col items-end">
                      <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => setCobrar({ quem: r.quem, papel: r.papel })} title={`Email de cobrança para ${r.quem}`}><Mail className="size-3.5" />Cobrar</Button>
                      <HistoricoCobranca h={historicoDeVarios(docsDe(r.quem).map(l => chaveDoc(l.d)))} hoje={hojeISO()} />
                    </span>
                  )}
                </li>
              ))}
              {ranking.length > 8 && <li className="text-xs text-muted-foreground">+ {ranking.length - 8} com menos documentos</li>}
            </ul>
          ) : <p className="text-sm text-muted-foreground">Nada em aberto {lado === "criando" ? "sendo criado" : lado === "verificando" ? "em verificação" : ""}.</p>}
        </Secao>
        <Secao titulo="Idade por projeto">
          <div className="mb-2 flex flex-wrap gap-3 text-2xs text-muted-foreground">
            {FAIXAS.map(f => <span key={f} className="flex items-center gap-1"><span className={cn("inline-block size-2.5 rounded-sm", COR_FAIXA[f])} />{ROTULO_FAIXA[f]}</span>)}
          </div>
          {idades.length ? (
            <ul className="space-y-2 text-sm">
              {idades.map(i => (
                <li key={i.projeto}>
                  <div className="flex items-center gap-2">
                    <button type="button" className={cn("flex-1 text-left hover:underline", filtro.projeto === i.projeto && !filtro.faixa && "font-semibold text-primary")}
                      onClick={() => setFiltro(f => ({ ...f, projeto: f.projeto === i.projeto && !f.faixa ? undefined : i.projeto, faixa: undefined }))}>{i.projeto} <span className="text-muted-foreground">({i.total})</span></button>
                    <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => setCobrarProjeto(i.projeto)} title={`Um email para todos que seguram documento de ${i.projeto}`}><Mail className="size-3.5" />Cobrar</Button>
                  </div>
                  <div className="mt-0.5 flex h-3 overflow-hidden rounded-full bg-secondary">
                    {FAIXAS.filter(f => i.faixas[f]).map(f => (
                      <button key={f} type="button" title={`${i.faixas[f]} documento(s) ${ROTULO_FAIXA[f]}: clique para ver`} style={{ width: `${(i.faixas[f] / i.total) * 100}%` }}
                        className={cn("h-full hover:opacity-80", COR_FAIXA[f], filtro.projeto === i.projeto && filtro.faixa === f && "ring-2 ring-inset ring-foreground")}
                        onClick={() => setFiltro(x => ({ ...x, projeto: i.projeto, faixa: x.projeto === i.projeto && x.faixa === f ? undefined : f }))} />
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-muted-foreground">{lado === "verificando" ? "Os documentos em verificação aqui são só os comigo (sem projeto)." : "Nenhum documento em aberto."}</p>}
        </Secao>
      </div>

      <Secao titulo={`Documentos (${mostradas.length})`}>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <label className="flex h-8 min-w-64 flex-1 items-center gap-2 rounded-md border bg-background px-2">
            <Search className="size-4 text-muted-foreground" />
            <input className="h-full flex-1 bg-transparent text-sm outline-none" placeholder="Buscar documento, código, pessoa, empresa, projeto…" value={busca} onChange={e => setBusca(e.target.value)} />
          </label>
          <select className="h-8 rounded-md border bg-background px-2" value={filtro.projeto ?? ""} onChange={e => setFiltro(f => ({ ...f, projeto: e.target.value || undefined }))} aria-label="Projeto">
            <option value="">Todos os projetos</option>{[...new Set(doLado.map(l => l.projeto).filter(Boolean) as string[])].map(p => <option key={p}>{p}</option>)}
          </select>
          <select className="h-8 rounded-md border bg-background px-2" value={filtro.quem ?? ""} onChange={e => setFiltro(f => ({ ...f, quem: e.target.value || undefined }))} aria-label="Com quem">
            <option value="">Com qualquer um</option>{ranking.map(r => <option key={r.quem} value={r.quem}>{r.quem} ({r.n})</option>)}
          </select>
          <select className="h-8 max-w-56 rounded-md border bg-background px-2" value={filtro.etapa ?? ""} onChange={e => setFiltro(f => ({ ...f, etapa: e.target.value || undefined }))} aria-label="Etapa">
            <option value="">Qualquer etapa</option>{etapas.map(e => <option key={e}>{e}</option>)}
          </select>
          <select className="h-8 rounded-md border bg-background px-2" value={filtro.faixa ?? ""} onChange={e => setFiltro(f => ({ ...f, faixa: (e.target.value || undefined) as Faixa | undefined }))} aria-label="Idade">
            <option value="">Qualquer idade</option>{FAIXAS.map(f => <option key={f} value={f}>{ROTULO_FAIXA[f]}</option>)}
          </select>
          {algumFiltro && <Button size="sm" variant="ghost" className="h-8 text-xs" onClick={() => { setFiltro({}); setBusca("") }}><X className="size-3.5" />Limpar filtros</Button>}
        </div>
        {mostradas.length ? <TabelaParados linhas={mostradas} comPapel={lado === "todos"} /> : <p className="mt-2 text-sm text-muted-foreground">Nenhum documento com esses filtros.</p>}
      </Secao>

      {termos.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border bg-card px-4 py-2 text-xs">
          <span className="sobretitulo">Termos que criei</span>
          {termos.map(t => (
            <button key={`${t.item}|${t.rev}`} type="button" className="flex items-center gap-1.5 hover:underline" onClick={() => t.docId && ir(`/documentos/${t.docId}`)}
              title={`${t.titulo ?? ""}\n${t.etapa ?? ""}${t.comQuem ? ` com ${t.comQuem}` : ""}`}>
              <span className="font-mono">{t.item}</span>{t.tipo && <span className="text-muted-foreground">{t.tipo}</span>}
              <span className={cn("rounded-full px-1.5 font-bold tabular-nums", (t.diasParado ?? 0) >= 30 ? "bg-[var(--selo-perigo-texto)] text-white" : "bg-[#FFF3CD] text-[#8A6100]")}>{t.diasParado ?? 0} d</span>
            </button>
          ))}
        </div>
      )}

      {cobrar && (
        <DialogCobranca projeto={[...new Set(docsDe(cobrar.quem).map(l => l.projeto).filter(Boolean))].join(", ") || "seus projetos"}
          empresa={cobrar.papel === "criando" ? cobrar.quem : rotulo("sigla")} pessoas={cobrar.papel === "criando" ? [] : [cobrar.quem]}
          docs={docsDe(cobrar.quem).map(l => l.d)} onFechar={() => setCobrar(null)} />
      )}
      {cobrarProjeto && (() => {
        // o que a tela mostra para o projeto (respeita empresa / fornecedores / todos)
        const doProjeto = doLado.filter(l => l.projeto === cobrarProjeto)
        const daEmpresa = new Set(doProjeto.filter(l => l.comEmpresa).map(l => l.d))
        return <DialogCobrancaProjeto projeto={cobrarProjeto} docs={doProjeto.map(l => l.d)} comEmpresa={d => daEmpresa.has(d)} onFechar={() => setCobrarProjeto(null)} />
      })()}
    </div>
  )
}

const LIMITE = 200

function TabelaParados({ linhas, comPapel }: { linhas: LinhaDoc[]; comPapel: boolean }) {
  const [todos, setTodos] = useState(false)
  const mostrar = todos ? linhas : linhas.slice(0, LIMITE)
  return (
    <div className="mt-2 overflow-x-auto">
      <table className="w-full text-xs">
        <thead className="text-left text-3xs uppercase text-muted-foreground">
          <tr><th className="w-14 py-1">Idade</th>{comPapel && <th>Papel</th>}<th>Documento</th><th>Etapa</th><th>Com quem</th><th>Empresa</th><th>Projeto</th></tr>
        </thead>
        <tbody>
          {mostrar.map((l, i) => (
            <tr key={`${l.d.item}|${l.d.rev}|${i}`} className={cn("border-t align-top", l.d.docId && "cursor-pointer hover:bg-accent/50")} onClick={() => l.d.docId && ir(`/documentos/${l.d.docId}`)}>
              <td className={cn("py-1 font-bold tabular-nums", corDias(l.d.diasParado))}>{l.d.diasParado ?? 0} d</td>
              {comPapel && <td className="pr-2"><span className={cn("rounded px-1.5 text-3xs font-bold", l.papel === "criando" ? "bg-[var(--selo-info-fundo)] text-[var(--selo-info-texto)]" : l.papel === "verificando" ? "bg-[var(--green-100)] text-[var(--green-900)]" : "bg-[#FFF3CD] text-[#8A6100]")}>{ROTULO_PAPEL[l.papel]}</span></td>}
              <td className="pr-2"><span className="font-mono">{l.d.item}</span>{l.d.rev && <span className="text-muted-foreground"> rev {l.d.rev}</span>} <span className="font-medium">{l.d.titulo}</span></td>
              <td className="pr-2 text-muted-foreground">{l.d.etapa}</td>
              <td className="pr-2">{(l.papel === "criando" ? l.equipe : l.quens).join(", ")}</td>
              <td className="pr-2"><span className={cn("rounded px-1.5 text-3xs font-bold", l.comEmpresa ? "bg-[var(--marca-verde)] text-white" : "bg-[var(--selo-info-fundo)] text-[var(--selo-info-texto)]")}>{l.comEmpresa ? rotulo("sigla") : l.d.empresa}</span></td>
              <td className="text-muted-foreground">{l.projeto ?? "comigo"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {linhas.length > LIMITE && !todos && <button type="button" className="mt-2 text-xs text-primary hover:underline" onClick={() => setTodos(true)}>mostrar os outros {linhas.length - LIMITE}</button>}
    </div>
  )
}
