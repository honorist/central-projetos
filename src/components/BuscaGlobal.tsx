// Busca global (Ctrl+K ou "/"): acha projeto, FAST, solicitação do Zeev, RC, pedido, contrato,
// pessoa, documento, e-mail e tarefa de qualquer aba, e as abas e ações ("novo projeto").
// Antes de digitar mostra os favoritos e os últimos abertos. Setas escolhem, Enter abre, Esc fecha.

import { useMemo, useState } from "react"
import { Search } from "lucide-react"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { useCentral } from "@/store/useCentral"
import { useShallow } from "zustand/react/shallow"
import { data } from "@/lib/format"
import { ir } from "@/lib/rota"
import { rotaEmail, rotaPedido, rotaPessoa, rotaRc } from "@/lib/links"
import { pepPertence } from "@/lib/vinculos"
import { semEntidades } from "@/lib/texto"
import { trechoDaBusca } from "@/lib/rede"
import { cn } from "@/lib/utils"
import { useFavoritos, useRecentes } from "@/lib/favoritos"
import { dispararAtualizacao } from "@/lib/execucoes"
import { abrirGestaoFel, estudoDestaque } from "@/lib/gestaoFel"

/** Atalho da busca para o estudo em destaque da configuração (vazio sem ele). */
function atalhoEstudoDestaque() {
  const d = estudoDestaque()
  return d ? [{ grupo: "Ir para", titulo: `${d.rotulo || d.titulo} (Gestão FEL)`, detalhe: `FAST ${d.numero} · janela própria`, acao: () => abrirGestaoFel(d.numero, d.titulo) }] : []
}
import { nomesFonte } from "@/lib/configPublica"

/** rota abre a tela; acao faz algo na hora (novo projeto, atualizar tudo) */
interface Resultado { grupo: string; titulo: string; detalhe?: string; rota?: string; acao?: () => void }

