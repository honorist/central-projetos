// Quadro branco do projeto (Excalidraw), um por projeto (pedido de 13/11/2026). Grava sozinho 1,5 s depois
// da última mudança em dados/quadros/<projeto>/ (server/quadros.mjs): o desenho num arquivo e cada imagem
// colada num arquivo próprio, enviada uma vez só. Conflito entre PCs como nos registros: a gravação manda o
// atualizadoEm lido e, se o outro PC gravou depois, a tela pergunta qual vale. Ao voltar o foco para a
// janela, sem nada por gravar, relê o quadro (pega o que o outro PC desenhou).
// Carregado só quando a aba abre (o Excalidraw é pesado); as fontes ficam em public/excalidraw/fonts
// (sem a Xiaolai, chinesa, de 13 MB), para não depender da internet.

import { useCallback, useEffect, useRef, useState } from "react"
import { Excalidraw, CaptureUpdateAction } from "@excalidraw/excalidraw"
import "@excalidraw/excalidraw/index.css"
import type { AppState, BinaryFiles, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types"
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import * as api from "@/lib/api"
import type { Projeto } from "@/lib/tipos"
import { Carregando } from "./comum"

const ESPERA_MS = 1500
type Fundo = { viewBackgroundColor?: string; gridModeEnabled?: boolean }
type Estado = "carregando" | "pronto" | "salvando" | "erro"

/** Muda quando um elemento é criado, editado ou apagado, ou o fundo muda; rolar e dar zoom não mudam. */
const assinatura = (elementos: readonly ExcalidrawElement[], fundo: Fundo) =>
  elementos.map(e => `${e.id}:${e.version}`).join(",") + `|${fundo.viewBackgroundColor}|${fundo.gridModeEnabled}`

/** Hora local, como o "salvo" do cabeçalho do projeto (o ISO gravado é UTC). */
const quando = (iso: string) => new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })

const fundoDe = (s: AppState): Fundo => ({ viewBackgroundColor: s.viewBackgroundColor, gridModeEnabled: s.gridModeEnabled })

