// Uma lista por tipo de processo, cada uma com as colunas que importam para ele:
// OS (serviço, área, contratada, etapa, RC gerada), requisição de compra (tipo, do que
// se trata, total, RC -> pedido) e os outros processos. Texto longo: 2 linhas na tabela,
// inteiro no title e no painel (nada é cortado no dado).
// Desde 13/12/2026 cada lista é a tabela padrão (busca, filtro por coluna, agrupar, Excel e lote).

import { useMemo } from "react"
import { useCentral } from "@/store/useCentral"
import type { Snapshots, ZeevItem } from "@/lib/tipos"
import { cadeia, etapaAtual, filtrar, resumoOs, resumoRc, seloSituacao, tempoTipicoEtapas, textoDaBusca, type FiltroSituacao, type GrupoZeev } from "@/lib/zeev"
import { data, emUsd, numeroDeReais } from "@/lib/format"
import { useLembrado } from "@/lib/lembrar"
import type { ColunaTabela } from "@/lib/tabela"
import { ValorReaisTexto, ValorUsd } from "../comum"
import { VisoesSalvas } from "../VisoesSalvas"
import { Tabela } from "../tabela/Tabela"
import { CadeiaRc, EtapaAtual, Situacao } from "./comum"

type Tipico = ReturnType<typeof tempoTipicoEtapas>
type Sap = Snapshots["sap"]
type Coluna = ColunaTabela<ZeevItem>

/** "dd/mm/aaaa" (como o Zeev entrega) -> "aaaa-mm-dd", para ordenar e ir como data para o Excel; fora do formato fica como veio. */
const isoDeBr = (s?: string) => { const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s ?? ""); return m ? `${m[3]}-${m[2]}-${m[1]}` : s || null }

/** O texto da etapa para ordenar, filtrar e exportar: a etapa aberta ou, fechada a solicitação, a situação. */
const textoEtapa = (z: ZeevItem) => { if (z.aberta === false) return seloSituacao(z).texto; const e = etapaAtual(z); return [e.codigo, e.nome].filter(Boolean).join(" ") }

/** Valor em reais que veio como texto do formulário, em US$ para ordenar e somar (texto livre fica vazio). */
const reaisEmUsd = (texto: string | undefined, usdBrl?: number) => { const n = numeroDeReais(texto); return n === undefined ? null : emUsd(n, "BRL", usdBrl) }

/** Soma em US$ do que a coluna de dinheiro mostra (solicitação com texto livre ou sem câmbio não entra). */
const somar = (l: ZeevItem[], usd: (z: ZeevItem) => number | null) => l.reduce((s, z) => s + (usd(z) ?? 0), 0)

/** Guarda o resumo de cada solicitação enquanto as colunas valem: ordenar e filtrar chamam o valor muitas vezes. */
const lembrar = <T,>(calcular: (z: ZeevItem) => T) => { const m = new WeakMap<ZeevItem, T>(); return (z: ZeevItem): T => { let v = m.get(z); if (v === undefined) { v = calcular(z); m.set(z, v) } return v } }

// só no Excel: o que a planilha de antes trazia e a tela não mostra
const SO_EXCEL: Coluna[] = [
  { id: "xComQuem", titulo: "Com quem", valor: z => z.comQuem ?? null, soExcel: true },
  { id: "xDias", titulo: "Dias na etapa", valor: z => z.dias ?? null, soExcel: true },
  { id: "xPep", titulo: "PEP", valor: z => z.pep ?? null, soExcel: true },
  { id: "xCc", titulo: "CC", valor: z => z.cc ?? null, soExcel: true },
  { id: "xAtualizacao", titulo: "Última atualização", valor: z => z.ultimaAtualizacao ?? null, soExcel: true },
  { id: "xLink", titulo: "Link", valor: z => z.url ?? null, soExcel: true },
]

const colunaNumero = (busca: boolean): Coluna => ({
  id: "numero", titulo: "Nº", valor: z => Number(z.id), descPrimeiro: true, classe: "font-bold tabular-nums", celula: z => `#${z.id}`,
  // a busca da tela sempre achou pelo formulário inteiro: o texto fica na coluna do número
  busca: busca ? textoDaBusca : undefined,
})

const colunaAberta: Coluna = { id: "aberta", titulo: "Aberta em", valor: z => isoDeBr(z.aberturaEm), descPrimeiro: true, classe: "tabular-nums", celula: z => z.aberturaEm || "-" }

