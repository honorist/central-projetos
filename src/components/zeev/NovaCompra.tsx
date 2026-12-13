// Nova compra no Zeev (03/12/2026). Pedido do usuário: "eu escrever apenas qual ou quais itens comprar, qtd e
// valor, e vc fazer o resto tudo me apresentar". Três passos: os itens; conferir o que a Central montou
// (justificativa no padrão, descrições, datas, campos dos padrões) e validar no Zeev; abrir o formulário
// preenchido no Chrome do PC do trabalho. A Central nunca envia: quem clica em Send Request é o usuário.

import { useMemo, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { AlertTriangle, CheckCircle2, ExternalLink, Loader2, Plus, ShoppingCart, Sparkles, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import * as api from "@/lib/api"
import { useAcessoEu } from "@/lib/consultas"
import { podeComprarZeev } from "@/lib/acesso"
import { formatBRL } from "@/lib/format"
import { FINAL_EQUIPAMENTO, pepAutomatico, pepsSugeridos, problemaDoPep, problemasDosItens, separarPorTipo, totalDaCompra, type ItemCompra, type TipoCompra } from "@/lib/novaCompra"
import { cn } from "@/lib/utils"
import { useCentral } from "@/store/useCentral"
import { PadroesCompra } from "./PadroesCompra"

const vazio = (): ItemCompra => ({ descricao: "", quantidade: "1", valor: "", codigoMaterial: "" })
const LOCAIS = ["127.0.0.1", "localhost", "[::1]"]
const naNuvem = () => !LOCAIS.includes(window.location.hostname)
/** O bloco que o servidor põe no fim (mostrado só para leitura; a edição é do texto acima dele). */
const separarBloco = (j: string) => { const i = j.lastIndexOf("\n\nProjeto : "); return i < 0 ? { texto: j, bloco: "" } : { texto: j.slice(0, i), bloco: j.slice(i + 2) } }
const ROTULOS_DATAS: [string, string][] = [["data_remessa", "Remessa"], ["inicio_servico", "Início"], ["termino_servico", "Término"]]
const CAMPOS_FIXOS_OCULTOS = new Set(["justificativa", "data_remessa", "inicio_servico", "termino_servico"])

type Passo = "itens" | "conferir" | "aberto"

/** Botão "Nova compra": só aparece para o master ou quem tem a permissão. */
export function BotaoNovaCompra({ projetoId, tamanho = "sm", itensIniciais, rotulo = "Nova compra" }: {
  projetoId?: string; tamanho?: "sm" | "default"
  /** Itens já preenchidos (da aba Materiais: descrição e código SAP); a compra abre como equipamento. */
  itensIniciais?: ItemCompra[]; rotulo?: string
}) {
  const eu = useAcessoEu()
  const pode = eu.data ? podeComprarZeev(eu.data) : false
  const [aberto, setAberto] = useState(false)
  if (!pode) return null
  return (
    <>
      <Button size={tamanho} onClick={() => setAberto(true)}><ShoppingCart className="size-4" />{rotulo}</Button>
      {aberto && <NovaCompra projetoIdInicial={projetoId} itensIniciais={itensIniciais} onFechar={() => setAberto(false)} />}
    </>
  )
}

function NovaCompra({ projetoIdInicial, itensIniciais, onFechar }: { projetoIdInicial?: string; itensIniciais?: ItemCompra[]; onFechar: () => void }) {
  const projetos = useCentral(s => s.projetos)
  const pepsSap = useCentral(s => s.snaps.sap?.peps)
  const ativos = useMemo(() => projetos.filter(p => !p.arquivado).sort((a, b) => a.nome.localeCompare(b.nome)), [projetos])
  const [projetoId, setProjetoId] = useState(projetoIdInicial ?? "")
  const projeto = ativos.find(p => p.id === projetoId)
  const [tipo, setTipo] = useState<TipoCompra>(itensIniciais?.length ? "equipamento" : "servico")
  // empresas (contratos) de serviço, dos Padrões da compra
  const qc = useQueryClient()
  const padroesQ = useQuery({ queryKey: ["padroes-compra"], queryFn: api.lerPadroesCompra })
  const empresas: api.EmpresaServico[] = padroesQ.data?.servicos ?? []
  // com uma empresa só, ela já vem escolhida
  const [contratoEsc, setContrato] = useState("")
  const contrato = contratoEsc || (empresas.length === 1 ? empresas[0].nome : "")
  const empresa = empresas.find(e => e.nome === contrato)
  // o PEP inteiro sai sozinho: a área do projeto + o final do tipo (03 equipamento; no serviço, o da empresa)
  const listaSap = useMemo(() => (pepsSap ?? []).map(x => x.pep), [pepsSap])
  const final = tipo === "equipamento" ? FINAL_EQUIPAMENTO : (empresa?.final ?? "04")
  const pepAuto = projeto ? pepAutomatico(projeto, listaSap, final) : null
  const [pepManual, setPepManual] = useState<string | null>(null)
  const pep = pepManual ?? pepAuto ?? ""
  const setPep = (v: string) => setPepManual(v)
  const sugeridos = projeto ? pepsSugeridos(projeto, listaSap) : []
  const [itens, setItens] = useState<ItemCompra[]>(itensIniciais?.length ? itensIniciais : [vazio()])
  const [observacao, setObservacao] = useState("")
  const [passo, setPasso] = useState<Passo>("itens")
  const [ocupado, setOcupado] = useState<"" | "gerar" | "validar" | "preencher">("")
  const [erro, setErro] = useState("")
  const [gerada, setGerada] = useState<api.CompraGerada | null>(null)
  const [texto, setTexto] = useState("")
  const [descricoes, setDescricoes] = useState<string[]>([])
  const [datas, setDatas] = useState<Record<string, string>>({})
  const [validacao, setValidacao] = useState<Awaited<ReturnType<typeof api.validarCompra>> | null>(null)
  const [resultado, setResultado] = useState<Awaited<ReturnType<typeof api.preencherCompra>> | null>(null)
  const [padroes, setPadroes] = useState(false)

  const problemaPep = projeto ? problemaDoPep(pep, projeto) : null
  const problemas = [
    ...(projeto ? (problemaPep ? [problemaPep] : []) : ["Escolha o projeto"]),
    ...(tipo === "servico" && !empresa ? [empresas.length ? "Escolha a empresa do serviço" : "Cadastre a empresa do serviço em Padrões da compra"] : []),
    ...problemasDosItens(tipo, itens),
  ]
  const total = totalDaCompra(itens)
  const muda = (i: number, x: Partial<ItemCompra>) => setItens(l => l.map((it, k) => (k === i ? { ...it, ...x } : it)))

  async function gerar() {
    if (problemas.length || !projeto) return
    setOcupado("gerar"); setErro("")
    try {
      const g = await api.gerarCompra({ projetoId: projeto.id, pep: pep.trim(), ...(tipo === "servico" ? { contrato } : {}), tipo, itens: separarPorTipo(itens), observacao })
      const { texto: t } = separarBloco(g.rc.valores.justificativa ?? "")
      setGerada(g); setTexto(t); setDescricoes(g.rc.linhas.map(l => l.descricao ?? ""))
      setDatas(Object.fromEntries(ROTULOS_DATAS.map(([k]) => [k, g.rc.valores[k] ?? ""])))
      setValidacao(null); setPasso("conferir")
    } catch (e) { setErro((e as Error).message) } finally { setOcupado("") }
  }

  /** A RC com o que foi editado na conferência (o bloco final fica como o servidor montou). */
  const rcFinal = (): api.RcZeev | null => {
    if (!gerada) return null
    const { bloco } = separarBloco(gerada.rc.valores.justificativa ?? "")
    return {
      ...gerada.rc,
      valores: { ...gerada.rc.valores, ...datas, justificativa: `${texto.trim()}\n\n${bloco}` },
      linhas: gerada.rc.linhas.map((l, i) => ("descricao" in l ? { ...l, descricao: descricoes[i] ?? l.descricao } : l)),
    }
  }
  const descricaoLonga = descricoes.some(d => d.length > 40)

  async function validar() {
    const rc = rcFinal(); if (!rc || !projeto) return
    setOcupado("validar"); setErro("")
    try { setValidacao(await api.validarCompra(rc, projeto.id, pep.trim())) } catch (e) { setErro((e as Error).message) } finally { setOcupado("") }
  }
  async function preencher() {
    const rc = rcFinal(); if (!rc || !projeto) return
    setOcupado("preencher"); setErro("")
    try {
      const r = await api.preencherCompra(rc, projeto.id, pep.trim())
      setResultado(r)
      if (r.ok || r.preenchidos.length) { setPasso("aberto"); toast.success("Formulário aberto no Chrome do PC do trabalho.") } else setErro((r.erros ?? []).join(" · ") || "O Zeev não abriu o formulário")
    } catch (e) { setErro((e as Error).message) } finally { setOcupado("") }
  }

  return (
    <Dialog open onOpenChange={a => !a && !ocupado && onFechar()}>
      <DialogContent className="max-h-[94vh] overflow-y-auto sm:max-w-3xl max-sm:h-full max-sm:max-h-full max-sm:max-w-full max-sm:rounded-none">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><ShoppingCart className="size-5" />Nova compra no Zeev</DialogTitle>
          <DialogDescription>
            {passo === "itens" && "Escreva só o que comprar, a quantidade e o valor. A Central monta o resto e mostra para você conferir."}
            {passo === "conferir" && "Confira o que a Central montou. Nada vai para o Zeev sem você clicar."}
            {passo === "aberto" && "Pronto. A Central não envia: quem envia é você."}
          </DialogDescription>
        </DialogHeader>
        <Passos passo={passo} />

        {passo === "itens" && (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
              <label className="text-sm">
                <span className="mb-1 block text-xs font-bold uppercase text-muted-foreground">Projeto</span>
                <select className="h-9 w-full rounded-md border bg-transparent px-2 text-sm" value={projetoId} onChange={e => { setProjetoId(e.target.value); setPepManual(null) }}>
                  <option value="">Escolha o projeto...</option>
                  {ativos.map(p => <option key={p.id} value={p.id}>{p.nome}{p.pep ? ` · ${p.pep}` : " · sem PEP"}</option>)}
                </select>
              </label>
              {projeto && (pepManual === null && pepAuto ? (
                <p className="text-sm sm:col-span-2">
                  <span className="text-xs font-bold uppercase text-muted-foreground">PEP da compra: </span>
                  <span className="font-mono font-semibold">{pepAuto}</span>
                  <span className="text-xs text-muted-foreground"> (montado pela Central) </span>
                  <button type="button" className="text-xs font-semibold text-primary underline-offset-2 hover:underline" onClick={() => setPepManual(pepAuto)}>trocar</button>
                </p>
              ) : (
                <label className="text-sm sm:col-span-2">
                  <span className="mb-1 block text-xs font-bold uppercase text-muted-foreground">PEP da compra (até o último nível)</span>
                  <Input list="peps-da-compra" className="font-mono" placeholder={`${projeto.pep ?? "000-X.00.0.00000"}.000.00`} value={pep} onChange={e => setPep(e.target.value)} />
                  <datalist id="peps-da-compra">{sugeridos.map(x => <option key={x} value={x} />)}</datalist>
                  {pepManual !== null && pepAuto && <button type="button" className="mt-1 text-xs font-semibold text-primary underline-offset-2 hover:underline" onClick={() => setPepManual(null)}>voltar ao automático ({pepAuto})</button>}
                </label>
              ))}
              <fieldset className="text-sm">
                <legend className="mb-1 text-xs font-bold uppercase text-muted-foreground">Tipo</legend>
                <div className="inline-flex rounded-md border p-0.5">
                  {(["servico", "equipamento"] as const).map(t => (
                    <button key={t} type="button" onClick={() => setTipo(t)} aria-pressed={tipo === t}
                      className={cn("rounded px-3 py-1.5 text-sm font-semibold", tipo === t ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}>
                      {t === "servico" ? "Serviço" : "Equipamento / material"}
                    </button>
                  ))}
                </div>
              </fieldset>
              {tipo === "servico" && (
                <label className="text-sm sm:col-span-2">
                  <span className="mb-1 block text-xs font-bold uppercase text-muted-foreground">Empresa (contrato)</span>
                  <select className="h-9 w-full rounded-md border bg-transparent px-2 text-sm" value={contrato} onChange={e => setContrato(e.target.value)}>
                    <option value="">{empresas.length ? "Escolha a empresa..." : "Nenhuma cadastrada: abra Padrões da compra"}</option>
                    {empresas.map(e => <option key={e.nome} value={e.nome}>{e.nome}{e.contrato_sap ? ` · contrato ${e.contrato_sap}` : ""}</option>)}
                  </select>
                </label>
              )}
            </div>

            <div className="space-y-2">
              <div className={cn("hidden gap-2 text-xs font-bold uppercase text-muted-foreground sm:grid", tipo === "equipamento" ? "sm:grid-cols-[1fr_5rem_8rem_8rem_2rem]" : "sm:grid-cols-[1fr_5rem_8rem_2rem]")}>
                <span>O que comprar</span><span>Qtd</span><span>Valor unit. (R$)</span>{tipo === "equipamento" && <span>Código SAP</span>}<span />
              </div>
              {itens.map((it, i) => (
                <div key={i} className={cn("grid grid-cols-2 gap-2 rounded-lg border p-2 sm:border-0 sm:p-0", tipo === "equipamento" ? "sm:grid-cols-[1fr_5rem_8rem_8rem_2rem]" : "sm:grid-cols-[1fr_5rem_8rem_2rem]")}>
                  <Input className="col-span-2 sm:col-span-1" aria-label={`Item ${i + 1}: o que comprar`} placeholder="Ex.: Montagem de suporte para a linha de vapor" value={it.descricao} onChange={e => muda(i, { descricao: e.target.value })} />
                  <Input aria-label={`Item ${i + 1}: quantidade`} inputMode="decimal" value={it.quantidade} onChange={e => muda(i, { quantidade: e.target.value })} />
                  <Input aria-label={`Item ${i + 1}: valor unitário`} inputMode="decimal" placeholder="1.500,00" value={it.valor} onChange={e => muda(i, { valor: e.target.value })} />
                  {tipo === "equipamento" && <Input aria-label={`Item ${i + 1}: código do material SAP`} placeholder="Código SAP" value={it.codigoMaterial} onChange={e => muda(i, { codigoMaterial: e.target.value })} />}
                  <Button type="button" variant="ghost" size="icon" aria-label={`Tirar o item ${i + 1}`} disabled={itens.length === 1} onClick={() => setItens(l => l.filter((_, k) => k !== i))}><Trash2 className="size-4" /></Button>
                </div>
              ))}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Button type="button" variant="outline" size="sm" onClick={() => setItens(l => [...l, vazio()])}><Plus className="size-4" />Item</Button>
                <span className="text-sm">Total: <b className="tabular-nums">{formatBRL(total)}</b></span>
              </div>
              <p className="text-xs text-muted-foreground">Serviço e equipamento vão em requisições separadas no Zeev: para comprar os dois, faça uma de cada.</p>
            </div>

            <label className="block text-sm">
              <span className="mb-1 block text-xs font-bold uppercase text-muted-foreground">Observação para a justificativa (opcional)</span>
              <Textarea rows={2} placeholder="Ex.: compra direta, fornecedor indicado, número da ET..." value={observacao} onChange={e => setObservacao(e.target.value)} />
            </label>

            {problemas.length > 0 && <ul className="space-y-0.5 text-xs text-[var(--selo-aviso-texto-forte)]">{problemas.map(p => <li key={p}>• {p}</li>)}</ul>}
            {erro && <Erro texto={erro} />}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button type="button" variant="ghost" size="sm" onClick={() => setPadroes(true)}>Padrões da compra</Button>
              <div className="flex gap-2">
                <Button type="button" variant="outline" onClick={onFechar}>Cancelar</Button>
                <Button type="button" disabled={!!problemas.length || !!ocupado} onClick={gerar}>{ocupado === "gerar" ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}Gerar</Button>
              </div>
            </div>
          </div>
        )}

        {passo === "conferir" && gerada && (
          <div className="space-y-4">
            <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-bold", gerada.motorTexto === "ia" ? "bg-[var(--marca-verde)]/10 text-[var(--marca-verde-escuro)]" : "bg-[var(--selo-aviso-fundo)] text-[var(--selo-aviso-texto-forte)]")}>
              {gerada.motorTexto === "ia" ? <><Sparkles className="size-3" />Texto pela IA</> : gerada.avisoTexto}
            </span>
            <label className="block text-sm">
              <span className="mb-1 block text-xs font-bold uppercase text-muted-foreground">Justificativa</span>
              <Textarea rows={6} value={texto} onChange={e => { setTexto(e.target.value); setValidacao(null) }} />
              <pre className="mt-1 whitespace-pre-wrap rounded-md bg-muted px-3 py-2 font-sans text-sm" title="Montado pela Central no padrão combinado">{separarBloco(gerada.rc.valores.justificativa ?? "").bloco}</pre>
            </label>

            <div>
              <p className="mb-1 text-xs font-bold uppercase text-muted-foreground">Linhas da requisição</p>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="text-left text-xs text-muted-foreground"><tr><th className="py-1">{tipo === "servico" ? "Descrição (até 40)" : "Código SAP"}</th><th className="text-right">Qtd</th><th className="text-right">Preço (R$)</th><th>PEP</th></tr></thead>
                  <tbody>{gerada.rc.linhas.map((l, i) => (
                    <tr key={i} className="border-t">
                      <td className="py-1 pr-2">
                        {tipo === "servico" ? (
                          <span className="flex items-center gap-2">
                            <Input value={descricoes[i] ?? ""} onChange={e => { const v = e.target.value; setDescricoes(d => d.map((x, k) => (k === i ? v : x))); setValidacao(null) }} aria-label={`Descrição da linha ${i + 1}`} />
                            <span className={cn("w-10 shrink-0 text-right text-xs tabular-nums", (descricoes[i]?.length ?? 0) > 40 ? "font-bold text-destructive" : "text-muted-foreground")}>{descricoes[i]?.length ?? 0}/40</span>
                          </span>
                        ) : <span className="font-mono">{l.codigo_material}</span>}
                      </td>
                      <td className="text-right tabular-nums">{l.quantidade}</td>
                      <td className="text-right tabular-nums">{l.preco}</td>
                      <td className="pl-2 font-mono text-xs">{l.elemento_pep}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            </div>

            <div className="grid gap-2 sm:grid-cols-3">
              {ROTULOS_DATAS.filter(([k]) => k in datas).map(([k, r]) => (
                <label key={k} className="text-sm"><span className="mb-1 block text-xs font-bold uppercase text-muted-foreground">{r}</span>
                  <Input value={datas[k]} placeholder="dd/mm/aaaa" onChange={e => { const v = e.target.value; setDatas(d => ({ ...d, [k]: v })); setValidacao(null) }} /></label>
              ))}
            </div>

            <details className="rounded-lg border p-2 text-sm">
              <summary className="cursor-pointer text-xs font-bold uppercase text-muted-foreground">Demais campos (dos padrões da compra)</summary>
              <dl className="mt-2 grid gap-x-4 gap-y-1 sm:grid-cols-2">
                {Object.entries(gerada.rc.valores).filter(([k]) => !CAMPOS_FIXOS_OCULTOS.has(k)).map(([k, v]) => (
                  <div key={k} className="flex gap-2"><dt className="text-muted-foreground">{k}</dt><dd className="font-semibold">{v}</dd></div>
                ))}
              </dl>
            </details>

            {validacao && (
              <div className={cn("rounded-lg border p-3 text-sm", validacao.ok ? "border-[var(--marca-verde)]/40 bg-[var(--marca-verde)]/10" : "border-destructive/40 bg-destructive/5")}>
                <p className="flex items-center gap-2 font-bold">{validacao.ok ? <><CheckCircle2 className="size-4 text-[var(--marca-verde-escuro)]" />O Zeev aceita estes valores.</> : <><AlertTriangle className="size-4 text-destructive" />O Zeev recusaria:</>}</p>
                {validacao.erros.length > 0 && <ul className="mt-1 list-disc pl-5 text-destructive">{validacao.erros.map(e => <li key={e}>{e}</li>)}</ul>}
                {validacao.avisos.length > 0 && <ul className="mt-1 list-disc pl-5 text-[var(--selo-aviso-texto-forte)]">{validacao.avisos.map(e => <li key={e}>{e}</li>)}</ul>}
              </div>
            )}
            {erro && <Erro texto={erro} />}
            <div className="flex flex-wrap justify-between gap-2">
              <Button type="button" variant="ghost" disabled={!!ocupado} onClick={() => setPasso("itens")}>Voltar aos itens</Button>
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" disabled={!!ocupado} onClick={gerar}>{ocupado === "gerar" ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}Gerar o texto de novo</Button>
                <Button type="button" variant="outline" disabled={!!ocupado || descricaoLonga || !texto.trim()} onClick={validar}>{ocupado === "validar" && <Loader2 className="size-4 animate-spin" />}Conferir no Zeev</Button>
                <Button type="button" disabled={!!ocupado || !validacao?.ok} title={validacao?.ok ? undefined : "Confira no Zeev antes"} onClick={preencher}>{ocupado === "preencher" ? <Loader2 className="size-4 animate-spin" /> : <ExternalLink className="size-4" />}Abrir no Zeev preenchido</Button>
              </div>
            </div>
            {ocupado === "validar" && <p className="text-xs text-muted-foreground">Lendo o formulário no Zeev{naNuvem() ? " pelo PC do trabalho" : ""}...</p>}
          </div>
        )}

        {passo === "aberto" && resultado && (
          <div className="space-y-3 text-sm">
            <p className="flex items-start gap-2 rounded-lg bg-[var(--marca-verde)]/10 p-3 font-semibold text-[var(--marca-verde-escuro)]"><CheckCircle2 className="mt-0.5 size-5 shrink-0" />Formulário aberto no Chrome do PC do trabalho. Confira e clique em Send Request você mesmo: a Central não envia.</p>
            {naNuvem() && <p className="text-muted-foreground">A janela abriu no PC do trabalho, não neste aparelho.</p>}
            {resultado.vazios.length > 0 && (
              <div className="rounded-lg border border-[var(--selo-aviso-texto)]/40 bg-[var(--selo-aviso-fundo)] p-3">
                <p className="font-bold">Ficou em branco no formulário, preencha à mão:</p>
                <ul className="list-disc pl-5">{resultado.vazios.map(v => <li key={v}>{v}</li>)}</ul>
              </div>
            )}
            <div className="flex justify-end"><Button onClick={onFechar}>Fechar</Button></div>
          </div>
        )}
      </DialogContent>
      {padroes && <PadroesCompra onFechar={() => { setPadroes(false); void qc.invalidateQueries({ queryKey: ["padroes-compra"] }) }} />}
    </Dialog>
  )
}

function Passos({ passo }: { passo: Passo }) {
  const lista: [Passo, string][] = [["itens", "1. Itens"], ["conferir", "2. Conferir"], ["aberto", "3. Abrir no Zeev"]]
  const atual = lista.findIndex(([p]) => p === passo)
  return (
    <ol className="flex gap-1 text-xs font-bold">
      {lista.map(([p, r], i) => <li key={p} className={cn("flex-1 rounded-full px-2 py-1 text-center", i <= atual ? "bg-primary/15 text-primary" : "bg-muted text-muted-foreground")}>{r}</li>)}
    </ol>
  )
}

const Erro = ({ texto }: { texto: string }) => <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">{texto}</p>
