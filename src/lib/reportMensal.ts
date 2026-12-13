// Report mensal para os clientes: um por cliente (área), só com os projetos dele, no layout
// do "Relatório Mensal" que era feito à mão (Report Mensal\AAAA\*.pptx). Aqui ficam o mês de
// referência, as sugestões do mês (o que a Central já sabe: tarefas, Zeev, Alocados, SAP,
// GreenDocs) e o corpo do e-mail; o PPTX é montado no servidor (server/report-mensal.mjs).

import type { Cliente, Farol, Pessoa, Projeto, ReportMensal, ResumoCronograma, Snapshots, Tarefa } from "./tipos"
import { divisaoDe, equipeDoProjeto, membrosComFuncao } from "./pessoas"
import { alocadosDoProjeto, docsDoProjeto, docsParados, financeiroDoProjeto, objetivoDoProjeto, valorUsdDaRc, zeevDoProjeto, type Financeiro } from "./vinculos"
import { config, daEmpresa, ehDivisaoDaEmpresa } from "@/lib/configPublica"
import { htmlMd } from "./markdownTexto"
import { finalizada } from "./zeev"

const MESES = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"]

/** O mês que acabou (referência padrão do report), "AAAA-MM". */
export function mesAnterior(hoje: string): string {
  const [a, m] = hoje.split("-").map(Number)
  return m === 1 ? `${a - 1}-12` : `${a}-${String(m - 1).padStart(2, "0")}`
}

/** "2026-10" -> "Outubro/2026" */
export const rotuloMes = (mes: string) => `${MESES[Number(mes.slice(5, 7)) - 1]}/${mes.slice(0, 4)}`

/** Primeiro e último dia do mês, "AAAA-MM-DD". */
export function limitesMes(mes: string) {
  const [a, m] = mes.split("-").map(Number)
  const ultimo = new Date(Date.UTC(a, m, 0)).getUTCDate()
  return { ini: `${mes}-01`, fim: `${mes}-${String(ultimo).padStart(2, "0")}` }
}

const proximoMes = (mes: string) => { const [a, m] = mes.split("-").map(Number); return m === 12 ? `${a + 1}-01` : `${a}-${String(m + 1).padStart(2, "0")}` }
const dataBr = (iso: string) => iso.slice(0, 10).split("-").reverse().join("/")

export interface Sugestoes { entregas: string[]; proximos: string[]; riscos: string[]; apoio: string[] }

/**
 * O que a Central sugere para o report do mês (o usuário escolhe o que entra):
 * entregas = o que fechou no mês; próximos = o que está aberto até o fim do mês seguinte;
 * riscos = o que está travado agora (docs parados, RC aguardando, Zeev atrasado, saldo negativo).
 */
