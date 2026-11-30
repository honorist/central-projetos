// Aba "Mudanças" do projeto (29/11/2026): o controle de mudanças é a Solicitação de Mudança (SM) do GreenDocs.
// Uma linha por SM (a mais nova primeiro) com título, valor, nova data e situação; o clique abre tudo o que
// foi preenchido no formulário, em blocos. Só leitura: a SM é criada e aprovada no GreenDocs.

import { useState } from "react"
import { ChevronDown, ChevronRight, ExternalLink } from "lucide-react"
import { blocosDaSm, resumoSm } from "@/lib/mudancas-sm"
import { data } from "@/lib/format"
import { urlGreendocsItem } from "@/lib/links"
import type { Projeto, TermoProjeto } from "@/lib/tipos"
import { termosDoProjeto } from "@/lib/vinculos"
import { useCentral } from "@/store/useCentral"
import { Vazio } from "./comum"

const dataSeFor = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}/.test(v) ? data(v.slice(0, 10)) : v)
/** número do formulário com ponto de milhar; o resto como veio */
const valorCampo = (nome: string, v: string) =>
  /\$/.test(nome) && /^-?\d+(\.\d+)?$/.test(v) ? Number(v).toLocaleString("pt-BR", { maximumFractionDigits: 2 }) : dataSeFor(v) ?? v

export function MudancasProjeto({ p }: { p: Projeto }) {
  const greendocs = useCentral(s => s.snaps.greendocs)
  const sms = termosDoProjeto(p, greendocs).filter(t => t.tipo === "SM").sort((a, b) => (b.docId ?? 0) - (a.docId ?? 0))
  if (!p.pep) return <Vazio>Cadastre o PEP para achar as solicitações de mudança no GreenDocs.</Vazio>
  if (!sms.length) return <Vazio>Nenhuma solicitação de mudança no GreenDocs para este projeto.</Vazio>
  return (
    <div className="cp-cascata space-y-2">
      <p className="text-xs text-muted-foreground">Solicitações de mudança (SM) do GreenDocs, lidas na coleta. Criar e aprovar continua no GreenDocs.</p>
      {sms.map(t => <LinhaSm key={t.docId ?? t.item} t={t} />)}
    </div>
  )
}

function LinhaSm({ t }: { t: TermoProjeto }) {
  const [aberta, setAberta] = useState(false)
  const r = resumoSm(t.campos)
  const blocos = t.campos ? blocosDaSm(t.campos) : []
  return (
    <div className="rounded-xl border bg-card">
      <button type="button" className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-left hover:bg-muted/50" onClick={() => setAberta(a => !a)} aria-expanded={aberta}>
        {aberta ? <ChevronDown className="size-4 shrink-0" /> : <ChevronRight className="size-4 shrink-0" />}
        <span className="font-mono text-xs font-bold">{t.item}{t.rev ? ` rev ${t.rev}` : ""}</span>
        <span className="min-w-40 flex-1 font-semibold">{r.titulo ?? "(sem título)"}</span>
        {r.valor && <span className="text-sm tabular-nums">{valorCampo("$", r.valor)}</span>}
        {r.novaData && <span className="text-xs text-muted-foreground">nova data {dataSeFor(r.novaData)}</span>}
        <span className="text-xs">
          {t.concluido ? <span className="font-semibold text-[var(--marca-verde-escuro)]">concluída</span>
            : <>{t.etapa ?? "em andamento"}{t.comQuem ? <>, com <b>{t.comQuem}</b></> : null}{t.desde ? ` desde ${data(t.desde)}` : ""}</>}
        </span>
      </button>
      {aberta && (
        <div className="border-t px-3 py-2">
          {!t.campos ? <p className="text-sm text-muted-foreground">Campos ainda não lidos: rode a coleta do GreenDocs.</p> : (
            <div className="grid gap-3 md:grid-cols-2">
              {blocos.map(b => (
                <div key={b.titulo}>
                  <p className="titulo-secao mb-1 text-2xs">{b.titulo}</p>
                  <dl className="space-y-1 text-sm">
                    {b.linhas.map(([k, v]) => (
                      <div key={k}><dt className="text-2xs text-muted-foreground">{k}</dt><dd className="whitespace-pre-line break-words">{valorCampo(k, v)}</dd></div>
                    ))}
                  </dl>
                </div>
              ))}
            </div>
          )}
          {t.docId != null && (
            <a className="mt-2 inline-flex items-center gap-1 text-xs text-primary hover:underline" href={urlGreendocsItem(t.docId)} target="_blank" rel="noreferrer">
              Abrir no GreenDocs <ExternalLink className="size-3" />
            </a>
          )}
        </div>
      )}
    </div>
  )
}
