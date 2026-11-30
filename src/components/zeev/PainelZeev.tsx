// Painel lateral de uma solicitação do Zeev: o resumo do tipo dela (OS ou requisição de
// compra), a cadeia no SAP, os projetos ligados, as etapas (quem, quando, resultado), as
// tabelas do formulário com todas as colunas, os anexos e, no fim, o formulário inteiro.

import { useState, type ReactNode } from "react"
import { AlertTriangle, CheckCircle2, Circle, Clock, ExternalLink, Link2, Mail, Paperclip, X } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { useCentral } from "@/store/useCentral"
import { useShallow } from "zustand/react/shallow"
import type { Projeto, ZeevEtapa, ZeevItem, ZeevTabela } from "@/lib/tipos"
import { cadeia, etapaAtual, grupoDe, linhasRepetidas, linkZeev, numeroBR, partesEtapa, resumoOs, resumoRc } from "@/lib/zeev"
import { financeiroDoProjeto, hojeISO, parDaRc, zeevDoProjeto } from "@/lib/vinculos"
import { montarCobrancaZeev, type Cobranca } from "@/lib/cobranca"
import { useHistoricoCobranca } from "@/lib/useHistoricoCobranca"
import { data, dataHora, dinheiroUsd, textoUsd } from "@/lib/format"
import { ValorReaisTexto, ValorUsd } from "../comum"
import { ir } from "@/lib/rota"
import { cn } from "@/lib/utils"
import { BotaoFixar, PainelLateral, SecaoPainel as Secao } from "../PainelLateral"
import { CadeiaRc, Situacao } from "./comum"
import { DialogEmail } from "../Cobranca"
import { HistoricoCobranca } from "../HistoricoCobranca"

/**
 * Projetos a que a solicitação está ligada (pelo PEP, RC ou centro de custo, ou à mão) e o vínculo
 * manual: quando o PEP no Zeev ainda é outro (o certo não foi cadastrado), liga aqui ao projeto.
 */
function ProjetosLigados({ z, ligados, onFechar }: { z: ZeevItem; ligados: Projeto[]; onFechar: () => void }) {
  const { projetos, salvar } = useCentral(useShallow(s => ({ projetos: s.projetos, salvar: s.salvar })))
  const aMao = (p: Projeto) => (p.zeevVinculados ?? []).includes(z.id)
  const livres = projetos.filter(p => !p.arquivado && !ligados.some(l => l.id === p.id)).sort((a, b) => a.nome.localeCompare(b.nome))
  const [ligando, setLigando] = useState(false)
  const ligar = async (id: string) => {
    const p = projetos.find(x => x.id === id)
    if (!p || ligando) return
    setLigando(true)
    try {
      if (await salvar("projetos", { ...p, zeevVinculados: [...(p.zeevVinculados ?? []), z.id] })) toast.success(`#${z.id} ligado a ${p.nome}`)
    } finally { setLigando(false) }
  }
  const desligar = async (p: Projeto) => {
    const resto = (p.zeevVinculados ?? []).filter(x => x !== z.id)
    // lista vazia: tira o campo (o salvar manda a chave tirada como null e o servidor apaga)
    const sem: Projeto = { ...p }
    delete sem.zeevVinculados
    if (await salvar("projetos", resto.length ? { ...p, zeevVinculados: resto } : sem)) toast.success(`#${z.id} desligado de ${p.nome}`)
  }
  return (
    <div className="space-y-2">
      {ligados.length ? (
        <div className="flex flex-wrap gap-1.5">
          {ligados.map(p => (
            <span key={p.id} className="inline-flex items-center">
              <Button size="sm" variant="outline" className={cn(aMao(p) && "rounded-r-none")} onClick={() => { onFechar(); ir(`/projeto/${p.id}`) }}
                title={aMao(p) ? "Ligado à mão" : "Ligado pelo PEP, RC ou centro de custo"}>
                {p.nome}{aMao(p) && <span className="text-3xs text-muted-foreground">(à mão)</span>}
              </Button>
              {aMao(p) && (
                <Button size="sm" variant="outline" className="rounded-l-none border-l-0 px-2" title="Desligar deste projeto" onClick={() => desligar(p)}><X className="size-3.5" /></Button>
              )}
            </span>
          ))}
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">Não está ligada a nenhum projeto{z.pep ? ` (PEP no Zeev: ${z.pep}, que não é de nenhum projeto cadastrado)` : ""}.</p>
      )}
      <label className="flex items-center gap-2 text-xs">
        <Link2 className="size-3.5 text-muted-foreground" />
        <select aria-label="Ligar a um projeto" className="h-8 rounded-md border bg-background px-2 text-sm" value="" disabled={ligando} onChange={e => e.target.value && ligar(e.target.value)}>
          <option value="">{ligando ? "Ligando…" : "Ligar a um projeto…"}</option>
          {livres.map(p => <option key={p.id} value={p.id}>{p.nome}{p.pep ? ` · ${p.pep}` : ""}</option>)}
        </select>
        <span className="text-muted-foreground">quando o PEP no Zeev ainda não é o do projeto</span>
      </label>
    </div>
  )
}