export function sugestoesDoMes(p: Projeto, snaps: Snapshots, tarefas: Tarefa[], mes: string): Sugestoes {
  const { ini, fim } = limitesMes(mes)
  const fimProximo = limitesMes(proximoMes(mes)).fim
  const noMes = (d?: string) => !!d && d.slice(0, 10) >= ini && d.slice(0, 10) <= fim
  const fin = financeiroDoProjeto(p, snaps.sap)
  const minhas = tarefas.filter(t => t.projetoId === p.id && !t.descartada)
  const zeev = zeevDoProjeto(p, snaps.zeev, fin.rcs)
  const alocados = alocadosDoProjeto(p, snaps.alocados)
  const entregas = [
    ...minhas.filter(t => t.status === "Feito" && noMes(t.concluidaEm)).map(t => t.titulo),
    ...alocados.filter(a => noMes(a.concluidoEm) || (noMes(a.entrega) && (a.avanco ?? 0) >= 100)).map(a => `Entregue pela engenharia (${config().contratada.nome}): ${a.nome}`),
    ...zeev.filter(z => finalizada(z) && noMes(z.ultimaAtualizacao)).map(z => `${z.processo ?? "Solicitação"} #${z.id} concluída no Zeev`),
  ]
  const proximos = [
    ...minhas.filter(t => t.status !== "Feito" && (!t.prazo || t.prazo <= fimProximo)).map(t => (t.prazo ? `${t.titulo} (até ${dataBr(t.prazo)})` : t.titulo)),
    ...alocados.filter(a => (a.avanco ?? 0) < 100 && a.previsao && a.previsao <= fimProximo).map(a => `Engenharia (${config().contratada.nome}): ${a.nome} (previsão ${dataBr(a.previsao!)})`),
    ...(p.fim && p.fim > fim && p.fim <= fimProximo ? [`Conclusão do projeto prevista para ${dataBr(p.fim)}`] : []),
  ]
  const riscos = [
    ...docsParados(docsDoProjeto(p, snaps.greendocs)).slice(0, 5)
      .map(d => `Documento ${d.item} parado há ${d.diasParado} dias em ${(d.etapa ?? "?").replace(/^\[(DE|DOC)\]\s*/, "")}`),
    ...fin.rcsAbertas.filter(r => r.pendentes?.length).map(r => `RC ${r.rc}${r.descricao ? ` (${r.descricao})` : ""} aguardando liberação`),
    ...zeev.filter(z => z.aberta !== false && z.etapasZeev?.some(e => e.aberta && e.atrasada)).map(z => `${z.processo ?? "Solicitação"} #${z.id} atrasada em ${z.etapa ?? "?"}`),
    ...(fin.temDados && fin.saldo < 0 ? ["Orçamento do projeto estourado (saldo negativo no SAP)"] : []),
  ]
  // o que depende do cliente: RC parada na liberação há mais de 7 dias e documento parado com a empresa
  const limiteRc = new Date(Date.parse(fim) - 7 * 86400000).toISOString().slice(0, 10)
  const apoio = [
    ...fin.rcsAbertas.filter(r => r.pendentes?.length && (!r.criadaEm || r.criadaEm <= limiteRc))
      .map(r => `Liberação da RC ${r.rc}${r.descricao ? ` (${r.descricao})` : ""}: falta ${r.pendentes!.join(", ")}${r.aguardando ? `, com ${r.aguardando}` : ""}`),
    ...docsParados(docsDoProjeto(p, snaps.greendocs)).filter(d => daEmpresa(d.empresa)).slice(0, 5)
      .map(d => `Análise do documento ${d.item}${d.comQuem ? ` com ${d.comQuem}` : ""} (parado há ${d.diasParado} dias)`),
  ]
  const unico = (l: string[]) => [...new Set(l)]
  return { entregas: unico(entregas), proximos: unico(proximos), riscos: unico(riscos), apoio: unico(apoio) }
}

/** O que falta preencher para o report do projeto sair completo. */
export function faltando(r: ReportMensal | undefined, temCronograma = false): string[] {
  if (!r) return ["tudo"]
  return [
    ...(!r.entregas?.length ? ["entregas"] : []),
    ...(!r.proximos?.length ? ["próximos passos"] : []),
    // com cronograma ligado o físico vem dele
    ...(!temCronograma && r.fisico?.realizado === undefined ? ["avanço físico"] : []),
  ]
}

/**
 * Custo final estimado com o que o SAP já tem: real + compromisso. O compromisso do PEP na S_ALR
 * já inclui as RCs (as partidas de compromisso trazem pedidos e RCs): somar as RCs de novo contava
 * em dobro. Nunca abaixo do orçamento: o que sobra dele é tido como ainda a gastar.
 * rcsSemPedido (parte do compromisso que ainda é RC) fica só para mostrar; cambio converte RC em R$.
 */
export function cfeEstimado(fin: Financeiro, cambio?: number) {
  const emReal = fin.moeda === "BRL"
  const semPedido = fin.rcs.filter(r => !r.eliminada && !r.pedido && r.statusMe5a !== "B")
  const rcs = semPedido.reduce((s, r) => s + (emReal
    ? (r.moeda === "USD" && cambio ? r.valor * cambio : r.valor)
    : (valorUsdDaRc(r, cambio) ?? 0)), 0)
  const comprometido = fin.real + fin.compromisso
  return { rcsSemPedido: Math.round(rcs * 100) / 100, comprometido, cfe: Math.max(fin.budget, comprometido) }
}

