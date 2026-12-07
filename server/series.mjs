// Séries no tempo a partir dos snapshots diários: o SAP de cada dia (curva do PEP, RC
// parada na liberação, previsão de estouro) e a saúde de cada coleta.

import fs from "node:fs/promises"
import path from "node:path"
import { FONTES } from "./armazem.mjs"
import { projetoAtivo } from "./projetos-ativos.mjs"
import { casarProjetos } from "../scripts/greendocs-projetos.mjs"
import { ehDaEmpresa, obterConfig } from "./config.mjs"

/**
 * SAP dia a dia, só o que as séries usam (o snapshot inteiro é grande). Cada dia já lido fica
 * em memória: um snapshot datado não muda depois do dia dele, então só o de hoje é relido
 * (antes, cada chamada relia todos os dias, e isso só cresce).
 */
const cacheSap = new Map() // data -> resumo do dia
export async function serieSap(armazem, hoje = hojeLocal()) {
  const datas = await armazem.historico("sap")
  for (const d of [...cacheSap.keys()]) if (!datas.includes(d)) cacheSap.delete(d) // podado ou movido
  const dias = await Promise.all(datas.map(async d => {
    if (cacheSap.has(d) && d !== hoje) return cacheSap.get(d)
    const s = await armazem.snapshot("sap", d).catch(() => null)
    const r = s && s.ok !== false ? {
      data: s.data, cambio: s.cambio,
      peps: (s.peps ?? []).map(p => ({ pep: p.pep, budget: p.budget, real: p.real, compromisso: p.compromisso, saldo: p.saldo, moeda: p.moeda })),
      rcs: (s.rcs ?? []).map(r => ({ rc: r.rc, item: r.item, pep: r.pep, descricao: r.descricao, valorUsd: r.valorUsd, pendentes: r.pendentes, aguardando: r.aguardando, pedido: r.pedido, eliminada: r.eliminada, statusMe5a: r.statusMe5a })), // statusMe5a: rcAberta usa (07/12/2026)
      // contratos no tempo: valor (Val.fixado do SAP ou limite da OS), pedidos e o que falta medir (curva de medição)
      contratos: (s.contratos ?? []).map(c => ({ contrato: c.contrato, valor: c.valorFixado ?? c.limite, totalPedidos: c.totalPedidos, aFornecer: c.aFornecer, validadeFim: c.validadeFim })),
    } : null
    cacheSap.set(d, r)
    return r
  }))
  return dias.filter(Boolean)
}

/**
 * Documentos parados no tempo (tendência da Hoje, 29/11/2026): um ponto por semana, voltando 7 dias de cada vez a
 * partir de hoje; cada ponto usa o snapshot do GreenDocs mais recente até aquela data. Parados = docParado
 * (a regra do topo da Hoje). Contagem por snapshot em memória (snapshot datado não muda).
 */
const cacheGd = new Map() // "data|projetos ativos" -> parados
export const DIAS_DOC_PARADO = 7 // o mesmo de src/lib/vinculos.ts (o teste confere)
/** Etapa que encerra o documento: a mesma de src/lib/greendocs.ts (etapaEncerrada). */
export const etapaEncerrada = etapa => /liberado|migrado para (o )?meridian|^(\[(DE|DOC)\]\s*)?aprovado$/i.test(String(etapa ?? "").trim())
/**
 * Documento parado: a MESMA regra do número do topo da Hoje (src/lib/projetosHoje.ts, docsParados):
 * não concluído, etapa não encerrada e parado há DIAS_DOC_PARADO dias ou mais. series.test.mjs confere
 * que as duas dão o mesmo resultado (07/12/2026: o gráfico contava liberados e migrados para o
 * Meridian e mostrava mais que o topo).
 */
