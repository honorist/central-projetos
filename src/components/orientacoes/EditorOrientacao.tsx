// Editor de uma página de orientação (07/12/2026): título, aviso, capa e logo, etapas do passo a passo, blocos,
// contatos, endereço e anexos. Trabalha sobre um rascunho; o botão Salvar da aba grava tudo de uma vez.

import { useState, type ReactNode } from "react"
import { ArrowDown, ArrowUp, Loader2, Plus, Trash2, Upload } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { enviarAnexoOrientacao, removerAnexoOrientacao } from "@/lib/api"
import { confirmar } from "@/lib/confirmar"
import { CORES, ehImagem, type ContatoOrientacao, type EtapaOrientacao, type PaginaOrientacao, type SecaoOrientacao } from "@/lib/orientacoes"
import { paraBase64 } from "@/lib/soltar"
import { ICONES_ETAPA } from "./iconesEtapa"

const NOME_COR: Record<string, string> = { verde: "Verde", azul: "Azul", amarelo: "Amarelo (atenção)", vermelho: "Vermelho (importante)", roxo: "Roxo", cinza: "Neutro" }

function mover<T>(lista: T[], i: number, d: -1 | 1): T[] {
  const j = i + d
  if (j < 0 || j >= lista.length) return lista
  const out = [...lista]
  ;[out[i], out[j]] = [out[j], out[i]]
  return out
}

function Campo({ rotulo, dica, children }: { rotulo: string; dica?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-bold text-muted-foreground">{rotulo}</span>
      {children}
      {dica && <span className="mt-0.5 block text-[11px] text-muted-foreground">{dica}</span>}
    </label>
  )
}

function Setas({ i, n, aoMover, aoTirar }: { i: number; n: number; aoMover: (d: -1 | 1) => void; aoTirar: () => void }) {
  return (
    <div className="flex shrink-0 gap-0.5">
      <Button type="button" variant="ghost" size="icon-xs" disabled={i === 0} onClick={() => aoMover(-1)} title="Subir"><ArrowUp /></Button>
      <Button type="button" variant="ghost" size="icon-xs" disabled={i === n - 1} onClick={() => aoMover(1)} title="Descer"><ArrowDown /></Button>
      <Button type="button" variant="ghost" size="icon-xs" onClick={aoTirar} title="Tirar" className="hover:text-destructive"><Trash2 /></Button>
    </div>
  )
}

/** Escolha de anexos (imagens ou documentos) da página, por caixinha. */
function EscolherAnexos({ nomes, valor, aoMudar }: { nomes: string[]; valor?: string[]; aoMudar: (v: string[]) => void }) {
  if (!nomes.length) return <p className="text-[11px] text-muted-foreground">Nenhum anexo deste tipo na página.</p>
  const sel = new Set(valor ?? [])
  return (
    <div className="flex flex-wrap gap-1.5">
      {nomes.map(n => (
        <label key={n} className="inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs">
          <input type="checkbox" checked={sel.has(n)} onChange={e => aoMudar(e.target.checked ? [...sel, n] : [...sel].filter(x => x !== n))} />{n}
        </label>
      ))}
    </div>
  )
}

function EditorContatos({ contatos, aoMudar }: { contatos: ContatoOrientacao[]; aoMudar: (c: ContatoOrientacao[]) => void }) {
  const muda = (i: number, v: Partial<ContatoOrientacao>) => aoMudar(contatos.map((c, j) => (j === i ? { ...c, ...v } : c)))
  return (
    <div className="space-y-2">
      {contatos.map((c, i) => (
        <div key={i} className="grid gap-2 rounded-md border p-2 sm:grid-cols-[1fr_1fr_1fr_auto]">
          <Input placeholder="Nome ou área" value={c.nome ?? ""} onChange={e => muda(i, { nome: e.target.value })} />
          <Input placeholder="Email" value={c.email ?? ""} onChange={e => muda(i, { email: e.target.value })} />
          <Input placeholder="Telefone" value={c.telefone ?? ""} onChange={e => muda(i, { telefone: e.target.value })} />
          <Setas i={i} n={contatos.length} aoMover={d => aoMudar(mover(contatos, i, d))} aoTirar={() => aoMudar(contatos.filter((_, j) => j !== i))} />
          <Input className="sm:col-span-3" placeholder="Observação (opcional)" value={c.obs ?? ""} onChange={e => muda(i, { obs: e.target.value })} />
        </div>
      ))}
      <Button type="button" variant="outline" size="sm" onClick={() => aoMudar([...contatos, {}])}><Plus />Contato</Button>
    </div>
  )
}

