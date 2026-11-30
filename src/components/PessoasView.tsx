// Cadastro único de pessoas (subaba de Projetos): quem entra nos organogramas dos projetos e é
// achado pelo nome no GreenDocs, SAP, Zeev, Alocados e EngV10. Começa importando o Organograma.

import { useMemo, useState } from "react"
import { toast } from "sonner"
import { Download, Eye, Maximize2, Plus, Search, Trash2, UserPlus } from "lucide-react"
import { ir } from "@/lib/rota"
import { rotaPessoa } from "@/lib/links"
import { LinkProjeto } from "./Links"
import * as api from "@/lib/api"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useCentral } from "@/store/useCentral"
import { useShallow } from "zustand/react/shallow"
import type { Pessoa } from "@/lib/tipos"
import { useDivisoes } from "@/lib/divisoes"
import { useLembrado } from "@/lib/lembrar"
import { alternar, ordenarPor, type Ordem } from "@/lib/ordenar"
import { chaveNome } from "@/lib/rede"
import { divisaoDe, juntarImportacao, nomesVistosNoProjeto, sugerirDivisao, type NomeVisto, type PessoaImportada } from "@/lib/pessoas"
import { CampoLista, CampoOpcao, CampoTexto, Secao, ThOrdenavel, Vazio } from "./comum"
import { VisoesSalvas } from "./VisoesSalvas"
import { BotaoExportar } from "./BotaoExportar"

type Coluna = "nome" | "cargo" | "empresa" | "divisao"
const SEM_DIVISAO = "Sem divisão"

