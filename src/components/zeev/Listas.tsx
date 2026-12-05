// Uma lista por tipo de processo, cada uma com as colunas que importam para ele:
// OS (serviço, área, contratada, etapa, RC gerada), requisição de compra (tipo, do que
// se trata, total, RC -> pedido) e os outros processos. Texto longo: 2 linhas na tabela,
// inteiro no title e no painel (nada é cortado no dado).

import { useDeferredValue, useMemo, useState } from "react"
import { Search } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useCentral } from "@/store/useCentral"
import type { Snapshots, ZeevItem } from "@/lib/tipos"
import { cadeia, filtrar, processoValido, resumoOs, resumoRc, tempoTipicoEtapas, type FiltroSituacao, type GrupoZeev } from "@/lib/zeev"
import { data } from "@/lib/format"
import { useLembrado } from "@/lib/lembrar"
import { ValorReaisTexto, Vazio } from "../comum"
import { VisoesSalvas } from "../VisoesSalvas"
import { BotaoExportar } from "../BotaoExportar"
import { CadeiaRc, EtapaAtual, Situacao } from "./comum"

const PAGINA = 100
const th = "px-3 py-2 font-medium"
const td = "px-3 py-2 align-top"
type Tipico = ReturnType<typeof tempoTipicoEtapas>

