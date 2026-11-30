// "Fazer ata" no compromisso da agenda (29/11/2026): cria a ata ligada ao projeto que o assunto cita, já com a
// pauta das pendências dele. Sem projeto claro (nenhum ou mais de um), pede para escolher. Se já existe a ata
// desse projeto, nesse dia e com esse título, abre a que existe (não duplica).

import { useState } from "react"
import { useShallow } from "zustand/react/shallow"
import { NotebookPen } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { acoesDoHoje } from "@/lib/acoesHoje"
import { pautaDoProjeto, projetoDoCompromisso } from "@/lib/pauta"
import { projetoAtivo } from "@/lib/projetoAtivo"
import { slugAba } from "@/lib/projetosLista"
import { ir } from "@/lib/rota"
import type { Compromisso, Projeto } from "@/lib/tipos"
import { hojeISO } from "@/lib/vinculos"
import { useCentral } from "@/store/useCentral"

export function BotaoFazerAta({ c }: { c: Compromisso }) {
  const { projetos, notas, tarefas, snaps, descartes, criar } = useCentral(useShallow(s => ({ projetos: s.projetos, notas: s.notas, tarefas: s.tarefas, snaps: s.snaps, descartes: s.descartes, criar: s.criar })))
  const [escolher, setEscolher] = useState(false)
  const dia = c.inicio.slice(0, 10)
  const titulo = c.assunto?.trim() || "Reunião"

  async function criarAta(p: Projeto | null) {
    setEscolher(false)
    const rota = p ? `/projeto/${p.id}/${slugAba("Notas")}` : "/reunioes"
    const existente = notas.find(n => n.tipo === "Ata" && n.data === dia && n.titulo === titulo && (n.projetoId ?? null) === (p?.id ?? null))
    if (existente) { toast.info("A ata desta reunião já existe: abrindo."); ir(rota); return }
    const pauta = p ? pautaDoProjeto(p, acoesDoHoje({ projetos, snaps, tarefas, hoje: hojeISO(), descartes }), tarefas) : ""
    const convidados = (c.participantes ?? "").split(/[;,]/).map(s => s.trim()).filter(Boolean)
    const n = await criar("notas", {
      ...(p ? { projetoId: p.id } : {}), titulo, data: dia, tipo: "Ata",
      texto: p ? `Pauta\n${pauta}\n\nDiscussão\n\nEncaminhamentos\n` : "Pauta\n\nDiscussão\n\nEncaminhamentos\n",
      ...(convidados.length ? { convidados } : {}),
    })
    if (n) { toast.success(p ? `Ata criada em ${p.nome}, com a pauta das pendências.` : "Ata criada sem projeto."); ir(rota) }
  }

  const abrir = () => {
    const p = projetoDoCompromisso(c, projetos)
    if (p) void criarAta(p)
    else setEscolher(true)
  }

  return (
    <>
      <button type="button" onClick={abrir} title="Criar a ata desta reunião (ligada ao projeto, com a pauta das pendências dele)"
        className="shrink-0 rounded p-1 text-muted-foreground opacity-0 hover:bg-secondary hover:text-foreground group-hover:opacity-100 focus:opacity-100">
        <NotebookPen className="size-4" />
      </button>
      {escolher && (
        <Dialog open onOpenChange={a => !a && setEscolher(false)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Ata de "{titulo}"</DialogTitle>
              <DialogDescription>O assunto não cita um projeto só. De qual projeto é esta reunião?</DialogDescription>
            </DialogHeader>
            <div className="max-h-80 space-y-1 overflow-auto">
              {projetos.filter(projetoAtivo).sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR")).map(p => (
                <Button key={p.id} variant="ghost" className="w-full justify-start" onClick={() => void criarAta(p)}>{p.nome}</Button>
              ))}
              <Button variant="outline" className="w-full justify-start" onClick={() => void criarAta(null)}>Sem projeto</Button>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </>
  )
}
