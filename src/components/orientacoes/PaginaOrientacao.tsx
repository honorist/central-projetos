// A página de orientação como o visitante vê (07/12/2026): capa, aviso, passo a passo numerado, blocos de
// informação, contatos clicáveis, anexos e endereço. A mesma na aba Orientações (pré-visualização) e na
// página pública /orientacoes/<slug>. Só recebe o conteúdo e como montar a URL de cada anexo: não chama a API.

import type { ReactNode } from "react"
import { BadgeCheck, CalendarClock, Download, ExternalLink, FileText, Info, Mail, MapPin, Navigation, Paperclip, Phone, TriangleAlert } from "lucide-react"
import { ICONES_ETAPA } from "./iconesEtapa"
import { blocos, comoChegar, ehImagem, hrefTelefone, pedacos, type ConteudoOrientacao, type ContatoOrientacao, type Cor, type EtapaOrientacao } from "@/lib/orientacoes"
import { cn } from "@/lib/utils"

/** Cores dos blocos: as da marca e os selos que a Central já usa (nada de paleta nova). */
const COR: Record<Cor, { borda: string; fundo: string; titulo: string }> = {
  verde: { borda: "border-l-[var(--marca-verde)]", fundo: "bg-[var(--green-050)] dark:bg-card", titulo: "text-[var(--marca-verde-escuro)]" },
  azul: { borda: "border-l-[var(--status-info)]", fundo: "bg-[var(--selo-info-fundo)]", titulo: "text-[var(--selo-info-texto)]" },
  amarelo: { borda: "border-l-[var(--status-warning)]", fundo: "bg-[var(--selo-aviso-fundo)]", titulo: "text-[var(--selo-aviso-texto-forte)]" },
  vermelho: { borda: "border-l-[var(--status-danger)]", fundo: "bg-[var(--selo-perigo-fundo)]", titulo: "text-[var(--selo-perigo-texto)]" },
  roxo: { borda: "border-l-[#7E4E9B]", fundo: "bg-card", titulo: "text-[#7E4E9B]" },
  cinza: { borda: "border-l-[var(--neutral-300)]", fundo: "bg-card", titulo: "text-foreground" },
}

function Linha({ texto }: { texto: string }) {
  return (
    <>
      {pedacos(texto).map((p, i) =>
        p.tipo === "link" ? (
          <a key={i} href={p.href} target={p.href.startsWith("mailto:") ? undefined : "_blank"} rel="noopener noreferrer"
            className="font-semibold text-[var(--marca-verde-escuro)] underline underline-offset-2 break-words hover:text-primary">{p.texto}</a>
        ) : p.tipo === "forte" ? <strong key={i}>{p.texto}</strong> : <span key={i}>{p.texto}</span>,
      )}
    </>
  )
}

/** Texto livre: parágrafos, listas com "- " e numeradas com "1. ", links e **negrito**. */
export function TextoRico({ texto, className }: { texto?: string; className?: string }) {
  const bs = blocos(texto)
  if (!bs.length) return null
  return (
    <div className={cn("space-y-2 text-[15px] leading-relaxed", className)}>
      {bs.map((b, i) =>
        b.tipo === "paragrafo" ? <p key={i}>{b.linhas.map((l, j) => <span key={j}>{j > 0 && <br />}<Linha texto={l} /></span>)}</p>
          : b.tipo === "lista" ? <ul key={i} className="list-disc space-y-1 pl-5">{b.itens.map((t, j) => <li key={j}><Linha texto={t} /></li>)}</ul>
            : <ol key={i} className="list-decimal space-y-1 pl-5">{b.itens.map((t, j) => <li key={j}><Linha texto={t} /></li>)}</ol>,
      )}
    </div>
  )
}

function Contato({ c }: { c: ContatoOrientacao }) {
  return (
    <div className="rounded-lg border bg-background/70 p-3">
      {c.nome && <div className="font-bold">{c.nome}</div>}
      {c.obs && <div className="text-sm text-muted-foreground">{c.obs}</div>}
      <div className="mt-1.5 flex flex-wrap gap-2">
        {c.email && <a href={`mailto:${c.email}`} className="inline-flex items-center gap-1.5 rounded-full border bg-card px-3 py-1.5 text-sm font-semibold hover:border-primary hover:text-primary"><Mail className="size-4" />{c.email}</a>}
        {c.telefone && <a href={hrefTelefone(c.telefone)} className="inline-flex items-center gap-1.5 rounded-full border bg-card px-3 py-1.5 text-sm font-semibold hover:border-primary hover:text-primary"><Phone className="size-4" />{c.telefone}</a>}
      </div>
    </div>
  )
}