/** chave: prefixo dos filtros lembrados e das visões salvas; a aba do projeto usa a dela para não misturar com a tela geral. */
/** historico: de onde sai o tempo típico de cada etapa; a aba do projeto passa a memória inteira, senão o aviso "acima do normal" quase nunca aparece. */
export function ListaZeev({ grupo, memoria, aoAbrir, chave = "zeev", historico = memoria }: { grupo: GrupoZeev; memoria: ZeevItem[]; aoAbrir: (z: ZeevItem) => void; chave?: string; historico?: ZeevItem[] }) {
  const [texto, setTexto] = useLembrado(`${chave}-${grupo}-texto`, "")
  // OS e outros: o que está andando; compras: todas (as RC do Zeev fecham logo, o resto segue no SAP)
  const [situacao, setSituacao] = useLembrado<FiltroSituacao>(`${chave}-${grupo}-situacao`, grupo === "rc" ? "todas" : "andamento")
  const [processoLembrado, setProcesso] = useLembrado(`${chave}-${grupo}-processo`, "")
  const [limite, setLimite] = useState(PAGINA)
  // quanto cada etapa costuma levar (para avisar a que está acima do normal)
  const tipico = useMemo(() => tempoTipicoEtapas(historico), [historico])
  const doGrupo = useMemo(() => filtrar(memoria, { grupo }), [memoria, grupo])
  const processos = useMemo(() => [...new Set(doGrupo.map(z => z.processo).filter(Boolean) as string[])].sort(), [doGrupo])
  const processo = processoValido(processoLembrado, processos)
  // só o SAP da store (seletor): antes cada linha assinava a store inteira e redesenhava a cada mudança
  const sap = useCentral(s => s.snaps.sap)
  // a busca espera a digitação assentar; o filtro só refaz quando algo muda
  const textoAdiado = useDeferredValue(texto)
  const lista = useMemo(() => filtrar(doGrupo, { texto: textoAdiado, situacao, processo }), [doGrupo, textoAdiado, situacao, processo])

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-64 flex-1">
          <Search className="absolute left-2 top-2 size-4 text-muted-foreground" />
          <input className="w-full rounded-md border bg-background py-1.5 pl-8 pr-2 text-sm" aria-label="Buscar no Zeev"
            placeholder={grupo === "os" ? "Buscar nº, serviço, área, contratada, TAG, RC..." : grupo === "rc" ? "Buscar nº, RC, item, justificativa, CC..." : "Buscar nº, processo, título, quem..."}
            value={texto} onChange={e => { setTexto(e.target.value); setLimite(PAGINA) }} />
        </div>
        {grupo === "outros" && processos.length > 1 && (
          <select aria-label="Filtrar por processo" className="rounded-md border bg-background px-2 py-1.5 text-sm" value={processo} onChange={e => { setProcesso(e.target.value); setLimite(PAGINA) }}>
            <option value="">Todos os processos</option>
            {processos.map(p => <option key={p} value={p}>{p}</option>)}
          </select>
        )}
        <select aria-label="Filtrar por situação" className="rounded-md border bg-background px-2 py-1.5 text-sm" value={situacao} onChange={e => { setSituacao(e.target.value as FiltroSituacao); setLimite(PAGINA) }}>
          <option value="andamento">Em andamento</option>
          <option value="finalizadas">Finalizadas</option>
          <option value="todas">Todas</option>
        </select>
        <span className="text-xs text-muted-foreground">{lista.length} de {doGrupo.length}</span>
        <VisoesSalvas tela={`${chave}-${grupo}`} atual={{ texto, situacao, processo }} aplicar={v => { setTexto(v.texto); setSituacao(v.situacao); setProcesso(v.processo); setLimite(PAGINA) }} />
        <BotaoExportar nome={`Zeev ${grupo}`} className="ml-auto h-7 text-xs" linhas={lista} colunas={[
          { titulo: "Nº", valor: z => z.id }, { titulo: "Processo", valor: z => z.processo }, { titulo: "Título", valor: z => z.titulo },
          { titulo: "Etapa", valor: z => z.etapa }, { titulo: "Com quem", valor: z => z.comQuem }, { titulo: "Dias na etapa", valor: z => z.dias },
          { titulo: "PEP", valor: z => z.pep }, { titulo: "CC", valor: z => z.cc }, { titulo: "RC", valor: z => z.rc }, { titulo: "Situação", valor: z => z.situacao },
          { titulo: "Aberta em", valor: z => z.aberturaEm }, { titulo: "Última atualização", valor: z => z.ultimaAtualizacao }, { titulo: "Link", valor: z => z.url },
        ]} />
      </div>

      {!lista.length ? <Vazio>Nada com esse filtro.</Vazio> : (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full text-sm">
            {grupo === "os" ? <CabecalhoOs /> : grupo === "rc" ? <CabecalhoRc /> : <CabecalhoOutros />}
            <tbody>
              {lista.slice(0, limite).map(z => (
                <tr key={z.id} tabIndex={0} data-linha title="Abrir o detalhe" onClick={() => aoAbrir(z)} onKeyDown={e => e.key === "Enter" && aoAbrir(z)}
                  className="cursor-pointer border-b last:border-0 hover:bg-accent/30 focus:bg-accent/30 focus:outline-none">
                  {grupo === "os" ? <LinhaOs z={z} tipico={tipico} sap={sap} /> : grupo === "rc" ? <LinhaRc z={z} sap={sap} /> : <LinhaOutros z={z} tipico={tipico} />}
                </tr>
              ))}
            </tbody>
          </table>
          {lista.length > limite && (
            <div className="border-t p-2 text-center"><Button size="sm" variant="ghost" onClick={() => setLimite(l => l + PAGINA)}>Mostrar mais {Math.min(PAGINA, lista.length - limite)}</Button></div>
          )}
        </div>
      )}
    </div>
  )
}

const Cabecalho = ({ colunas }: { colunas: string[] }) => (
  <thead><tr className="border-b bg-muted/40 text-left text-xs text-muted-foreground">{colunas.map(c => <th key={c} className={th}>{c}</th>)}</tr></thead>
)
const CabecalhoOs = () => <Cabecalho colunas={["Nº", "Serviço", "Área / CC", "Contratada", "Estimativa", "Etapa atual", "RC gerada → SAP"]} />
const CabecalhoRc = () => <Cabecalho colunas={["Nº", "Tipo", "Do que se trata", "Total", "RC no SAP → pedido", "Zeev", "Aberta em"]} />
const CabecalhoOutros = () => <Cabecalho colunas={["Nº", "Processo", "Título", "Etapa / com quem", "Aberta em", "Últ. movimentação"]} />

