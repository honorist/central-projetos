// Painéis transversais: Hoje e Integrações (o Financeiro geral está em FinanceiroView.tsx).

import { AlertTriangle, CheckCircle2, RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useCentral } from "@/store/useCentral"
import { useShallow } from "zustand/react/shallow"
import type { Fonte } from "@/lib/tipos"
import { diasEntre, documentosDoUsuario, hojeISO } from "@/lib/vinculos"
import { data } from "@/lib/format"
import { cn } from "@/lib/utils"
import { Dias, Secao, Vazio } from "./comum"
import { ir } from "@/lib/rota"
import { ABAS_INTEGRACOES, abaIntegracoes, type AbaIntegracoes } from "@/lib/abasIntegracoes"
import { BotaoAtualizar, EstadoExecucao, PainelAtualizacao } from "./Atualizar"
import { SecaoPonte } from "./PontePainel"
import { useLembrado } from "@/lib/lembrar"
import { CalendarioLateral } from "./AgendaEmails"
import { DuasColunas } from "./Colunas"
import { ListaDocs } from "./TabelasDocs"
import { SenhasSistemas } from "./Credenciais"
import { UsuariosPainel } from "./acesso/UsuariosPainel"
import { UsoIa } from "./UsoIa"
import { AuditoriaLista, PainelDiagnostico, PainelFixados, PainelPcs, SaudeIntegracoes } from "./PaineisNovos"
import { PainelProjetosHoje } from "./PainelProjetosHoje"
import { PainelAcoesHoje } from "./PainelAcoesHoje"
import { ParadasGerais } from "./ParadasGerais"
import { TendenciaCarteira } from "./TendenciaCarteira"
import { nomesFonte } from "@/lib/configPublica"


export function AlertasColeta() {
  const { status } = useCentral(useShallow(s => ({ status: s.status })))
  if (!status) return null
  const hoje = hojeISO()
  const problemas = (Object.keys(nomesFonte()) as Fonte[]).flatMap(f => {
    const s = status.fontes[f]
    if (!s) return f === "engv10" ? [] : [`${nomesFonte()[f]}: nunca coletado`]
    if (!s.ok) {
      const ultimo = s.semDadoBom ? "Ainda não há dado bom" : `Último dado bom de ${data(s.data)}`
      return [`${nomesFonte()[f]}: falhou (${s.erro ?? "sem detalhe"}). ${ultimo}`]
    }
    if (s.data < hoje) return [`${nomesFonte()[f]}: dado de ${data(s.data)} (${diasEntre(s.data, hoje)} dias)`]
    return []
  })
  const extras = status.rotina?.alertas ?? []
  // disco do OneDrive sem responder a tempo: a tela segue rápida (vem da memória), mas é o sinal de olhar a CPU do OneDrive
  const disco = (status.disco?.lentoUltimos5min ?? 0) > 0
    ? [`Disco do OneDrive lento: ${status.disco!.lentoUltimos5min} resposta(s) vieram da memória nos últimos 5 min. Veja a CPU do OneDrive (README, "OneDrive trava o disco").`]
    : []
  // sessão vencida ou senha recusada: o aviso vem em destaque, com o atalho para a senha
  const login = (Object.keys(nomesFonte()) as Fonte[]).filter(f => /login|sess[aã]o|senha|credencia|401|recus/i.test(status.fontes[f]?.erro ?? ""))
  if (!problemas.length && !extras.length && !disco.length) return null
  return (
    <div className="space-y-2">
      {login.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-[var(--selo-perigo-texto)]/30 bg-[var(--selo-perigo-fundo)] p-3 text-sm text-[var(--selo-perigo-texto)]">
          <AlertTriangle className="size-5 shrink-0" />
          <p className="flex-1"><b>Sem acesso a {login.map(f => nomesFonte()[f]).join(", ")}:</b> a sessão venceu ou a senha foi recusada. Grave a senha de novo e atualize.
            {login.includes("zeev") && " No Zeev, se pedir o código do celular, rode o login manual (node login-manual.mjs na pasta do MCP Zeev)."}</p>
          <Button size="sm" onClick={() => ir("/integracoes/senhas")}>Gravar senha</Button>
        </div>
      )}
      <FaixaNaoVerificado grupos={agruparAvisos(problemas, extras, disco)} />
    </div>
  )
}

