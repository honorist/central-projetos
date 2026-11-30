// Mapa mental do projeto: o projeto no centro e, em volta, os ramos com tudo que se liga a ele
// (reuniões, pedidos, empresas, documentos, pessoas e temas). Sem projeto escolhido, o centro
// é a carteira e cada projeto vira um ramo. Funções puras; o desenho fica no MapaMental.tsx.

import type { GdItem, Nota, Projeto, SapPedido, SapRc, Snapshots, TermoProjeto, ZeevItem } from "./tipos"
import { EU, chaveNome, etiquetas } from "./rede"
import { docsDoProjeto, financeiroDoProjeto, pepPertence, rcAberta, zeevDoProjeto } from "./vinculos"

export type TipoRamo = "reunioes" | "pedidos" | "empresas" | "documentos" | "pessoas" | "temas" | "projeto"

export type RefFolha =
  | { tipo: "reuniao"; nota: Nota }
  | { tipo: "pedido"; pedido: SapPedido }
  | { tipo: "rc"; rc: SapRc }
  | { tipo: "zeev"; z: ZeevItem }
  | { tipo: "empresa"; nome: string; itens: string[] }
  | { tipo: "doc"; d: GdItem }
  | { tipo: "termo"; t: TermoProjeto }
  | { tipo: "pessoa"; nome: string }
  | { tipo: "tag"; tag: string }
  | { tipo: "projeto"; projeto: Projeto }

export interface Folha { id: string; rotulo: string; sub?: string; ref: RefFolha; /** chave da empresa ligada (acende junto) */ empresa?: string }
export interface Ramo { id: string; tipo: TipoRamo; rotulo: string; folhas: Folha[]; projetoId?: string }
export interface Arvore { centro: string; sub?: string; ramos: Ramo[] }

export const ROTULO_RAMO: Record<TipoRamo, string> = {
  reunioes: "Reuniões", pedidos: "Pedidos", empresas: "Empresas", documentos: "Documentos", pessoas: "Pessoas", temas: "Temas", projeto: "Projeto",
}

/** "ACME CELULOSE LTDA" e "Acme Celulose" viram a mesma empresa. */
export const chaveEmpresa = (s?: string) => chaveNome(String(s ?? "").replace(/\b(ltda|s\.?a|eireli|epp)\b\.?/gi, "")).replace(/[^a-z0-9]+/g, " ").trim()

const curto = (s: string | undefined, n = 60) => { const t = String(s ?? "").trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t }
const dataBr = (iso: string) => iso.slice(0, 10).split("-").reverse().join("/")

