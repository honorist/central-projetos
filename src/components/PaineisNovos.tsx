// Painéis que se somam às telas existentes: os fixados (Hoje), as RCs paradas por
// liberador (Financeiro), os PCs, o diagnóstico, a saúde das coletas e a auditoria (Integrações).

import { useEffect, useState } from "react"
import { AlertTriangle, CheckCircle2, HelpCircle, Loader2, Pin, Stethoscope, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useCentral } from "@/store/useCentral"
import { useShallow } from "zustand/react/shallow"
import * as api from "@/lib/api"
import { useSerieSap } from "@/lib/useSerieSap"
import { paradasPorLiberador, rcsParadas } from "@/lib/sap-serie"
import { hojeISO } from "@/lib/vinculos"
import { data, formatValor } from "@/lib/format"
import { ir } from "@/lib/rota"
import { rotaRc } from "@/lib/links"
import { cn } from "@/lib/utils"
import { usePolling } from "@/lib/usePolling"
import { Carregando, Vazio } from "./comum"
import { NomePessoa } from "./NomePessoa"
import { nomesFonte } from "@/lib/configPublica"

// --- Os PCs da Central -------------------------------------------------------------------

const FONTES_PC = ["sap", "zeev", "greendocs", "alocados", "engv10", "outlook", "rainbow"] as const
const haQuanto = (agora: number, iso?: string | null) => {
  if (!iso) return "-"
  const min = Math.round((agora - Date.parse(iso)) / 60000)
  return min < 60 ? `há ${min} min` : min < 48 * 60 ? `há ${Math.round(min / 60)} h` : `há ${Math.round(min / 1440)} dias`
}