export interface Compra {
  numero: string; tipo: "pedido" | "rc"; descricao: string; fornecedor?: string; valor: number; data?: string; situacao: string; noMes: boolean
  /** valor na moeda da RC quando ela é diferente da carteira (RC em R$ numa carteira em US$) */
  original?: { valor: number; moeda: string }
}

/**
 * As compras do projeto: cada RC do PEP (a ME5A traz todas, inclusive as concluídas, com o pedido e a
 * data de criação) e os pedidos das partidas que não vieram de RC conhecida. Mais recentes primeiro;
 * noMes = criada no mês do report. Valor em US$ (a carteira); RC em R$ sem o US$ usa a PTAX.
 */
export function comprasDoProjeto(fin: Financeiro, mes: string, cambio?: number): Compra[] {
  const emReal = fin.moeda === "BRL"
  const { ini, fim } = limitesMes(mes)
  const porRc = new Map<string, typeof fin.rcs>()
  for (const r of fin.rcs.filter(r => !r.eliminada)) porRc.set(r.rc, [...(porRc.get(r.rc) ?? []), r])
  const valorRc = (r: (typeof fin.rcs)[number]) => (emReal ? (r.moeda === "USD" && cambio ? r.valor * cambio : r.valor) : (valorUsdDaRc(r, cambio) ?? 0))
  const compras: Compra[] = [...porRc].map(([rc, its]) => {
    const pedido = its.find(i => i.pedido)?.pedido
    const pendentes = [...new Set(its.flatMap(i => i.pendentes ?? []))]
    const data = its.map(i => i.criadaEm).filter(Boolean).sort()[0]
    const ped = pedido ? fin.pedidos.find(p => p.pedido === pedido) : undefined
    return {
      numero: pedido ?? rc, tipo: pedido ? "pedido" : "rc",
      descricao: ped?.descricao ?? its[0].descricao ?? "", fornecedor: ped?.fornecedor ?? its.find(i => i.fornecedor)?.fornecedor,
      valor: its.reduce((s, i) => s + valorRc(i), 0), data,
      ...(its.every(i => i.moeda && i.moeda !== (emReal ? "BRL" : "USD")) ? { original: { valor: its.reduce((s, i) => s + i.valor, 0), moeda: its[0].moeda! } } : {}),
      situacao: pedido ? `pedido (RC ${rc})` : pendentes.length ? `RC em liberação (${pendentes.join(", ")})` : "RC liberada, sem pedido",
      noMes: !!data && data >= ini && data <= fim,
    }
  })
  const vistos = new Set(compras.map(c => c.numero))
  for (const p of fin.pedidos.filter(p => !vistos.has(p.pedido))) {
    const valor = emReal ? (p.realBrl ?? 0) + (p.compromissoBrl ?? 0) : (p.realUsd ?? 0) + (p.compromissoUsd ?? 0)
    compras.push({ numero: p.pedido, tipo: "pedido", descricao: p.descricao ?? "", fornecedor: p.fornecedor, valor, situacao: "pedido", noMes: false })
  }
  return compras.sort((a, b) => (b.data ?? "").localeCompare(a.data ?? "") || b.valor - a.valor)
}

/**
 * Início e fim do projeto pela linha de base do cronograma (o que foi planejado e aprovado);
 * sem linha de base salva no .mpp, vale o início/término atual. Só as datas que o cronograma tem.
 */
export function datasDoCronograma(c?: Pick<ResumoCronograma, "inicioBaseline" | "inicio" | "baseline" | "tendencia">): { inicio?: string; fim?: string; deLinhaDeBase: boolean } {
  if (!c) return { deLinhaDeBase: false }
  const inicio = c.inicioBaseline ?? c.inicio, fim = c.baseline ?? c.tendencia
  return { ...(inicio ? { inicio } : {}), ...(fim ? { fim } : {}), deLinhaDeBase: !!(c.inicioBaseline || c.baseline) }
}

/** Limites dos faróis automáticos (over run em fração do orçamento; desvio do término em dias). */
export const LIMITES_FAROL = { overRunAmarelo: 0, overRunVermelho: 0.1, atrasoAmarelo: 0, atrasoVermelho: 30 }

/**
 * Faróis de custo e prazo calculados: custo pelo over run (CFE ÷ orçamento − 1), prazo pelo desvio
 * do término (tendência − base line). Escopo não tem cálculo: é o usuário que marca.
 */
