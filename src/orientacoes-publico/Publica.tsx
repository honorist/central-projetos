// Conteúdo da página pública de orientação (07/12/2026): busca a página pela rota /api/publico/ e mostra.

import { useEffect, useState } from "react"
import { Loader2 } from "lucide-react"
import { PaginaOrientacao } from "@/components/orientacoes/PaginaOrientacao"
import { FormVisita } from "@/components/orientacoes/FormVisita"
import { urlAnexoPublico, type PaginaPublica, type Slug } from "@/lib/orientacoes"

export function Publica({ slug }: { slug: Slug }) {
  const [pagina, setPagina] = useState<PaginaPublica | null>(null)
  const [erro, setErro] = useState("")
  useEffect(() => {
    fetch(`/api/publico/orientacoes/${slug}`)
      .then(async r => { const c = await r.json().catch(() => ({})); if (!r.ok) throw new Error(c.erro ?? "Página indisponível"); return c as PaginaPublica })
      .then(p => { setPagina(p); if (p.titulo) document.title = p.titulo })
      .catch(e => setErro(e instanceof Error ? e.message : String(e)))
  }, [slug])
  if (erro) return <Aviso texto={erro} />
  if (!pagina) return <div className="grid min-h-dvh place-items-center text-muted-foreground"><Loader2 className="size-8 animate-spin" aria-label="Carregando" /></div>
  return (
    <main className="min-h-dvh bg-background sm:py-6">
      <PaginaOrientacao pagina={pagina} urlAnexo={n => urlAnexoPublico(slug, n)} formulario={pagina.formularioVisita ? <FormVisita opcoesEpi={pagina.opcoesEpi ?? []} /> : undefined} />
    </main>
  )
}

export function Aviso({ texto }: { texto: string }) {
  return <main className="grid min-h-dvh place-items-center p-6 text-center"><p className="max-w-md text-lg font-semibold">{texto}</p></main>
}