function Imagens({ nomes, url }: { nomes?: string[]; url: (nome: string) => string }) {
  const so = (nomes ?? []).filter(ehImagem)
  if (!so.length) return null
  return (
    <div className="mt-3 flex flex-wrap gap-3">
      {so.map(n => (
        <a key={n} href={url(n)} target="_blank" rel="noopener noreferrer" className="block overflow-hidden rounded-lg border bg-white">
          <img src={url(n)} alt="" loading="lazy" className="h-40 w-auto max-w-full object-contain" />
        </a>
      ))}
    </div>
  )
}

function BotaoAnexo({ nome, titulo, url }: { nome: string; titulo?: string; url: string }) {
  const ext = nome.split(".").pop()?.toUpperCase()
  return (
    <a href={url} target="_blank" rel="noopener noreferrer"
      className="flex items-center gap-3 rounded-lg border bg-card p-3 transition-colors hover:border-primary hover:bg-accent">
      <span className="grid size-9 shrink-0 place-items-center rounded-md bg-[var(--green-050)] text-[var(--marca-verde-escuro)] dark:bg-secondary"><FileText className="size-5" /></span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-semibold">{titulo || nome}</span>
        <span className="text-xs text-muted-foreground">{ext}</span>
      </span>
      <Download className="size-4 shrink-0 text-muted-foreground" />
    </a>
  )
}

function Etapa({ e, n, ultima, url, tituloAnexo }: { e: EtapaOrientacao; n: number; ultima: boolean; url: (nome: string) => string; tituloAnexo: (nome: string) => string | undefined }) {
  const Icone = ICONES_ETAPA[e.icone ?? ""]?.Icone
  return (
    <li className="relative flex gap-3 sm:gap-4">
      {/* trilho entre as etapas */}
      {!ultima && <span aria-hidden className="absolute top-11 bottom-0 left-[19px] w-0.5 bg-[var(--marca-verde)]/40 sm:left-[21px]" />}
      <span aria-hidden className="relative z-10 grid size-10 shrink-0 place-items-center rounded-full bg-[var(--marca-verde)] text-lg font-black text-white shadow-sm sm:size-11">{n}</span>
      <div className={cn("min-w-0 flex-1 rounded-xl border bg-card p-4 shadow-sm", !ultima && "mb-4")}>
        <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
          <h3 className="flex min-w-0 flex-1 items-center gap-2 text-lg font-extrabold leading-tight">
            {Icone && <Icone className="size-5 shrink-0 text-[var(--marca-verde-escuro)]" />}
            <span><span className="sr-only">Etapa {n}: </span>{e.titulo}</span>
          </h3>
          {e.prazo && <span className="inline-flex items-center gap-1 rounded-full bg-[var(--selo-info-fundo)] px-2.5 py-0.5 text-xs font-bold text-[var(--selo-info-texto)]"><CalendarClock className="size-3.5" />{e.prazo}</span>}
        </div>
        <TextoRico texto={e.texto} className="mt-2" />
        {e.alerta && (
          <div className="mt-3 flex gap-2 rounded-lg border border-[var(--status-warning)]/50 bg-[var(--selo-aviso-fundo)] p-3 text-sm font-semibold text-[var(--selo-aviso-texto-forte)]">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" /><TextoRico texto={e.alerta} className="text-sm" />
          </div>
        )}
        <Imagens nomes={e.imagens} url={url} />
        {!!e.anexos?.length && <div className="mt-3 grid gap-2 sm:grid-cols-2">{e.anexos.map(a => <BotaoAnexo key={a} nome={a} titulo={tituloAnexo(a)} url={url(a)} />)}</div>}
      </div>
    </li>
  )
}

