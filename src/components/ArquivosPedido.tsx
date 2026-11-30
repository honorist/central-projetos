// Coluna "Arquivos" das Compras do projeto: os arquivos da pasta ligados ao pedido (pelo número no nome, ou
// ligados à mão) e os sugeridos pelo fornecedor (em 07, 09 e 10), que o usuário liga ou recusa. Abre no Windows.

import { useMemo, useState } from "react"
import { toast } from "sonner"
import { Check, FileText, Paperclip, Search, X } from "lucide-react"
import * as api from "@/lib/api"
import type { Projeto } from "@/lib/tipos"
import { arquivosDoPedido, decidir } from "@/lib/arquivosPedido"
import { useCentral } from "@/store/useCentral"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"

const nomeDe = (rel: string) => rel.split(/[\\/]/).at(-1) ?? rel
const dirDe = (rel: string) => rel.split(/[\\/]/).slice(0, -1).join(" › ")
const sem = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()

export function ArquivosPedido({ p, pedido, fornecedor, arquivos }: { p: Projeto; pedido: string; fornecedor?: string; arquivos: api.ArquivoProjeto[] }) {
  const salvar = useCentral(s => s.salvar)
  const [aberto, setAberto] = useState(false)
  const [busca, setBusca] = useState("")
  const escolha = p.arquivosPedidos?.[pedido]
  const { ligados, sugeridos } = useMemo(() => arquivosDoPedido(pedido, fornecedor, arquivos, escolha), [pedido, fornecedor, arquivos, escolha])
  const termos = sem(busca).split(/\s+/).filter(Boolean)
  const outros = useMemo(() => termos.length ? arquivos.filter(a => !ligados.includes(a.rel) && termos.every(t => sem(a.rel).includes(t))).slice(0, 30) : [], [arquivos, ligados, termos])

  const abrir = (rel: string) => api.abrirArquivoProjeto(p.id, rel).catch(e => toast.error(`Não abriu: ${(e as Error).message}`))
  const mudar = (rel: string, acao: "ligar" | "recusar") => salvar("projetos", { ...p, arquivosPedidos: { ...(p.arquivosPedidos ?? {}), [pedido]: decidir(escolha, rel, acao) } })

  if (!p.pasta) return <span className="text-muted-foreground">-</span>
  const linha = (rel: string, botoes: React.ReactNode) => (
    <li key={rel} className="flex items-center gap-2 py-1 text-sm">
      <FileText className="size-4 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1">
        <button type="button" className="block max-w-full truncate text-left hover:text-primary hover:underline" title={`Abrir ${rel}`} onClick={() => abrir(rel)}>{nomeDe(rel)}</button>
        <span className="block truncate text-xs text-muted-foreground">{dirDe(rel) || "(raiz)"}</span>
      </div>
      {botoes}
    </li>
  )

  return (
    <>
      <button type="button" onClick={() => setAberto(true)} title="Arquivos da pasta ligados a este pedido (contrato, proposta, medições)"
        className="inline-flex items-center gap-1 whitespace-nowrap rounded px-1 text-xs hover:bg-accent">
        <Paperclip className="size-3.5 text-muted-foreground" />
        {ligados.length || <span className="text-muted-foreground">0</span>}
        {sugeridos.length > 0 && <span className="rounded-full bg-[var(--selo-aviso-fundo)] px-1.5 text-[10px] font-semibold text-[var(--selo-aviso-texto-forte)]">{sugeridos.length} sugerido{sugeridos.length > 1 && "s"}</span>}
      </button>
      <Dialog open={aberto} onOpenChange={setAberto}>
        <DialogContent className="sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>Arquivos do pedido {pedido}</DialogTitle>
            <DialogDescription>{fornecedor ?? "Fornecedor não informado"}. Ligados sozinhos pelo número do pedido no nome; sugeridos pelo fornecedor em 07, 09 e 10.</DialogDescription>
          </DialogHeader>
          <div className="max-h-[60vh] space-y-4 overflow-y-auto">
            <section>
              <h3 className="titulo-secao mb-1 text-xs">Ligados ({ligados.length})</h3>
              {ligados.length ? <ul className="divide-y">{ligados.map(r => linha(r, <Button size="sm" variant="ghost" title="Não é deste pedido" onClick={() => mudar(r, "recusar")}><X className="size-4" />Tirar</Button>))}</ul>
                : <p className="text-sm text-muted-foreground">Nenhum arquivo ligado ainda.</p>}
            </section>
            {sugeridos.length > 0 && (
              <section>
                <h3 className="titulo-secao mb-1 text-xs">Sugeridos pelo fornecedor ({sugeridos.length})</h3>
                <ul className="divide-y">{sugeridos.map(r => linha(r, <>
                  <Button size="sm" variant="outline" onClick={() => mudar(r, "ligar")}><Check className="size-4" />Ligar</Button>
                  <Button size="sm" variant="ghost" title="Não é deste pedido: não sugerir de novo" onClick={() => mudar(r, "recusar")}><X className="size-4" /></Button>
                </>))}</ul>
              </section>
            )}
            <section>
              <h3 className="titulo-secao mb-1 text-xs">Ligar outro arquivo da pasta</h3>
              <div className="relative">
                <Search className="absolute left-2.5 top-2 size-4 text-muted-foreground" />
                <input className="h-8 w-full rounded-md border bg-card pl-8 pr-2 text-sm" placeholder="Buscar pelo nome ou subpasta" aria-label="Buscar arquivo para ligar" value={busca} onChange={e => setBusca(e.target.value)} />
              </div>
              {termos.length > 0 && (outros.length
                ? <ul className="mt-1 divide-y">{outros.map(a => linha(a.rel, <Button size="sm" variant="outline" onClick={() => mudar(a.rel, "ligar")}><Check className="size-4" />Ligar</Button>))}</ul>
                : <p className="mt-1 text-sm text-muted-foreground">Nenhum arquivo com "{busca}".</p>)}
            </section>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