const POR_GRUPO = 6
const norm = (s?: string) => (s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
// as abas do menu (mesma ordem do App), para "ir para" pelo teclado
const ABAS_BUSCA = [
  ["hoje", "Hoje"], ["projetos", "Projetos"], ["projetos/report", "Report mensal"], ["projetos/pessoas", "Pessoas"], ["estudos", "Estudos"], ["financeiro", "Financeiro"],
  ["documentos", "Documentos"], ["status", "Status Engenharia"], ["alocados", "Alocados"], ["zeev", "Zeev"], ["reunioes", "Mapa mental"],
  ["terceiros", "Rainbow"], ["tarefas", "Tarefas"], ["integracoes", "Integrações"],
] as const

export function BuscaGlobal({ aberta, onFechar }: { aberta: boolean; onFechar: () => void }) {
  const { projetos, tarefas, notas, pessoas, snaps, criar } = useCentral(useShallow(s => ({ projetos: s.projetos, tarefas: s.tarefas, notas: s.notas, pessoas: s.pessoas, snaps: s.snaps, criar: s.criar })))
  const favoritos = useFavoritos()
  const recentes = useRecentes()
  const [texto, setTexto] = useState("")
  const [sel, setSel] = useState(0)

  const resultados = useMemo<Resultado[]>(() => {
    const termos = norm(texto).split(/\s+/).filter(Boolean)
    const doProjeto = (grupo: string) => (id: string): Resultado[] => {
      const p = projetos.find(x => x.id === id)
      return p ? [{ grupo, titulo: p.nome, detalhe: [p.pep, p.fase].filter(Boolean).join(" · "), rota: `/projeto/${p.id}` }] : []
    }
    // antes de digitar: os favoritos e os últimos abertos, para voltar num Enter
    if (!termos.length) return [...favoritos.flatMap(doProjeto("Favoritos")), ...recentes.filter(id => !favoritos.includes(id)).flatMap(doProjeto("Abertos por último"))]
    const casa = (...campos: (string | number | undefined)[]) => { const t = norm(campos.join(" ")); return termos.every(x => t.includes(x)) }
    const ate = <T,>(lista: T[]) => lista.slice(0, POR_GRUPO)
    const ativos = projetos.filter(p => !p.arquivado)
    const projetoDoPep = (pep?: string) => ativos.find(x => pepPertence(pep, x))
    const acoes: Resultado[] = [
      ...ABAS_BUSCA.map(([rota, rotulo]) => ({ grupo: "Ir para", titulo: rota === "alocados" ? nomesFonte().alocados : rotulo, detalhe: "aba", rota: `/${rota}` })),
      // o estudo em destaque (gestaoFel.projeto) abre a Gestão FEL na janela própria, a mesma do menu e do botão do estudo
      ...atalhoEstudoDestaque(),
      { grupo: "Ações", titulo: "Novo projeto", detalhe: "cria e abre", acao: async () => { const p = await criar("projetos", { nome: "Novo projeto", status: "Planejado", fase: "Ideia" }); if (p) ir(`/projeto/${p.id}`) } },
      { grupo: "Ações", titulo: "Atualizar tudo", detalhe: "coleta todos os sistemas (SAP, Zeev, GreenDocs...)", acao: () => { void dispararAtualizacao("tudo") } },
    ]
    return [
      ...ate(acoes.filter(a => casa(a.titulo, a.grupo === "Ir para" ? "ir aba" : "acao"))),
      ...ate(projetos.filter(p => casa(p.nome, p.pep, p.codigo, p.area, ...(p.tags ?? []))))
        .map(p => ({ grupo: "Projetos", titulo: p.nome, detalhe: [p.pep, p.fase, p.arquivado && "arquivado"].filter(Boolean).join(" · "), rota: `/projeto/${p.id}` })),
      // reuniões: título, ata, #tags, @pessoas e o que foi dito (mostra a fala com a hora)
      ...ate([...notas].sort((a, b) => b.data.localeCompare(a.data)).filter(n => casa(n.titulo, n.texto, n.transcricao, ...(n.tags ?? []).map(t => `#${t}`), ...(n.participantes ?? []))))
        .map(n => ({ grupo: "Reuniões e notas", titulo: n.titulo, detalhe: trechoDaBusca(n, termos) ?? [data(n.data), n.tipo].filter(Boolean).join(" · "), rota: `/reunioes/${n.id}` })),
      ...ate((snaps.engv10?.fasts ?? []).filter(f => casa(f.numero, semEntidades(f.titulo), f.area, f.responsavel)))
        .map(f => ({ grupo: "Estudos (FAST)", titulo: `#${f.numero} ${semEntidades(f.titulo)}`, detalhe: f.status, rota: `/estudos/${f.numero}` })),
      ...ate((snaps.zeev?.historico ?? snaps.zeev?.solicitacoes ?? []).filter(z => casa(z.id, z.titulo, z.processo, z.rc, z.pep, z.descritivo, z.empresa, z.comQuem)))
        .map(z => ({ grupo: "Zeev", titulo: `#${z.id} ${(z.descritivo || z.titulo || "").split("\n")[0]}`, detalhe: [z.processo, z.aberta !== false ? z.etapa : z.situacao].filter(Boolean).join(" · "), rota: `/zeev/${z.id}` })),
      ...ate((snaps.sap?.rcs ?? []).filter(r => casa(r.rc, r.descricao, r.pedido, r.fornecedor, r.pep)))
        .map(r => {
          const p = ativos.find(x => pepPertence(r.pep, x))
          return { grupo: "RCs do SAP", titulo: `RC ${r.rc}${r.descricao ? ` ${r.descricao}` : ""}`, detalhe: [r.pedido ? `pedido ${r.pedido}` : r.aguardando, p?.nome].filter(Boolean).join(" · "), rota: rotaRc(r.rc) }
        }),
      ...ate((snaps.sap?.pedidos ?? []).filter(x => casa(x.pedido, x.descricao, x.fornecedor, x.pep)))
        .map(x => {
          const p = projetoDoPep(x.pep)
          return { grupo: "Pedidos do SAP", titulo: `Pedido ${x.pedido}${x.descricao ? ` ${x.descricao}` : ""}`, detalhe: [x.fornecedor, p?.nome].filter(Boolean).join(" · "), rota: rotaPedido(x.pedido) }
        }),
      ...ate((snaps.sap?.contratos ?? []).filter(c => casa(c.contrato, c.fornecedor, c.fornecedorCodigo, ...c.os)))
        .map(c => ({ grupo: "Contratos", titulo: `Contrato ${c.contrato}${c.fornecedor ? ` ${c.fornecedor}` : ""}`, detalhe: `${c.pedidos} pedido(s)`, rota: "/financeiro" })),
      ...ate(pessoas.filter(x => casa(x.nome, x.cargo, x.empresa, x.divisao, x.email, ...(x.outrosNomes ?? []))))
        .map(x => ({ grupo: "Pessoas", titulo: x.nome, detalhe: [x.cargo, x.divisao ?? x.empresa, x.email].filter(Boolean).join(" · "), rota: rotaPessoa(x.id) })),
      ...ate((snaps.greendocs?.itens ?? []).filter(d => casa(d.item, d.titulo, d.comQuem, d.agrupamento, d.projeto)))
        .map(d => ({ grupo: "Documentos", titulo: `${d.item}${d.rev ? ` rev ${d.rev}` : ""} ${d.titulo ?? ""}`, detalhe: [d.etapa, d.comQuem && `com ${d.comQuem}`].filter(Boolean).join(" · "), rota: d.docId ? `/documentos/${d.docId}` : "/documentos" })),
      ...ate((snaps.outlook?.emails ?? []).filter(e => casa(e.assunto, e.de, e.email_de)))
        .map(e => ({ grupo: "E-mails", titulo: e.assunto ?? "(sem assunto)", detalhe: e.de, rota: rotaEmail(e.id) })),
      ...ate(tarefas.filter(t => !t.descartada && casa(t.titulo, t.responsavel, t.notas)))
        .map(t => ({ grupo: "Tarefas", titulo: t.titulo, detalhe: [t.status, t.prazo && `prazo ${data(t.prazo)}`].filter(Boolean).join(" · "), rota: "/tarefas" })),
    ]
  }, [texto, projetos, tarefas, notas, pessoas, snaps, favoritos, recentes, criar])

  const abrir = (r?: Resultado) => {
    if (!r) return
    if (r.acao) r.acao()
    else if (r.rota) ir(r.rota)
    setTexto("")
    onFechar()
  }

  return (
    <Dialog open={aberta} onOpenChange={a => { if (!a) onFechar() }}>
      <DialogContent className="top-[12%] max-w-2xl translate-y-0 gap-0 p-0" showCloseButton={false}>
        <DialogTitle className="sr-only">Buscar na Central</DialogTitle>
        <div className="flex items-center gap-2 border-b px-3">
          <Search className="size-4 text-muted-foreground" />
          <input autoFocus className="h-12 flex-1 bg-transparent text-base outline-none" placeholder="Buscar projeto, reunião, FAST, OS, RC, documento, e-mail, tarefa..."
            value={texto} onChange={e => { setTexto(e.target.value); setSel(0) }}
            onKeyDown={e => {
              if (e.key === "ArrowDown") { e.preventDefault(); setSel(s => Math.min(s + 1, resultados.length - 1)) }
              if (e.key === "ArrowUp") { e.preventDefault(); setSel(s => Math.max(s - 1, 0)) }
              if (e.key === "Enter") abrir(resultados[sel])
            }} />
          <kbd className="rounded border px-1.5 text-2xs text-muted-foreground">Esc</kbd>
        </div>
        <div className="max-h-[60vh] overflow-y-auto p-2">
          {!texto.trim() && !resultados.length ? <p className="p-4 text-sm text-muted-foreground">Digite parte do nome, número, PEP, RC, pedido, contrato, pessoa ou o nome de uma aba... Setas escolhem, Enter abre. Os projetos com estrela aparecem aqui.</p>
            : !resultados.length ? <p className="p-4 text-sm text-muted-foreground">Nada encontrado.</p>
              : resultados.map((r, i) => (
                <div key={`${r.grupo}-${i}`}>
                  {(i === 0 || resultados[i - 1].grupo !== r.grupo) && <p className="px-2 pb-1 pt-2 text-2xs font-bold uppercase tracking-wide text-muted-foreground">{r.grupo}</p>}
                  <button type="button" onMouseEnter={() => setSel(i)} onClick={() => abrir(r)}
                    className={cn("flex w-full flex-col rounded-md px-2 py-1.5 text-left text-sm", i === sel && "bg-accent")}>
                    <span className="truncate font-semibold">{r.titulo}</span>
                    {r.detalhe && <span className="truncate text-xs text-muted-foreground">{r.detalhe}</span>}
                  </button>
                </div>
              ))}
        </div>
      </DialogContent>
    </Dialog>
  )
}
