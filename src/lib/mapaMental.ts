// Mapa mental do projeto: o projeto no centro e, em volta, os ramos com tudo que se liga a ele
// (reuniões, pedidos, empresas, documentos, pessoas e temas). Sem projeto escolhido, o centro
// é a carteira e cada projeto vira um ramo. Funções puras; o desenho fica no MapaMental.tsx.

import type { AlocadoProjeto, Demanda, GdItem, Nota, Pessoa, Projeto, SapContrato, SapPedido, SapRc, Snapshots, Tarefa, TermoProjeto, ZeevItem } from "./tipos"
import { EU, chaveNome, etiquetas } from "./rede"
import { alocadosDoProjeto, docsDoProjeto, financeiroDoProjeto, pepPertence, rcAberta, zeevDoProjeto } from "./vinculos"
import { demandasDoProjeto, type VinculosDemandas } from "./demandas"
import { termoAprovado } from "../regras/documentos.ts"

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
  | { tipo: "tarefa"; t: Tarefa }
  | { tipo: "alocado"; a: AlocadoProjeto }
  | { tipo: "demanda"; d: Demanda }
  | { tipo: "contrato"; c: SapContrato }

export interface Folha { id: string; rotulo: string; sub?: string; ref: RefFolha; /** chave da empresa ligada (acende junto) */ empresa?: string }
export interface Ramo { id: string; tipo: TipoRamo; rotulo: string; folhas: Folha[]; projetoId?: string }
export interface Arvore { centro: string; sub?: string; ramos: Ramo[] }

export const ROTULO_RAMO: Record<TipoRamo, string> = {
  reunioes: "Reuniões", pedidos: "Pedidos", empresas: "Empresas", documentos: "Documentos", pessoas: "Pessoas", temas: "Temas", projeto: "Projeto",
}

/** "ACME CELULOSE LTDA" e "Acme Celulose" viram a mesma empresa. */
export const chaveEmpresa = (s?: string) => chaveNome(String(s ?? "").replace(/\([^)]*\)?/g, " ").replace(/\b(ltda|s\.?a|eireli|epp)\b\.?/gi, "")).replace(/[^a-z0-9]+/g, " ").trim()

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
    documentos.push({ id: `termo:${t.item}`, rotulo: `${t.tipo} ${t.item}`, sub: termoAprovado(t) ? "concluído" : t.comQuem ? `com ${t.comQuem}` : t.etapa, ref: { tipo: "termo", t } })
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

export type TipoNo = "projeto" | "reuniao" | "pedido" | "empresa" | "documento" | "pessoa" | "tema" | "tarefa" | "alocado" | "demanda" | "contrato"
export interface NoGrafo { id: string; tipo: TipoNo; rotulo: string; sub?: string; ref?: RefFolha; grau: number }
export interface LigacaoGrafo { source: string; target: string }

const TIPO_DA_REF: Record<RefFolha["tipo"], TipoNo> = {
  reuniao: "reuniao", pedido: "pedido", rc: "pedido", zeev: "pedido", doc: "documento", termo: "documento",
  empresa: "empresa", pessoa: "pessoa", tag: "tema", projeto: "projeto",
  tarefa: "tarefa", alocado: "alocado", demanda: "demanda", contrato: "contrato",
}

/** O que o mapa liga além de reuniões, pedidos e documentos (05/12/2026): tudo opcional. */
export interface ExtrasGrafo {
  /** reuniões sem projeto também entram */
  soltas?: boolean
  tarefas?: Tarefa[]
  /** cadastro de Pessoas: dá o nome à equipe do projeto e junta "ANA SILVA" com "Ana Silva" */
  pessoas?: Pessoa[]
  vinculosDemandas?: VinculosDemandas
}

/**
 * Apelidos que são a mesma coisa: empresa cujo nome é o começo de outro ("Gama" e "Gama Engenharia") e pessoa
 * citada só pelo primeiro nome quando existe uma única com esse primeiro nome no mapa. Com dois candidatos
 * não junta nada: errar aqui ligaria gente e empresa que não têm relação.
 */
