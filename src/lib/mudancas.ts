// "O que mudou desde a coleta anterior", por sistema: compara o snapshot de hoje com o do
// dia anterior. Funções puras; a tela da Hoje mostra o resultado.

import type { Snapshots } from "./tipos"

export interface Mudanca {
  fonte: "sap" | "zeev" | "greendocs" | "engv10"
  tipo: "novo" | "andou" | "saiu" | "valor"
  texto: string
  /** rota da Central para abrir o item */
  rota?: string
}

const porChave = <T,>(lista: T[] | undefined, chave: (x: T) => string) => new Map((lista ?? []).map(x => [chave(x), x]))

export function mudancasZeev(hoje: Snapshots["zeev"], ontem: Snapshots["zeev"]): Mudanca[] {
  if (!hoje || !ontem) return []
  const antes = porChave(ontem.historico ?? ontem.solicitacoes, z => z.id)
  const out: Mudanca[] = []
  for (const z of hoje.historico ?? hoje.solicitacoes) {
    const v = antes.get(z.id)
    if (!v) { if (z.aberta !== false) out.push({ fonte: "zeev", tipo: "novo", texto: `#${z.id} aberta: ${z.titulo ?? z.processo}`, rota: "/zeev" }); continue }
    // sem resposta do Zeev há 7 dias não quer dizer finalizada (08/12/2026)
    if (v.aberta !== false && z.aberta === false && z.situacaoDesconhecidaDesde) out.push({ fonte: "zeev", tipo: "saiu", texto: `#${z.id} sem resposta do Zeev desde ${z.situacaoDesconhecidaDesde.split("-").reverse().join("/")}, saiu do andamento: ${z.titulo ?? z.processo}`, rota: "/zeev" })
    else if (v.aberta !== false && z.aberta === false) out.push({ fonte: "zeev", tipo: "saiu", texto: `#${z.id} finalizada (${z.situacao ?? "concluída"}): ${z.titulo ?? z.processo}`, rota: "/zeev" })
    else if (z.aberta !== false && (v.etapa ?? "") !== (z.etapa ?? "")) out.push({ fonte: "zeev", tipo: "andou", texto: `#${z.id} ${v.etapa ?? "?"} → ${z.etapa ?? "?"}${z.comQuem ? ` (com ${z.comQuem})` : ""}`, rota: "/zeev" })
  }
  const tarefasAntes = new Set(ontem.tarefas.map(t => `${t.id}|${t.titulo}`))
  for (const t of hoje.tarefas) if (!tarefasAntes.has(`${t.id}|${t.titulo}`)) out.push({ fonte: "zeev", tipo: "novo", texto: `Tarefa nova com você: #${t.id} ${t.titulo}`, rota: "/zeev" })
  return out
}

export function mudancasSap(hoje: Snapshots["sap"], ontem: Snapshots["sap"]): Mudanca[] {
  if (!hoje || !ontem) return []
  const out: Mudanca[] = []
  const chaveRc = (r: { rc: string; item?: string }) => `${r.rc}|${r.item ?? ""}`
  const antes = porChave(ontem.rcs, chaveRc)
  for (const r of hoje.rcs) {
    const v = antes.get(chaveRc(r))
    const desc = r.descricao ? `: ${r.descricao}` : ""
    if (!v) { out.push({ fonte: "sap", tipo: "novo", texto: `RC ${r.rc} nova${desc}` }); continue }
    if (!v.pedido && r.pedido) out.push({ fonte: "sap", tipo: "andou", texto: `RC ${r.rc} virou pedido ${r.pedido}${desc}` })
    else if ((v.pendentes?.length ?? 0) > (r.pendentes?.length ?? 0)) {
      const liberou = (v.pendentes ?? []).filter(x => !(r.pendentes ?? []).includes(x))
      out.push({ fonte: "sap", tipo: "andou", texto: `RC ${r.rc} liberada em ${liberou.join(", ")}${r.pendentes?.length ? ` (falta ${r.pendentes.join(", ")})` : " (liberação completa)"}${desc}` })
    }
    if (!v.eliminada && r.eliminada) out.push({ fonte: "sap", tipo: "saiu", texto: `RC ${r.rc} eliminada${desc}` })
  }
  const pepsAntes = porChave(ontem.peps, p => p.pep)
  for (const p of hoje.peps) {
    const v = pepsAntes.get(p.pep)
    if (!v) continue
    const delta = (p.real + p.compromisso) - (v.real + v.compromisso)
    if (Math.abs(delta) >= 1000) out.push({ fonte: "sap", tipo: "valor", texto: `PEP ${p.pep}: ${delta > 0 ? "+" : "−"}${Math.round(Math.abs(delta)).toLocaleString("pt-BR")} em real + compromisso` })
  }
  return out
}

export function mudancasGreendocs(hoje: Snapshots["greendocs"], ontem: Snapshots["greendocs"]): Mudanca[] {
  if (!hoje || !ontem) return []
  const chave = (i: { item: string; rev?: string }) => `${i.item}|${i.rev ?? ""}`
  const antes = porChave(ontem.itens, chave)
  const agora = porChave(hoje.itens, chave)
  const out: Mudanca[] = []
  for (const i of hoje.itens) {
    const v = antes.get(chave(i))
    if (!v) continue
    if ((v.etapa ?? "") !== (i.etapa ?? "")) out.push({ fonte: "greendocs", tipo: "andou", texto: `${i.item}${i.rev ? ` rev ${i.rev}` : ""}: ${v.etapa ?? "?"} → ${i.etapa ?? "?"}${i.comQuem ? ` (com ${i.comQuem})` : ""}`, rota: "/documentos" })
  }
  // saiu da lista de pendentes = andou para fora do que você acompanha (aprovado, emitido)
  for (const v of ontem.itens) if (!agora.has(chave(v)) && !v.concluido) out.push({ fonte: "greendocs", tipo: "saiu", texto: `${v.item}${v.rev ? ` rev ${v.rev}` : ""} saiu das pendências (estava em ${v.etapa ?? "?"})`, rota: "/documentos" })
  return out
}

export function mudancasEngv10(hoje: Snapshots["engv10"], ontem: Snapshots["engv10"]): Mudanca[] {
  if (!hoje || !ontem) return []
  const antes = porChave(ontem.fasts, f => String(f.numero))
  return hoje.fasts.flatMap((f): Mudanca[] => {
    const v = antes.get(String(f.numero))
    if (!v) return [{ fonte: "engv10", tipo: "novo", texto: `FAST #${f.numero} novo: ${f.titulo}`, rota: `/estudos/${f.numero}` }]
    if ((v.status ?? "") !== (f.status ?? "")) return [{ fonte: "engv10", tipo: "andou", texto: `FAST #${f.numero} ${v.status ?? "?"} → ${f.status ?? "?"}`, rota: `/estudos/${f.numero}` }]
    return []
  })
}

export function mudancas(hoje: Partial<Snapshots>, ontem: Partial<Snapshots>): Mudanca[] {
  return [
    ...mudancasZeev(hoje.zeev ?? null, ontem.zeev ?? null),
    ...mudancasSap(hoje.sap ?? null, ontem.sap ?? null),
    ...mudancasGreendocs(hoje.greendocs ?? null, ontem.greendocs ?? null),
    ...mudancasEngv10(hoje.engv10 ?? null, ontem.engv10 ?? null),
  ]
}