export function faroisAutomaticos({ budget, cfe, baseline, tendencia }: { budget?: number; cfe?: number; baseline?: string; tendencia?: string }) {
  const L = LIMITES_FAROL
  const overRun = budget && cfe ? cfe / budget - 1 : undefined
  const atraso = baseline && tendencia ? Math.round((Date.parse(tendencia) - Date.parse(baseline)) / 86400000) : undefined
  const custo: Farol | undefined = overRun === undefined ? undefined : overRun <= L.overRunAmarelo + 1e-9 ? "verde" : overRun <= L.overRunVermelho ? "amarelo" : "vermelho"
  const prazo: Farol | undefined = atraso === undefined ? undefined : atraso <= L.atrasoAmarelo ? "verde" : atraso <= L.atrasoVermelho ? "amarelo" : "vermelho"
  return { custo, prazo, overRun, atraso }
}

/** Projeto + o report dele no mês + os números do SAP: tudo o que o e-mail e o PPTX mostram. */
export interface ItemReport {
  projeto: Projeto
  report?: ReportMensal
  objetivos: string
  lider: string
  orcamento: { budget: number; real: number; compromisso: number; saldo: number; moeda?: string; temDados: boolean; rcsSemPedido: number; cfeCalculado: number }
  /** o CFE que vale: o digitado no report do mês ou o calculado do SAP */
  cfe: number
  /** base line e tendência do término que valem (do report; sem base line, o fim do projeto) */
  prazo: { baseline?: string; tendencia?: string }
  /** faróis que valem: o marcado à mão no report ou o automático (custo pelo over run, prazo pelo atraso) */
  status: { escopo?: Farol; prazo?: Farol; custo?: Farol }
  /** quais faróis vieram do cálculo (a tela mostra "automático") */
  automatico: { prazo: boolean; custo: boolean }
  /** avanço físico que vale: o digitado à mão no report; senão o do cronograma; senão o guardado */
  fisico?: ReportMensal["fisico"]
  cronograma?: ResumoCronograma
  /** RCs e pedidos do projeto, mais recentes primeiro */
  compras: Compra[]
}

/** Físico que vale: digitado à mão > cronograma (o mais atual) > o que ficou guardado no report. */
export function fisicoQueVale(report: ReportMensal | undefined, crono: ResumoCronograma | undefined): ReportMensal["fisico"] {
  if (report?.fisico?.fonte === "manual" && (report.fisico.realizado !== undefined || report.fisico.previsto !== undefined)) return report.fisico
  if (crono && (crono.realizado !== undefined || crono.previsto !== undefined)) return { previsto: crono.previsto, realizado: crono.realizado, dataStatus: crono.dataStatus, fonte: "cronograma" }
  return report?.fisico
}

/** cronos: o resumo do cronograma de cada projeto que tem um ligado (id do projeto -> resumo). */
export function itensDoCliente(clienteId: string, projetos: Projeto[], reports: ReportMensal[], snaps: Snapshots, mes: string, cronos: Record<string, ResumoCronograma> = {}, pessoas: Pessoa[] = []): ItemReport[] {
  return projetos.filter(p => !p.arquivado && p.clienteId === clienteId).map(p => {
    const fin = financeiroDoProjeto(p, snaps.sap)
    const report = reports.find(r => r.projetoId === p.id && r.mes === mes)
    // objetivos: o escrito só para este mês; senão os do projeto (aba do projeto ou FAST no EngV10).
    // Report antigo guardava a descrição como objetivo: essa cópia não conta como escrita.
    const doProjeto = objetivoDoProjeto(p, snaps.engv10)
    const doMes = report?.objetivos?.trim() && report.objetivos.trim() !== p.descricao?.trim() ? report.objetivos.trim() : ""
    const est = cfeEstimado(fin, snaps.sap?.cambio?.usdBrl)
    const cfe = report?.cfe ?? est.cfe
    const crono = cronos[p.id]
    // término: o corrigido no report > o do cronograma (base line e atual) > o fim cadastrado no projeto
    const baseline = report?.prazo?.baseline ?? crono?.baseline ?? p.fim
    const prazo = { baseline, tendencia: report?.prazo?.tendencia ?? crono?.tendencia ?? baseline }
    const auto = faroisAutomaticos({ budget: fin.budget, cfe: fin.temDados || report?.cfe !== undefined ? cfe : undefined, ...prazo })
    const st = report?.status ?? {}
    return {
      projeto: p, report,
      objetivos: doMes || doProjeto.texto,
      // líder: o consultor do organograma do projeto; sem ele, o responsável cadastrado
      lider: membrosComFuncao(p, pessoas, /consultor|coordenador do projeto/)[0]?.pessoa.nome ?? p.responsavel ?? "",
      orcamento: { budget: fin.budget, real: fin.real, compromisso: fin.compromisso, saldo: fin.saldo, moeda: fin.moeda, temDados: fin.temDados, rcsSemPedido: est.rcsSemPedido, cfeCalculado: est.cfe },
      cfe, prazo,
      status: { escopo: st.escopo, prazo: st.prazo ?? auto.prazo, custo: st.custo ?? auto.custo },
      automatico: { prazo: !st.prazo && !!auto.prazo, custo: !st.custo && !!auto.custo },
      fisico: fisicoQueVale(report, crono), cronograma: crono,
      compras: comprasDoProjeto(fin, mes, snaps.sap?.cambio?.usdBrl),
    }
  })
}