export function apelidos(nos: NoGrafo[]): Map<string, string> {
  const alias = new Map<string, string>()
  const empresas = nos.filter(n => n.tipo === "empresa").map(n => n.id)
  for (const a of empresas) {
    const k = a.slice(2)
    if (k.length < 3) continue
    const c = empresas.filter(b => b !== a && b.slice(2).startsWith(k) && (b[a.length] === " " || k.length >= 12))
    if (c.length === 1) alias.set(a, c[0])
  }
  const pessoas = nos.filter(n => n.tipo === "pessoa").map(n => n.id)
  for (const a of pessoas) {
    const k = a.slice(2)
    if (!k || k.includes(" ")) continue
    const c = pessoas.filter(b => b !== a && b.slice(2).startsWith(`${k} `))
    if (c.length === 1) alias.set(a, c[0])
  }
  return alias
}

/** Junta os nós apelidados no nó de destino, sem ligação repetida, e reconta o grau. */
function fundir(nos: NoGrafo[], ligacoes: LigacaoGrafo[], alias: Map<string, string>) {
  const fim = (id: string) => { let x = id; for (let i = 0; i < 5 && alias.has(x); i++) x = alias.get(x)!; return x }
  const porId = new Map(nos.filter(n => !alias.has(n.id)).map(n => [n.id, { ...n, grau: 0 }]))
  for (const n of nos) {
    const alvo = alias.has(n.id) ? porId.get(fim(n.id)) : undefined
    if (alvo?.ref?.tipo === "empresa" && n.ref?.tipo === "empresa")
      alvo.ref = { ...alvo.ref, itens: [...new Set([...alvo.ref.itens, ...n.ref.itens])] }
  }
  const vistas = new Set<string>()
  const saida: LigacaoGrafo[] = []
  for (const l of ligacoes) {
    const a = fim(l.source), b = fim(l.target)
    const k = a < b ? `${a}|${b}` : `${b}|${a}`
    if (a === b || vistas.has(k) || !porId.has(a) || !porId.has(b)) continue
    vistas.add(k)
    saida.push({ source: a, target: b })
    porId.get(a)!.grau++
    porId.get(b)!.grau++
  }
  return { nos: [...porId.values()], ligacoes: saida }
}

/**
 * Rede dos projetos: projeto liga em reuniões, pedidos, documentos, tarefas, equipe, alocados e demandas;
 * empresa liga nos pedidos, documentos e contratos dela; documento e solicitação do Zeev ligam em quem está
 * com eles; a OS do Zeev liga na RC que ela gerou; reunião liga nas @pessoas e #temas e no pedido, RC ou
 * documento que cita pelo número; tarefa liga na ata de origem, no que cita e no responsável. A mesma
 * empresa, pessoa ou tema em dois projetos vira um nó só, e é por eles que um projeto chega no outro.
 */
