// Avisos de coleta (o que não foi verificado): botão ao lado do sino e a faixa da tela Configurar.
// Fica fora de Paineis.tsx para o cabeçalho não carregar as telas Hoje e Configurar junto (05/12/2026).

import { useState } from "react"
import { AlertTriangle } from "lucide-react"
import { useShallow } from "zustand/react/shallow"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { useCentral } from "@/store/useCentral"
import type { Fonte } from "@/lib/tipos"
import { diasEntre, hojeISO } from "@/lib/vinculos"
import { data } from "@/lib/format"
import { cn } from "@/lib/utils"
import { ir } from "@/lib/rota"
import { useLembrado } from "@/lib/lembrar"
import { nomesFonte } from "@/lib/configPublica"
import { BotaoAtualizar } from "./Atualizar"

/** Avisos de coleta (o que não foi verificado): a mesma conta serve ao botão do topo e à tela Configurar. */
function useAvisosColeta(): { login: Fonte[]; grupos: GrupoAviso[]; total: number } | null {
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
  const grupos = agruparAvisos(problemas, extras, disco)
  return { login, grupos, total: grupos.reduce((a, g) => a + g.itens.length, 0) }
}

function CorpoAvisos({ login, grupos, aberto, aoIr }: { login: Fonte[]; grupos: GrupoAviso[]; aberto?: boolean; aoIr?: () => void }) {
  return (
    <div className="space-y-2">
      {login.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-[var(--selo-perigo-texto)]/30 bg-[var(--selo-perigo-fundo)] p-3 text-sm text-[var(--selo-perigo-texto)]">
          <AlertTriangle className="size-5 shrink-0" />
          <p className="flex-1"><b>Sem acesso a {login.map(f => nomesFonte()[f]).join(", ")}:</b> a sessão venceu ou a senha foi recusada. Grave a senha de novo e atualize.
            {login.includes("zeev") && " No Zeev, se pedir o código do celular, rode o login manual (node login-manual.mjs na pasta do MCP Zeev)."}</p>
          <Button size="sm" onClick={() => { aoIr?.(); ir("/integracoes/senhas") }}>Gravar senha</Button>
        </div>
      )}
      <FaixaNaoVerificado grupos={grupos} sempreAberto={aberto} />
    </div>
  )
}

/** Na tela Configurar > Coletas os avisos continuam à vista; nas outras telas ficam no botão do topo. */
export function AlertasColeta() {
  const avisos = useAvisosColeta()
  return avisos ? <CorpoAvisos login={avisos.login} grupos={avisos.grupos} /> : null
}

/** Botão de avisos ao lado do sino (05/12/2026): o que não foi verificado saiu do meio das telas e abre aqui. */
export function AvisosTopo() {
  const avisos = useAvisosColeta()
  const [aberto, setAberto] = useState(false)
  if (!avisos) return null
  const grave = avisos.login.length > 0 || avisos.grupos.some(g => g.erro)
  return (
    <>
      <Button variant="ghost" size="sm" className="relative" onClick={() => setAberto(true)} aria-label={`Avisos: ${avisos.total}`}
        title={`${avisos.total} aviso(s) do que não foi verificado nas coletas`}>
        <AlertTriangle className={cn("size-4", grave ? "text-destructive" : "text-[var(--status-warning)]")} />
        <span className={cn("absolute -top-0.5 -right-0.5 min-w-4 rounded-full px-1 text-3xs font-bold leading-4 text-white tabular-nums", grave ? "bg-destructive" : "bg-[var(--status-warning)]")}>{avisos.total > 99 ? "99+" : avisos.total}</span>
      </Button>
      <Dialog open={aberto} onOpenChange={setAberto}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Avisos</DialogTitle>
            <DialogDescription>O que as coletas não conseguiram verificar. Os dados da tela podem estar desatualizados nesses sistemas.</DialogDescription>
          </DialogHeader>
          <CorpoAvisos login={avisos.login} grupos={avisos.grupos} aberto aoIr={() => setAberto(false)} />
        </DialogContent>
      </Dialog>
    </>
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
function FaixaNaoVerificado({ grupos, sempreAberto }: { grupos: GrupoAviso[]; sempreAberto?: boolean }) {
  const [lembrado, setAberto] = useLembrado("alertas-faixa-aberta", false)
  const aberto = sempreAberto || lembrado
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
        {!sempreAberto && <span className="ml-auto text-xs font-semibold text-muted-foreground">{aberto ? "esconder" : "ver detalhes"}</span>}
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