/**
 * Curva S do avanço físico: o previsto mês a mês do cronograma, o realizado mês a mês do cronograma
 * (até a data de status) e, por cima, o que foi reportado em cada mês (até o mês do report).
 */
export function curvaFisica(projetoId: string, reports: ReportMensal[], mes: string, previstoCronograma: { mes: string; previsto: number }[] = [], realizadoCronograma: { mes: string; realizado: number }[] = []) {
  const porMes = new Map<string, { mes: string; previsto?: number; realizado?: number }>()
  for (const c of previstoCronograma) porMes.set(c.mes, { mes: c.mes, previsto: c.previsto })
  for (const c of realizadoCronograma.filter(x => x.mes <= mes)) porMes.set(c.mes, { ...porMes.get(c.mes), mes: c.mes, realizado: c.realizado })
  for (const r of reports.filter(x => x.projetoId === projetoId && x.mes <= mes && x.fisico)) {
    const p = porMes.get(r.mes) ?? { mes: r.mes }
    porMes.set(r.mes, { ...p, previsto: r.fisico!.previsto ?? p.previsto, realizado: r.fisico!.realizado })
  }
  return [...porMes.values()].sort((a, b) => a.mes.localeCompare(b.mes))
}

/** O que o servidor precisa para montar o PPTX do cliente (server/report-mensal.mjs). */
export function dadosPptx(cliente: Cliente, mes: string, itens: ItemReport[], reports: ReportMensal[], hoje: string, cambio?: { usdBrl?: number; data?: string }, modelo: "novo" | "anterior" = "novo") {
  return {
    // "novo" = o executivo (05/11/2026); "anterior" = o modelo de antes, guardado de backup
    cliente: { nome: cliente.nome }, mes, hoje, modelo,
    // PTAX usada para levar as RCs em R$ para a carteira em US$ (vai na nota do bridge)
    ...(cambio?.usdBrl ? { cambio: { usdBrl: cambio.usdBrl, data: cambio.data } } : {}),
    itens: itens.map(({ projeto: p, report: r, objetivos, lider, orcamento, cfe, prazo, status, fisico, cronograma, compras }) => {
      // curva: o previsto do cronograma mês a mês + o realizado dos meses reportados; o mês do report com o físico que vale
      const curva = curvaFisica(p.id, reports, mes, cronograma?.curvaPrevista, cronograma?.curvaRealizada)
      if (fisico?.realizado !== undefined) {
        const i = curva.findIndex(c => c.mes === mes)
        const ponto = { mes, previsto: fisico.previsto ?? curva[i]?.previsto, realizado: fisico.realizado }
        if (i >= 0) curva[i] = ponto; else { curva.push(ponto); curva.sort((a, b) => a.mes.localeCompare(b.mes)) }
      }
      return {
        pep: p.pep, nome: p.nome, fase: p.fase, fim: p.fim, lider, objetivos, orcamento,
        status, fisico, prazo, cfe, cfeManual: r?.cfe !== undefined,
        entregas: r?.entregas ?? [], proximos: r?.proximos ?? [], riscos: r?.riscos, seguranca: r?.seguranca, comentarios: r?.comentarios,
        destaque: destaqueDo(r), apoio: apoioDo(r),
        fotos: (r?.fotos ?? []).map(nome => ({ reportId: r!.id, nome })),
        recuperacao: r?.recuperacao,
        curvaFisica: curva,
        compras: compras.slice(0, 40),
        marcos: cronograma?.marcos ?? [],
      }
    }),
  }
}

