// Painéis transversais: Hoje e Integrações (o Financeiro geral está em FinanceiroView.tsx).

import { useMemo } from "react"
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
import { AlertasColeta } from "./AvisosColeta"
import { Tabela } from "./tabela/Tabela"
import type { ColunaTabela } from "@/lib/tabela"


// --- Hoje -------------------------------------------------------------------

export function HojeView() {
  // 06/11/2026: à esquerda RCs, Zeev, GreenDocs e To-do; à direita a agenda.
  // 28/11/2026: no topo o painel executivo dos projetos; embaixo "O que pede ação" (RCs, Zeev, GreenDocs e
  // To-do numa lista só, com Cobrar, e as visões por pessoa e por sistema); à direita as paradas antes da agenda.
  return (
    <DuasColunas chave="central-hoje-direita" padrao={400}
      esquerda={
        <div className="space-y-4">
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
  const { status, conflitosArquivo, carregar } = useCentral(useShallow(s => ({ status: s.status, conflitosArquivo: s.conflitosArquivo, carregar: s.carregar })))
  // 4 abas (02/12/2026): a página tinha 12 seções empilhadas; cada aba tem a rota /integracoes/<aba>
  const aba = abaIntegracoes(sub)
  const falhas = (Object.keys(nomesFonte()) as Fonte[]).filter(f => status?.fontes[f] && !status.fontes[f]!.ok).length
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
        <TabelaFontes />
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

/** Uma linha por sistema: situação da última coleta, de quando é o dado, o que tem e o botão de atualizar. */
interface LinhaFonte { f: Fonte; s?: NonNullable<ReturnType<typeof useCentral.getState>["status"]>["fontes"][Fonte] }

function TabelaFontes() {
  const { status, snaps } = useCentral(useShallow(s => ({ status: s.status, snaps: s.snaps })))
  const linhas = useMemo<LinhaFonte[]>(() => (Object.keys(nomesFonte()) as Fonte[]).map(f => ({ f, s: status?.fontes[f] })), [status])
  const colunas = useMemo<ColunaTabela<LinhaFonte>[]>(() => {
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
    const situacao = ({ s }: LinhaFonte) => (!s ? "nunca coletado" : s.ok ? "ok" : "falhou")
    return [
      { id: "fonte", titulo: "Fonte", valor: l => nomesFonte()[l.f], classe: "font-semibold" },
      {
        id: "situacao", titulo: "Situação", valor: situacao, busca: l => `${situacao(l)} ${l.s?.erro ?? ""}`, filtro: true, agrupavel: true,
        exportar: l => (l.s && !l.s.ok ? l.s.erro ?? "falhou" : situacao(l)),
        celula: ({ s }) => !s ? <span className="text-muted-foreground">nunca coletado</span> : s.ok
          ? <span className="inline-flex items-center gap-1 text-[var(--marca-verde-escuro)]"><CheckCircle2 className="size-4" />ok</span>
          : <span className="inline-flex items-center gap-1 text-destructive"><AlertTriangle className="size-4" />{s.erro ?? "falhou"}</span>,
      },
      {
        id: "dado", titulo: "Dado de", valor: l => l.s?.data, descPrimeiro: true,
        celula: ({ s }) => s ? <>{data(s.data)} {s.data < hojeISO() && <Dias dias={diasEntre(s.data, hojeISO())} />}</> : "-",
      },
      { id: "coletado", titulo: "Coletado em", valor: l => l.s?.coletadoEm, descPrimeiro: true, classe: "text-xs text-muted-foreground", celula: ({ s }) => (s?.coletadoEm ? new Date(s.coletadoEm).toLocaleString("pt-BR") : "-") },
      { id: "conteudo", titulo: "Conteúdo", valor: l => contagem[l.f], classe: "text-xs" },
      {
        id: "atualizar", titulo: "Atualizar", valor: () => null,
        celula: ({ f }) => (
          <div className="flex flex-wrap items-center gap-2">
            <BotaoAtualizar tarefa={f} compacto titulo="Direto, sem o Claude: o serviço inteiro do sistema" />
            <EstadoExecucao tarefa={f} />
          </div>
        ),
      },
    ]
  }, [snaps])
  return <Tabela id="integracoes-fontes" nome="Fontes" linhas={linhas} colunas={colunas} chave={l => l.f} />
}

/** Barra das abas da Integrações: mesmo visual das abas do projeto; rola de lado no celular; setas ← → andam. */
function AbasIntegracoes({ ativa, falhas }: { ativa: AbaIntegracoes; falhas: number }) {
  const ids = ABAS_INTEGRACOES.map(a => a.id)
  return (
    <nav className="-mb-1 flex gap-x-1 overflow-x-auto overflow-y-hidden border-b whitespace-nowrap [scrollbar-width:none]" role="tablist" aria-label="Seções de Configurar"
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
