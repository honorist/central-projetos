// Aba "Materiais" do projeto (04/12/2026): os pedidos ao técnico de materiais (criação de TAG, código de material
// no SAP, pesquisa e reserva). O item é cadastrado aqui, com o TAG-PAI; a Central gera a planilha padrão já
// preenchida e, no PC, o rascunho do e-mail com ela anexa. Quem envia é o usuário. O formulário segue as colunas
// do modelo da planilha, lidas do próprio arquivo.

import { useMemo, useState } from "react"
import { useQueryClient, useQuery } from "@tanstack/react-query"
import { Download, Loader2, Mail, Pencil, Plus, Settings2, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import * as api from "@/lib/api"
import { data } from "@/lib/format"
import { arvoreTagPai, DIAS_COBRAR, diasDoPedido, ROTULO_RETORNO, ROTULO_TIPO, tituloDoItem, type ItemMaterial, type TipoMaterial } from "@/lib/materiais"
import { chegadasDoProjeto, etapasDoItem, ROTULO_CHEGADA } from "@/lib/chegadas"
import type { Projeto, SapPedido } from "@/lib/tipos"
import { useCentral } from "@/store/useCentral"
import { ListaLinks } from "../Links"
import { BotaoNovaCompra } from "../zeev/NovaCompra"
import { cn } from "@/lib/utils"
import { hojeISO } from "@/lib/vinculos"
import { Secao, Vazio } from "../comum"
import { Tabela } from "../tabela/Tabela"
import type { ColunaTabela } from "@/lib/tabela"

const TIPOS: TipoMaterial[] = ["tag", "codigo", "reserva"]
const SITUACAO = { "a-pedir": "a pedir", pedido: "pedido", criado: "criado" } as const
const novoId = () => `m_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
const limpaAba = (n: string) => n.replace(/^CRIAR\s+(TAG\.|CÓDIGO SKU)\s*/i, "").trim()

type Chegada = ReturnType<typeof chegadasDoProjeto>[number]
const COLUNAS_CHEGADA: ColunaTabela<Chegada>[] = [
  { id: "pedido", titulo: "Pedido", valor: c => c.pedido, classe: "whitespace-nowrap font-mono text-xs", celula: c => <ListaLinks tipo="pedido" numeros={[c.pedido]} /> },
  { id: "descricao", titulo: "Descrição", valor: c => c.descricao ?? null },
  { id: "fornecedor", titulo: "Fornecedor", valor: c => c.fornecedor ?? null, filtro: true, agrupavel: true, classe: "text-xs" },
  {
    id: "situacao", titulo: "Situação", valor: c => ROTULO_CHEGADA[c.situacao], filtro: true, agrupavel: true,
    classe: "whitespace-nowrap text-xs font-semibold",
    celula: c => <span className={c.situacao === "entregue" || c.situacao === "encerrado" ? "text-[var(--marca-verde-escuro)]" : c.situacao === "sem-leitura" ? "text-muted-foreground" : "text-[var(--selo-aviso-texto)]"}>{ROTULO_CHEGADA[c.situacao]}</span>,
  },
  { id: "entregue", titulo: "Entregue", valor: c => c.pct ?? null, direita: true, descPrimeiro: true, celula: c => (c.pct !== undefined ? `${c.pct}%` : "-") },
]

function baixar(nome: string, base64: string) {
  const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0))
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }))
  const a = Object.assign(document.createElement("a"), { href: url, download: nome })
  a.click()
  URL.revokeObjectURL(url)
}

export function MateriaisProjeto({ p, muda, pedidos }: { p: Projeto; muda: (x: Partial<Projeto>) => void; /** Pedidos do SAP deste projeto. */ pedidos: SapPedido[] }) {
  const statusPedidos = useCentral(s => s.snaps.sap?.statusPedidos)
  const chegadas = useMemo(() => chegadasDoProjeto(pedidos, statusPedidos), [pedidos, statusPedidos])
  const itens = useMemo(() => p.materiais?.itens ?? [], [p.materiais])
  const qc = useQueryClient()
  const dadosQ = useQuery({ queryKey: ["materiais-dados"], queryFn: api.dadosMateriais })
  const dados = dadosQ.data ?? null
  const erro = dadosQ.error ? (dadosQ.error as Error).message : ""
  const setDados = (d: api.DadosMateriais) => qc.setQueryData(["materiais-dados"], d)
  const [tipo, setTipo] = useState<TipoMaterial>("tag")
  const [marcados, setMarcados] = useState<string[]>([])
  const [editando, setEditando] = useState<ItemMaterial | null>(null)
  const [ajustes, setAjustes] = useState(false)
  const [ocupado, setOcupado] = useState("")

  const hoje = hojeISO()
  const gravar = (lista: ItemMaterial[]) => muda({ materiais: { itens: lista } })
  const doTipo = itens.filter(i => i.tipo === tipo)
  const escolhidos = doTipo.filter(i => marcados.includes(i.id))
  const modelo = dados?.modelos[tipo] ?? null
  const marcarPedidos = (ids: string[]) => gravar(itens.map(i => (ids.includes(i.id) && i.situacao === "a-pedir" ? { ...i, situacao: "pedido", pedidoEm: hoje } : i)))

  async function gerar(como: "planilha" | "rascunho") {
    const ids = escolhidos.map(i => i.id)
    setOcupado(como)
    try {
      if (como === "planilha") {
        const r = await api.planilhaMateriais(p.id, tipo, ids)
        baixar(r.nome, r.base64)
        toast.success("Planilha baixada", { description: "Anexe ao e-mail para o técnico de materiais.", action: { label: "Marcar como pedidos", onClick: () => marcarPedidos(ids) } })
      } else {
        await api.rascunhoMateriais(p.id, tipo, ids)
        marcarPedidos(ids)
        setMarcados([])
        toast.success("Rascunho aberto no Outlook com a planilha anexa", { description: "Confira e envie. Os itens ficaram como pedidos hoje." })
      }
    } catch (e) { toast.error((e as Error).message) }
    setOcupado("")
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div role="tablist" aria-label="Tipo de pedido" className="flex gap-1 rounded-lg border bg-card p-1">
          {TIPOS.map(t => (
            <button key={t} type="button" role="tab" aria-selected={tipo === t} onClick={() => { setTipo(t); setMarcados([]) }}
              className={cn("rounded-md px-3 py-1.5 text-sm font-semibold", tipo === t ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-secondary")}>
              {ROTULO_TIPO[t]} <span className="opacity-70">{itens.filter(i => i.tipo === t).length || ""}</span>
            </button>
          ))}
        </div>
        <span className="flex-1" />
        <Button variant="outline" size="sm" onClick={() => setAjustes(true)}><Settings2 className="size-4" />Modelos e destinatário</Button>
        <Button size="sm" disabled={!modelo} onClick={() => setEditando({ id: "", tipo, aba: modelo!.abas[0].nome, tagPai: "", campos: {}, situacao: "a-pedir" })}><Plus className="size-4" />Novo item</Button>
      </div>

      {erro && <Vazio>{erro}</Vazio>}
      {dados && !modelo && <Vazio acao={{ rotulo: "Enviar o modelo", onClick: () => setAjustes(true) }}>Falta o modelo da planilha deste pedido. Envie o arquivo que o técnico de materiais mandou.</Vazio>}

      <Secao titulo={`${ROTULO_TIPO[tipo]} (${doTipo.length})`} acao={escolhidos.length > 0 ? (
        <span className="flex items-center gap-2">
          <span className="text-xs text-muted-foreground">{escolhidos.length} escolhido(s)</span>
          {tipo === "codigo" && escolhidos.every(i => i.retorno) && <BotaoNovaCompra projetoId={p.id} rotulo="Comprar no Zeev" itensIniciais={escolhidos.map(i => ({ descricao: tituloDoItem(i), quantidade: "1", valor: "", codigoMaterial: i.retorno! }))} />}
          <Button variant="outline" size="sm" disabled={!!ocupado} onClick={() => gerar("planilha")}>{ocupado === "planilha" ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}Baixar planilha</Button>
          {dados?.outlook && <Button size="sm" disabled={!!ocupado} onClick={() => gerar("rascunho")}>{ocupado === "rascunho" ? <Loader2 className="size-4 animate-spin" /> : <Mail className="size-4" />}Rascunho no Outlook</Button>}
        </span>
      ) : undefined}>
        {!doTipo.length ? <Vazio>Nenhum item ainda. Use "Novo item": o TAG-PAI é obrigatório, é dele que sai a taxonomia do projeto.</Vazio> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="w-8 py-1"><input type="checkbox" aria-label="Escolher todos" checked={marcados.length === doTipo.length} onChange={e => setMarcados(e.target.checked ? doTipo.map(i => i.id) : [])} /></th>
                  <th>TAG-PAI</th><th>Descrição</th><th>Planilha</th><th>Situação</th><th>{ROTULO_RETORNO[tipo]}</th>{tipo === "codigo" && <th>Pedido de compra</th>}<th />
                </tr>
              </thead>
              <tbody className="cp-cascata">
                {doTipo.map(i => {
                  const d = diasDoPedido(i, hoje)
                  return (
                    <tr key={i.id} className="border-t align-top">
                      <td className="py-1.5"><input type="checkbox" aria-label={`Escolher ${tituloDoItem(i)}`} checked={marcados.includes(i.id)} onChange={e => setMarcados(m => (e.target.checked ? [...m, i.id] : m.filter(x => x !== i.id)))} /></td>
                      <td className="whitespace-nowrap pr-3 font-mono text-xs">{i.tagPai}</td>
                      <td className="pr-3">{tituloDoItem(i)}</td>
                      <td className="pr-3 text-xs text-muted-foreground">{limpaAba(i.aba)}</td>
                      <td className="whitespace-nowrap pr-3 text-xs">
                        <select aria-label="Situação" value={i.situacao} className="rounded border bg-background px-1 py-0.5"
                          onChange={e => { const s = e.target.value as ItemMaterial["situacao"]; gravar(itens.map(x => (x.id === i.id ? { ...x, situacao: s, ...(s === "pedido" && !x.pedidoEm ? { pedidoEm: hoje } : {}), ...(s === "criado" && !x.criadoEm ? { criadoEm: hoje } : {}) } : x))) }}>
                          {Object.entries(SITUACAO).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                        </select>
                        {i.situacao === "pedido" && i.pedidoEm && <span className={cn("ml-1.5", (d ?? 0) >= DIAS_COBRAR && "font-bold text-destructive")}>{data(i.pedidoEm)}{d ? ` · ${d} dias` : ""}</span>}
                        {i.situacao === "criado" && i.criadoEm && <span className="ml-1.5 text-muted-foreground">{data(i.criadoEm)}</span>}
                      </td>
                      <td className="pr-2">
                        <Input aria-label={ROTULO_RETORNO[tipo]} defaultValue={i.retorno ?? ""} key={i.retorno ?? ""} placeholder="cole aqui quando voltar" className="h-7 w-44 font-mono text-xs"
                          onBlur={e => { const v = e.target.value.trim(); if (v !== (i.retorno ?? "")) gravar(itens.map(x => (x.id === i.id ? { ...x, retorno: v || undefined, ...(v && x.situacao !== "criado" ? { situacao: "criado" as const, criadoEm: hoje } : {}) } : x))) }} />
                      </td>
                      {tipo === "codigo" && (
                        <td className="pr-2">
                          <Input aria-label="Pedido de compra" defaultValue={i.pedido ?? ""} key={i.pedido ?? ""} placeholder="nº do pedido no SAP" className="h-7 w-36 font-mono text-xs"
                            onBlur={e => { const v = e.target.value.trim(); if (v !== (i.pedido ?? "")) gravar(itens.map(x => (x.id === i.id ? { ...x, pedido: v || undefined } : x))) }} />
                          <p className="mt-1 whitespace-nowrap text-xs">
                            {etapasDoItem(i, statusPedidos).map((e, n) => <span key={e.rotulo} className={e.feito ? "font-semibold text-[var(--marca-verde-escuro)]" : "text-muted-foreground"}>{n > 0 && " → "}{e.feito ? "✓ " : ""}{e.rotulo}</span>)}
                          </p>
                        </td>
                      )}
                      <td className="whitespace-nowrap text-right">
                        <Button variant="ghost" size="sm" aria-label="Editar" onClick={() => setEditando(i)}><Pencil className="size-3.5" /></Button>
                        <Button variant="ghost" size="sm" aria-label="Excluir" onClick={() => { gravar(itens.filter(x => x.id !== i.id)); toast("Item excluído", { action: { label: "Desfazer", onClick: () => gravar(itens) } }) }}><Trash2 className="size-3.5" /></Button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Secao>

      <Secao titulo={`Chegadas de material (${chegadas.length} pedidos do SAP)`}>
        <Tabela id="materiais-chegadas" nome="Chegadas de material" linhas={chegadas} colunas={COLUNAS_CHEGADA} chave={c => c.pedido} vazio="Nenhum pedido deste projeto na coleta do SAP." />
        <p className="mt-2 text-xs text-muted-foreground">Vem da entrada de mercadoria lida no SAP. A data prometida de entrega ainda não é coletada, por isso não há aviso de atraso.</p>
      </Secao>

      {itens.length > 0 && (
        <Secao titulo="Taxonomia do projeto (pelo TAG-PAI)">
          <ul className="space-y-3 text-sm">
            {arvoreTagPai(itens).map(g => (
              <li key={g.tagPai}>
                <p className="font-mono font-bold">{g.tagPai}</p>
                <ul className="ml-3 mt-1 space-y-0.5 border-l pl-3">
                  {g.itens.map(i => (
                    <li key={i.id} className="flex flex-wrap items-baseline gap-x-2">
                      <span className={cn("font-mono text-xs", !i.retorno && "text-muted-foreground")}>{i.retorno ?? SITUACAO[i.situacao]}</span>
                      <span>{tituloDoItem(i)}</span>
                      <span className="text-xs text-muted-foreground">{ROTULO_TIPO[i.tipo]}</span>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </Secao>
      )}

      {editando && modelo && <FormItem item={editando} modelo={modelo} onFechar={() => setEditando(null)}
        onSalvar={i => { gravar(i.id ? itens.map(x => (x.id === i.id ? i : x)) : [...itens, { ...i, id: novoId() }]); setEditando(null) }} />}
      {ajustes && dados && <Ajustes dados={dados} onMudar={setDados} onFechar={() => setAjustes(false)} />}
    </div>
  )
}

function FormItem({ item, modelo, onSalvar, onFechar }: { item: ItemMaterial; modelo: api.ModeloMaterial; onSalvar: (i: ItemMaterial) => void; onFechar: () => void }) {
  const [i, setI] = useState(item)
  const aba = modelo.abas.find(a => a.nome === i.aba) ?? modelo.abas[0]
  const colunas = aba.colunas.filter(c => !c.auto)
  return (
    <Dialog open onOpenChange={a => !a && onFechar()}>
      <DialogContent className="max-h-[94vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{item.id ? "Editar item" : "Novo item"}</DialogTitle>
          <DialogDescription>Os campos são as colunas da planilha do técnico de materiais. Solicitante, consultor e nome do projeto a Central preenche.</DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={e => { e.preventDefault(); if (i.tagPai.trim()) onSalvar({ ...i, aba: aba.nome, tagPai: i.tagPai.trim() }) }}>
          <div className="grid gap-3 sm:grid-cols-2">
            {modelo.abas.length > 1 && (
              <label className="space-y-1 text-xs font-semibold">Planilha
                <select value={aba.nome} onChange={e => setI(x => ({ ...x, aba: e.target.value }))} className="block h-9 w-full rounded-md border bg-background px-2 text-sm font-normal">
                  {modelo.abas.map(a => <option key={a.nome} value={a.nome}>{limpaAba(a.nome)}</option>)}
                </select>
              </label>
            )}
            <label className="space-y-1 text-xs font-semibold">TAG-PAI (obrigatório)
              <Input required autoFocus value={i.tagPai} onChange={e => setI(x => ({ ...x, tagPai: e.target.value }))} placeholder="ex.: 700-21-54" className="font-mono font-normal" />
            </label>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {colunas.map(c => {
              const limite = /40 CARACT/i.test(c.titulo) ? 40 : undefined
              const v = i.campos[c.titulo] ?? ""
              return (
                <label key={c.titulo} className="space-y-1 text-xs font-semibold">
                  <span className="flex justify-between gap-2"><span>{c.titulo}</span>{limite && <span className="font-normal text-muted-foreground">{v.length}/{limite}</span>}</span>
                  <Input value={v} maxLength={limite} placeholder={c.exemplo ? `ex.: ${c.exemplo}` : ""} className="font-normal"
                    onChange={e => setI(x => ({ ...x, campos: { ...x.campos, [c.titulo]: e.target.value } }))} />
                </label>
              )
            })}
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onFechar}>Cancelar</Button>
            <Button type="submit">Salvar</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function Ajustes({ dados, onMudar, onFechar }: { dados: api.DadosMateriais; onMudar: (d: api.DadosMateriais) => void; onFechar: () => void }) {
  const [c, setC] = useState(dados.config)
  const [ocupado, setOcupado] = useState("")
  async function enviar(tipo: TipoMaterial, arquivo?: File) {
    if (!arquivo) return
    setOcupado(tipo)
    try {
      const bytes = new Uint8Array(await arquivo.arrayBuffer())
      let bin = ""
      for (let k = 0; k < bytes.length; k += 0x8000) bin += String.fromCharCode(...bytes.subarray(k, k + 0x8000))
      const r = await api.enviarModeloMaterial(tipo, btoa(bin))
      onMudar({ ...dados, modelos: r.modelos })
      toast.success("Modelo gravado")
    } catch (e) { toast.error((e as Error).message) }
    setOcupado("")
  }
  const campo = (k: keyof api.ConfigMateriais, rotulo: string, dica: string) => (
    <label className="space-y-1 text-xs font-semibold">{rotulo}
      <Input value={c[k]} placeholder={dica} className="font-normal" onChange={e => setC(x => ({ ...x, [k]: e.target.value }))} />
    </label>
  )
  return (
    <Dialog open onOpenChange={a => !a && onFechar()}>
      <DialogContent className="max-h-[94vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Modelos e destinatário</DialogTitle>
          <DialogDescription>Valem para todos os projetos. Os modelos são as planilhas que o técnico de materiais mandou; quando ele mudar uma, envie a nova aqui.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          {campo("solicitante", "Solicitante (como vai na planilha)", "ex.: SR")}
          {campo("consultor", "Consultor", "seu nome, como na lista da planilha")}
          {campo("para", "E-mail do técnico de materiais", "para quem vai o pedido")}
          {campo("cc", "Com cópia", "opcional")}
        </div>
        <ul className="space-y-2 text-sm">
          {TIPOS.map(t => (
            <li key={t} className="flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2">
              <span className="flex-1 font-semibold">{ROTULO_TIPO[t]}</span>
              <span className={cn("text-xs", dados.modelos[t] ? "text-[var(--marca-verde-escuro)]" : "font-bold text-[var(--selo-perigo-texto)]")}>{dados.modelos[t] ? `modelo ok, ${dados.modelos[t]!.abas.length} planilha(s)` : "falta o modelo"}</span>
              {ocupado === t ? <Loader2 className="size-4 animate-spin" /> : <input type="file" accept=".xlsx" aria-label={`Enviar o modelo de ${ROTULO_TIPO[t]}`} className="w-56 text-xs" onChange={e => enviar(t, e.target.files?.[0])} />}
            </li>
          ))}
        </ul>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onFechar}>Fechar</Button>
          <Button onClick={async () => { try { onMudar({ ...dados, config: await api.gravarConfigMateriais(c) }); toast.success("Gravado"); onFechar() } catch (e) { toast.error((e as Error).message) } }}>Salvar</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