export function EditorOrientacao({ pagina, aoMudar, anexosNoDisco, aoMudarAnexos, ehVisita }: {
  pagina: PaginaOrientacao
  aoMudar: (p: PaginaOrientacao) => void
  /** arquivos que existem na pasta da página (o servidor), para escolher e para enviar */
  anexosNoDisco: string[]
  aoMudarAnexos: () => void
  ehVisita: boolean
}) {
  const [enviando, setEnviando] = useState(false)
  const set = (v: Partial<PaginaOrientacao>) => aoMudar({ ...pagina, ...v })
  const etapas = pagina.etapas ?? []
  const secoes = pagina.secoes ?? []
  const anexos = pagina.anexos ?? []
  const imagens = anexosNoDisco.filter(ehImagem)
  const documentos = anexosNoDisco.filter(n => !ehImagem(n))
  const setEtapa = (i: number, v: Partial<EtapaOrientacao>) => set({ etapas: etapas.map((e, j) => (j === i ? { ...e, ...v } : e)) })
  const setSecao = (i: number, v: Partial<SecaoOrientacao>) => set({ secoes: secoes.map((s, j) => (j === i ? { ...s, ...v } : s)) })

  async function enviar(arquivos: FileList | null) {
    if (!arquivos?.length) return
    setEnviando(true)
    const novos: string[] = []
    try {
      for (const f of Array.from(arquivos)) {
        const { nome } = await enviarAnexoOrientacao(pagina.id, f.name, await paraBase64(f))
        novos.push(nome)
      }
      // documento novo já entra na lista "Documentos para baixar"; imagem fica só para escolher
      const docs = novos.filter(n => !ehImagem(n)).map(n => ({ nome: n, titulo: n.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ") }))
      if (docs.length) set({ anexos: [...anexos, ...docs] })
      toast.success(novos.length === 1 ? `Anexo ${novos[0]} enviado` : `${novos.length} anexos enviados`)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e))
    } finally {
      setEnviando(false)
      aoMudarAnexos()
    }
  }

  async function apagar(nome: string) {
    if (!(await confirmar({ titulo: `Tirar o anexo ${nome}?`, texto: "Ele sai da página pública e vai para a lixeira da Central.", acao: "Tirar", perigo: true }))) return
    try {
      await removerAnexoOrientacao(pagina.id, nome)
      const tira = (l?: string[]) => l?.filter(x => x !== nome)
      set({
        anexos: anexos.filter(a => a.nome !== nome),
        capa: pagina.capa === nome ? undefined : pagina.capa,
        logo: pagina.logo === nome ? undefined : pagina.logo,
        etapas: etapas.map(e => ({ ...e, imagens: tira(e.imagens), anexos: tira(e.anexos) })),
        secoes: secoes.map(s => ({ ...s, imagens: tira(s.imagens) })),
      })
    } catch (e) { toast.error(e instanceof Error ? e.message : String(e)) }
    aoMudarAnexos()
  }

  return (
    <div className="space-y-5">
      <section className="space-y-3 rounded-xl border bg-card p-4">
        <h3 className="titulo-secao text-xs">Cabeçalho</h3>
        <Campo rotulo="Título"><Input value={pagina.titulo ?? ""} onChange={e => set({ titulo: e.target.value })} /></Campo>
        <Campo rotulo="Subtítulo" dica="Aparece na capa, abaixo do título."><Textarea rows={2} value={pagina.subtitulo ?? ""} onChange={e => set({ subtitulo: e.target.value })} /></Campo>
        <Campo rotulo="Aviso em destaque" dica="Faixa amarela logo abaixo da capa. Deixe vazio para não mostrar."><Textarea rows={2} value={pagina.aviso ?? ""} onChange={e => set({ aviso: e.target.value })} /></Campo>
        <div className="grid gap-3 sm:grid-cols-2">
          <Campo rotulo="Imagem de capa">
            <select className="h-9 w-full rounded-md border bg-background px-2 text-sm" value={pagina.capa ?? ""} onChange={e => set({ capa: e.target.value || undefined })}>
              <option value="">Sem imagem (fundo verde)</option>{imagens.map(n => <option key={n}>{n}</option>)}
            </select>
          </Campo>
          <Campo rotulo="Logo">
            <select className="h-9 w-full rounded-md border bg-background px-2 text-sm" value={pagina.logo ?? ""} onChange={e => set({ logo: e.target.value || undefined })}>
              <option value="">Sem logo</option>{imagens.map(n => <option key={n}>{n}</option>)}
            </select>
          </Campo>
        </div>
        {ehVisita && (
          <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={!!pagina.formularioVisita} onChange={e => set({ formularioVisita: e.target.checked })} />Mostrar o formulário "Solicitar visita" (o pedido chega na aba Pedidos de visita)</label>
        )}
      </section>

      <section className="space-y-3 rounded-xl border bg-card p-4">
        <div className="flex items-center gap-2">
          <h3 className="titulo-secao text-xs">Passo a passo</h3>
          <span className="text-xs text-muted-foreground">numerado na ordem abaixo</span>
        </div>
        {etapas.map((e, i) => (
          <div key={i} className="space-y-2 rounded-lg border bg-background/60 p-3">
            <div className="flex items-start gap-2">
              <span className="mt-1.5 grid size-7 shrink-0 place-items-center rounded-full bg-[var(--marca-verde)] text-sm font-black text-white">{i + 1}</span>
              <Input className="font-bold" placeholder="Título da etapa" value={e.titulo} onChange={x => setEtapa(i, { titulo: x.target.value })} />
              <Setas i={i} n={etapas.length} aoMover={d => set({ etapas: mover(etapas, i, d) })} aoTirar={() => set({ etapas: etapas.filter((_, j) => j !== i) })} />
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <Campo rotulo="Prazo / quando"><Input placeholder="Ex.: até 10 dias antes da PG" value={e.prazo ?? ""} onChange={x => setEtapa(i, { prazo: x.target.value })} /></Campo>
              <Campo rotulo="Ícone">
                <select className="h-9 w-full rounded-md border bg-background px-2 text-sm" value={e.icone ?? ""} onChange={x => setEtapa(i, { icone: x.target.value || undefined })}>
                  <option value="">Sem ícone</option>{Object.entries(ICONES_ETAPA).map(([k, v]) => <option key={k} value={k}>{v.rotulo}</option>)}
                </select>
              </Campo>
            </div>
            <Campo rotulo="Texto" dica={'Linha em branco separa parágrafos; "- " faz lista; "1. " lista numerada; **negrito**; links e emails viram clicáveis.'}>
              <Textarea rows={4} value={e.texto ?? ""} onChange={x => setEtapa(i, { texto: x.target.value })} />
            </Campo>
            <Campo rotulo="Atenção (faixa amarela)"><Textarea rows={2} value={e.alerta ?? ""} onChange={x => setEtapa(i, { alerta: x.target.value })} /></Campo>
            <Campo rotulo="Imagens da etapa"><EscolherAnexos nomes={imagens} valor={e.imagens} aoMudar={v => setEtapa(i, { imagens: v })} /></Campo>
            <Campo rotulo="Documentos da etapa"><EscolherAnexos nomes={documentos} valor={e.anexos} aoMudar={v => setEtapa(i, { anexos: v })} /></Campo>
          </div>
        ))}
        <Button type="button" variant="outline" size="sm" onClick={() => set({ etapas: [...etapas, { titulo: "Nova etapa" }] })}><Plus />Etapa</Button>
      </section>

      {ehVisita && (
        <section className="space-y-3 rounded-xl border bg-card p-4">
          <h3 className="titulo-secao text-xs">Endereço</h3>
          <Campo rotulo="Endereço" dica='Vira o botão "Como chegar".'><Input value={pagina.endereco?.texto ?? ""} onChange={e => set({ endereco: { ...pagina.endereco, texto: e.target.value } })} /></Campo>
          <Campo rotulo="Link do mapa (opcional)"><Input placeholder="https://maps.app.goo.gl/..." value={pagina.endereco?.mapa ?? ""} onChange={e => set({ endereco: { ...pagina.endereco, mapa: e.target.value } })} /></Campo>
        </section>
      )}

      <section className="space-y-3 rounded-xl border bg-card p-4">
        <h3 className="titulo-secao text-xs">Blocos de informação</h3>
        {secoes.map((s, i) => (
          <div key={i} className="space-y-2 rounded-lg border bg-background/60 p-3">
            <div className="flex items-start gap-2">
              <Input className="font-bold" placeholder="Título do bloco" value={s.titulo} onChange={x => setSecao(i, { titulo: x.target.value })} />
              <select className="h-9 rounded-md border bg-background px-2 text-sm" value={s.cor ?? "cinza"} onChange={x => setSecao(i, { cor: x.target.value as SecaoOrientacao["cor"] })} title="Cor do bloco">
                {CORES.map(c => <option key={c} value={c}>{NOME_COR[c]}</option>)}
              </select>
              <Setas i={i} n={secoes.length} aoMover={d => set({ secoes: mover(secoes, i, d) })} aoTirar={() => set({ secoes: secoes.filter((_, j) => j !== i) })} />
            </div>
            <Campo rotulo="Texto"><Textarea rows={4} value={s.texto ?? ""} onChange={x => setSecao(i, { texto: x.target.value })} /></Campo>
            <Campo rotulo="Lista com marcador verde" dica="Um item por linha.">
              <Textarea rows={3} value={(s.lista ?? []).join("\n")} onChange={x => setSecao(i, { lista: x.target.value.split("\n").map(t => t.trimEnd()).filter((t, j, l) => t || j < l.length - 1) })} />
            </Campo>
            <Campo rotulo="Imagens"><EscolherAnexos nomes={imagens} valor={s.imagens} aoMudar={v => setSecao(i, { imagens: v })} /></Campo>
            <Campo rotulo="Contatos"><EditorContatos contatos={s.contatos ?? []} aoMudar={c => setSecao(i, { contatos: c })} /></Campo>
          </div>
        ))}
        <Button type="button" variant="outline" size="sm" onClick={() => set({ secoes: [...secoes, { titulo: "Novo bloco", cor: "cinza" }] })}><Plus />Bloco</Button>
      </section>

      <section className="space-y-3 rounded-xl border bg-card p-4">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="titulo-secao text-xs">Anexos</h3>
          <span className="text-xs text-muted-foreground">PDF, imagem, Excel, Word ou PowerPoint. Tudo aqui fica público na página.</span>
          <label className="ml-auto">
            <input type="file" multiple className="sr-only" accept=".pdf,.png,.jpg,.jpeg,.webp,.xlsx,.docx,.pptx" disabled={enviando} onChange={e => { void enviar(e.target.files); e.target.value = "" }} />
            <span className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-3 py-1.5 text-sm font-semibold hover:border-primary hover:text-primary">{enviando ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />}Enviar arquivos</span>
          </label>
        </div>
        {!anexosNoDisco.length && <p className="text-sm text-muted-foreground">Nenhum anexo ainda.</p>}
        <ul className="divide-y rounded-md border">
          {anexosNoDisco.map(n => {
            const listado = anexos.find(a => a.nome === n)
            return (
              <li key={n} className="flex flex-wrap items-center gap-2 p-2 text-sm">
                <span className="min-w-0 flex-1 truncate font-mono text-xs" title={n}>{n}</span>
                {ehImagem(n) ? <span className="text-xs text-muted-foreground">imagem (escolha na capa, etapa ou bloco)</span> : (
                  <>
                    <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={!!listado} onChange={e => set({ anexos: e.target.checked ? [...anexos, { nome: n, titulo: n.replace(/\.[^.]+$/, "") }] : anexos.filter(a => a.nome !== n) })} />em "Documentos para baixar"</label>
                    {listado && <Input className="h-7 w-56 text-xs" placeholder="Nome que aparece" value={listado.titulo ?? ""} onChange={e => set({ anexos: anexos.map(a => (a.nome === n ? { ...a, titulo: e.target.value } : a)) })} />}
                  </>
                )}
                <Button type="button" variant="ghost" size="icon-xs" onClick={() => void apagar(n)} title="Tirar o anexo" className="hover:text-destructive"><Trash2 /></Button>
              </li>
            )
          })}
        </ul>
      </section>

      <section className="space-y-3 rounded-xl border bg-card p-4">
        <h3 className="titulo-secao text-xs">Contato no fim da página</h3>
        <div className="grid gap-2 sm:grid-cols-3">
          <Input placeholder="Nome" value={pagina.contato?.nome ?? ""} onChange={e => set({ contato: { ...pagina.contato, nome: e.target.value } })} />
          <Input placeholder="Email" value={pagina.contato?.email ?? ""} onChange={e => set({ contato: { ...pagina.contato, email: e.target.value } })} />
          <Input placeholder="Telefone" value={pagina.contato?.telefone ?? ""} onChange={e => set({ contato: { ...pagina.contato, telefone: e.target.value } })} />
        </div>
      </section>
    </div>
  )
}