export function QuadroProjeto({ p }: { p: Projeto }) {
  const [inicial, setInicial] = useState<{ elements: ExcalidrawElement[]; appState: Fundo; files: BinaryFiles } | null>(null)
  const [estado, setEstado] = useState<Estado>("carregando")
  const [salvoEm, setSalvoEm] = useState<string | null>(null)
  const [conflito, setConflito] = useState<api.CenaQuadro | null>(null)
  const apiEx = useRef<ExcalidrawImperativeAPI | null>(null)
  const versao = useRef<string | undefined>(undefined)
  const gravada = useRef("") // assinatura do que está no disco
  const enviadas = useRef(new Set<string>()) // imagens que o servidor já tem
  const ultimo = useRef<{ elementos: readonly ExcalidrawElement[]; fundo: Fundo; files: BinaryFiles } | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const gravando = useRef<Promise<void> | null>(null)
  const montou = useRef(false)

  const aplicarDoDisco = useCallback((cena: api.CenaQuadro | null, imagens: Record<string, api.ImagemQuadro>) => {
    versao.current = cena?.atualizadoEm
    enviadas.current = new Set(Object.keys(imagens))
    const elementos = (cena?.elementos ?? []) as ExcalidrawElement[]
    const fundo = (cena?.fundo ?? {}) as Fundo
    gravada.current = assinatura(elementos, fundo)
    setSalvoEm(cena?.atualizadoEm ?? null)
    return { elements: elementos, appState: fundo, files: imagens as unknown as BinaryFiles }
  }, [])

  useEffect(() => {
    let vivo = true
    Promise.all([api.obterQuadro(p.id), api.imagensQuadro(p.id)])
      .then(([cena, imagens]) => { if (vivo) { setInicial(aplicarDoDisco(cena, imagens)); setEstado("pronto") } })
      .catch(e => { if (vivo) { setEstado("erro"); toast.error(`Não abriu o quadro: ${e.message}`) } })
    return () => { vivo = false }
  }, [p.id, aplicarDoDisco])

  const gravar = useCallback(async (forcar = false) => {
    const u = ultimo.current
    if (!u) return
    const ass = assinatura(u.elementos, u.fundo)
    if (ass === gravada.current && !forcar) return
    setEstado("salvando")
    try {
      const vivos = u.elementos.filter(e => !e.isDeleted)
      for (const e of vivos) {
        const fid = e.type === "image" ? e.fileId : null
        const img = fid ? u.files[fid] : null
        if (fid && img && !enviadas.current.has(fid)) {
          await api.salvarImagemQuadro(p.id, { id: fid, mimeType: img.mimeType, dataURL: img.dataURL, created: img.created })
          enviadas.current.add(fid)
        }
      }
      const r = await api.salvarQuadro(p.id, vivos, u.fundo, versao.current, forcar)
      versao.current = r.atualizadoEm
      gravada.current = ass
      setSalvoEm(r.atualizadoEm)
      setEstado("pronto")
    } catch (e) {
      if (e instanceof api.ErroConflito) { setConflito(e.atual as unknown as api.CenaQuadro); setEstado("pronto"); return }
      setEstado("erro")
      toast.error(`O quadro não foi salvo: ${e instanceof Error ? e.message : e}`)
    }
  }, [p.id])

  /** Grava agora o que estiver pendente (uma gravação por vez). */
  const descarregar = useCallback(() => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null }
    gravando.current = (gravando.current ?? Promise.resolve()).then(() => gravar()).finally(() => { gravando.current = null })
    return gravando.current
  }, [gravar])

  const aoMudar = useCallback((elementos: readonly ExcalidrawElement[], s: AppState, files: BinaryFiles) => {
    const fundo = fundoDe(s)
    ultimo.current = { elementos, fundo, files }
    if (!montou.current) {
      montou.current = true
      if (elementos.length === (inicial?.elements.length ?? 0)) { gravada.current = assinatura(elementos, fundo); return }
    }
    if (conflito || assinatura(elementos, fundo) === gravada.current) return
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(descarregar, ESPERA_MS)
  }, [conflito, descarregar, inicial])

  // saiu da aba, trocou de projeto ou escondeu a janela: grava o que faltou
  useEffect(() => {
    const aoEsconder = () => { if (document.visibilityState === "hidden") void descarregar() }
    document.addEventListener("visibilitychange", aoEsconder)
    return () => { document.removeEventListener("visibilitychange", aoEsconder); void descarregar() }
  }, [descarregar])

  // voltou para a janela sem nada por gravar: relê (o outro PC pode ter desenhado)
  useEffect(() => {
    const aoFocar = async () => {
      const u = ultimo.current
      if (!apiEx.current || timer.current || gravando.current || conflito || (u && assinatura(u.elementos, u.fundo) !== gravada.current)) return
      try {
        const cena = await api.obterQuadro(p.id)
        if (!cena || cena.atualizadoEm === versao.current) return
        const imagens = await api.imagensQuadro(p.id)
        const d = aplicarDoDisco(cena, imagens)
        apiEx.current.addFiles(Object.values(d.files))
        apiEx.current.updateScene({ elements: d.elements, appState: d.appState as AppState, captureUpdate: CaptureUpdateAction.NEVER })
        toast.info("Quadro atualizado com o que foi desenhado em outro PC.")
      } catch { /* sem rede local: tenta de novo no próximo foco */ }
    }
    window.addEventListener("focus", aoFocar)
    return () => window.removeEventListener("focus", aoFocar)
  }, [p.id, conflito, aplicarDoDisco])

  async function usarDoOutroPc() {
    if (!conflito || !apiEx.current) return
    const imagens = await api.imagensQuadro(p.id)
    const d = aplicarDoDisco(conflito, imagens)
    apiEx.current.addFiles(Object.values(d.files))
    apiEx.current.updateScene({ elements: d.elements, appState: d.appState as AppState, captureUpdate: CaptureUpdateAction.NEVER })
    setConflito(null)
  }
  async function manterOMeu() {
    setConflito(null)
    await gravar(true)
  }

  if (estado === "carregando" || !inicial) return estado === "erro"
    ? <p className="py-8 text-sm text-destructive">Não foi possível abrir o quadro. Confira se a Central está no ar e tente de novo.</p>
    : <Carregando tipo="cartoes" rotulo="Carregando o quadro" />

  return (
    <div className="space-y-2 pt-3">
      <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
        <span>
          {estado === "salvando" ? "salvando..." : estado === "erro" ? <span className="text-destructive">não salvo (tenta de novo na próxima mudança)</span>
            : salvoEm ? `salvo em ${quando(salvoEm)}` : "quadro novo: desenhe à vontade, ele salva sozinho"}
        </span>
        <span className="ml-auto">Cole prints com Ctrl+V. Rodinha + Ctrl dá zoom; espaço + arrastar move.</span>
      </div>
      {conflito && (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded-md border border-amber-400 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <span>O quadro foi alterado em outro PC (ou outra aba) em {quando(conflito.atualizadoEm)}. Qual vale?</span>
          <Button size="sm" variant="outline" onClick={() => void usarDoOutroPc()}>Usar a do outro PC</Button>
          <Button size="sm" onClick={() => void manterOMeu()}>Manter a minha</Button>
        </div>
      )}
      <div className="h-[calc(100vh-14rem)] min-h-[520px] overflow-hidden rounded-md border">
        <Excalidraw
          langCode="pt-BR"
          initialData={inicial}
          excalidrawAPI={a => { apiEx.current = a }}
          onChange={aoMudar}
          UIOptions={{ canvasActions: { loadScene: false, saveToActiveFile: false } }}
        />
      </div>
    </div>
  )
}