/** Grupo de avisos de um sistema: "Coleta" junta os dados velhos; falha fica vermelha. */
interface GrupoAviso { sistema: string; itens: string[]; erro: boolean }
function agruparAvisos(problemas: string[], extras: string[], disco: string[]): GrupoAviso[] {
  const grupos = new Map<string, GrupoAviso>()
  const pôr = (sistema: string, texto: string, erro = false) => {
    const g = grupos.get(sistema) ?? { sistema, itens: [], erro: false }
    g.itens.push(texto); g.erro ||= erro
    grupos.set(sistema, g)
  }
  // dados velhos de vários sistemas viram uma linha só em "Coleta"
  const velhos = problemas.filter(t => /: dado de /.test(t))
  if (velhos.length) {
    const dataTxt = /: (dado de .*)$/.exec(velhos[0])?.[1] ?? ""
    const mesmaData = velhos.every(t => t.endsWith(dataTxt))
    pôr("Coleta", mesmaData ? `${velhos.map(t => t.split(":")[0]).join(", ")}: ${dataTxt}` : velhos.join("; "))
  }
  for (const t of problemas.filter(t => !/: dado de /.test(t))) pôr(t.split(":")[0], t.slice(t.indexOf(":") + 1).trim(), true)
  for (const t of extras) { const i = t.indexOf(":"); pôr(i > 0 && i < 20 ? t.slice(0, i) : "Outros", i > 0 && i < 20 ? t.slice(i + 1).trim() : t) }
  for (const t of disco) pôr("OneDrive", t.replace(/^Disco do OneDrive lento:\s*/, "Disco lento: "))
  return [...grupos.values()].sort((a, b) => Number(b.erro) - Number(a.erro))
}