const colunaEtapa = (titulo: string, tipico: Tipico): Coluna => ({
  id: "etapa", titulo, valor: textoEtapa, busca: z => `${textoEtapa(z)} ${etapaAtual(z).comQuem ?? ""}`, filtro: true, agrupavel: true,
  celula: z => <EtapaAtual z={z} tipico={tipico} />,
})

function colunasOs(tipico: Tipico, sap: Sap): Coluna[] {
  const resumo = lembrar(resumoOs)
  const usdBrl = sap?.cambio?.usdBrl
  return [
    colunaNumero(true),
    {
      id: "servico", titulo: "Serviço", valor: z => resumo(z).servico, busca: z => `${resumo(z).servico} ${resumo(z).projeto}`, classe: "min-w-72 max-w-md",
      celula: z => { const r = resumo(z); return <><Duas texto={r.servico} className="font-semibold" />{r.projeto && r.projeto !== r.servico && <p className="text-xs text-muted-foreground">{r.projeto}</p>}</> },
    },
    {
      id: "area", titulo: "Área / CC", valor: z => resumo(z).area, busca: z => `${resumo(z).area} ${resumo(z).cc}`, filtro: true, agrupavel: true, classe: "text-xs",
      exportar: z => [resumo(z).area, resumo(z).cc].filter(Boolean).join(" / "),
      celula: z => { const r = resumo(z); return <>{r.area && <p>{r.area}</p>}{r.cc && <p className="text-muted-foreground">{r.cc}</p>}{!r.area && !r.cc && "-"}</> },
    },
    {
      id: "contratada", titulo: "Contratada", valor: z => resumo(z).contratada, busca: z => `${resumo(z).contratada} ${resumo(z).contrato}`, filtro: true, agrupavel: true, classe: "text-xs",
      exportar: z => [resumo(z).contratada, resumo(z).contrato && `contrato ${resumo(z).contrato}`].filter(Boolean).join(" / "),
      celula: z => { const r = resumo(z); return <>{r.contratada || "-"}{r.contrato && <p className="text-muted-foreground">contrato {r.contrato}</p>}</> },
    },
    {
      id: "estimativa", titulo: "Estimativa", valor: z => reaisEmUsd(resumo(z).estimativa, usdBrl), busca: z => resumo(z).estimativa, direita: true, descPrimeiro: true,
      celula: z => <ValorReaisTexto texto={resumo(z).estimativa} usdBrl={usdBrl} />,
      total: l => <ValorUsd valor={somar(l, z => reaisEmUsd(resumo(z).estimativa, usdBrl))} moeda="USD" usdBrl={usdBrl} />,
    },
    colunaEtapa("Etapa atual", tipico),
    {
      id: "rc", titulo: "RC gerada → SAP", valor: z => resumo(z).rc || null,
      celula: z => { const r = resumo(z); return r.rc ? <CadeiaRc c={cadeia({ ...z, rc: r.rc }, sap)} compacto /> : <span className="text-xs text-muted-foreground">ainda sem RC</span> },
    },
  ]
}

function colunasRc(sap: Sap): Coluna[] {
  const usdBrl = sap?.cambio?.usdBrl
  const dados = lembrar(z => { const c = cadeia(z, sap); return { c, r: resumoRc(z, c) } })
  return [
    colunaNumero(true),
    {
      id: "tipo", titulo: "Tipo", valor: z => dados(z).r.tipoCodigo || dados(z).r.tipo, busca: z => dados(z).r.tipo, filtro: true, agrupavel: true,
      celula: z => { const r = dados(z).r; return <span title={r.tipo}>{r.tipoCodigo ? <span className="rounded bg-secondary px-1.5 py-0.5 text-xs font-bold">{r.tipoCodigo}</span> : <span className="text-xs">{r.tipo || "-"}</span>}</span> },
    },
    {
      id: "oque", titulo: "Do que se trata", valor: z => dados(z).r.oQue || z.titulo, busca: z => `${dados(z).r.oQue} ${z.titulo ?? ""} ${dados(z).r.cc} ${z.pep ?? ""}`, classe: "min-w-72 max-w-md",
      exportar: z => [dados(z).r.oQue || z.titulo, dados(z).r.cc && `CC ${dados(z).r.cc}`, z.pep].filter(Boolean).join(" / "),
      celula: z => { const r = dados(z).r; return <><Duas texto={r.oQue || z.titulo || ""} className="font-semibold" />
        <p className="text-xs text-muted-foreground">{[r.cc && `CC ${r.cc}`, z.pep].filter(Boolean).join(" · ")}</p></> },
    },
    {
      id: "total", titulo: "Total", valor: z => reaisEmUsd(dados(z).r.total, usdBrl), busca: z => dados(z).r.total, direita: true, descPrimeiro: true,
      celula: z => <ValorReaisTexto texto={dados(z).r.total} usdBrl={usdBrl} />,
      total: l => <ValorUsd valor={somar(l, z => reaisEmUsd(dados(z).r.total, usdBrl))} moeda="USD" usdBrl={usdBrl} />,
    },
    {
      id: "rc", titulo: "RC no SAP → pedido", valor: z => dados(z).c.rc || null,
      busca: z => { const c = dados(z).c; return [c.rc, ...c.pedidos.map(p => p.pedido), ...c.pedidosSoNumero].filter(Boolean).join(" ") },
      celula: z => <CadeiaRc c={dados(z).c} compacto />,
    },
    { id: "situacao", titulo: "Zeev", valor: z => seloSituacao(z).texto, filtro: true, agrupavel: true, celula: z => <Situacao z={z} /> },
    colunaAberta,
  ]
}