export function grafoDosProjetos(projetos: Projeto[], notas: Nota[], snaps: Snapshots, conhecidos: string[], extras: ExtrasGrafo = {}) {
  const { soltas = false, tarefas = [], pessoas: cadastroPessoas = [], vinculosDemandas = {} } = extras
  const nos = new Map<string, NoGrafo>()
  const ligacoes: LigacaoGrafo[] = []
  const vistas = new Set<string>()
  const pôr = (no: Omit<NoGrafo, "grau">) => { if (!nos.has(no.id)) nos.set(no.id, { ...no, grau: 0 }); return no.id }
  const pôrFolha = (f: Folha) => pôr({ id: f.id, tipo: TIPO_DA_REF[f.ref.tipo], rotulo: f.rotulo, sub: f.sub, ref: f.ref })
  const ligar = (a: string | undefined, b: string | undefined) => {
    if (!a || !b || !nos.has(a) || !nos.has(b)) return
    const k = a < b ? `${a}|${b}` : `${b}|${a}`
    if (a === b || vistas.has(k)) return
    vistas.add(k)
    ligacoes.push({ source: a, target: b })
  }
  const nomeNoCadastro = new Map(cadastroPessoas.map(x => [chaveNome(x.nome), x.nome]))
  const pessoaPorId = new Map(cadastroPessoas.map(x => [x.id, x.nome]))
  /** Nó da pessoa (o próprio usuário e o "?" do GreenDocs ficam de fora). */
  const pessoa = (nome?: string | null) => {
    const n = String(nome ?? "").replace(/^@/, "").trim()
    if (!n || n === "?" || EU.test(n)) return undefined
    const rotulo = nomeNoCadastro.get(chaveNome(n)) ?? n
    return pôr({ id: `p:${chaveNome(n)}`, tipo: "pessoa", rotulo: `@${rotulo}`, ref: { tipo: "pessoa", nome: rotulo } })
  }
  const daReuniao = (n: Nota) => {
    const r = pôrFolha(folhaReuniao(n))
    const e = etiquetas(n, conhecidos)
    for (const x of e.pessoas) ligar(r, pessoa(x))
    for (const t of e.tags) ligar(r, pôr({ id: `t:${t}`, tipo: "tema", rotulo: `#${t}`, ref: { tipo: "tag", tag: t } }))
    return r
  }
  /** número de RC ou de pedido -> nó; código ou id do documento -> nó (para reunião e tarefa que citam) */
  const noDoNumero = new Map<string, string>()
  const noDoDoc = new Map<string, string>()
  /**
   * "Com quem" de documento, termo e solicitação: resolvido depois de todos os projetos, quando as empresas já
   * estão no mapa. Vários nomes separados por vírgula viram uma ligação cada; nome que é de empresa liga na
   * empresa. No Zeev (soCadastro) só entra pessoa do cadastro: lá o campo também traz setor e fila.
   */
  const comQuem: { id: string; texto?: string; soCadastro?: boolean }[] = []
  const comQuemZeev = (id: string, z: ZeevItem) => comQuem.push({ id, texto: z.comQuem, soCadastro: true })
  const resolverComQuem = () => {
    const empresas = [...nos.values()].filter(n => n.tipo === "empresa").map(n => n.id)
    for (const c of comQuem) for (const parte of String(c.texto ?? "").split(/[,;]/).map(x => x.trim()).filter(Boolean)) {
      const k = chaveEmpresa(parte)
      const daEmpresa = k ? empresas.filter(e => e === `e:${k}` || e.startsWith(`e:${k} `)) : []
      if (daEmpresa.length === 1) ligar(c.id, daEmpresa[0])
      else if (!c.soCadastro || nomeNoCadastro.has(chaveNome(parte))) ligar(c.id, pessoa(parte))
    }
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
    ligar(j, pessoa(p.responsavel))
    for (const m of p.equipe ?? []) ligar(j, pessoa(pessoaPorId.get(m.pessoaId)))

    for (const f of folhas("pedidos")) {
      if (f.ref.tipo === "pedido") { noDoNumero.set(f.ref.pedido.pedido, f.id); for (const rc of f.ref.pedido.rcs ?? []) noDoNumero.set(String(rc), f.id) }
      else if (f.ref.tipo === "rc") { noDoNumero.set(f.ref.rc.rc, f.id); if (f.ref.rc.pedido) noDoNumero.set(f.ref.rc.pedido, f.id) }
      else if (f.ref.tipo === "zeev") comQuemZeev(f.id, f.ref.z)
    }
    const fin = financeiroDoProjeto(p, snaps.sap)
    for (const rc of fin.rcs) if (rc.pedido && noDoNumero.has(rc.pedido) && !noDoNumero.has(rc.rc)) noDoNumero.set(rc.rc, noDoNumero.get(rc.pedido)!)
    // a OS do Zeev cuja RC já está no SAP ficava escondida: agora aparece ligada na RC (ou no pedido) dela
    const rcsSap = new Set(fin.rcs.map(r => r.rc))
    for (const z of zeevDoProjeto(p, snaps.zeev, fin.rcs)) {
      if (!z.rc || !rcsSap.has(z.rc)) continue
      const nome = `${/\bOS\b|ordem de servi/i.test(z.processo ?? "") ? "OS" : z.processo ? curto(z.processo, 18) : "Zeev"} ${z.id}`
      const id = pôr({ id: `z:${z.id}`, tipo: "pedido", rotulo: nome, sub: curto(z.descritivo || z.titulo || z.etapa), ref: { tipo: "zeev", z } })
      if (noDoNumero.has(z.rc)) ligar(id, noDoNumero.get(z.rc)); else ligar(j, id)
      comQuemZeev(id, z)
    }
    for (const f of folhas("documentos")) {
      if (f.ref.tipo === "doc") {
        noDoDoc.set(f.ref.d.item, f.id)
        if (f.ref.d.docId != null) noDoDoc.set(String(f.ref.d.docId), f.id)
        comQuem.push({ id: f.id, texto: f.ref.d.comQuem })
      // termo aprovado (mesma regra da tela Hoje, 08/12/2026) não está com ninguém
      } else if (f.ref.tipo === "termo" && !termoAprovado(f.ref.t)) comQuem.push({ id: f.id, texto: f.ref.t.comQuem })
    }
    for (const al of alocadosDoProjeto(p, snaps.alocados)) {
      const id = pôr({ id: `al:${al.id}`, tipo: "alocado", rotulo: curto(al.nome, 48), sub: [al.projetista, al.status].filter(Boolean).join(" · ") || undefined, ref: { tipo: "alocado", a: al } })
      ligar(j, id)
      ligar(id, pessoa(al.projetista))
    }
    for (const d of demandasDoProjeto(snaps.demandas, vinculosDemandas, p.id)) {
      const id = pôr({ id: `dm:${d.id}`, tipo: "demanda", rotulo: `Demanda ${d.codigoDemanda || d.codigo || d.id}`, sub: curto(d.titulo), ref: { tipo: "demanda", d } })
      ligar(j, id)
      ligar(id, pessoa(d.consultor))
    }
  }
  resolverComQuem()
  if (soltas) for (const n of notas.filter(n => !n.projetoId || !projetos.some(p => p.id === n.projetoId))) daReuniao(n)

  // reunião que cita o número de um pedido, de uma RC ou o código de um documento do mapa
  for (const n of notas) {
    const r = `r:${n.id}`
    if (!nos.has(r)) continue
    const texto = `${n.titulo} ${n.texto ?? ""}`
    for (const num of texto.match(/\b\d{7,10}\b/g) ?? []) ligar(r, noDoNumero.get(num))
    for (const [codigo, id] of noDoDoc) if (codigo.length >= 7 && !/^\d+$/.test(codigo) && texto.includes(codigo)) ligar(r, id)
  }

  // tarefa: projeto, ata de origem, o que ela cita e o responsável; sem nenhuma dessas ligações fica de fora
  for (const t of tarefas) {
    if (t.descartada) continue
    const alvos = [
      t.projetoId ? `j:${t.projetoId}` : undefined,
      t.notaId ? `r:${t.notaId}` : undefined,
      ...(t.links ?? []).map(l => (l.tipo === "zeev" ? `z:${l.id}` : l.tipo === "doc" ? noDoDoc.get(l.id) : noDoNumero.get(l.id))),
    ].filter((x): x is string => !!x && nos.has(x))
    if (!alvos.length) continue
    const id = pôr({ id: `tf:${t.id}`, tipo: "tarefa", rotulo: curto(t.titulo, 48), sub: [t.status, t.prazo ? dataBr(t.prazo) : ""].filter(Boolean).join(" · "), ref: { tipo: "tarefa", t } })
    for (const x of alvos) ligar(id, x)
    ligar(id, pessoa(t.responsavel))
  }

  // contrato do SAP: entra quando alguma RC ou pedido dele está no mapa, ligado neles e na empresa
  for (const c of snaps.sap?.contratos ?? []) {
    const alvos = new Set((c.rcs ?? []).flatMap(r => [r.rc, ...r.pedidos]).map(x => noDoNumero.get(String(x))).filter((x): x is string => !!x))
    if (!alvos.size) continue
    const id = pôr({ id: `ct:${c.contrato}`, tipo: "contrato", rotulo: `Contrato ${c.contrato}`, sub: curto(c.fornecedor), ref: { tipo: "contrato", c } })
    for (const x of alvos) ligar(id, x)
    const k = chaveEmpresa(c.fornecedor)
    if (k) ligar(id, pôr({ id: `e:${k}`, tipo: "empresa", rotulo: curto(c.fornecedor, 40), ref: { tipo: "empresa", nome: String(c.fornecedor).trim(), itens: [] } }))
  }

  const lista = [...nos.values()]
  return fundir(lista, ligacoes, apelidos(lista))
}
