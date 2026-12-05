import { useMemo } from "react"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useLembrado } from "@/lib/lembrar"
import { ir } from "@/lib/rota"
import { rotaZeev } from "@/lib/links"
import type { Projeto, ZeevItem } from "@/lib/tipos"
import { gruposComItens, type GrupoZeev } from "@/lib/zeev"
import { useCentral } from "@/store/useCentral"
import { BotaoAtualizar } from "../Atualizar"
import { Secao, Vazio } from "../comum"
import { SeloColeta } from "../SeloColeta"
import { ListaZeev } from "../zeev/Listas"
import { BotaoNovaCompra } from "../zeev/NovaCompra"

/**
 * OS e requisições do Zeev ligadas ao projeto (PEP, RC ou centro de custo). É a mesma lista da tela Zeev
 * (mesmas colunas, busca, filtro de situação, visões e exportar), só com as solicitações deste projeto (04/12/2026).
 */
export function BlocoZeev({ p, zeev }: { p: Projeto; zeev: ZeevItem[] }) {
  const snapZeev = useCentral(s => s.snaps.zeev)
  const temColeta = !!snapZeev
  const historico = useMemo(() => snapZeev?.historico ?? snapZeev?.solicitacoes ?? zeev, [snapZeev, zeev])
  const grupos = useMemo(() => gruposComItens(zeev), [zeev])
  const [lembrada, setAba] = useLembrado<GrupoZeev>("projeto-zeev-aba", "os")
  if (!temColeta) return <Vazio acao={<BotaoAtualizar tarefa="zeev" rotulo="Coletar o Zeev agora" compacto />}>Ainda não há coleta do Zeev.</Vazio>
  if (!grupos.length) return <div className="space-y-2"><div className="flex justify-end"><BotaoNovaCompra projetoId={p.id} /></div><Vazio>Nenhuma solicitação do Zeev ligada a este projeto. A ligação é pelo PEP, pela RC do projeto ou pelos centros de custo do Cadastro.</Vazio></div>
  const aba = grupos.some(g => g.id === lembrada) ? lembrada : grupos[0].id
  const abrir = (z: ZeevItem) => ir(rotaZeev(z.id))
  return (
    <Secao titulo={`Zeev (${zeev.length})`} acao={<div className="flex flex-wrap items-center gap-3"><SeloColeta fonte="zeev" /><BotaoNovaCompra projetoId={p.id} /></div>}>
      <Tabs value={aba} onValueChange={v => setAba(v as GrupoZeev)} className="gap-3">
        <TabsList className="h-auto flex-wrap">
          {grupos.map(g => (
            <TabsTrigger key={g.id} value={g.id} className="gap-1.5">
              {g.rotulo}
              <span className="rounded-full bg-background/70 px-1.5 text-2xs tabular-nums text-muted-foreground" title={`${g.emAndamento} em andamento de ${g.total}`}>{g.emAndamento}/{g.total}</span>
            </TabsTrigger>
          ))}
        </TabsList>
        {grupos.map(g => (
          <TabsContent key={g.id} value={g.id}>
            <ListaZeev grupo={g.id} memoria={zeev} aoAbrir={abrir} chave={`projeto-zeev-${p.id}`} historico={historico} />
          </TabsContent>
        ))}
      </Tabs>
      {!p.centrosCusto?.length && <p className="mt-2 text-xs text-muted-foreground">Dica: cadastre os centros de custo em Editar dados para pegar as RCs pagas por CC.</p>}
    </Secao>
  )
}
