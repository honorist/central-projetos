// Soltar arquivos (do Explorer ou do Outlook) em cima da página do projeto: cada um é copiado para a
// pasta do projeto no OneDrive (rota /api/projetos/:id/arquivo, que só grava dentro de 01 - Projetos).
// Só reage a arquivo: arrastar cartão, texto ou link continua como antes.

import { useRef, useState, type ReactNode } from "react"
import { FolderInput } from "lucide-react"
import { toast } from "sonner"
import * as api from "@/lib/api"
import type { Projeto } from "@/lib/tipos"
import { paraBase64, temArquivo } from "@/lib/soltar"


export function SoltarArquivos({ p, children }: { p: Projeto; children: ReactNode }) {
  const [sobre, setSobre] = useState(false)
  // em cima de uma área que recebe o arquivo por conta própria (aba Arquivos: vai para a subpasta aberta)
  const [interno, setInterno] = useState(false)
  // dragenter/dragleave disparam a cada filho: conta para saber quando saiu de vez
  const profundidade = useRef(0)

  async function soltar(arquivos: FileList) {
    if (!p.pasta) { toast.error("Ligue a pasta do projeto (OneDrive) na configuração do projeto para soltar arquivos aqui."); return }
    for (const f of [...arquivos]) {
      const id = toast.loading(`Copiando ${f.name} para a pasta do projeto...`)
      try {
        const r = await api.enviarArquivoProjeto(p.id, f.name, await paraBase64(f))
        toast.success(`${r.nome} copiado para ${p.pasta}`, { id, description: r.arquivo })
      } catch (e) {
        toast.error(`${f.name}: ${(e as Error).message}`, { id })
      }
    }
  }

  return (
    <div className="relative"
      onDragEnter={e => { if (!temArquivo(e)) return; profundidade.current++; setSobre(true) }}
      onDragOver={e => {
        if (!temArquivo(e)) return
        setInterno(!!(e.target as Element).closest?.("[data-soltar-proprio]"))
        e.preventDefault()
        e.dataTransfer.dropEffect = "copy"
      }}
      onDragLeave={e => { if (!temArquivo(e)) return; profundidade.current = Math.max(0, profundidade.current - 1); if (!profundidade.current) setSobre(false) }}
      onDrop={e => {
        if (!temArquivo(e)) return
        profundidade.current = 0
        setSobre(false)
        if (e.defaultPrevented) return // já tratado pela área de dentro (aba Arquivos)
        e.preventDefault()
        void soltar(e.dataTransfer.files)
      }}>
      {children}
      {sobre && !interno && (
        <div className="pointer-events-none absolute inset-0 z-30 flex items-start justify-center rounded-xl border-2 border-dashed border-primary bg-primary/10 pt-24">
          <div className="flex items-center gap-2 rounded-full bg-card px-4 py-2 text-sm font-semibold shadow">
            <FolderInput className="size-4 text-primary" />
            {p.pasta ? `Solte para copiar para a pasta "${p.pasta}"` : "Ligue a pasta do projeto para soltar arquivos aqui"}
          </div>
        </div>
      )}
    </div>
  )
}
