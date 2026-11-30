// Projetos do GreenDocs do projeto (29/11/2026): os ligados pelo PEP no nome (fixos), os que o usuário ligou e as
// sugestões dos que não têm o PEP no nome (mesmo código AX ou nome parecido). Decisão dele: sugere e ele confirma;
// o projeto ligado entra na próxima coleta do GreenDocs.

import { useMemo } from "react"
import { Check, Link2, Unlink, X } from "lucide-react"
import { toast } from "sonner"
import { useShallow } from "zustand/react/shallow"
import { Button } from "@/components/ui/button"
import { ligadosDoProjeto, sugerirProjetosGd } from "@/lib/greendocsSugestoes"
import type { Projeto } from "@/lib/tipos"
import { useCentral } from "@/store/useCentral"
import { Secao } from "../comum"

const n = (v: number) => v.toLocaleString("pt-BR")
const chave = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim()

export function ProjetosGdDoProjeto({ p }: { p: Projeto }) {
  const { catalogo, salvar } = useCentral(useShallow(s => ({ catalogo: s.snaps.greendocs?.catalogoGd, salvar: s.salvar })))
  const ligados = useMemo(() => (catalogo ? ligadosDoProjeto(p, catalogo) : []), [catalogo, p])
  const sugestoes = useMemo(() => (catalogo ? sugerirProjetosGd(p, catalogo) : []), [catalogo, p])
  if (!catalogo) return <p className="text-xs text-muted-foreground">A lista de projetos do GreenDocs chega na próxima coleta do GreenDocs; aí aparecem as sugestões dos projetos sem o PEP no nome.</p>

  const ligar = async (nome: string) => {
    const r = await salvar("projetos", { ...p, greendocsProjetos: [...(p.greendocsProjetos ?? []), nome], greendocsRecusados: (p.greendocsRecusados ?? []).filter(x => chave(x) !== chave(nome)) })
    if (r) toast.success(`Ligado. Os documentos de "${nome}" entram na próxima coleta do GreenDocs.`)
  }
  const naoE = (nome: string) => salvar("projetos", { ...p, greendocsRecusados: [...(p.greendocsRecusados ?? []), nome] })
  const desligar = (nome: string) => salvar("projetos", { ...p, greendocsProjetos: (p.greendocsProjetos ?? []).filter(x => chave(x) !== chave(nome)) })

  return (
    <Secao titulo="Projetos do GreenDocs" acao={<span className="text-xs text-muted-foreground">pelo PEP no nome, ligados por você e sugestões para os que não têm o PEP</span>}>
      <ul className="space-y-1 text-sm">
        {ligados.map(l => (
          <li key={l.nome} className="flex flex-wrap items-center gap-2">
            <Check className="size-4 text-[var(--marca-verde-escuro)]" />
            <span className="min-w-0 flex-1">{l.nome} <span className="text-xs text-muted-foreground">{n(l.itens)} itens · {l.porPep ? "pelo PEP" : "ligado por você"}</span></span>
            {!l.porPep && <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => desligar(l.nome)}><Unlink className="size-3.5" />Desligar</Button>}
          </li>
        ))}
        {!ligados.length && <li className="text-xs text-muted-foreground">Nenhum projeto do GreenDocs ligado ainda.</li>}
      </ul>
      {!!sugestoes.length && (
        <div className="mt-3 rounded-lg border border-dashed bg-muted/30 p-2.5">
          <p className="mb-1.5 text-xs font-semibold">Achei também no GreenDocs (sem o PEP no nome). É deste projeto?</p>
          <ul className="space-y-1 text-sm">
            {sugestoes.slice(0, 8).map(s => (
              <li key={s.nome} className="flex flex-wrap items-center gap-2">
                <span className="min-w-0 flex-1">{s.nome} <span className="text-xs text-muted-foreground">{n(s.itens)} itens · {s.motivo}</span></span>
                <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => ligar(s.nome)}><Link2 className="size-3.5" />Ligar</Button>
                <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => naoE(s.nome)}><X className="size-3.5" />Não é</Button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Secao>
  )
}
