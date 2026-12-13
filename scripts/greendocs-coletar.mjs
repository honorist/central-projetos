// Coletor único do GreenDocs, num processo só e com um login só: comigo (A), termos
// que criei (B), documentos dos meus projetos (C) e os termos de cada projeto. Cada
// documento tem o histórico lido uma vez por rodada (greendocs-projetos.mjs).
//
// O Status Engenharia (varredura da equipe inteira: 11 mil itens listados e centenas de
// históricos relidos) NÃO entra na rotina. O servidor do GreenDocs atende uma requisição
// por vez por usuário, e essa varredura tomava uns 10 min de cada rodada. Ela roda só
// pelo botão da página Status Engenharia (--so-status).
//
// Uso: node scripts/greendocs-coletar.mjs <saida.json>              documentos (rotina)
//      node scripts/greendocs-coletar.mjs <saida.json> --so-status  só o Status Engenharia
//      node scripts/greendocs-coletar.mjs <saida.json> --status     os dois, um depois do outro
//      node scripts/greendocs-coletar.mjs <saida.json> --projeto <id>  verificação completa de um projeto
//        (só os documentos e termos dele, histórico relido; o resto fica como na coleta anterior)
// Saída sem "itens" (só status): o gravar-snapshot mantém os documentos da coleta anterior.

import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { camposDaColeta, coletarProjetos, leituras, login, salvarCacheHistorico } from "./greendocs-projetos.mjs"
import { coletarStatus } from "./greendocs-status.mjs"
import { medicao } from "./medir.mjs"

async function main(saida, args) {
  const soStatus = args.includes("--so-status")
  const iProj = args.indexOf("--projeto")
  const projetoId = iProj >= 0 ? String(args[iProj + 1] ?? "") : undefined
  if (projetoId !== undefined && !/^[\w-]+$/.test(projetoId)) throw new Error(`--projeto sem id válido: ${projetoId}`)
  const comStatus = !projetoId && (soStatus || args.includes("--status"))
  const inicio = Date.now()
  const seg = () => Math.round((Date.now() - inicio) / 1000)
  // medição por etapa (C1, 13/12/2026): pedidos pelo fetch, esperas e as partes da coleta; linha MEDICAO no fim
  const m = medicao()
  m.envolverFetch()
  m.envolverTimers()
  await m.etapa("login", () => login())
  const saidaJson = { alertas: [] }
  if (!soStatus) {
    console.log("PROGRESSO 0/1 lendo visões e documentos")
    const r = await m.etapa("documentos", () => coletarProjetos({ projetoId }))
    const { alertas, resumo } = r
    // catálogo e participantes dos concluídos também (29/11/2026: antes só itens e termos chegavam ao snapshot)
    Object.assign(saidaJson, camposDaColeta(r))
    saidaJson.alertas.push(...alertas)
    console.log(`GreenDocs: ${resumo} (${seg()} s)`)
    console.log(`ETAPA documentos ${Date.now() - inicio}`)
    console.log(`  históricos: ${leituras.servidor} lidos no GreenDocs, ${leituras.cache} sem mudança (do cache)`)
    const fimCache = m.inicio("salvar_cache_historico")
    console.log(`  cache de histórico: ${salvarCacheHistorico()} documento(s) guardado(s) para a próxima rodada`)
    fimCache()
    m.anotar("historicos_servidor", leituras.servidor)
    m.anotar("historicos_cache", leituras.cache)
    m.anotar("historicos_conferidos", leituras.conferidos)
  }
  if (comStatus) {
    console.log("PROGRESSO 0/1 varrendo a equipe (Status Engenharia)")
    // "1500 de 2400 históricos lidos" (log do status) vira o andamento da coleta
    const log = m => {
      const p = /(\d+) de (\d+) hist[oó]ricos/.exec(m)
      if (p) console.log(`PROGRESSO ${p[1]}/${p[2]} históricos lidos`)
      else console.log(`  status (${seg()} s): ${m}`)
    }
    const t0 = Date.now()
    try {
      const status = await m.etapa("status_equipe", () => coletarStatus(log))
      // visão pulada deixa a equipe quase toda "sem movimento": melhor manter o status anterior
      if (status.visoesComErro?.length) throw new Error(`visão ${status.visoesComErro.map(v => `${v.id} (${v.erro})`).join(", ")} do GreenDocs não foi lida`)
      saidaJson.statusEquipe = status
      if (status.cacheDivergente?.length) saidaJson.alertas.push(`Status Engenharia: o histórico guardado de ${status.cacheDivergente.length} item(ns) não bateu com o GreenDocs; tudo relido nesta varredura`)
      console.log(`ETAPA status_equipe ${Date.now() - t0}`)
    } catch (e) {
      if (soStatus) throw e
      saidaJson.alertas.push(`Status Engenharia não atualizado (${e.message}); mantido o anterior`)
    }
  }
  fs.writeFileSync(saida, JSON.stringify(saidaJson, null, 1), "utf8")
  for (const a of saidaJson.alertas) console.log(`ALERTA: ${a}`)
  const s = saidaJson.statusEquipe
  if (s) console.log(`Status Engenharia: ${s.pessoasTotal} pessoas, ${s.pessoasComPendencia} com pendência, ${s.pessoasZeradas} zeradas com entregas, ${s.totalItens} itens. Slide: ${s.arquivos?.slide ?? "não gerado"}`)
  console.log(`Tempo: ${seg()} s`)
  m.imprimir()
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv[2], process.argv.slice(3)).catch(e => { console.log(`ALERTA: GreenDocs não foi lido (${e.message})`); console.error(e.message); medicao().imprimir(); process.exit(1) })
}
