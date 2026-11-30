// Painel de um documento do GreenDocs: andamento (etapa, com quem, há quantos dias, prazo)
// e o arquivo aberto ali mesmo (PDF), baixado pela Central com a senha do cofre.

import { useState } from "react"
import { ExternalLink, FileText } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { GdItem } from "@/lib/tipos"
import * as api from "@/lib/api"
import { data } from "@/lib/format"
import { Dias } from "./comum"
import { BotaoFixar, PainelLateral, SecaoPainel } from "./PainelLateral"
import { daEmpresa } from "@/lib/configPublica"

export function PainelDoc({ d, onFechar }: { d: GdItem; onFechar: () => void }) {
  const [verArquivo, setVerArquivo] = useState(true)
  const url = d.docId ? api.urlArquivoGreendocs(d.docId) : undefined
  return (
    <PainelLateral largo onFechar={onFechar}
      titulo={<><span className="font-mono">{d.item}</span>{d.rev && <span className="text-sm font-normal text-muted-foreground">rev {d.rev}</span>}</>}
      subtitulo={<>{d.titulo}{d.tipo && ` (${d.tipo})`}{d.agrupamento && ` · ${d.agrupamento}`}</>}
      acoes={<>
        {d.docId && <BotaoFixar item={{ tipo: "doc", chave: String(d.docId), titulo: `${d.item}${d.rev ? ` rev ${d.rev}` : ""} ${d.titulo ?? ""}`.trim(), rota: `/documentos/${d.docId}` }} />}
        {url && <Button size="sm" variant="outline" onClick={() => window.open(url, "_blank", "noreferrer")}><ExternalLink className="size-4" />Abrir arquivo</Button>}
      </>}>
      <SecaoPainel titulo="Andamento">
        <dl className="grid gap-x-4 gap-y-2 sm:grid-cols-3">
          <div><dt className="text-xs text-muted-foreground">Etapa</dt><dd>{d.etapa ?? "-"}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Com quem</dt><dd className="font-semibold">{d.comQuem ?? "-"}{d.empresa && !daEmpresa(d.empresa) && <span className="ml-1 rounded bg-[var(--selo-info-fundo)] px-1 text-3xs font-bold text-[var(--selo-info-texto)]">{d.empresa}</span>}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Parado</dt><dd className="flex items-center gap-2"><Dias dias={d.diasParado} />{d.desde && <span className="text-xs text-muted-foreground">desde {data(d.desde)}</span>}</dd></div>
          {d.prazo && <div><dt className="text-xs text-muted-foreground">Prazo</dt><dd className={(d.atrasoDias ?? 0) > 0 ? "font-semibold text-destructive" : ""}>{data(d.prazo)}{(d.atrasoDias ?? 0) > 0 && ` (${d.atrasoDias} dias de atraso)`}</dd></div>}
          {d.fornecedor && <div><dt className="text-xs text-muted-foreground">Fornecedor</dt><dd>{d.fornecedor}</dd></div>}
          {d.disciplina && <div><dt className="text-xs text-muted-foreground">Disciplina</dt><dd>{d.disciplina}</dd></div>}
        </dl>
      </SecaoPainel>
      <SecaoPainel titulo="Arquivo" acao={url && <Button size="sm" variant="ghost" onClick={() => setVerArquivo(v => !v)}>{verArquivo ? "Esconder" : "Mostrar"}</Button>}>
        {!url ? <p className="text-xs text-muted-foreground">Sem o número do documento na coleta: abra pelo GreenDocs.</p>
          : verArquivo ? (
            <object data={url} type="application/pdf" className="h-[70vh] w-full rounded-lg border bg-muted/30">
              <p className="flex items-center gap-2 p-4 text-sm text-muted-foreground"><FileText className="size-4" />O arquivo não é PDF ou o navegador não mostra aqui: use "Abrir arquivo".</p>
            </object>
          ) : null}
        <p className="mt-1 text-2xs text-muted-foreground">Baixado do GreenDocs na hora, com a senha guardada em Integrações › Senhas dos sistemas.</p>
      </SecaoPainel>
    </PainelLateral>
  )
}