export function PessoasView() {
  const { pessoas, projetos, snaps, criar, salvar, remover } = useCentral(useShallow(s => ({ pessoas: s.pessoas, projetos: s.projetos, snaps: s.snaps, criar: s.criar, salvar: s.salvar, remover: s.remover })))
  const [busca, setBusca] = useState("")
  const [previa, setPrevia] = useState<{ novos: PessoaImportada[]; atualizar: Pessoa[]; fontes: { fonte: string; pessoas?: number; erro?: string }[] } | null>(null)
  const [lendo, setLendo] = useState(false)
  const { lista: divisoes, gravar: gravarDivisoes } = useDivisoes()
  const [novaDivisao, setNovaDivisao] = useState("")
  // a tabela: ordem por coluna e, se quiser, agrupada pela divisão (os dois ficam lembrados)
  const [ordem, setOrdem] = useLembrado<Ordem<Coluna>>("pessoas-ordem", { col: "nome", desc: false })
  const [agrupar, setAgrupar] = useLembrado("pessoas-agrupar", true)

  const ativos = useMemo(() => projetos.filter(p => !p.arquivado), [projetos])
  // nomes que aparecem nos projetos e ainda não estão no cadastro (com o projeto de onde vieram)
  const vistos = useMemo(() => {
    const m = new Map<string, NomeVisto & { projetos: string[] }>()
    for (const p of ativos) for (const v of nomesVistosNoProjeto(p, snaps, pessoas)) {
      const k = chaveNome(v.nome), atual = m.get(k)
      if (atual) { if (!atual.projetos.includes(p.nome)) atual.projetos.push(p.nome); atual.email ??= v.email } else m.set(k, { ...v, projetos: [p.nome] })
    }
    return [...m.values()]
  }, [ativos, snaps, pessoas])
  const projetosDe = (id: string) => ativos.filter(p => p.equipe?.some(m => m.pessoaId === id)).map(p => p.nome)
  const idsProjetosDe = (id: string) => ativos.filter(p => p.equipe?.some(m => m.pessoaId === id)).map(p => p.id)

  const lista = useMemo(() => {
    const k = chaveNome(busca)
    const filtradas = pessoas.filter(p => !k || [p.nome, p.cargo, p.empresa, p.email, p.divisao, ...(p.outrosNomes ?? [])].some(x => chaveNome(x ?? "").includes(k)))
    return ordenarPor(filtradas, ordem, (p, col) => (col === "divisao" ? divisoes.indexOf(p.divisao ?? "") + 1 || 99 : col === "nome" ? p.nome : p[col] ?? null))
  }, [pessoas, busca, ordem, divisoes])
  // grupos da tabela: a divisão do cadastro (sem ela, "Sem divisão"), na ordem da lista de divisões
  const grupos = useMemo(() => {
    if (!agrupar) return [["", lista] as const]
    const m = new Map<string, Pessoa[]>()
    for (const p of lista) { const d = p.divisao ?? SEM_DIVISAO; m.set(d, [...(m.get(d) ?? []), p]) }
    const pos = (d: string) => (d === SEM_DIVISAO ? 999 : divisoes.indexOf(d) < 0 ? 500 : divisoes.indexOf(d))
    return [...m.entries()].sort((a, b) => pos(a[0]) - pos(b[0]) || a[0].localeCompare(b[0], "pt-BR"))
  }, [lista, agrupar, divisoes])
  // editar a lista de divisões: criar, renomear (leva junto quem estava nela), tirar e mudar a ordem
  const usam = (d: string) => pessoas.filter(p => p.divisao === d)
  async function criarDivisao() {
    const d = novaDivisao.trim()
    if (!d) return
    try { await gravarDivisoes([...divisoes, d]); setNovaDivisao(""); toast.success(`Divisão "${d}" criada`) } catch (e) { toast.error((e as Error).message) }
  }
  async function renomearDivisao(antiga: string, nova: string) {
    const n = nova.trim()
    if (!n || n === antiga) return
    try {
      const lista = await gravarDivisoes(divisoes.map(d => (d === antiga ? n : d)))
      const novoNome = lista.find(d => !divisoes.includes(d)) ?? n
      for (const p of usam(antiga)) await salvar("pessoas", { ...p, divisao: novoNome })
    } catch (e) { toast.error((e as Error).message) }
  }
  async function tirarDivisao(d: string) {
    // sem "tem certeza?": tira na hora e o aviso traz Desfazer (volta a divisão, na mesma posição, e quem estava nela)
    const antes = divisoes
    const quem = usam(d)
    try {
      await gravarDivisoes(divisoes.filter(x => x !== d))
      for (const p of quem) await salvar("pessoas", { ...p, divisao: undefined })
      toast(`Divisão "${d}" tirada${quem.length ? ` (${quem.length} pessoa(s) ficaram sem divisão)` : ""}`, {
        action: { label: "Desfazer", onClick: async () => {
          try { await gravarDivisoes(antes); for (const p of quem) await salvar("pessoas", { ...p, divisao: d }) } catch (e) { toast.error((e as Error).message) }
        } },
      })
    } catch (e) { toast.error((e as Error).message) }
  }
  const moverDivisao = (i: number, passo: number) => { const l = [...divisoes]; const j = i + passo; if (j < 0 || j >= l.length) return; [l[i], l[j]] = [l[j], l[i]]; gravarDivisoes(l).catch(e => toast.error((e as Error).message)) }
  const semDivisao = pessoas.filter(p => !p.divisao && sugerirDivisao(p))
  async function aplicarSugestoes() {
    for (const p of semDivisao) await salvar("pessoas", { ...p, divisao: sugerirDivisao(p) })
    toast.success(`Divisão sugerida aplicada a ${semDivisao.length} pessoa(s); confira na tabela`)
  }
  const th = (col: Coluna, rotulo: string) => <ThOrdenavel className="py-1" ativo={ordem.col === col} desc={ordem.desc} onClick={() => setOrdem(alternar(ordem, col))}>{rotulo}</ThOrdenavel>

  async function lerImportacao() {
    setLendo(true)
    try {
      const r = await api.importarPessoas()
      setPrevia({ ...juntarImportacao(pessoas, r.pessoas), fontes: r.fontes })
    } catch (e) { toast.error(`Não leu o Organograma: ${(e as Error).message}`) } finally { setLendo(false) }
  }
  async function confirmarImportacao() {
    if (!previa) return
    for (const n of previa.novos) await criar("pessoas", n as Partial<Pessoa>)
    for (const p of previa.atualizar) await salvar("pessoas", p)
    toast.success(`${previa.novos.length} pessoa(s) nova(s) e ${previa.atualizar.length} atualizada(s)`)
    setPrevia(null)
  }
  const muda = (p: Pessoa, x: Partial<Pessoa>) => salvar("pessoas", { ...p, ...x })

  return (
    <div className="space-y-4">
      <Secao titulo="Organograma da engenharia" acao={<Button size="sm" variant="outline" onClick={() => window.open("/organograma/geral", "_blank")}><Maximize2 className="size-4" />Tela cheia</Button>}>
        <p className="mb-2 text-xs text-muted-foreground">O seu Organograma (Apps/Organograma), só a hierarquia. A equipe de cada projeto fica na aba Equipe do projeto.</p>
        <iframe src="/organograma/geral" title="Organograma da engenharia" className="h-[70vh] w-full rounded-xl border bg-white" />
      </Secao>

      <Secao titulo="Divisões" acao={<span className="text-xs text-muted-foreground">a ordem daqui é a das molduras no organograma do projeto</span>}>
        <div className="flex flex-wrap items-center gap-2">
          {divisoes.map((d, i) => (
            <span key={d} className="inline-flex items-center gap-1 rounded-full border bg-card py-0.5 pr-1 pl-2 text-xs">
              <button type="button" className="text-muted-foreground hover:text-foreground disabled:opacity-30" disabled={i === 0} title="Mais para a esquerda" onClick={() => moverDivisao(i, -1)}>‹</button>
              <span className="min-w-20"><CampoTexto valor={d} aoSalvar={v => renomearDivisao(d, v)} /></span>
              <span className="text-2xs text-muted-foreground" title="Pessoas nesta divisão">{usam(d).length}</span>
              <button type="button" className="text-muted-foreground hover:text-foreground disabled:opacity-30" disabled={i === divisoes.length - 1} title="Mais para a direita" onClick={() => moverDivisao(i, 1)}>›</button>
              <button type="button" className="rounded-full px-1 text-destructive hover:bg-destructive/10" title="Tirar a divisão" onClick={() => tirarDivisao(d)}>×</button>
            </span>
          ))}
          <form className="flex items-center gap-1" onSubmit={e => { e.preventDefault(); criarDivisao() }}>
            <Input className="h-7 w-56 text-xs" placeholder="Nova divisão (ex.: Terceiros Montagem)" value={novaDivisao} onChange={e => setNovaDivisao(e.target.value)} />
            <Button size="sm" type="submit" className="h-7 text-xs" disabled={!novaDivisao.trim()}><Plus className="size-3.5" />Criar</Button>
          </form>
        </div>
      </Secao>

      <Secao titulo={`Pessoas (${pessoas.length})`} acao={
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={lerImportacao} disabled={lendo}><Download className="size-4" />{lendo ? "Lendo..." : "Importar do Organograma"}</Button>
          <Button size="sm" onClick={() => criar("pessoas", { nome: "Nova pessoa", origem: "manual" })}><Plus className="size-4" />Pessoa</Button>
        </div>
      }>
        <p className="mb-2 text-xs text-muted-foreground">
          Quem entra nos organogramas dos projetos. "Outros nomes" é como a pessoa aparece no GreenDocs, no SAP, no Zeev e nos Alocados: é por eles que a Central reconhece a pessoa nos documentos, nas RCs e nas cobranças.
        </p>
        {previa && (
          <div className="mb-3 rounded-lg border border-[var(--marca-verde-escuro)] bg-[var(--green-050)] p-3 text-sm">
            <p><b>{previa.novos.length}</b> pessoa(s) nova(s) e <b>{previa.atualizar.length}</b> atualizada(s) (só o que falta e os outros nomes; nada é apagado).</p>
            <p className="mt-1 text-xs text-muted-foreground">{previa.fontes.map(f => `${f.fonte.split(/[\\/]/).pop()}: ${f.erro ? `erro (${f.erro})` : `${f.pessoas} pessoa(s)`}`).join(" · ")}</p>
            {previa.novos.length > 0 && <p className="mt-1 text-xs">{previa.novos.map(n => n.nome).join(", ")}</p>}
            <div className="mt-2 flex gap-2">
              <Button size="sm" onClick={confirmarImportacao} disabled={!previa.novos.length && !previa.atualizar.length}>Confirmar</Button>
              <Button size="sm" variant="ghost" onClick={() => setPrevia(null)}>Cancelar</Button>
            </div>
          </div>
        )}
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <Search className="size-4 text-muted-foreground" />
          <Input className="h-8 max-w-sm" placeholder="Buscar por nome, cargo, empresa, divisão, e-mail ou outro nome" value={busca} onChange={e => setBusca(e.target.value)} />
          <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" checked={agrupar} onChange={e => setAgrupar(e.target.checked)} />Agrupar por divisão</label>
          <span className="text-xs text-muted-foreground">clique no título da coluna para ordenar</span>
          <VisoesSalvas tela="pessoas" atual={{ busca, ordem, agrupar }} aplicar={v => { setBusca(v.busca); setOrdem(v.ordem); setAgrupar(v.agrupar) }} />
          <BotaoExportar nome="Pessoas" linhas={lista} colunas={[
            { titulo: "Nome", valor: p => p.nome }, { titulo: "Cargo", valor: p => p.cargo }, { titulo: "Empresa", valor: p => p.empresa },
            { titulo: "Divisão", valor: p => p.divisao }, { titulo: "E-mail", valor: p => p.email }, { titulo: "Outros nomes", valor: p => p.outrosNomes },
            { titulo: "Projetos", valor: p => projetosDe(p.id) },
          ]} />
          {semDivisao.length > 0 && <Button size="sm" variant="outline" className="ml-auto h-7 text-xs" onClick={aplicarSugestoes} title="Preenche a divisão de quem está sem, pelo cargo e pela empresa">Aplicar divisão sugerida ({semDivisao.length})</Button>}
        </div>
        {!lista.length ? <Vazio>{pessoas.length ? "Ninguém com esse nome." : "Cadastro vazio: comece por \"Importar do Organograma\"."}</Vazio> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs uppercase text-muted-foreground">
                <tr>{th("nome", "Nome")}{th("cargo", "Cargo")}{th("empresa", "Empresa")}{th("divisao", "Divisão")}<th>E-mail</th><th>Outros nomes</th><th>Projetos</th><th /></tr>
              </thead>
              {grupos.map(([divisao, doGrupo]) => (
              <tbody key={divisao || "todos"}>
                {divisao && <tr><td colSpan={8} className="bg-[var(--green-050)] px-2 py-1 text-xs font-bold uppercase text-[var(--green-900)]">{divisao} ({doGrupo.length})</td></tr>}
                {doGrupo.map(p => (
                  <tr key={p.id} className="border-t align-top">
                    <td className="py-1 font-semibold"><CampoTexto valor={p.nome} aoSalvar={v => v.trim() && muda(p, { nome: v.trim() })} /></td>
                    <td><CampoTexto valor={p.cargo} placeholder="-" aoSalvar={v => muda(p, { cargo: v.trim() || undefined })} /></td>
                    <td><CampoTexto valor={p.empresa} placeholder="-" aoSalvar={v => muda(p, { empresa: v.trim() || undefined })} /></td>
                    <td className="min-w-40">
                      <CampoOpcao valor={p.divisao} opcoes={p.divisao && !divisoes.includes(p.divisao) ? [...divisoes, p.divisao] : divisoes} aoSalvar={v => muda(p, { divisao: v })} />
                      {!p.divisao && divisaoDe(p) && <p className="px-1.5 text-2xs text-muted-foreground">sugestão: {divisaoDe(p)}</p>}
                    </td>
                    <td><CampoTexto valor={p.email} placeholder="-" aoSalvar={v => muda(p, { email: v.trim().toLowerCase() || undefined })} /></td>
                    <td className="min-w-48"><CampoLista valor={p.outrosNomes} placeholder="separe por vírgula" aoSalvar={v => muda(p, { outrosNomes: v.length ? v : undefined })} /></td>
                    <td className="text-xs text-muted-foreground">{idsProjetosDe(p.id).length ? idsProjetosDe(p.id).map((pid, i) => <span key={pid}>{i > 0 && ", "}<LinkProjeto id={pid} /></span>) : "-"}</td>
                    <td className="whitespace-nowrap"><Button size="sm" variant="ghost" title="Ver tudo desta pessoa: projetos, RCs, documentos, Zeev, OS, tarefas e reuniões" onClick={() => ir(rotaPessoa(p.id))}><Eye className="size-4" /></Button><Button size="sm" variant="ghost" title="Tirar do cadastro" onClick={() => remover("pessoas", p.id)}><Trash2 className="size-4" /></Button></td>
                  </tr>
                ))}
              </tbody>
              ))}
            </table>
          </div>
        )}
      </Secao>

      <Secao titulo={`Vistos nos sistemas, sem cadastro (${vistos.length})`} acao={<span className="text-xs text-muted-foreground">nomes dos documentos, RCs, Zeev, Alocados e EngV10 dos seus projetos</span>}>
        {!vistos.length ? <Vazio>Todo nome que aparece nos seus projetos já está no cadastro.</Vazio> : (
          <ul className="divide-y text-sm">
            {vistos.map(v => (
              <li key={v.nome} className="flex flex-wrap items-center gap-2 py-1.5">
                <b className="min-w-56">{v.nome}</b>
                <span className="text-xs text-muted-foreground">{v.fonte} · {v.projetos.join(", ")}{v.email ? ` · ${v.email}` : ""}</span>
                <Button size="sm" variant="outline" className="ml-auto h-7" onClick={() => criar("pessoas", { nome: v.nome, ...(v.email ? { email: v.email.toLowerCase() } : {}), origem: v.fonte === "Zeev" ? "zeev" : "greendocs" })}>
                  <UserPlus className="size-3.5" />Cadastrar
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Secao>
    </div>
  )
}