export const docParado = i => !i.concluido && !etapaEncerrada(i.etapa) && (i.diasParado ?? 0) >= DIAS_DOC_PARADO
const hojeLocal = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10) }
export async function serieDocsParados(armazem, { semanas = 8, hoje = hojeLocal() } = {}) {
  const datas = await armazem.historico("greendocs")
  if (!datas.length) return []
  // só os documentos dos projetos ativos (revisão 29/11/2026: a mesma regra do número do topo da Hoje)
  const { registros } = await armazem.listar("projetos")
  const ativos = registros.filter(projetoAtivo)
  const chaveAtivos = ativos.map(p => `${p.id}:${p.pep ?? ""}:${(p.pepsFilhos ?? []).join(",")}`).sort().join("|")
  const doAtivo = new Map() // nome do projeto do GreenDocs -> nome do projeto ativo da Central (ou null)
  const projetoDe = nome => {
    if (!doAtivo.has(nome)) doAtivo.set(nome, ativos.find(p => casarProjetos([nome], [p]).length > 0)?.nome ?? null)
    return doAtivo.get(nome)
  }
  const alvos = Array.from({ length: semanas }, (_, i) => new Date(Date.parse(hoje) - (semanas - 1 - i) * 7 * 86400000).toISOString().slice(0, 10))
  const pontos = []
  for (const alvo of alvos) {
    const d = datas.filter(x => x <= alvo).at(-1)
    if (!d || pontos.some(p => p.data === d)) continue
    const k = `${d}|${chaveAtivos}`
    if (!cacheGd.has(k) || d === hoje) {
      const s = await armazem.snapshot("greendocs", d).catch(() => null)
      let r = null
      if (s) {
        // por projeto da Central (o resumo que aparece ao passar o mouse na barra), do maior para o menor
        const por = new Map() // projeto -> etapa -> quantos
        let comEmpresa = 0, comFornecedor = 0 // a mesma regra do painel de Documentos (documentosPainel.ts: empresa vazia ou a da empresa)
        for (const i of s.itens ?? []) {
          if (i.bloco !== "C" || !docParado(i)) continue
          const nome = projetoDe(i.projeto ?? "")
          if (!nome) continue
          // "Versão para Fornecedor - Primário" ([DE]) e "Versão para Fornecedor Primário" ([DOC]) são a mesma etapa
          const etapa = String(i.etapa ?? "sem etapa").replace(/^\[(DE|DOC)\]\s*/, "").replace(/\s+-\s+/g, " ").replace(/\s+/g, " ").trim() || "sem etapa"
          if (!String(i.empresa ?? "").trim() || ehDaEmpresa(i.empresa)) comEmpresa++; else comFornecedor++
          const m = por.get(nome) ?? new Map()
          m.set(etapa, (m.get(etapa) ?? 0) + 1)
          por.set(nome, m)
        }
        const ordem = (a, b) => b.valor - a.valor || a.rotulo.localeCompare(b.rotulo, "pt-BR")
        const porProjeto = [...por].map(([rotulo, m]) => {
          const partes = [...m].map(([e, valor]) => ({ rotulo: e, valor })).sort(ordem)
          return { rotulo, valor: partes.reduce((t, x) => t + x.valor, 0), partes }
        }).sort(ordem)
        r = { parados: porProjeto.reduce((t, x) => t + x.valor, 0), pilha: [{ rotulo: `Com a ${obterConfig().empresa.nome}`, valor: comEmpresa }, { rotulo: "Com fornecedor", valor: comFornecedor }], porProjeto }
      }
      cacheGd.set(k, r)
    }
    const v = cacheGd.get(k)
    if (v) pontos.push({ data: d, parados: v.parados, pilha: v.pilha, porProjeto: v.porProjeto })
  }
  return pontos
}

async function tamanho(dir) {
  let total = 0
  for (const n of await fs.readdir(dir).catch(() => [])) total += (await fs.stat(path.join(dir, n)).catch(() => null))?.size ?? 0
  return total
}

/** Por sistema: última coleta boa, quanto leva, taxa de falha nas últimas 20 e o tamanho dos dados. */
export async function saude(armazem, execucoes, duracoes) {
  const status = await armazem.status()
  const out = {}
  for (const f of FONTES) {
    const ex = execucoes.filter(e => e.tarefa === f)
    const ultimas = ex.slice(-20)
    const oks = ex.filter(e => e.estado === "ok")
    const tempos = oks.slice(-10).map(e => Date.parse(e.fim) - Date.parse(e.inicio)).filter(n => n > 0)
    out[f] = {
      ultimaOk: oks.at(-1)?.fim ?? status.fontes[f]?.coletadoEm ?? null,
      ultimaFalha: ex.filter(e => e.estado === "erro").at(-1)?.fim ?? null,
      execucoes: ultimas.length,
      taxaFalha: ultimas.length ? ultimas.filter(e => e.estado === "erro").length / ultimas.length : null,
      duracaoMediaMs: tempos.length ? Math.round(tempos.reduce((a, b) => a + b, 0) / tempos.length) : (duracoes[f] ?? null),
      bytes: await tamanho(path.join(armazem.raiz, "integracoes", f)),
      dias: (await armazem.historico(f)).length,
      ok: status.fontes[f]?.ok ?? null, erro: status.fontes[f]?.erro ?? null,
    }
  }
  return out
}

/** PTAX de venda do Banco Central no dia (ou no último dia útil antes dele). */
export async function ptax(dataISO, tentativas = 7) {
  for (let i = 0; i < tentativas; i++) {
    const d = new Date(Date.parse(dataISO) - i * 86400000)
    const mdY = `${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}-${d.getUTCFullYear()}`
    const url = `https://olinda.bcb.gov.br/olinda/servico/PTAX/versao/v1/odata/CotacaoDolarDia(dataCotacao=@dataCotacao)?@dataCotacao='${mdY}'&$format=json`
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(10000) })
      const v = (await r.json()).value?.[0]
      if (v?.cotacaoVenda) return { usdBrl: v.cotacaoVenda, data: d.toISOString().slice(0, 10), fonte: "PTAX/BCB" }
    } catch { /* sem rede: tenta o dia anterior e, no fim, desiste */ }
  }
  return undefined
}