/** "Não verificado" numa faixa fina: total e uma etiqueta por sistema; o clique abre os avisos agrupados. */
function FaixaNaoVerificado({ grupos }: { grupos: GrupoAviso[] }) {
  const [aberto, setAberto] = useLembrado("alertas-faixa-aberta", false)
  const total = grupos.reduce((a, g) => a + g.itens.length, 0)
  return (
    <div className="overflow-hidden rounded-xl border border-[var(--status-warning)]/60 border-l-4 border-l-[var(--status-warning)] bg-card">
      <button type="button" onClick={() => setAberto(!aberto)} aria-expanded={aberto}
        className="flex w-full flex-wrap items-center gap-2 px-3 py-2 text-left hover:bg-[var(--selo-aviso-fundo)]/40">
        <AlertTriangle className="size-4 text-[var(--status-warning)]" />
        <b className="text-sm">Não verificado</b>
        <span className="text-xs text-muted-foreground">{total} aviso{total === 1 ? "" : "s"}</span>
        {grupos.map(g => (
          <span key={g.sistema} className={cn("rounded-full px-2 py-0.5 text-2xs font-extrabold", g.erro ? "bg-[var(--selo-perigo-fundo)] text-[var(--selo-perigo-texto)]" : "bg-[var(--selo-aviso-fundo)] text-[var(--selo-aviso-texto-forte)]")}>
            {g.sistema} {g.itens.length}
          </span>
        ))}
        <span className="ml-auto text-xs font-semibold text-muted-foreground">{aberto ? "esconder" : "ver detalhes"}</span>
      </button>
      {aberto && (
        <div className="border-t border-[var(--status-warning)]/30 px-3 py-1">
          {grupos.map(g => (
            <div key={g.sistema} className="grid grid-cols-1 gap-x-4 gap-y-1 border-b border-dashed border-border py-2 last:border-0 sm:grid-cols-[120px_1fr]">
              <div className="text-xs font-bold">
                {g.sistema}
                {g.sistema === "Coleta" && <div className="mt-1"><BotaoAtualizar tarefa="tudo" rotulo="Atualizar tudo" compacto /></div>}
              </div>
              <ul className="ml-4 list-disc text-xs leading-relaxed text-[var(--marca-carvao)]">{g.itens.map(t => <li key={t}>{t}</li>)}</ul>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

// --- Hoje -------------------------------------------------------------------

export function HojeView() {
  // 06/11/2026: à esquerda RCs, Zeev, GreenDocs e To-do; à direita a agenda.
  // 28/11/2026: no topo o painel executivo dos projetos; embaixo "O que pede ação" (RCs, Zeev, GreenDocs e
  // To-do numa lista só, com Cobrar, e as visões por pessoa e por sistema); à direita as paradas antes da agenda.
  return (
    <DuasColunas chave="central-hoje-direita" padrao={400}
      esquerda={
        <div className="space-y-4">
          <AlertasColeta />
          <PainelProjetosHoje />
          <TendenciaCarteira />
          <PainelFixados />
          <PainelAcoesHoje />
        </div>
      }
      direita={<div className="space-y-4"><ParadasGerais /><CalendarioLateral /></div>}
    />
  )
}

/** Painel "GreenDocs: comigo e termos que criei" (tela Hoje e aba Documentos). */
export function ConteudoMeusDocs() {
  const { projetos, snaps } = useCentral(useShallow(s => ({ projetos: s.projetos, snaps: s.snaps })))
  const { meusDocs } = documentosDoUsuario(projetos, snaps.greendocs)
  if (!meusDocs.length) return <Vazio>{snaps.greendocs ? "Nada com você nem termo seu em aberto." : "Sem coleta do GreenDocs ainda."}</Vazio>
  return (
    <div className="space-y-3">
      {([["A", "Comigo para avaliar"], ["B", "Termos que criei"]] as const).map(([b, rotulo]) => {
        const lista = meusDocs.filter(d => d.bloco === b)
        return lista.length ? (
          <div key={b}>
            <p className="sobretitulo mb-1">{rotulo} ({lista.length})</p>
            <ListaDocs docs={lista} />
          </div>
        ) : null
      })}
    </div>
  )
}

// --- Integrações --------------------------------------------------------------

export function IntegracoesView({ sub }: { sub?: string }) {
  const { status, snaps, conflitosArquivo, carregar } = useCentral(useShallow(s => ({ status: s.status, snaps: s.snaps, conflitosArquivo: s.conflitosArquivo, carregar: s.carregar })))
  // 4 abas (02/12/2026): a página tinha 12 seções empilhadas; cada aba tem a rota /integracoes/<aba>
  const aba = abaIntegracoes(sub)
  const falhas = (Object.keys(nomesFonte()) as Fonte[]).filter(f => status?.fontes[f] && !status.fontes[f]!.ok).length
  const contagem: Record<Fonte, string> = {
    sap: snaps.sap ? `${snaps.sap.peps.length} PEPs, ${snaps.sap.rcs.length} RCs` : "",
    zeev: snaps.zeev ? `${snaps.zeev.solicitacoes.length} solicitações, ${snaps.zeev.tarefas.length} tarefas` : "",
    greendocs: snaps.greendocs ? `${snaps.greendocs.itens.length} itens pendentes` : "",
    alocados: snaps.alocados ? `${snaps.alocados.projetos.length} atividades, ${snaps.alocados.backlog.length} no backlog` : "",
    engv10: snaps.engv10 ? `${snaps.engv10.fasts.length} FASTs` : "",
    outlook: snaps.outlook ? `${snaps.outlook.emails.length} emails importantes, ${snaps.outlook.agenda.length} compromissos` : "",
    rainbow: snaps.rainbow ? `${snaps.rainbow.contratos.length} contratos, ${snaps.rainbow.contratos.flatMap(c => c.empresas).flatMap(e => e.pendencias).length} documentos pendentes` : "",
    demandas: snaps.demandas ? `${snaps.demandas.demandas.length} demandas e notas` : "",
    cronogramas: snaps.cronogramas ? `${snaps.cronogramas.arquivos.length} cronogramas na pasta, ${Object.keys(snaps.cronogramas.resumos).length} lidos${snaps.cronogramas.pc ? ` no ${snaps.cronogramas.pc}` : ""}` : "",
  }
  return (
    <div className="space-y-4">
      <AbasIntegracoes ativa={aba} falhas={falhas} />
      {aba === "coletas" && (<>
      <AlertasColeta />
      <Secao titulo="Atualizar" acao={<BotaoAtualizar tarefa="tudo" rotulo="Atualizar tudo" variante="default" titulo="Todos os sistemas ao mesmo tempo" />}>
        <PainelAtualizacao />
        <p className="mt-2 text-xs text-muted-foreground">
          Um coletor por sistema, todos direto (sem o Claude) e só leitura. Sistemas diferentes rodam juntos; o mesmo sistema clicado de novo entra na fila.
          O SAP abre 3 janelas próprias (loga sozinho se precisar) e fecha no fim. O Zeev usa a sessão do login manual
          (node login-manual.mjs na pasta do MCP do Zeev, mcps.zeev da configuração, quando ela vencer).
        </p>
      </Secao>
      <Secao titulo="Fontes" acao={<Button variant="outline" size="sm" onClick={carregar}><RefreshCw className="size-4" />Recarregar</Button>}>
        <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-xs uppercase text-muted-foreground"><tr><th className="py-1">Fonte</th><th>Situação</th><th>Dado de</th><th>Coletado em</th><th>Conteúdo</th><th>Atualizar</th></tr></thead>
          <tbody>
            {(Object.keys(nomesFonte()) as Fonte[]).map(f => {
              const s = status?.fontes[f]
              return (
                <tr key={f} className="border-t">
                  <td className="py-1.5 font-semibold">{nomesFonte()[f]}</td>
                  <td>{!s ? <span className="text-muted-foreground">nunca coletado</span> : s.ok
                    ? <span className="inline-flex items-center gap-1 text-[var(--marca-verde-escuro)]"><CheckCircle2 className="size-4" />ok</span>
                    : <span className="inline-flex items-center gap-1 text-destructive"><AlertTriangle className="size-4" />{s.erro ?? "falhou"}</span>}</td>
                  <td>{s ? <>{data(s.data)} {s.data < hojeISO() && <Dias dias={diasEntre(s.data, hojeISO())} />}</> : "-"}</td>
                  <td className="text-xs text-muted-foreground">{s?.coletadoEm ? new Date(s.coletadoEm).toLocaleString("pt-BR") : "-"}</td>
                  <td className="text-xs">{contagem[f]}</td>
                  <td className="py-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <BotaoAtualizar tarefa={f} compacto titulo="Direto, sem o Claude: o serviço inteiro do sistema" />
                      <EstadoExecucao tarefa={f} />
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
        </div>
      </Secao>
      <Secao titulo="Saúde das coletas" acao={<span className="text-xs text-muted-foreground">coleta automática às 8h e às 13h; falha que não é de senha tenta de novo em 10 min</span>}>
        <SaudeIntegracoes />
      </Secao>
      </>)}
      {aba === "ponte" && (<>
      <SecaoPonte />
      <Secao titulo="Os PCs da Central" acao={<span className="text-xs text-muted-foreground">cada PC se registra a cada 5 min na pasta compartilhada</span>}>
        <PainelPcs />
      </Secao>
      <Secao titulo="Este PC" acao={<span className="text-xs text-muted-foreground">o que está instalado e o que falta para a Central rodar aqui; o resultado fica em dados/_pcs</span>}>
        <PainelDiagnostico />
      </Secao>
      </>)}
      {aba === "acesso" && (<>
      <Secao titulo="Senhas dos sistemas">
        <SenhasSistemas />
      </Secao>
      {/* só o master vê (o painel confere quem está logado) */}
      <UsuariosPainel />
      </>)}
      {aba === "registro" && (<>
      <Secao titulo="IA: qual é usada e o uso de hoje (Groq grátis)">
        <UsoIa />
      </Secao>
      <Secao titulo="O que a Central fez fora dela">
        <AuditoriaLista />
      </Secao>
      {(conflitosArquivo.length > 0 || (status?.conflitos?.length ?? 0) > 0) && (
        <Secao titulo="Cópias de conflito do OneDrive">
          <p className="mb-2 text-sm text-muted-foreground">O OneDrive criou estas cópias porque o mesmo arquivo foi salvo em dois PCs ao mesmo tempo. Compare e apague a que não vale, na pasta dados. Nos snapshots, isso acontece quando os dois PCs coletam juntos: deixe a tarefa de coleta num PC só (instalar-tarefas.ps1 -SemColeta no outro).</p>
          <ul className="list-disc pl-5 font-mono text-xs">
            {conflitosArquivo.map(c => <li key={c.colecao + c.arquivo}>dados/{c.colecao}/{c.arquivo}{c.erro && ` (${c.erro})`}</li>)}
            {(status?.conflitos ?? []).map(c => <li key={c.fonte + c.arquivo}>dados/integracoes/{c.fonte}/{c.arquivo}</li>)}
          </ul>
        </Secao>
      )}
      </>)}
    </div>
  )
}

/** Barra das abas da Integrações: mesmo visual das abas do projeto; rola de lado no celular; setas ← → andam. */
function AbasIntegracoes({ ativa, falhas }: { ativa: AbaIntegracoes; falhas: number }) {
  const ids = ABAS_INTEGRACOES.map(a => a.id)
  return (
    <nav className="-mb-1 flex gap-x-1 overflow-x-auto overflow-y-hidden border-b whitespace-nowrap [scrollbar-width:none]" role="tablist" aria-label="Seções da Integrações"
      onKeyDown={e => {
        if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return
        e.preventDefault()
        const prox = ids[(ids.indexOf(ativa) + (e.key === "ArrowRight" ? 1 : ids.length - 1)) % ids.length]
        ir(`/integracoes/${prox}`)
        requestAnimationFrame(() => document.getElementById(`aba-int-${prox}`)?.focus())
      }}>
      {ABAS_INTEGRACOES.map(a => (
        <button key={a.id} id={`aba-int-${a.id}`} type="button" role="tab" aria-selected={ativa === a.id} tabIndex={ativa === a.id ? 0 : -1} onClick={() => ir(`/integracoes/${a.id}`)}
          className={cn("-mb-px inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-sm font-semibold transition-colors",
            ativa === a.id ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")}>
          {a.rotulo}
          {a.id === "coletas" && falhas > 0 && <span className="rounded-full bg-[var(--selo-perigo-fundo)] px-1.5 text-2xs font-bold text-[var(--selo-perigo-texto)]" title={`${falhas} fonte(s) com falha`}>{falhas}</span>}
        </button>
      ))}
    </nav>
  )
}
