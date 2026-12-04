// Depois da coleta do Zeev (04/12/2026): de cada OS (ordem de serviço para as contratadas) ligada a um projeto da
// Central, a ET anexada no pedido vai para "06 – Especificações Técnicas" e a proposta que a contratada devolve
// vai para "07 – Propostas técnicas" da pasta do projeto, se ainda não estiverem lá. O nome fica
// "ET - Zeev <OS> - <nome original>" ou "Proposta - Zeev <OS> - <nome original>". OS cancelada, reprovada ou sem
// saldo não entra. Cada anexo é baixado uma vez (dados/arquivos-baixados.json), com a sessão salva do Zeev:
// sessão vencida = para e avisa (NUNCA loga sozinho). Sai sempre com 0.

import fs from "node:fs/promises"
import { homedir } from "node:os"
import path from "node:path"
import { gravarBaixados, lerBaixados, projetosComPasta } from "../server/baixados.mjs"
import { caminhoNoProjeto, salvarNaPasta, subpastaPadrao } from "../server/arquivos-projeto.mjs"
import { baixarAnexo, osDoProjeto } from "./pasta-zeev-medicoes.mjs"

const DADOS = process.env.CENTRAL_DADOS ?? path.resolve(import.meta.dirname, "..", "dados")
const SESSAO = process.env.ZEEV_SESSAO || path.join(process.env.LOCALAPPDATA || path.join(homedir(), "AppData", "Local"), "CentralProjetos", "zeev-sessao.json")
const PASTAS = { et: ["06", "06 – Especificações Técnicas"], proposta: ["07", "07 – Propostas técnicas"] }
const ROTULO = { et: "ET", proposta: "Proposta" }
const MORTA = /cancel|reprov|falta de saldo/i
const chave = s => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\.[a-z0-9]{2,5}$/, "").replace(/[^a-z0-9]/g, "")

/** "et" (pasta 06), "proposta" (pasta 07) ou null (não é para guardar). */
export function destinoDoAnexo(a) {
  const nome = String(a.nome ?? "")
  if (!a.url || /^download$/i.test(nome) || /^preview_/i.test(nome)) return null
  if (/Especifica[cç][aã]o T[eé]cnica/i.test(a.onde ?? "")) return "et"
  return /^Anexos( Opcionais)?$/i.test(String(a.onde ?? "").trim()) ? "proposta" : null
}

export function nomeNaPasta({ tipo, os, original, ext }) {
  const base = String(original).replace(/[\/:*?"<>|]/g, "_").trim()
  return `${ROTULO[tipo]} - Zeev ${os} - ${base}${ext && !base.toLowerCase().endsWith(ext.toLowerCase()) ? ext : ""}`
}

/** A pasta já tem este documento (o usuário pode ter salvo à mão, com outro jeito de escrever o nome). */
export function jaEstaNaPasta(nomes, original) {
  const k = chave(original)
  return k.length >= 4 && nomes.some(n => chave(n).includes(k))
}

/** O que falta guardar: ET e proposta das OS vivas de cada projeto, ainda não registradas. */
export function osParaBaixar(projetos, historico, rcsSap, reg) {
  const out = []
  for (const os of historico) {
    if (!/ORDEM DE SERVI/i.test(os.processo ?? "") || MORTA.test(os.situacao ?? "")) continue
    const anexos = (os.anexos ?? []).map(a => ({ ...a, tipo: destinoDoAnexo(a) })).filter(a => a.tipo)
    if (!anexos.length) continue
    for (const p of projetos) {
      if (!osDoProjeto(os, p, rcsSap)) continue
      const faltam = anexos.filter(a => !reg[p.id]?.[`zeev-os:${os.id}:${a.nome}`])
      if (faltam.length) out.push({ p, os, anexos: faltam })
    }
  }
  return out
}

async function main() {
  const ler = async f => JSON.parse(await fs.readFile(path.join(DADOS, "integracoes", f, "ultimo.json"), "utf8").catch(() => "{}"))
  const [zeev, sap] = [await ler("zeev"), await ler("sap")]
  const reg = await lerBaixados(DADOS)
  const fila = osParaBaixar(await projetosComPasta(DADOS), zeev.historico ?? zeev.solicitacoes ?? [], sap.rcs ?? [], reg)
  if (!fila.length) { console.log("ET e propostas das OS do Zeev: nada novo para as pastas dos projetos"); return }
  let cookies
  try { cookies = JSON.parse(await fs.readFile(SESSAO, "utf8")).cookies ?? [] } catch { console.log("ALERTA: ET e propostas do Zeev não baixadas: sem a sessão salva (rode o login-manual.mjs do MCP do Zeev)"); return }
  let feitos = 0, jaTinha = 0
  fora: for (const { p, os, anexos } of fila) {
    for (const a of anexos) {
      try {
        const sub = await subpastaPadrao(p.pasta, ...PASTAS[a.tipo])
        const marcar = async dados => { reg[p.id] = { ...(reg[p.id] ?? {}), [`zeev-os:${os.id}:${a.nome}`]: { os: os.id, tipo: a.tipo, ...dados, em: new Date().toISOString() } }; await gravarBaixados(DADOS, reg) }
        const nomes = await fs.readdir(caminhoNoProjeto(p.pasta, sub), { recursive: true }).catch(() => [])
        if (jaEstaNaPasta(nomes.map(n => path.basename(String(n))), a.nome)) { await marcar({ jaEstava: true }); jaTinha++; continue }
        const { corpo, ext } = await baixarAnexo(a.url, cookies)
        const rel = await salvarNaPasta(p.pasta, sub, nomeNaPasta({ tipo: a.tipo, os: os.id, original: a.nome, ext }), corpo)
        await marcar({ rel })
        feitos++
        console.log(`${ROTULO[a.tipo]} da OS ${os.id} -> ${p.pasta}\${rel}`)
      } catch (e) {
        console.log(`ALERTA: ${ROTULO[a.tipo]} da OS ${os.id} não foi para a pasta de ${p.nome}: ${e.message}`)
        if (/sessão do Zeev vencida/.test(e.message)) break fora
      }
    }
  }
  console.log(`ET e propostas das OS do Zeev: ${feitos} arquivo(s) gravado(s)${jaTinha ? `, ${jaTinha} já estavam na pasta` : ""}`)
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  main().catch(e => console.log(`ALERTA: ET e propostas do Zeev não foram para as pastas (${e.message})`)).finally(() => process.exit(0))
}
