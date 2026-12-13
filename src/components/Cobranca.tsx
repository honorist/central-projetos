// Janela do email de cobrança: revisar Para e Assunto, ver o corpo, copiar, criar rascunho no Outlook (que abre
// para revisar) ou abrir a janela de escrever do Outlook na web. Nada é enviado.

import { useState } from "react"
import { Copy, ExternalLink, Loader2, Mail, Paperclip, Sparkles, Undo2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import * as api from "@/lib/api"
import { montarCobranca, montarCobrancaProjeto, type Cobranca } from "@/lib/cobranca"
import type { Cobrado, GdItem } from "@/lib/tipos"
import { chaveDoc, registroDaCobranca } from "@/lib/cobrados"
import { useHistoricoCobranca } from "@/lib/useHistoricoCobranca"
import { abrirOutlookWeb } from "@/lib/outlookWeb"
import { useCentral } from "@/store/useCentral"

export function DialogCobranca({ projeto, empresa, pessoas, docs, onFechar }: {
  projeto: string; empresa: string; pessoas: string[]; docs: GdItem[]; onFechar: () => void
}) {
  const cadastro = useCentral(s => s.pessoas)
  const { anterior } = useHistoricoCobranca()
  const itens = docs.map(chaveDoc)
  const [base] = useState(() => montarCobranca({ projeto, empresa, pessoas, docs, cadastro, anterior: anterior(itens) }))
  return <DialogEmail titulo="Email de cobrança" descricao={`${projeto} · ${empresa}${pessoas.length ? ` · ${pessoas.join(", ")}` : ""} · ${docs.length} documentos`} base={base}
    cobranca={{ itens, quem: pessoas.join(", ") || empresa }} onFechar={onFechar} />
}

/** Cobrança do projeto inteiro: um email para todos que seguram documento dele. */
export function DialogCobrancaProjeto({ projeto, docs, comEmpresa, onFechar }: {
  projeto: string; docs: GdItem[]; comEmpresa: (d: GdItem) => boolean; onFechar: () => void
}) {
  const cadastro = useCentral(s => s.pessoas)
  const { anterior } = useHistoricoCobranca()
  const itens = docs.map(chaveDoc)
  const [base] = useState(() => montarCobrancaProjeto({ projeto, docs, comEmpresa, cadastro, anterior: anterior(itens) }))
  const quem = new Set(docs.map(d => d.comQuem).filter(Boolean)).size
  return <DialogEmail titulo="Email de cobrança do projeto" descricao={`${projeto} · ${docs.length} documentos · ${quem} ${quem === 1 ? "responsável" : "responsáveis"}`} base={base}
    cobranca={{ itens, quem: projeto }} onFechar={onFechar} />
}

/** Janela de qualquer email montado na tela (cobrança do GreenDocs, saldo a medir dos contratos). */
export function DialogEmail({ titulo, descricao, base, anexos, cobranca, onFechar }: {
  titulo: string; descricao: string; base: Cobranca
  /** arquivos que vão anexados no rascunho (ex.: o PPTX do report mensal) */
  anexos?: string[]
  /**
   * É uma cobrança (29/11/2026): ao criar o rascunho ou copiar, grava o registro com os itens cobrados;
   * "enviada" sai depois dos Itens Enviados (src/lib/cobrados.ts). Sem isto (report, aditivo...), nada é gravado.
   */
  cobranca?: { itens: string[]; quem: string }
  onFechar: () => void
}) {
  const [para, setPara] = useState(base.para)
  const [cc, setCc] = useState(base.cc ?? "")
  const [assunto, setAssunto] = useState(base.assunto)
  const [criando, setCriando] = useState(false)
  // "Melhorar texto" (29/11/2026): a IA reescreve as frases; o usuário vê antes de copiar ou criar o rascunho e pode voltar
  const [html, setHtml] = useState(base.html)
  const [melhorando, setMelhorando] = useState(false)
  const melhorado = html !== base.html
  const texto = melhorado ? new DOMParser().parseFromString(html, "text/html").body.textContent?.replace(/\n{3,}/g, "\n\n").trim() ?? base.texto : base.texto
  async function melhorar() {
    setMelhorando(true)
    try {
      const r = await api.melhorarTexto(html)
      setHtml(r.html)
      toast.success(`Texto melhorado pelo ${r.motor === "groq" ? `Groq (${r.modelo})` : "Claude"}. Revise antes de usar.`)
    } catch (e) {
      toast.error(`Não deu para melhorar: ${(e as Error).message}`)
    } finally {
      setMelhorando(false)
    }
  }
  const criar = useCentral(s => s.criar)
  // o Para e o Assunto que ficaram nos campos (o usuário pode ter editado), não os sugeridos
  const registrar = (via: Cobrado["via"]) => { if (cobranca) void criar("cobrancas", registroDaCobranca({ ...cobranca, para, assunto, via })) }

  async function copiarCorpo() {
    try {
      await navigator.clipboard.write([new ClipboardItem({
        "text/html": new Blob([html], { type: "text/html" }),
        "text/plain": new Blob([texto], { type: "text/plain" }),
      })])
    } catch {
      await navigator.clipboard.writeText(texto)
    }
  }
  async function copiar() {
    await copiarCorpo()
    registrar("copiado")
    toast.success("Email copiado. Cole no Outlook (a tabela vai formatada).")
  }
  // Outlook na web (12/12/2026): só abre a janela de escrever, com Para, Cc, Assunto e o texto; o usuário revisa e
  // envia por lá. Texto longo demais para o link vai copiado (sem registrar como "copiado": conta como rascunho).
  function outlookWeb() {
    void abrirOutlookWeb({ para, cc, assunto, texto }, {
      abrir: url => { window.open(url, "_blank", "noopener") },
      copiar: copiarCorpo,
      registrar: () => registrar("rascunho"),
      avisar: copiou => copiou
        ? toast.info("Texto copiado: cole no corpo do email")
        : toast.error("Não deu para copiar o texto: o Outlook abriu sem o corpo."),
    })
  }
  async function rascunho() {
    setCriando(true)
    try {
      await api.criarRascunho({ para, cc, assunto, html, ...(anexos?.length ? { anexos } : {}) })
      registrar("rascunho")
      toast.success("Rascunho criado e aberto no Outlook. Revise e envie por lá.")
      onFechar()
    } catch (e) {
      toast.error(`Não deu para criar o rascunho: ${(e as Error).message}`)
    } finally {
      setCriando(false)
    }
  }

  const campo = "w-full rounded-md border bg-background px-2 py-1 text-sm"
  return (
    <Dialog open onOpenChange={a => !a && onFechar()}>
      <DialogContent className="flex max-h-[90vh] flex-col gap-3 sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>{titulo}</DialogTitle>
          <DialogDescription>{descricao}</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-[4.5rem_1fr] items-center gap-x-2 gap-y-1.5 text-sm">
          <label className="text-muted-foreground">Para</label>
          <input aria-label="Para" className={campo} value={para} onChange={e => setPara(e.target.value)} placeholder="nomes ou emails separados por ;" />
          <label className="text-muted-foreground">Cc</label>
          <input aria-label="Cc" className={campo} value={cc} onChange={e => setCc(e.target.value)} />
          <label className="text-muted-foreground">Assunto</label>
          <input aria-label="Assunto" className={campo} value={assunto} onChange={e => setAssunto(e.target.value)} />
          {!!anexos?.length && (
            <>
              <label className="text-muted-foreground">Anexo</label>
              <p className="flex flex-wrap items-center gap-2">{anexos.map(a => <span key={a} className="inline-flex items-center gap-1 rounded border px-2 py-0.5 text-xs" title={a}><Paperclip className="size-3.5" />{a.split(/[\\/]/).pop()}</span>)}</p>
            </>
          )}
        </div>
        {base.aviso && <p className="rounded-md bg-[var(--selo-aviso-fundo)] px-3 py-1.5 text-xs text-[var(--selo-aviso-texto-forte)]">{base.aviso}</p>}
        <div className="min-h-0 flex-1 overflow-auto rounded-md border bg-white p-4 text-black" dangerouslySetInnerHTML={{ __html: html }} />
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={rascunho} disabled={criando}>
            {criando ? <Loader2 className="size-4 animate-spin" /> : <Mail className="size-4" />}Criar rascunho no Outlook
          </Button>
          <Button variant="outline" onClick={outlookWeb} title="Abre a janela de escrever do Outlook na web, para revisar e enviar por lá"><ExternalLink className="size-4" />Outlook na web</Button>
          <Button variant="outline" onClick={copiar}><Copy className="size-4" />Copiar email</Button>
          <Button variant="outline" onClick={melhorar} disabled={melhorando} title="A IA reescreve as frases mais claras, sem mexer em números, nomes nem tabelas">
            {melhorando ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}Melhorar texto
          </Button>
          {melhorado && <Button variant="ghost" size="sm" onClick={() => setHtml(base.html)}><Undo2 className="size-4" />Voltar ao original</Button>}
          {/* quem copia cola o assunto à mão no Outlook: igual ao registrado, para a Central achar nos Enviados (revisão 29/11) */}
          <Button variant="ghost" size="sm" onClick={async () => { await navigator.clipboard.writeText(assunto); toast.success("Assunto copiado. Use exatamente este no Outlook.") }}><Copy className="size-4" />Copiar assunto</Button>
          <p className="ml-auto text-xs text-muted-foreground">O rascunho abre no Outlook para você revisar e enviar. A Central nunca envia.</p>
        </div>
      </DialogContent>
    </Dialog>
  )
}