function colunasOutros(tipico: Tipico): Coluna[] {
  return [
    colunaNumero(true),
    { id: "processo", titulo: "Processo", valor: z => z.processo, filtro: true, agrupavel: true, classe: "text-xs" },
    { id: "titulo", titulo: "Título", valor: z => z.titulo, classe: "min-w-56", celula: z => <Duas texto={z.titulo || ""} /> },
    colunaEtapa("Etapa / com quem", tipico),
    colunaAberta,
    { id: "movimentacao", titulo: "Últ. movimentação", valor: z => z.ultimaAtualizacao?.slice(0, 10), descPrimeiro: true, classe: "tabular-nums", celula: z => (z.ultimaAtualizacao ? data(z.ultimaAtualizacao) : "-") },
  ]
}

/** chave: prefixo das visões salvas e da tabela lembrada; a aba do projeto usa a dela para não misturar com a tela geral. */
/** historico: de onde sai o tempo típico de cada etapa; a aba do projeto passa a memória inteira, senão o aviso "acima do normal" quase nunca aparece. */
export function ListaZeev({ grupo, memoria, aoAbrir, chave = "zeev", historico = memoria }: { grupo: GrupoZeev; memoria: ZeevItem[]; aoAbrir: (z: ZeevItem) => void; chave?: string; historico?: ZeevItem[] }) {
  // OS e outros: o que está andando; compras: todas (as RC do Zeev fecham logo, o resto segue no SAP)
  const [situacao, setSituacao] = useLembrado<FiltroSituacao>(`${chave}-${grupo}-situacao`, grupo === "rc" ? "todas" : "andamento")
  // quanto cada etapa costuma levar (para avisar a que está acima do normal)
  const tipico = useMemo(() => tempoTipicoEtapas(historico), [historico])
  const doGrupo = useMemo(() => filtrar(memoria, { grupo }), [memoria, grupo])
  // só o SAP da store (seletor): antes cada linha assinava a store inteira e redesenhava a cada mudança
  const sap = useCentral(s => s.snaps.sap)
  const lista = useMemo(() => filtrar(doGrupo, { situacao }), [doGrupo, situacao])
  const colunas = useMemo(() => [...(grupo === "os" ? colunasOs(tipico, sap) : grupo === "rc" ? colunasRc(sap) : colunasOutros(tipico)), ...SO_EXCEL], [grupo, tipico, sap])

  return (
    <Tabela id={`${chave}-${grupo}`} nome={`Zeev ${grupo}`} linhas={lista} colunas={colunas} chave={z => z.id}
      ordemPadrao={{ col: "numero", desc: true }} vazio="Nada com esse filtro." aoClicar={aoAbrir}
      extras={<>
        <select aria-label="Filtrar por situação" className="h-7 rounded-md border bg-background px-2 text-xs" value={situacao} onChange={e => setSituacao(e.target.value as FiltroSituacao)}>
          <option value="andamento">Em andamento</option>
          <option value="finalizadas">Finalizadas</option>
          <option value="todas">Todas</option>
        </select>
        <span className="text-muted-foreground">{lista.length} de {doGrupo.length}</span>
        <VisoesSalvas tela={`${chave}-${grupo}`} atual={{ situacao }} aplicar={v => setSituacao(v.situacao)} />
      </>} />
  )
}

/** Texto em até 2 linhas na tabela; o inteiro fica no title (e no painel). */
const Duas = ({ texto, className }: { texto: string; className?: string }) => <p className={`line-clamp-2 whitespace-pre-line ${className ?? ""}`} title={texto}>{texto}</p>