/** Tudo que se liga ao projeto, em ramos. Ramos vazios ficam de fora. */
export function arvoreDoProjeto(p: Projeto, notas: Nota[], snaps: Snapshots, conhecidos: string[]): Arvore {
  const fin = financeiroDoProjeto(p, snaps.sap)
  const reunioes = notas.filter(n => n.projetoId === p.id).sort((a, b) => b.data.localeCompare(a.data))
  const empresas = new Map<string, { nome: string; itens: string[] }>()
  const empresa = (nome: string | undefined, item: string) => {
    const k = chaveEmpresa(nome)
    if (!k) return undefined
    const e = empresas.get(k) ?? { nome: String(nome).trim(), itens: [] }
    if (!e.itens.includes(item)) e.itens.push(item)
    empresas.set(k, e)
    return k
  }

  const pedidos: Folha[] = []
  const vistos = new Set<string>()
  for (const x of fin.pedidos) {
    vistos.add(x.pedido)
    pedidos.push({ id: `ped:${x.pedido}`, rotulo: `Pedido ${x.pedido}`, sub: curto(x.descricao || x.fornecedor), ref: { tipo: "pedido", pedido: x }, empresa: empresa(x.fornecedor, `Pedido ${x.pedido}`) })
  }
  for (const rc of fin.rcs) {
    if (rc.eliminada) continue
    if (rc.pedido) {
      if (vistos.has(rc.pedido)) continue
      vistos.add(rc.pedido)
      pedidos.push({ id: `ped:${rc.pedido}`, rotulo: `Pedido ${rc.pedido}`, sub: curto(rc.descricao || rc.fornecedor), ref: { tipo: "rc", rc }, empresa: empresa(rc.fornecedor, `Pedido ${rc.pedido}`) })
    } else if (rcAberta(rc) && !vistos.has(`rc:${rc.rc}`)) {
      vistos.add(`rc:${rc.rc}`)
      pedidos.push({ id: `rc:${rc.rc}`, rotulo: `RC ${rc.rc}`, sub: curto(rc.aguardando || rc.descricao), ref: { tipo: "rc", rc }, empresa: empresa(rc.fornecedor, `RC ${rc.rc}`) })
    }
  }
  const rcsSap = new Set(fin.rcs.map(r => r.rc))
  for (const z of zeevDoProjeto(p, snaps.zeev, fin.rcs)) {
    if (z.rc && rcsSap.has(z.rc)) continue
    const nome = `${/\bOS\b|ordem de servi/i.test(z.processo ?? "") ? "OS" : z.processo ? curto(z.processo, 18) : "Zeev"} ${z.id}`
    pedidos.push({ id: `z:${z.id}`, rotulo: nome, sub: curto(z.descritivo || z.titulo || z.etapa), ref: { tipo: "zeev", z }, empresa: empresa(z.empresa, nome) })
  }

  const documentos: Folha[] = []
  for (const t of (snaps.greendocs?.termos ?? []).filter(t => pepPertence(t.pep, p)))
    documentos.push({ id: `termo:${t.item}`, rotulo: `${t.tipo} ${t.item}`, sub: t.concluido ? "concluído" : t.comQuem ? `com ${t.comQuem}` : t.etapa, ref: { tipo: "termo", t } })
  for (const d of docsDoProjeto(p, snaps.greendocs))
    documentos.push({
      id: `doc:${d.item}:${d.rev ?? ""}`, rotulo: `${d.item}${d.rev ? ` rev ${d.rev}` : ""}`,
      sub: curto([d.titulo, d.diasParado ? `${d.diasParado}d com ${d.comQuem ?? "?"}` : ""].filter(Boolean).join(" · ")),
      ref: { tipo: "doc", d }, empresa: empresa(d.fornecedor, d.item),
    })

  const pessoas = new Map<string, string>()
  const tags = new Map<string, number>()
  for (const n of reunioes) {
    const e = etiquetas(n, conhecidos)
    e.pessoas.filter(x => !EU.test(x)).forEach(x => pessoas.set(chaveNome(x), x))
    e.tags.forEach(t => tags.set(t, (tags.get(t) ?? 0) + 1))
  }
  if (p.responsavel && !EU.test(p.responsavel)) pessoas.set(chaveNome(p.responsavel), p.responsavel)

  const ramos: Ramo[] = [
    { id: "reunioes", tipo: "reunioes", rotulo: ROTULO_RAMO.reunioes, folhas: reunioes.map(folhaReuniao) },
    { id: "pedidos", tipo: "pedidos", rotulo: ROTULO_RAMO.pedidos, folhas: pedidos },
    {
      id: "empresas", tipo: "empresas", rotulo: ROTULO_RAMO.empresas,
      folhas: [...empresas.entries()].sort((a, b) => b[1].itens.length - a[1].itens.length || a[1].nome.localeCompare(b[1].nome, "pt-BR"))
        .map(([k, e]) => ({ id: `e:${k}`, rotulo: curto(e.nome, 40), sub: `${e.itens.length} ${e.itens.length === 1 ? "item" : "itens"}`, ref: { tipo: "empresa", nome: e.nome, itens: e.itens }, empresa: k })),
    },
    { id: "documentos", tipo: "documentos", rotulo: ROTULO_RAMO.documentos, folhas: documentos },
    { id: "pessoas", tipo: "pessoas", rotulo: ROTULO_RAMO.pessoas, folhas: [...pessoas.values()].sort((a, b) => a.localeCompare(b, "pt-BR")).map(x => ({ id: `p:${chaveNome(x)}`, rotulo: `@${x}`, ref: { tipo: "pessoa", nome: x } })) },
    { id: "temas", tipo: "temas", rotulo: ROTULO_RAMO.temas, folhas: [...tags.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([t, n]) => ({ id: `t:${t}`, rotulo: `#${t}`, sub: n > 1 ? `${n} reuniões` : undefined, ref: { tipo: "tag", tag: t } })) },
  ]
  return { centro: p.nome, sub: [p.pep, p.fase].filter(Boolean).join(" · ") || undefined, ramos: ramos.filter(r => r.folhas.length) }
}