/** Os dois PCs (forte e fraco) lado a lado: quando foram vistos, o que coletaram, memória, backup. */
export function PainelPcs() {
  const [pcs, setPcs] = useState<api.PcCentral[] | null>(null)
  const [agora, setAgora] = useState(0)
  usePolling(() => api.pcs().then(r => { setPcs(r); setAgora(Date.now()) }).catch(() => setPcs([])), 60000)
  if (!pcs) return <Carregando />
  if (!pcs.length) return <Vazio>Nenhum PC registrado ainda (cada Central se registra a cada 5 min).</Vazio>
  return (
    <div className="grid gap-3 md:grid-cols-2">
      {pcs.map(p => {
        const fora = agora - Date.parse(p.visto) > 15 * 60000
        const ha = (iso?: string | null) => haQuanto(agora, iso)
        return (
          <div key={p.pc} className={cn("rounded-xl border p-3 text-sm", p.este && "border-[var(--marca-verde-escuro)]")}>
            <div className="flex items-baseline gap-2">
              <b>{p.pc}</b>{p.este && <span className="rounded bg-[var(--green-100)] px-1.5 text-2xs font-bold uppercase text-[var(--green-900)]">este PC</span>}
              <span className={cn("ml-auto text-xs", fora ? "font-bold text-[#B98900]" : "text-muted-foreground")}>{fora ? `Central fechada (visto ${ha(p.visto)})` : `no ar ${ha(p.servidorDesde)}`}</span>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              Memória livre {p.memoriaLivreGB} de {p.memoriaTotalGB} GB
              {" · "}backup do cofre: {p.backupCofre ? data(p.backupCofre) : "não configurado"}
            </p>
            <div className="overflow-x-auto">
            <table className="mt-2 w-full text-xs">
              <tbody>
                {FONTES_PC.map(f => {
                  const c = p.coletas[f]
                  const falhouPorUltimo = c?.falha && (!c.ok || c.falha > c.ok)
                  return (
                    <tr key={f} className="border-t">
                      <td className="py-1 font-semibold">{ROTULO_FONTE[f]}</td>
                      <td className={cn(falhouPorUltimo && "text-destructive", !falhouPorUltimo && c?.pulado && (!c.ok || c.pulado > c.ok) && "text-[var(--selo-aviso-texto-forte)]")}>
                        {c?.ok ? `ok ${ha(c.ok)}` : "nunca coletou aqui"}{falhouPorUltimo ? ` · falhou ${ha(c.falha!)}` : ""}{c?.pulado && (!c.ok || c.pulado > c.ok) ? ` · pulada ${ha(c.pulado)} (não roda neste PC)` : ""}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            </div>
          </div>
        )
      })}
    </div>
  )
}
const ROTULO_FONTE: Record<(typeof FONTES_PC)[number], string> = { sap: "SAP", zeev: "Zeev", greendocs: "GreenDocs", alocados: "Alocados", engv10: "EngV10", outlook: "Outlook", rainbow: "Rainbow" }

/** Diagnóstico deste PC: o que a Central precisa para rodar aqui (Node, MCPs, SAP GUI, Outlook, senhas, tarefas...). */
export function PainelDiagnostico() {
  const [r, setR] = useState<api.Diagnostico | null>(null)
  const [rodando, setRodando] = useState(false)
  const [erro, setErro] = useState("")
  const rodar = async () => {
    setRodando(true); setErro("")
    try { setR(await api.diagnostico()) } catch (e) { setErro((e as Error).message) } finally { setRodando(false) }
  }
  return (
    <div className="space-y-2 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" onClick={rodar} disabled={rodando} title="Confere Node, pastas dos MCPs, SAP GUI, Outlook, senhas, tarefas do Windows, porta, disco e OneDrive. Só leitura.">
          {rodando ? <Loader2 className="size-4 animate-spin" /> : <Stethoscope className="size-4" />}{rodando ? "Conferindo..." : "Diagnóstico deste PC"}
        </Button>
        {r && <span className={cn("text-xs", r.falhas ? "font-semibold text-destructive" : "text-[var(--marca-verde-escuro)]")}>{r.falhas ? `${r.falhas} item(ns) com falha` : "tudo certo"} em {r.pc}, {new Date(r.quando).toLocaleString("pt-BR")}</span>}
        {erro && <span className="text-xs text-destructive">{erro}</span>}
      </div>
      {r && (
        <ul className="divide-y rounded-lg border">
          {r.itens.map(i => (
            <li key={i.nome} className="flex flex-wrap items-start gap-2 px-3 py-1.5">
              <span className="mt-0.5 w-4 shrink-0" aria-label={i.ok === false ? "falha" : i.ok ? "ok" : "não se aplica"}>
                {i.ok === false ? <AlertTriangle className="size-4 text-destructive" /> : i.ok ? <CheckCircle2 className="size-4 text-[var(--marca-verde-escuro)]" /> : <HelpCircle className="size-4 text-muted-foreground" />}
              </span>
              <span className="w-64 font-semibold">{i.nome}</span>
              <span className="min-w-48 flex-1 break-all text-xs text-muted-foreground" title={i.detalhe}>{i.detalhe}</span>
              {i.dica && <span className="basis-full pl-6 text-xs text-[var(--selo-perigo-texto)]">{i.dica}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

// --- Fixados -------------------------------------------------------------------------

export function PainelFixados() {
  const { fixados, remover } = useCentral(useShallow(s => ({ fixados: s.fixados, remover: s.remover })))
  if (!fixados.length) return null
  return (
    <div className="flex flex-wrap gap-2">
      {[...fixados].sort((a, b) => a.criadoEm.localeCompare(b.criadoEm)).map(f => (
        <span key={f.id} className="group flex max-w-sm items-center gap-1.5 rounded-full border bg-card py-1 pl-3 pr-1 text-sm shadow-sm">
          <Pin className="size-3.5 shrink-0 text-[var(--marca-verde-escuro)]" />
          <button type="button" className="truncate hover:text-primary hover:underline" title={f.titulo} onClick={() => ir(f.tipo === "rc" ? rotaRc(f.chave) : f.rota)}>{f.titulo}</button>
          <button type="button" className="rounded-full p-0.5 text-muted-foreground opacity-0 hover:bg-muted group-hover:opacity-100" title="Soltar" onClick={() => remover("fixados", f.id)}><X className="size-3.5" /></button>
        </span>
      ))}
    </div>
  )
}

// --- RCs paradas na liberação ----------------------------------------------------------

export function RcsParadasPorLiberador() {
  const { dados: serie, erro } = useSerieSap(useCentral(s => s.snaps.sap?.coletadoEm) ?? "")
  const paradas = rcsParadas(serie, hojeISO())
  const porQuem = paradasPorLiberador(paradas)
  if (erro) return <Vazio>O histórico das coletas do SAP não carregou ({erro}).</Vazio>
  if (serie.length < 2) return <Vazio>Precisa de duas coletas do SAP para saber há quanto tempo cada RC está parada.</Vazio>
  if (!porQuem.length) return <Vazio>Nenhuma RC aguardando liberação.</Vazio>
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="text-left text-xs uppercase text-muted-foreground"><tr><th className="py-1">Com quem</th><th className="text-right">RCs</th><th className="text-right">Mais antiga</th><th className="text-right">Valor US$</th></tr></thead>
        <tbody>
          {porQuem.map(g => (
            <tr key={g.com} className="border-t">
              <td className="py-1 font-semibold"><NomePessoa nome={g.com} /></td>
              <td className="text-right tabular-nums">{g.rcs}</td>
              <td className={cn("text-right font-semibold tabular-nums", g.maxDias >= 15 ? "text-destructive" : g.maxDias >= 7 && "text-[#B98900]")}>{g.maxDias} dias</td>
              <td className="text-right tabular-nums">{g.valorUsd ? formatValor(g.valorUsd, "USD") : "-"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
      <ul className="space-y-1 text-sm">
        {paradas.slice(0, 10).map(p => (
          <li key={`${p.rc}-${p.item}`} className="flex items-center gap-2">
            <span className={cn("w-14 shrink-0 text-right text-xs font-bold tabular-nums", p.dias >= 15 ? "text-destructive" : "text-muted-foreground")}>{p.dias} d</span>
            <span className="font-mono text-xs font-semibold">RC {p.rc}</span>
            <span className="min-w-0 flex-1 truncate text-xs" title={p.descricao}>{p.descricao}</span>
            <span className="shrink-0 text-xs text-muted-foreground">{p.com}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

// --- Saúde das coletas e auditoria ---------------------------------------------------------

const tempo = (ms: number | null) => (ms === null ? "-" : ms < 60000 ? `${Math.round(ms / 1000)} s` : `${Math.round(ms / 60000)} min`)
const tamanho = (b: number) => (b > 1e6 ? `${(b / 1e6).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} MB` : `${Math.round(b / 1e3)} KB`)

export function SaudeIntegracoes() {
  const [s, setS] = useState<Record<string, api.SaudeFonte> | null>(null)
  useEffect(() => { api.saude().then(setS).catch(() => setS({})) }, [])
  if (!s) return <Carregando />
  return (
    <div className="overflow-x-auto">
    <table className="w-full text-sm">
      <thead className="text-left text-xs uppercase text-muted-foreground">
        <tr><th className="py-1">Sistema</th><th>Última coleta boa</th><th>Última falha</th><th className="text-right">Falhas (últimas)</th><th className="text-right">Leva em média</th><th className="text-right">Dados guardados</th></tr>
      </thead>
      <tbody>
        {Object.entries(s).map(([f, x]) => (
          <tr key={f} className="border-t">
            <td className="py-1.5 font-semibold">{(nomesFonte() as Record<string, string>)[f] ?? f}</td>
            <td className="text-xs">{x.ultimaOk ? new Date(x.ultimaOk).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "-"}</td>
            <td className="text-xs text-muted-foreground">{x.ultimaFalha ? new Date(x.ultimaFalha).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "-"}</td>
            <td className={cn("text-right tabular-nums", (x.taxaFalha ?? 0) >= 0.3 && "font-semibold text-destructive")}>{x.taxaFalha === null ? "-" : `${Math.round(x.taxaFalha * 100)}% de ${x.execucoes}`}</td>
            <td className="text-right tabular-nums">{tempo(x.duracaoMediaMs)}</td>
            <td className="text-right tabular-nums text-xs">{tamanho(x.bytes)} · {x.dias} dias</td>
          </tr>
        ))}
      </tbody>
    </table>
    </div>
  )
}

const ACOES: Record<string, string> = {
  "rascunho-outlook": "Rascunho criado no Outlook", "alocados-status": "Status mudado no portal dos Alocados",
  "credencial-gravada": "Senha gravada", "credencial-apagada": "Senha apagada", "credencial-teste": "Senha testada",
  "cofre-backup": "Backup das senhas exportado", "cofre-restaurado": "Senhas restauradas de backup",
}

export function AuditoriaLista() {
  const [itens, setItens] = useState<api.Auditoria[] | null>(null)
  useEffect(() => { api.auditoria().then(setItens).catch(() => setItens([])) }, [])
  if (!itens) return <Carregando />
  if (!itens.length) return <Vazio>Nada registrado ainda.</Vazio>
  return (
    <ul className="max-h-80 divide-y overflow-y-auto text-sm">
      {itens.map((a, i) => {
        const { quando, acao, ...resto } = a
        return (
          <li key={i} className="flex flex-wrap items-baseline gap-x-2 py-1.5">
            <span className="w-32 shrink-0 text-xs tabular-nums text-muted-foreground">{new Date(quando).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}</span>
            <span className="font-semibold">{ACOES[acao] ?? acao}</span>
            <span className="text-xs text-muted-foreground">{Object.entries(resto).filter(([, v]) => v !== undefined && v !== "").map(([k, v]) => `${k}: ${String(v)}`).join(" · ")}</span>
          </li>
        )
      })}
    </ul>
  )
}