/** "Precisamos de vocês" sem as linhas em branco do editor. */
export const apoioDo = (r?: Pick<ReportMensal, "apoio">) => (r?.apoio ?? []).map(a => a.trim()).filter(Boolean)

/**
 * E-mails do pessoal da empresa (divisões Área, Manutenção, Suprimentos e Outros da sigla) dos
 * projetos do report, para sugerir no Cc; sem os que já estão em Para/Cc.
 */
export function ccDaArea(itens: ItemReport[], pessoas: Pessoa[], jaTem = "") {
  const tem = new Set(jaTem.toLowerCase().split(/[;,]\s*/).map(e => e.trim()).filter(Boolean))
  const emails: string[] = []
  for (const it of itens) for (const m of equipeDoProjeto(it.projeto, pessoas)) {
    const e = m.pessoa.email?.toLowerCase()
    if (ehDivisaoDaEmpresa(divisaoDe(m.pessoa)) && e && !tem.has(e) && !emails.includes(e)) emails.push(e)
  }
  return emails
}

/** Destaque do mês: o escrito; sem ele, a 1ª entrega. */
export const destaqueDo = (r?: Pick<ReportMensal, "destaque" | "entregas">) => r?.destaque?.trim() || r?.entregas?.[0] || ""

const esc = (s?: string | number) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
const COR_FAROL: Record<Farol, string> = { verde: "#00B050", amarelo: "#F2B705", vermelho: "#C00000" }
const valor = (n: number, moeda?: string) => `${moeda === "BRL" ? "R$" : "US$"} ${n.toLocaleString("pt-BR", { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`
const pct = (n?: number) => (n === undefined ? "-" : `${Math.round(n)}%`)