export function PaginaOrientacao({ pagina, urlAnexo, formulario }: {
  pagina: ConteudoOrientacao
  urlAnexo: (nome: string) => string
  /** o formulário de pedido de visita, quando a página tem */
  formulario?: ReactNode
}) {
  const tituloAnexo = (nome: string) => pagina.anexos?.find(a => a.nome === nome)?.titulo
  const etapas = pagina.etapas ?? []
  return (
    <article className="mx-auto w-full max-w-3xl pb-10">
      {/* capa */}
      <header className="relative overflow-hidden rounded-b-2xl bg-[var(--marca-verde-escuro)] text-white sm:rounded-2xl">
        {pagina.capa && <img src={urlAnexo(pagina.capa)} alt="" className="absolute inset-0 h-full w-full object-cover opacity-35" />}
        <div className="relative flex items-end gap-4 p-5 pt-16 sm:p-8 sm:pt-24">
          <div className="min-w-0 flex-1">
            <h1 className="text-2xl font-black leading-tight sm:text-4xl">{pagina.titulo || "Orientações"}</h1>
            {pagina.subtitulo && <TextoRico texto={pagina.subtitulo} className="mt-2 text-white/90 [&_a]:text-white" />}
          </div>
          {pagina.logo && <img src={urlAnexo(pagina.logo)} alt="Logo" className="h-14 w-auto shrink-0 rounded-md bg-white p-1.5 sm:h-16" />}
        </div>
      </header>

      <div className="space-y-6 px-4 pt-5 sm:px-0">
        {pagina.aviso && (
          <div role="note" className="flex gap-3 rounded-xl border-2 border-[var(--status-warning)] bg-[var(--selo-aviso-fundo)] p-4 text-[var(--selo-aviso-texto-forte)]">
            <TriangleAlert className="mt-0.5 size-6 shrink-0" />
            <TextoRico texto={pagina.aviso} className="font-semibold" />
          </div>
        )}

        {!!etapas.length && (
          <section aria-labelledby="passo-a-passo">
            <h2 id="passo-a-passo" className="mb-1 text-xl font-black">Passo a passo</h2>
            <p className="mb-4 text-sm text-muted-foreground">Siga na ordem. Cada etapa depende da anterior.</p>
            <ol>{etapas.map((e, i) => <Etapa key={i} e={e} n={i + 1} ultima={i === etapas.length - 1} url={urlAnexo} tituloAnexo={tituloAnexo} />)}</ol>
          </section>
        )}

        {formulario}

        {pagina.endereco?.texto && (
          <section className="rounded-xl border bg-card p-4 shadow-sm">
            <h2 className="flex items-center gap-2 text-xl font-black"><MapPin className="size-5 text-[var(--marca-verde-escuro)]" />Endereço</h2>
            <p className="mt-2 text-[15px] font-semibold">{pagina.endereco.texto}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <a href={comoChegar(pagina.endereco.texto)} target="_blank" rel="noopener noreferrer"
                className="inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-bold text-primary-foreground hover:opacity-90"><Navigation className="size-4" />Como chegar</a>
              {pagina.endereco.mapa && <a href={pagina.endereco.mapa} target="_blank" rel="noopener noreferrer"
                className="inline-flex items-center gap-2 rounded-md border px-4 py-2 text-sm font-semibold hover:border-primary hover:text-primary"><ExternalLink className="size-4" />Ver no mapa</a>}
            </div>
          </section>
        )}

        {(pagina.secoes ?? []).map((s, i) => {
          const cor = COR[s.cor ?? "cinza"]
          return (
            <section key={i} className={cn("rounded-xl border border-l-4 p-4 shadow-sm", cor.borda, cor.fundo)}>
              <h2 className={cn("text-xl font-black", cor.titulo)}>{s.titulo}</h2>
              <TextoRico texto={s.texto} className="mt-2" />
              {!!s.lista?.length && <ul className="mt-2 space-y-1.5">{s.lista.map((t, j) => <li key={j} className="flex gap-2 text-[15px]"><BadgeCheck className="mt-0.5 size-4 shrink-0 text-[var(--marca-verde)]" /><span><Linha texto={t} /></span></li>)}</ul>}
              <Imagens nomes={s.imagens} url={urlAnexo} />
              {!!s.contatos?.length && <div className="mt-3 grid gap-2 sm:grid-cols-2">{s.contatos.map((c, j) => <Contato key={j} c={c} />)}</div>}
            </section>
          )
        })}

        {!!pagina.anexos?.filter(a => !ehImagem(a.nome)).length && (
          <section>
            <h2 className="mb-3 flex items-center gap-2 text-xl font-black"><Paperclip className="size-5 text-[var(--marca-verde-escuro)]" />Documentos para baixar</h2>
            <div className="grid gap-2 sm:grid-cols-2">{pagina.anexos.filter(a => !ehImagem(a.nome)).map(a => <BotaoAnexo key={a.nome} nome={a.nome} titulo={a.titulo} url={urlAnexo(a.nome)} />)}</div>
          </section>
        )}

        {pagina.contato && (pagina.contato.nome || pagina.contato.email || pagina.contato.telefone) && (
          <section className="rounded-xl border-2 border-[var(--marca-verde)] bg-card p-4">
            <h2 className="flex items-center gap-2 text-xl font-black"><Info className="size-5 text-[var(--marca-verde-escuro)]" />Dúvidas? Fale comigo</h2>
            <div className="mt-3"><Contato c={pagina.contato} /></div>
          </section>
        )}
      </div>
    </article>
  )
}
