// Sino do topo: o que mudou nos sistemas desde a última vez que o usuário abriu o sino (por sistema,
// a data da coleta que ele já viu, lembrada neste PC). A comparação é a mesma da tela Hoje
// (lib/mudancas); a diferença é a base: lá, a coleta anterior; aqui, a última que foi vista.

import { useEffect, useState } from "react"
import { Bell, BellRing } from "lucide-react"
import { toast } from "sonner"
import { ligarAvisos, useAvisosLigados } from "@/lib/useAvisosWindows"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import * as api from "@/lib/api"
import { useLembrado } from "@/lib/lembrar"
import { mudancas, type Mudanca } from "@/lib/mudancas"
import { ir } from "@/lib/rota"
import { useCentral } from "@/store/useCentral"
import { useShallow } from "zustand/react/shallow"
import type { Snapshots } from "@/lib/tipos"

const FONTES = ["zeev", "sap", "greendocs", "engv10"] as const
type F = (typeof FONTES)[number]
type Vistas = Partial<Record<F, string>>
const ROTULO: Record<Mudanca["fonte"], string> = { zeev: "Zeev", sap: "SAP", greendocs: "GreenDocs", engv10: "EngV10" }
const ROTULO_TIPO: Record<Mudanca["tipo"], string> = { novo: "novo", andou: "andou", saiu: "saiu", valor: "valor" }

/** Para cada sistema, o snapshot que serve de base: o da data já vista; sem nenhuma vista, a coleta anterior. */
function useBase(snaps: Snapshots, vistas: Vistas, ativo: boolean) {
  const [base, setBase] = useState<Partial<Snapshots> | null>(null)
  const chave = FONTES.map(f => `${snaps[f]?.data ?? ""}>${vistas[f] ?? ""}`).join("|")
  useEffect(() => {
    if (!ativo) return
    let vivo = true
    // espera a Central assentar: a base sai do disco e não pode atrasar a primeira tela
    const t = setTimeout(async () => {
      const out: Partial<Snapshots> = {}
      for (const f of FONTES) {
        const atual = snaps[f]?.data
        if (!atual) continue
        if (vistas[f] === atual) { (out as Record<F, unknown>)[f] = snaps[f]; continue }
        const d = vistas[f] ?? (await api.historico(f).catch(() => [])).filter(x => x < atual).at(-1)
        if (d) (out as Record<F, unknown>)[f] = await api.snapshot(f, d).catch(() => null)
      }
      if (vivo) setBase(out)
    }, 3000)
    return () => { vivo = false; clearTimeout(t) }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a chave resume as datas de snaps e vistas
  }, [chave, ativo])
  return base
}

/** Liga/desliga os avisos do Windows (RC liberada, documento 15+ dias parado, coleta que falhou). */
function AvisosWindowsBotao() {
  const ligado = useAvisosLigados()
  async function alternar() {
    const r = await ligarAvisos(!ligado)
    if (r === "negado") toast.error("O navegador bloqueou as notificações. Libere em Configurações do site (cadeado na barra de endereço) e tente de novo.")
    else if (r === "sem-suporte") toast.error("Este navegador não tem notificações.")
    else toast.success(r === "ligado" ? "Avisos do Windows ligados: RC liberada, documento 15+ dias parado e coleta que falhou" : "Avisos do Windows desligados")
  }
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-xs">
      <BellRing className="size-4 text-muted-foreground" />
      <span className="min-w-48 flex-1">Avisos do Windows {ligado ? "ligados" : "desligados"}: RC liberada, documento parado 15+ dias e coleta que falhou, mesmo com a Central minimizada.</span>
      <Button size="sm" variant={ligado ? "outline" : "default"} className="h-7 text-xs" onClick={() => void alternar()}>{ligado ? "Desligar" : "Ligar"}</Button>
    </div>
  )
}

export function SinoNovidades() {
  const { snaps, carregado } = useCentral(useShallow(s => ({ snaps: s.snaps, carregado: s.carregado })))
  const [vistas, setVistas] = useLembrado<Vistas>("novidades-vistas", {})
  const base = useBase(snaps, vistas, carregado)
  const [aberta, setAberta] = useState<Mudanca[] | null>(null)
  const lista = base ? mudancas(snaps, base) : []

  function abrir() {
    setAberta(lista)
    // abriu = viu: a próxima comparação parte das coletas de agora
    setVistas(Object.fromEntries(FONTES.flatMap(f => (snaps[f]?.data ? [[f, snaps[f]!.data]] : []))) as Vistas)
  }
  const porFonte = (aberta ?? []).reduce((m, x) => m.set(x.fonte, [...(m.get(x.fonte) ?? []), x]), new Map<Mudanca["fonte"], Mudanca[]>())

  return (
    <>
      <Button variant="ghost" size="sm" className="relative" onClick={abrir} title={lista.length ? `${lista.length} novidade(s) desde a última vez que você olhou` : "Nada novo desde a última vez que você olhou"}
        aria-label={`Novidades: ${lista.length}`}>
        <Bell className="size-4" />
        {lista.length > 0 && (
          <span className="absolute -top-0.5 -right-0.5 min-w-4 rounded-full bg-destructive px-1 text-3xs font-bold leading-4 text-white tabular-nums">{lista.length > 99 ? "99+" : lista.length}</span>
        )}
      </Button>
      <Dialog open={aberta !== null} onOpenChange={a => !a && setAberta(null)}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>O que mudou desde a sua última olhada</DialogTitle>
            <DialogDescription>Comparando a coleta de agora com a que você já tinha visto (SAP, Zeev, GreenDocs e EngV10). Agora tudo fica marcado como visto.</DialogDescription>
          </DialogHeader>
          <AvisosWindowsBotao />
          {!aberta?.length ? <p className="text-sm text-muted-foreground">Nada novo.</p> : [...porFonte].map(([fonte, itens]) => (
            <section key={fonte}>
              <h3 className="titulo-secao mb-1 text-xs">{ROTULO[fonte]} ({itens.length})</h3>
              <ul className="divide-y rounded-lg border">
                {itens.map((m, i) => (
                  <li key={i} className="flex items-center gap-2 px-2 py-1.5 text-sm">
                    <span className="w-12 shrink-0 text-2xs font-bold uppercase text-muted-foreground">{ROTULO_TIPO[m.tipo]}</span>
                    {m.rota
                      ? <button type="button" className="min-w-0 flex-1 truncate text-left hover:text-primary hover:underline" title={m.texto} onClick={() => { setAberta(null); ir(m.rota!) }}>{m.texto}</button>
                      : <span className="min-w-0 flex-1 truncate" title={m.texto}>{m.texto}</span>}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </DialogContent>
      </Dialog>
    </>
  )
}