/** Texto em até 2 linhas na tabela; o inteiro fica no title (e no painel). */
const Duas = ({ texto, className }: { texto: string; className?: string }) => <p className={`line-clamp-2 whitespace-pre-line ${className ?? ""}`} title={texto}>{texto}</p>

function LinhaOs({ z, tipico, sap }: { z: ZeevItem; tipico: Tipico; sap: Snapshots["sap"] }) {
  const r = resumoOs(z)
  return (
    <>
      <td className={`${td} font-bold tabular-nums`}>#{z.id}</td>
      <td className={`${td} min-w-72 max-w-md`}>
        <Duas texto={r.servico} className="font-semibold" />
        {r.projeto && r.projeto !== r.servico && <p className="text-xs text-muted-foreground">{r.projeto}</p>}
      </td>
      <td className={`${td} text-xs`}>{r.area && <p>{r.area}</p>}{r.cc && <p className="text-muted-foreground">{r.cc}</p>}{!r.area && !r.cc && "-"}</td>
      <td className={`${td} text-xs`}>{r.contratada || "-"}{r.contrato && <p className="text-muted-foreground">contrato {r.contrato}</p>}</td>
      <td className={`${td} whitespace-nowrap tabular-nums`}><ValorReaisTexto texto={r.estimativa} usdBrl={sap?.cambio?.usdBrl} /></td>
      <td className={td}><EtapaAtual z={z} tipico={tipico} /></td>
      <td className={td}>{r.rc ? <CadeiaRc c={cadeia({ ...z, rc: r.rc }, sap)} compacto /> : <span className="text-xs text-muted-foreground">ainda sem RC</span>}</td>
    </>
  )
}

function LinhaRc({ z, sap }: { z: ZeevItem; sap: Snapshots["sap"] }) {
  const c = cadeia(z, sap)
  const r = resumoRc(z, c)
  return (
    <>
      <td className={`${td} font-bold tabular-nums`}>#{z.id}</td>
      <td className={td} title={r.tipo}>{r.tipoCodigo ? <span className="rounded bg-secondary px-1.5 py-0.5 text-xs font-bold">{r.tipoCodigo}</span> : <span className="text-xs">{r.tipo || "-"}</span>}</td>
      <td className={`${td} min-w-72 max-w-md`}>
        <Duas texto={r.oQue || z.titulo || ""} className="font-semibold" />
        <p className="text-xs text-muted-foreground">{[r.cc && `CC ${r.cc}`, z.pep].filter(Boolean).join(" · ")}</p>
      </td>
      <td className={`${td} whitespace-nowrap tabular-nums`}><ValorReaisTexto texto={r.total} usdBrl={sap?.cambio?.usdBrl} /></td>
      <td className={td}><CadeiaRc c={c} compacto /></td>
      <td className={td}><Situacao z={z} /></td>
      <td className={`${td} tabular-nums`}>{z.aberturaEm || "-"}</td>
    </>
  )
}

function LinhaOutros({ z, tipico }: { z: ZeevItem; tipico: Tipico }) {
  return (
    <>
      <td className={`${td} font-bold tabular-nums`}>#{z.id}</td>
      <td className={`${td} text-xs`}>{z.processo}</td>
      <td className={`${td} min-w-56`}><Duas texto={z.titulo || ""} /></td>
      <td className={td}><EtapaAtual z={z} tipico={tipico} /></td>
      <td className={`${td} tabular-nums`}>{z.aberturaEm || "-"}</td>
      <td className={`${td} tabular-nums`}>{z.ultimaAtualizacao ? data(z.ultimaAtualizacao) : "-"}</td>
    </>
  )
}
