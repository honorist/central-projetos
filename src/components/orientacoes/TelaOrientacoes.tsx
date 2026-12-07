// Aba Orientações (07/12/2026): as páginas de crachá e de visita que vão para terceiros e visitantes, cada uma
// com "Ver como o visitante vê", "Editar", link público, e os pedidos de visita que chegam pelo formulário.
// Rota: #/orientacoes/<cracha|visita|pedidos>.

import { useCallback, useEffect, useState } from "react"
import { Copy, ExternalLink, Eye, Loader2, Pencil, Save } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Carregando } from "@/components/comum"
import { anexosOrientacao, ErroConflito, lerOrientacao, salvarOrientacao } from "@/lib/api"
import { confirmar } from "@/lib/confirmar"
import { ID_DA_PAGINA, NOME_PAGINA, SLUGS, ehSlug, pedidosAbertos, urlAnexoInterno, urlPublica, paraGravar, type PaginaOrientacao, type Slug } from "@/lib/orientacoes"
import { ir } from "@/lib/rota"
import { useCentral } from "@/store/useCentral"
import { cn } from "@/lib/utils"
import { PaginaOrientacao as Pagina } from "./PaginaOrientacao"
import { EditorOrientacao } from "./EditorOrientacao"
import { FormVisita } from "./FormVisita"
import { PedidosVisita } from "./PedidosVisita"

function EditorDaPagina({ slug }: { slug: Slug }) {
  const id = ID_DA_PAGINA[slug]
  const [salva, setSalva] = useState<PaginaOrientacao | null>(null)
  const [rascunho, setRascunho] = useState<PaginaOrientacao | null>(null)
  const [anexos, setAnexos] = useState<string[]>([])
  const [modo, setModo] = useState<"ver" | "editar">("ver")
  const [salvando, setSalvando] = useState(false)
  const mudou = !!rascunho && JSON.stringify(rascunho) !== JSON.stringify(salva)

  const [versaoLida, setVersaoLida] = useState(0)
  const carregar = useCallback(() => setVersaoLida(v => v + 1), [])
  useEffect(() => {
    let vivo = true
    Promise.all([lerOrientacao<PaginaOrientacao>(id), anexosOrientacao(id).catch(() => [])]).then(([p, a]) => {
      if (!vivo) return
      // página que ainda não existe: começa em branco e nasce no primeiro Salvar
      const pagina = p ?? { id, criadoEm: "", atualizadoEm: "", titulo: slug === "cracha" ? "Emissão de crachá" : "Visita", etapas: [], secoes: [], anexos: [] }
      setSalva(pagina)
      setRascunho(pagina)
      setAnexos(a.map(x => x.nome))
      if (!p) setModo("editar")
    }).catch(e => toast.error(e instanceof Error ? e.message : String(e)))
    return () => { vivo = false }
  }, [id, slug, versaoLida])

  async function salvar() {
    if (!rascunho) return
    setSalvando(true)
    try {
      const r = await salvarOrientacao(paraGravar(rascunho))
      setSalva(r)
      setRascunho(r)
      toast.success("Página salva. A página pública já mostra a versão nova.")
    } catch (e) {
      if (e instanceof ErroConflito) {
        if (await confirmar({ titulo: "A página foi alterada em outro lugar", texto: "Recarregar a versão gravada? O que você mudou aqui se perde.", acao: "Recarregar" })) carregar()
      } else toast.error(e instanceof Error ? e.message : String(e))
    } finally { setSalvando(false) }
  }

  const copiarLink = async () => {
    const url = urlPublica(slug, location.origin)
    try { await navigator.clipboard.writeText(url); toast.success("Link copiado", { description: url }) } catch { toast.message(url) }
  }

  if (!rascunho) return <Carregando tipo="cartoes" />
  const local = /^(127\.|localhost|\[::1\])/.test(location.hostname)
  return (
    <div className="space-y-4">
      <div className="sticky top-14 z-20 flex flex-wrap items-center gap-2 rounded-xl border bg-card/95 p-2 backdrop-blur">
        <div className="flex rounded-md border p-0.5">
          <Button size="sm" variant={modo === "ver" ? "secondary" : "ghost"} onClick={() => setModo("ver")}><Eye />Ver como o visitante vê</Button>
          <Button size="sm" variant={modo === "editar" ? "secondary" : "ghost"} onClick={() => setModo("editar")}><Pencil />Editar</Button>
        </div>
        <Button size="sm" variant="outline" onClick={() => void copiarLink()} title={local ? "Este é o endereço do PC: para mandar a terceiros, copie pela Central da internet" : undefined}><Copy />Copiar link público</Button>
        <Button size="sm" variant="outline" asChild><a href={urlPublica(slug)} target="_blank" rel="noopener noreferrer"><ExternalLink />Abrir página pública</a></Button>
        <div className="ml-auto flex items-center gap-2">
          {mudou && <span className="text-xs font-semibold text-[var(--selo-aviso-texto)]">alterações não salvas</span>}
          <Button size="sm" onClick={() => void salvar()} disabled={!mudou || salvando}>{salvando ? <Loader2 className="animate-spin" /> : <Save />}Salvar</Button>
        </div>
      </div>
      {local && <p className="text-xs text-muted-foreground">Você está na Central do PC. A página pública que vai para terceiros é a da Central na internet: edite e copie o link por lá.</p>}
      {modo === "editar"
        ? <EditorOrientacao pagina={rascunho} aoMudar={setRascunho} anexosNoDisco={anexos} aoMudarAnexos={() => void anexosOrientacao(id).then(a => setAnexos(a.map(x => x.nome))).catch(() => {})} ehVisita={slug === "visita"} />
        : <div className="rounded-2xl border bg-background"><Pagina pagina={rascunho} urlAnexo={n => urlAnexoInterno(slug, n)} formulario={rascunho.formularioVisita ? <FormVisita previa /> : undefined} /></div>}
    </div>
  )
}

export function TelaOrientacoes({ sub }: { sub?: string }) {
  const abertos = useCentral(s => pedidosAbertos(s.visitas).length)
  const atual: Slug | "pedidos" = sub === "pedidos" ? "pedidos" : ehSlug(sub) ? sub : "cracha"
  const abas: { id: Slug | "pedidos"; rotulo: string }[] = [...SLUGS.map(s => ({ id: s, rotulo: NOME_PAGINA[s] })), { id: "pedidos", rotulo: "Pedidos de visita" }]
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-black">Orientações</h1>
        <p className="text-sm text-muted-foreground">Páginas para terceiros e visitantes. Quem tem o link vê só a página, sem login e sem acesso ao resto da Central.</p>
      </div>
      <nav className="flex flex-wrap gap-1 border-b" aria-label="Páginas de orientação">
        {abas.map(a => (
          <button key={a.id} type="button" onClick={() => ir(`/orientacoes/${a.id}`)} aria-current={atual === a.id ? "page" : undefined}
            className={cn("-mb-px border-b-2 px-3 py-2 text-sm font-semibold", atual === a.id ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground")}>
            {a.rotulo}
            {a.id === "pedidos" && abertos > 0 && <span className="ml-1.5 rounded-full bg-[var(--status-danger)] px-1.5 text-xs font-bold text-white">{abertos}</span>}
          </button>
        ))}
      </nav>
      {atual === "pedidos" ? <PedidosVisita /> : <EditorDaPagina key={atual} slug={atual} />}
    </div>
  )
}
