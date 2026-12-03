import { data } from "@/lib/format"
import { useLembrado } from "@/lib/lembrar"
import { ir } from "@/lib/rota"
import type { Projeto, ZeevItem } from "@/lib/tipos"
import { cn } from "@/lib/utils"
import { useCentral } from "@/store/useCentral"
import { BotaoAtualizar } from "../Atualizar"
import { Dias, Secao, ValorReaisTexto, Vazio } from "../comum"
import { LinkRc } from "../Links"
import { SeloColeta } from "../SeloColeta"
import { BotaoNovaCompra } from "../zeev/NovaCompra"

/** OS e requisições do Zeev ligadas ao projeto (PEP, RC ou centro de custo), com o painel interno a um clique. */
export function BlocoZeev({ p, zeev }: { p: Projeto; zeev: ZeevItem[] }) {
  const snaps = useCentral(s => s.snaps)
  const [soAbertas, setSoAbertas] = useLembrado("projeto-zeev-abertas", true)
  if (!snaps.zeev) return <Vazio acao={<BotaoAtualizar tarefa="zeev" rotulo="Coletar o Zeev agora" compacto />}>Ainda não há coleta do Zeev.</Vazio>
  if (!zeev.length) return <div className="space-y-2"><div className="flex justify-end"><BotaoNovaCompra projetoId={p.id} /></div><Vazio>Nenhuma solicitação do Zeev ligada a este projeto. A ligação é pelo PEP, pela RC do projeto ou pelos centros de custo cadastrados nas Propriedades.</Vazio></div>
  const lista = (soAbertas ? zeev.filter(z => z.aberta !== false) : zeev).slice().sort((a, b) => (b.dias ?? 0) - (a.dias ?? 0))
  const ehOs = (z: ZeevItem) => /\bOS\b|ordem de servi/i.test(z.processo ?? "")
  return (
    <Secao titulo={`Zeev (${lista.length})`} acao={
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <input type="checkbox" checked={soAbertas} onChange={e => setSoAbertas(e.target.checked)} /> só em andamento <SeloColeta fonte="zeev" />
        </label>
        <BotaoNovaCompra projetoId={p.id} />
      </div>
    }>
      {!lista.length ? <Vazio>Nada em andamento; desmarque "só em andamento" para ver o histórico.</Vazio> : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs uppercase text-muted-foreground">
              <tr><th className="py-1">Solicitação</th><th>Descrição</th><th>Empresa</th><th className="text-right">Estimativa</th><th>Etapa</th><th>Com quem</th><th className="text-center">Dias</th><th>Prazo</th><th><span className="sr-only">Abrir no Zeev</span></th></tr>
            </thead>
            <tbody className="cp-cascata">
              {lista.map(z => (
                <tr key={z.id} className={cn("border-t", z.aberta === false && "text-muted-foreground")}>
                  <td className="py-1 whitespace-nowrap">
                    <button type="button" data-linha className="font-mono text-xs font-semibold hover:text-primary hover:underline" title="Abrir o painel da solicitação aqui na Central" onClick={() => ir(`/zeev/${z.id}`)}>
                      {ehOs(z) ? "OS" : z.processo ? z.processo.slice(0, 18) : "Zeev"} {z.id}
                    </button>
                    {z.rc && <LinkRc rc={z.rc} className="ml-1 text-xs text-muted-foreground">RC {z.rc}</LinkRc>}
                  </td>
                  <td className="max-w-80 truncate" title={z.descritivo || z.titulo}>{(z.descritivo || z.titulo || "-").split("\n")[0]}</td>
                  <td className="max-w-40 truncate text-xs" title={z.empresa}>{z.empresa ?? "-"}</td>
                  <td className="whitespace-nowrap text-right text-xs tabular-nums"><ValorReaisTexto texto={z.estimativa} usdBrl={snaps.sap?.cambio?.usdBrl} /></td>
                  <td className="max-w-48 truncate text-xs" title={z.etapa}>{z.aberta === false ? (z.situacao ?? "encerrada") : (z.etapa ?? "-")}</td>
                  <td className="text-xs font-semibold">{z.comQuem ?? "-"}</td>
                  <td className="text-center"><Dias dias={z.dias} /></td>
                  <td className={cn("whitespace-nowrap text-xs", z.atrasada && "font-bold text-destructive")}>{data(z.prazo)}{z.atrasada && " · atrasada"}</td>
                  <td className="text-right">{z.url && <a className="text-xs text-primary underline" href={z.url} target="_blank" rel="noreferrer" title="Abrir no site do Zeev">site</a>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!p.centrosCusto?.length && <p className="mt-2 text-xs text-muted-foreground">Dica: cadastre os centros de custo nas Propriedades para pegar as RCs pagas por CC.</p>}
    </Secao>
  )
}