/** Corpo do e-mail do report (HTML com estilo inline, abre igual no Outlook). */
export function reportEmHtml(cliente: Cliente, mes: string, itens: ItemReport[], { comAnexo = false } = {}): { assunto: string; html: string } {
  const assunto = `Report mensal de projetos – ${cliente.nome} – ${rotuloMes(mes)}`
  const verde = "#00B050"
  const th = `style="background:${verde};color:#fff;padding:4px 8px;text-align:left;font-weight:bold"`
  const td = 'style="border:1px solid #D9D9D9;padding:4px 8px;vertical-align:top"'
  const lista = (l?: string[]) => (l?.length ? `<ul style="margin:0;padding-left:16px">${l.map(i => `<li>${htmlMd(i)}</li>`).join("")}</ul>` : "-")
  const farol = (rot: string, f?: Farol) => `<span style="display:inline-block;margin-right:10px"><span style="display:inline-block;width:10px;height:10px;border-radius:5px;background:${f ? COR_FAROL[f] : "#BFBFBF"};vertical-align:middle"></span> ${rot}</span>`
  const blocos = itens.map(({ projeto: p, report: r, objetivos, lider, orcamento: o, cfe, status, prazo, fisico: fis }) => {
    const { overRun, atraso } = faroisAutomaticos({ budget: o.budget, cfe, ...prazo })
    const titulo = `${p.pep ? `${esc(p.pep)} – ` : ""}${esc(p.nome)}`
    return `<table style="border-collapse:collapse;width:100%;margin:0 0 16px;font-size:10pt">
<tr><td colspan="2" style="background:${verde};color:#fff;padding:6px 8px;font-size:12pt;font-weight:bold">${titulo}</td></tr>
${destaqueDo(r) ? `<tr><td ${td} colspan="2"><b>Destaque do mês:</b> ${htmlMd(destaqueDo(r))}</td></tr>` : ""}
<tr><td ${td} width="50%"><b>Líder do projeto:</b> ${esc(lider || "-")}</td><td ${td}><b>Status:</b> ${farol("Prazo", status.prazo)}${farol("Custo", status.custo)}</td></tr>
<tr><td ${td}><b>Término:</b> base line ${prazo.baseline ? dataBr(prazo.baseline) : "-"} · tendência ${prazo.tendencia ? dataBr(prazo.tendencia) : "-"}${atraso ? ` (${atraso > 0 ? "+" : ""}${atraso} dias)` : ""}</td><td ${td}><b>CFE:</b> ${o.budget || cfe ? valor(cfe, o.moeda) : "-"}${overRun !== undefined ? ` · over run ${(overRun * 100).toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%` : ""}</td></tr>
<tr><td ${td}><b>Objetivos:</b> ${esc(objetivos || "-")}</td><td ${td}><b>Avanço físico:</b> previsto ${pct(fis?.previsto)} · realizado ${pct(fis?.realizado)}${fis?.dataStatus ? ` (em ${dataBr(fis.dataStatus)})` : ""}<br>
<b>Orçamento:</b> ${o.budget ? valor(o.budget, o.moeda) : "-"}${o.temDados ? ` · realizado ${valor(o.real, o.moeda)} · compromissado ${valor(o.compromisso, o.moeda)}` : ""}</td></tr>
<tr><th ${th}>Entregas</th><th ${th}>Próximos passos</th></tr>
<tr><td ${td}>${lista(r?.entregas)}</td><td ${td}>${lista(r?.proximos)}</td></tr>
<tr><td ${td} colspan="2"><b>Riscos / pontos de atenção:</b> ${htmlMd(r?.riscos || "Sem pontos de atenção no mês.")}</td></tr>
<tr><td ${td} colspan="2"><b>Segurança e meio ambiente:</b> ${esc(r?.seguranca || "Sem ocorrência")}</td></tr>
${apoioDo(r).length ? `<tr><td ${td} colspan="2"><b>Precisamos de vocês:</b> ${lista(apoioDo(r))}</td></tr>` : ""}
${r?.comentarios ? `<tr><td ${td} colspan="2"><b>Comentários:</b> ${htmlMd(r.comentarios)}</td></tr>` : ""}
</table>`
  }).join("\n")
  const par = (t: string) => `<p style="margin:0 0 8px">${t}</p>`
  // o que depende do cliente, de todos os projetos, logo no começo (é o que ele mais precisa ler)
  const pedidos = itens.flatMap(({ projeto: p, report: r }) => apoioDo(r).map(a => `<li><b>${esc(p.nome)}:</b> ${htmlMd(a)}</li>`))
  const quadroApoio = pedidos.length ? `<table style="border-collapse:collapse;width:100%;margin:0 0 16px;font-size:10pt"><tr><td style="border:2px solid #F2B705;background:#FFF8E1;padding:8px 10px"><b>Precisamos de vocês</b><ul style="margin:4px 0 0;padding-left:16px">${pedidos.join("")}</ul></td></tr></table>` : ""
  const html = `<div style="font-family:Calibri,Arial,sans-serif;font-size:11pt">
${par("Prezados,")}
${par(`Segue o report mensal dos projetos de ${esc(cliente.nome)}, referência ${esc(rotuloMes(mes))}.${comAnexo ? " O report completo, com fotos e curvas, está em anexo." : ""}`)}
${quadroApoio}
${blocos || par("Nenhum projeto ativo para este cliente.")}
${par("Fico à disposição para qualquer dúvida.")}
${par(`Atenciosamente,<br>${esc(config().pessoas.eu)}`)}
</div>`
  return { assunto, html }
}

/** Anexos do rascunho do report: o caminho inteiro que o PC devolve no X-Arquivo. A nuvem devolve só o nome (não
 *  mostra a pasta do servidor) e lá o rascunho não é criado: sem anexo, o servidor responde o aviso do Outlook. */
export function anexosDoRascunho(caminho: string): string[] {
  return /[\\/]/.test(caminho) ? [caminho] : []
}