function folhaReuniao(n: Nota): Folha {
  return { id: `r:${n.id}`, rotulo: curto(n.titulo, 48), sub: `${dataBr(n.data)}${n.tipo && n.tipo !== "Nota" ? ` · ${n.tipo}` : ""}`, ref: { tipo: "reuniao", nota: n } }
}

// --- grafo (como o do Obsidian) -------------------------------------------------------------

export type TipoNo = "projeto" | "reuniao" | "pedido" | "empresa" | "documento" | "pessoa" | "tema"
export interface NoGrafo { id: string; tipo: TipoNo; rotulo: string; sub?: string; ref?: RefFolha; grau: number }
export interface LigacaoGrafo { source: string; target: string }

const TIPO_DA_REF: Record<RefFolha["tipo"], TipoNo> = {
  reuniao: "reuniao", pedido: "pedido", rc: "pedido", zeev: "pedido", doc: "documento", termo: "documento",
  empresa: "empresa", pessoa: "pessoa", tag: "tema", projeto: "projeto",
}

/**
 * Rede dos projetos: projeto liga em reuniões, pedidos e documentos; empresa liga nos pedidos e
 * documentos dela; reunião liga nas @pessoas e #temas que cita. A mesma empresa, pessoa ou tema
 * em dois projetos vira um nó só, e é por eles que um projeto chega no outro.
 */
export function grafoDosProjetos(projetos: Projeto[], notas: Nota[], snaps: Snapshots, conhecidos: string[], { soltas = false } = {}) {
  const nos = new Map<string, NoGrafo>()
  const ligacoes: LigacaoGrafo[] = []
  const vistas = new Set<string>()
  const pôr = (no: Omit<NoGrafo, "grau">) => { if (!nos.has(no.id)) nos.set(no.id, { ...no, grau: 0 }); return no.id }
  const pôrFolha = (f: Folha) => pôr({ id: f.id, tipo: TIPO_DA_REF[f.ref.tipo], rotulo: f.rotulo, sub: f.sub, ref: f.ref })
  const ligar = (a: string, b: string) => {
    const k = a < b ? `${a}|${b}` : `${b}|${a}`
    if (a === b || vistas.has(k)) return
    vistas.add(k)
    ligacoes.push({ source: a, target: b })
    nos.get(a)!.grau++
    nos.get(b)!.grau++
  }
  const daReuniao = (n: Nota) => {
    const r = pôrFolha(folhaReuniao(n))
    const e = etiquetas(n, conhecidos)
    for (const x of e.pessoas) if (!EU.test(x)) ligar(r, pôr({ id: `p:${chaveNome(x)}`, tipo: "pessoa", rotulo: `@${x}`, ref: { tipo: "pessoa", nome: x } }))
    for (const t of e.tags) ligar(r, pôr({ id: `t:${t}`, tipo: "tema", rotulo: `#${t}`, ref: { tipo: "tag", tag: t } }))
    return r
  }

  for (const p of projetos) {
    const j = pôr({ id: `j:${p.id}`, tipo: "projeto", rotulo: p.nome, sub: [p.pep, p.fase].filter(Boolean).join(" · ") || undefined, ref: { tipo: "projeto", projeto: p } })
    const a = arvoreDoProjeto(p, notas, snaps, conhecidos)
    const folhas = (t: TipoRamo) => a.ramos.find(r => r.tipo === t)?.folhas ?? []
    for (const f of [...folhas("pedidos"), ...folhas("documentos")]) ligar(j, pôrFolha(f))
    for (const n of notas.filter(x => x.projetoId === p.id)) ligar(j, daReuniao(n))
    for (const e of folhas("empresas")) {
      const id = pôrFolha(e)
      for (const f of [...folhas("pedidos"), ...folhas("documentos")]) if (f.empresa === e.empresa) ligar(id, f.id)
    }
    if (p.responsavel && !EU.test(p.responsavel)) ligar(j, pôr({ id: `p:${chaveNome(p.responsavel)}`, tipo: "pessoa", rotulo: `@${p.responsavel}`, ref: { tipo: "pessoa", nome: p.responsavel } }))
  }
  if (soltas) for (const n of notas.filter(n => !n.projetoId || !projetos.some(p => p.id === n.projetoId))) daReuniao(n)
  return { nos: [...nos.values()], ligacoes }
}
