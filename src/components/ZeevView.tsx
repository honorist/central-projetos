// Aba Zeev: o que está comigo no topo e, abaixo, uma aba por tipo de processo (OS,
// requisições de compra e os outros), cada uma com as colunas dela. Clicar abre o painel
// com tudo da solicitação. A memória junta tudo o que já apareceu no Zeev.

import { useMemo, useState } from "react"
import { ExternalLink } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useCentral } from "@/store/useCentral"
import { useShallow } from "zustand/react/shallow"
import type { ZeevItem } from "@/lib/tipos"
import { urlZeev, grupoDe, ignorado, type GrupoZeev } from "@/lib/zeev"
import { BotaoAtualizar, EstadoExecucao } from "./Atualizar"
import { Vazio } from "./comum"
import { ComigoAgora } from "./zeev/ComigoAgora"
import { BotaoNovaCompra } from "./zeev/NovaCompra"
import { ListaZeev } from "./zeev/Listas"
import { PainelZeev } from "./zeev/PainelZeev"
import { ir } from "@/lib/rota"
import { rotaZeev } from "@/lib/links"
import { useLembrado } from "@/lib/lembrar"

const ABAS: { id: GrupoZeev; rotulo: string }[] = [
  { id: "os", rotulo: "Ordens de Serviço" },
  { id: "rc", rotulo: "Requisições de Compra" },
  { id: "outros", rotulo: "Outros processos" },
]

/** numero: a rota /zeev/<nº> (fixados, busca) abre direto o painel dessa solicitação. */
export function ZeevView({ numero }: { numero?: string }) {
  const { snaps } = useCentral(useShallow(s => ({ snaps: s.snaps })))
  // "contratos" saiu daqui (foi para o Financeiro, com os pedidos do SAP): quem tinha ela lembrada volta para OS
  const [abaLembrada, setAba] = useLembrado<GrupoZeev | "contratos">("zeev-aba", "os")
  const aba = abaLembrada === "contratos" ? "os" : abaLembrada
  const [escolhido, setAberto] = useState<ZeevItem | null>(null)
  const memoria = useMemo(() => (snaps.zeev?.historico ?? snaps.zeev?.solicitacoes ?? []).filter(z => !ignorado(z)), [snaps.zeev])
  // o endereço manda: clicar numa linha vai para /zeev/<nº> (o voltar do navegador fecha o painel)
  const pelaRota = useMemo(() => (numero ? memoria.find(z => z.id === numero) ?? [...(snaps.zeev?.historico ?? []), ...(snaps.zeev?.solicitacoes ?? []), ...(snaps.zeev?.tarefas ?? [])].find(z => z.id === numero) ?? null : null), [numero, memoria, snaps.zeev])
  const aberto = pelaRota ?? escolhido
  const abrir = (z: ZeevItem) => { setAberto(z); ir(rotaZeev(z.id)) }
  const fechar = () => { setAberto(null); if (numero) ir("/zeev") }
  const contagem = useMemo(() => {
    const c = { os: [0, 0], rc: [0, 0], outros: [0, 0] } as Record<GrupoZeev, [number, number]>
    for (const z of memoria) { const g = c[grupoDe(z)]; g[0]++; if (z.aberta !== false) g[1]++ }
    return c
  }, [memoria])

  if (!snaps.zeev) return <Vazio>Ainda não há coleta do Zeev. Clique em Atualizar.</Vazio>

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <BotaoAtualizar tarefa="zeev" rotulo="Atualizar" titulo="Lê o Zeev direto: tarefas, solicitações e o formulário das OS e compras" />
        <EstadoExecucao tarefa="zeev" />
        <BotaoNovaCompra />
        <Button size="sm" variant="ghost" className="ml-auto" onClick={() => window.open(urlZeev(), "_blank", "noreferrer")}><ExternalLink className="size-4" />Abrir o Zeev</Button>
      </div>

      <ComigoAgora tarefas={snaps.zeev.tarefas} memoria={memoria} aoAbrir={abrir} />

      <Tabs value={aba} onValueChange={v => setAba(v as GrupoZeev)} className="gap-3">
        <TabsList className="h-auto flex-wrap">
          {ABAS.map(a => (
            <TabsTrigger key={a.id} value={a.id} className="gap-1.5">
              {a.rotulo}
              <span className="rounded-full bg-background/70 px-1.5 text-2xs tabular-nums text-muted-foreground" title={`${contagem[a.id][1]} em andamento de ${contagem[a.id][0]}`}>
                {contagem[a.id][1]}/{contagem[a.id][0]}
              </span>
            </TabsTrigger>
          ))}
        </TabsList>
        {ABAS.map(a => (
          <TabsContent key={a.id} value={a.id}>
            <ListaZeev grupo={a.id} memoria={memoria} aoAbrir={abrir} />
          </TabsContent>
        ))}
      </Tabs>

      <p className="text-xs text-muted-foreground">
        A memória junta tudo o que já apareceu no "Minhas solicitações" do Zeev; nada sai entre as coletas. O formulário inteiro das OS e das
        requisições de compra é lido uma vez (e de novo quando a etapa muda); a RC e o pedido vêm do SAP. Clique numa linha para ver tudo.
      </p>

      {aberto && <PainelZeev z={aberto} onFechar={fechar} />}
    </div>
  )
}