export function PainelZeev({ z, onFechar }: { z: ZeevItem; onFechar: () => void }) {
  const { snaps, projetos } = useCentral(useShallow(s => ({ snaps: s.snaps, projetos: s.projetos })))
  const grupo = grupoDe(z)
  const c = cadeia(grupo === "os" ? { ...z, rc: resumoOs(z).rc } : z, snaps.sap)
  const ligados = projetos.filter(p => !p.arquivado && zeevDoProjeto(p, snaps.zeev, financeiroDoProjeto(p, snaps.sap).rcs).some(x => x.id === z.id))
  const titulo = grupo === "os" ? resumoOs(z).servico : grupo === "rc" ? resumoRc(z).oQue : z.titulo
  return (
    <PainelLateral onFechar={onFechar}
      titulo={<><span className="tabular-nums">#{z.id}</span><Situacao z={z} /></>}
      subtitulo={<>{z.processo}{z.aberturaEm && ` · aberta em ${z.aberturaEm}`}{z.ultimaAtualizacao && ` · última movimentação ${data(z.ultimaAtualizacao)}`}</>}
      acoes={<>
        <BotaoCobrar z={z} />
        <BotaoFixar item={{ tipo: "zeev", chave: z.id, titulo: `#${z.id} ${(titulo ?? "").split("\n")[0].slice(0, 90)}`, rota: `/zeev/${z.id}` }} />
        <Button size="sm" variant="outline" onClick={() => window.open(linkZeev(z), "_blank", "noreferrer")}><ExternalLink className="size-4" />Abrir no Zeev</Button>
      </>}>
      {!z.formulario?.length && (grupo === "os" || grupo === "rc") && (
        <p className="rounded-lg border border-dashed p-3 text-xs text-muted-foreground">O formulário completo desta solicitação chega na próxima coleta do Zeev. Abaixo, o que já foi lido.</p>
      )}
      {grupo === "os" ? <ResumoOs z={z} /> : grupo === "rc" ? <ResumoRc z={z} /> : <ResumoOutro z={z} />}
      <Secao titulo="Projetos da Central">
        <ProjetosLigados z={z} ligados={ligados} onFechar={onFechar} />
      </Secao>
      {(grupo !== "outros" || c.rc) && (
        <Secao titulo="No SAP">
          <CadeiaRc c={c} />
          {c.itensRc.length > 0 && (
            <Tabela colunas={["Item", "Descrição", "Valor", "Liberação"]} linhas={c.itensRc.map(i => [i.item ?? "", i.descricao ?? "", textoUsd(dinheiroUsd(parDaRc(i, snaps.sap?.cambio?.usdBrl), snaps.sap?.cambio?.usdBrl)), i.eliminada ? "eliminada" : i.pedido ? `pedido ${i.pedido}` : i.aguardando ? `aguardando ${i.aguardando}` : i.pendentes?.length ? `pendente ${i.pendentes.join(", ")}` : "liberada"])} />
          )}
        </Secao>
      )}
      {!!z.etapasZeev?.length && <Secao titulo="Etapas"><Etapas etapas={z.etapasZeev} /></Secao>}
      {z.tabelas?.map(t => <Secao key={t.bloco} titulo={t.bloco}><TabelaZeev t={t} /></Secao>)}
      {!!z.anexos?.length && (
        <Secao titulo="Anexos">
          <ul className="space-y-1">
            {z.anexos.map(a => (
              <li key={a.nome} className="flex items-center gap-2">
                <Paperclip className="size-3.5 text-muted-foreground" />
                {a.url ? <a className="text-[var(--selo-info-texto)] underline" href={a.url} target="_blank" rel="noreferrer">{a.nome}</a> : a.nome}
                {a.onde && <span className="text-xs text-muted-foreground">· {a.onde}</span>}
              </li>
            ))}
          </ul>
        </Secao>
      )}
      {!!z.formulario?.length && (
        <Secao titulo="Formulário completo">
          <div className="space-y-2">
            {z.formulario.map(b => (
              <details key={b.bloco} className="rounded-lg border" open={z.formulario!.length <= 2}>
                <summary className="cursor-pointer select-none px-3 py-2 font-semibold">{b.bloco} <span className="font-normal text-muted-foreground">({b.campos.length})</span></summary>
                <dl className="grid grid-cols-[minmax(9rem,14rem)_1fr] gap-x-3 gap-y-1 border-t px-3 py-2">
                  {b.campos.map(c => (
                    <div key={c.rotulo + c.chave} className="contents">
                      <dt className="text-muted-foreground">{c.rotulo}</dt>
                      <dd className="whitespace-pre-line break-words">{numeroBR(c.valor)}</dd>
                    </div>
                  ))}
                </dl>
              </details>
            ))}
          </div>
        </Secao>
      )}
    </PainelLateral>
  )
}

/**
 * Cobra quem está com a etapa aberta (29/11/2026: abre a janela de todas as cobranças, para ver,
 * copiar ou criar o rascunho; antes criava o rascunho direto). Para = e-mail que o Zeev mostra na etapa.
 */
function BotaoCobrar({ z }: { z: ZeevItem }) {
  const [base, setBase] = useState<Cobranca | null>(null)
  const { anterior, historico } = useHistoricoCobranca()
  if (z.aberta === false) return null
  const aberta = [...(z.etapasZeev ?? [])].reverse().find(e => e.aberta)
  const e = etapaAtual(z)
  const titulo = (grupoDe(z) === "os" ? resumoOs(z).servico : grupoDe(z) === "rc" ? resumoRc(z).oQue : z.titulo ?? "").split("\n")[0]
  const chave = `zeev:${z.id}` // a mesma chave da Hoje (Acao.chave)
  const abrir = () => setBase(montarCobrancaZeev({ id: String(z.id), processo: z.processo, etapa: aberta?.etapa ?? z.etapa, desde: e.desde, prazo: aberta?.prazo, titulo, link: linkZeev(z), para: aberta?.emails, anterior: anterior([chave]) }))
  return (
    <span className="inline-flex flex-col items-end">
      <Button size="sm" variant="ghost" onClick={abrir} title="E-mail de cobrança (ver, copiar ou criar o rascunho; não envia)">
        <Mail className="size-4" />Cobrar
      </Button>
      <HistoricoCobranca h={historico(chave)} hoje={hojeISO()} />
      {base && <DialogEmail titulo="Email de cobrança do Zeev" descricao={`#${z.id} · ${aberta?.etapa ?? z.etapa ?? ""}`} base={base} cobranca={{ itens: [chave], quem: base.para || "?" }} onFechar={() => setBase(null)} />}
    </span>
  )
}

/** Pares rótulo/valor; vazio não aparece. Texto longo inteiro, com as quebras de linha. */
function Campos({ itens }: { itens: [string, ReactNode][] }) {
  const cheios = itens.filter(([, v]) => v !== "" && v !== undefined && v !== null)
  return (
    <dl className="grid gap-x-4 gap-y-2 sm:grid-cols-2">
      {cheios.map(([r, v]) => (
        <div key={r} className={cn(typeof v === "string" && v.length > 60 && "sm:col-span-2")}>
          <dt className="text-xs text-muted-foreground">{r}</dt>
          <dd className="whitespace-pre-line break-words">{v}</dd>
        </div>
      ))}
    </dl>
  )
}

function ResumoOs({ z }: { z: ZeevItem }) {
  const r = resumoOs(z)
  const usdBrl = useCentral(s => s.snaps.sap?.cambio?.usdBrl)
  return (
    <Secao titulo="Ordem de serviço">
      <Campos itens={[
        ["Serviço a executar", r.servico], ["Projeto", r.projeto !== r.servico ? r.projeto : ""],
        ["Área de execução", r.area], ["Centro de custo", r.cc], ["PEP", z.pep ?? ""],
        ["Contratada", r.contratada], ["Contrato", r.contrato],
        ["Estimativa", r.estimativa && <ValorReaisTexto texto={r.estimativa} usdBrl={usdBrl} />], ["Valor da proposta", r.proposta && <ValorReaisTexto texto={r.proposta} usdBrl={usdBrl} />],
        ["RC gerada", r.rc], ["Pedido", r.pedido],
      ]} />
    </Secao>
  )
}

function ResumoRc({ z }: { z: ZeevItem }) {
  const r = resumoRc(z)
  const usdBrl = useCentral(s => s.snaps.sap?.cambio?.usdBrl)
  return (
    <Secao titulo="Requisição de compra">
      <Campos itens={[
        ["Do que se trata", z.justificativa || r.oQue], ["Itens", z.tabelas?.length ? "" : z.itens ?? ""],
        ["Tipo", r.tipo], ["Total", r.total && <ValorReaisTexto texto={r.total} usdBrl={usdBrl} />], ["Centro de custo", r.cc], ["PEP", z.pep ?? ""],
        ["Comprador", r.comprador], ["Período do serviço", r.periodo], ["RC no SAP", z.rc ?? ""],
      ]} />
    </Secao>
  )
}

function ResumoOutro({ z }: { z: ZeevItem }) {
  return (
    <Secao titulo="Solicitação">
      <Campos itens={[["Título", z.titulo ?? ""], ["Etapa", z.aberta !== false ? z.etapa ?? "" : ""], ["Com quem", z.aberta !== false ? z.comQuem ?? "" : ""], ...Object.entries(z.dados ?? {}) as [string, string][]]} />
    </Secao>
  )
}

const numerico = (s: string) => /^-?[\d.,\s]+$/.test(s) && /\d/.test(s)

function Tabela({ colunas, linhas, destacar }: { colunas: string[]; linhas: string[][]; destacar?: Set<number> }) {
  return (
    <div className="mt-2 overflow-x-auto rounded-lg border">
      <table className="w-full text-xs">
        <thead><tr className="border-b bg-muted/40 text-left text-muted-foreground">{colunas.map((c, i) => <th key={i} className="px-2 py-1.5 font-medium">{c}</th>)}</tr></thead>
        <tbody>
          {linhas.map((l, i) => (
            <tr key={i} className={cn("border-b last:border-0 align-top", destacar?.has(i) && "bg-[var(--selo-aviso-fundo)]")} title={destacar?.has(i) ? "Linha repetida na proposta: confira antes de emitir o pedido" : undefined}>
              {l.map((v, j) => <td key={j} className={cn("px-2 py-1.5", numerico(v) && "whitespace-nowrap text-right tabular-nums")}>{numeroBR(v)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** Tabela do formulário com a soma da coluna de total e o aviso de linhas repetidas. */
function TabelaZeev({ t }: { t: ZeevTabela }) {
  const usdBrl = useCentral(s => s.snaps.sap?.cambio?.usdBrl)
  const iTotal = t.colunas.findLastIndex(c => /total/i.test(c.rotulo))
  const soma = iTotal >= 0 ? t.linhas.reduce((s, l) => s + (Number((l[iTotal] ?? "").replace(/\./g, "").replace(",", ".")) || 0), 0) : 0
  const repetidas = linhasRepetidas(t.linhas)
  return (
    <>
      {repetidas.size > 0 && (
        <p className="flex items-center gap-1.5 rounded-lg bg-[var(--selo-aviso-fundo)] px-3 py-1.5 text-xs text-[var(--selo-aviso-texto)]">
          <AlertTriangle className="size-3.5" />{repetidas.size} linhas repetidas (em amarelo): confira se não é item lançado duas vezes.
        </p>
      )}
      <Tabela colunas={t.colunas.map(c => c.rotulo)} linhas={t.linhas} destacar={repetidas} />
      <p className="mt-1 text-xs text-muted-foreground">{t.linhas.length} {t.linhas.length === 1 ? "linha" : "linhas"}{soma > 0 && <> · soma de {t.colunas[iTotal].rotulo}: <ValorUsd className="font-semibold text-foreground" valor={soma} moeda="BRL" usdBrl={usdBrl} /></>}</p>
    </>
  )
}

const quando = dataHora // formatação num lugar só (lib/format)

function Etapas({ etapas }: { etapas: ZeevEtapa[] }) {
  return (
    <ol className="relative space-y-3 border-l pl-5">
      {etapas.map((e, i) => {
        const { codigo, nome } = partesEtapa(e.etapa)
        const Icone = e.aberta ? Clock : e.resultado ? CheckCircle2 : Circle
        return (
          <li key={i} className="relative">
            <Icone className={cn("absolute -left-[1.85rem] top-0.5 size-4 rounded-full bg-background", e.aberta ? (e.atrasada ? "text-destructive" : "text-[var(--selo-info-texto)]") : /revis|reprov|cancel/i.test(e.resultado ?? "") ? "text-[#B98900]" : "text-[var(--marca-verde-escuro)]")} />
            <p className={cn(e.aberta && "font-semibold")}>
              {codigo && <span className="mr-1 rounded bg-secondary px-1 py-0.5 text-2xs font-bold">{codigo}</span>}{nome}
              {e.resultado && !e.aberta && <span className="ml-2 text-xs text-muted-foreground">{e.resultado}</span>}
              {e.aberta && <span className={cn("ml-2 text-xs", e.atrasada ? "font-semibold text-destructive" : "text-[var(--selo-info-texto)]")}>em andamento{e.prazo && ` · prazo ${quando(e.prazo)}`}{e.atrasada && " · atrasada"}</span>}
            </p>
            <p className="text-xs text-muted-foreground">
              {[e.quem && `${e.quem}${e.papel ? ` (${e.papel})` : ""}`, e.inicio && `${quando(e.inicio)}${e.fim ? ` → ${quando(e.fim)}` : ""}`].filter(Boolean).join(" · ")}
            </p>
            {e.obs && <p className="mt-0.5 rounded bg-[var(--selo-aviso-fundo)] px-2 py-1 text-xs text-[var(--selo-aviso-texto)]">{e.obs}</p>}
            {e.resumo && <p className="mt-0.5 whitespace-pre-line text-xs text-muted-foreground">{e.resumo}</p>}
          </li>
        )
      })}
    </ol>
  )
}
