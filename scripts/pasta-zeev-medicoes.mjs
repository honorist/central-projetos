// Depois da coleta do Zeev: medição AUTORIZADA (etapa "T12 - Autorizar Medição" terminada com "Aprovado") de
// uma OS ligada a um projeto da Central tem os anexos de evidência (coluna "Evidência da Medição", bloco
// "Dados da Proposta - Itens da LPU") gravados em "10 – Medições" da pasta do projeto, com o nome
// "BM nnn - MÊS AAAA - Zeev <OS> - Pedido <nº> - <nome original>.ext" (regras do usuário, 26/11/2026):
//  - BM: do nome do anexo ("...-bm003-..."); sem isso, o próximo depois dos BMs que já estão na pasta 10;
//  - mês: lido no documento ("Mês: Setembro/25", senão o fim do "PERÍODO: dd/mm/aaaa a dd/mm/aaaa");
//    senão o mês em que a T12 foi aprovada;
//  - pedido: campo "Número do pedido de compra" (numeroDoPedidoCriado) do formulário.
// Download com os cookies da sessão salva pelo login-manual.mjs; sessão vencida = para e avisa (NUNCA loga
// sozinho). Cada anexo é baixado uma vez (registro em dados/arquivos-baixados.json). Sai sempre com 0.

import fs from "node:fs/promises"
import { homedir, tmpdir } from "node:os"
import path from "node:path"
import { gravarBaixados, lerBaixados, pepPertence, projetosComPasta } from "../server/baixados.mjs"
import { caminhoNoProjeto, salvarNaPasta, subpastaPadrao } from "../server/arquivos-projeto.mjs"

const AQUI = import.meta.dirname
const DADOS = process.env.CENTRAL_DADOS ?? path.resolve(AQUI, "..", "dados")
const SESSAO = process.env.ZEEV_SESSAO || path.join(process.env.LOCALAPPDATA || path.join(homedir(), "AppData", "Local"), "CentralProjetos", "zeev-sessao.json")
const PASTA_10 = ["10", "10 – Medições"]
const ONDE_EVIDENCIA = /Itens da LPU/i
const MESES = ["JANEIRO", "FEVEREIRO", "MARÇO", "ABRIL", "MAIO", "JUNHO", "JULHO", "AGOSTO", "SETEMBRO", "OUTUBRO", "NOVEMBRO", "DEZEMBRO"]
const semAcento = s => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase()

/** T12 aprovada mais recente da OS ({ fim }) ou null. */
export function autorizacao(os) {
  const t12 = (os.etapasZeev ?? []).filter(e => /^T12\b/i.test(e.etapa ?? "") && e.fim && /Aprovad/i.test(e.resultado ?? ""))
  return t12.sort((a, b) => String(b.fim).localeCompare(String(a.fim)))[0] ?? null
}

/** Campo do formulário do Zeev pela chave. */
const campo = (os, chave) => (os.formulario ?? []).flatMap(b => b.campos ?? []).find(c => c.chave === chave)?.valor ?? ""

/** A OS pertence ao projeto: ligada à mão, pelo PEP, pela RC (RCs do SAP dos PEPs do projeto) ou pelo centro de custo. */
export function osDoProjeto(os, p, rcsSap) {
  if ((p.zeevVinculados ?? []).includes(os.id)) return true
  if (pepPertence(os.pep, p)) return true
  if (os.rc && rcsSap.some(r => r.rc === os.rc && pepPertence(r.pep, p))) return true
  const cc = s => String(s ?? "").toUpperCase().replace(/[^0-9A-Z]/g, "")
  const ccs = new Set((p.centrosCusto ?? []).map(cc).filter(Boolean))
  return !!os.cc && ccs.has(cc(os.cc))
}

/** Número do BM no nome do anexo ("cb-pl-0500-0021-bm003-r0" -> 3) ou null. */
export function bmDoNome(nome) {
  const m = /(?:^|[^a-z])bm[\s_-]*0*(\d{1,3})(?!\d)/i.exec(String(nome ?? ""))
  return m ? Number(m[1]) : null
}

/** Maior BM já salvo na pasta 10 (nomes "BM 001_...", "BM 2 - ...") ou 0. */
export function maiorBm(nomes) {
  return Math.max(0, ...nomes.map(n => /^BM[\s_-]*0*(\d{1,3})(?!\d)/i.exec(n)?.[1]).filter(Boolean).map(Number))
}

/** Mês da medição lido no texto do documento: "Mês: Setembro/25" ou o fim de "PERÍODO: ... a 19/09/2025". */
export function mesDoTexto(texto) {
  const t = String(texto ?? "").replace(/\s+/g, " ")
  const m = /M[EÊ]S\s*:\s*([A-ZÇÃa-zçãéê]+)\s*\/\s*(\d{2,4})/i.exec(t)
  if (m) {
    const i = MESES.findIndex(x => semAcento(x) === semAcento(m[1]))
    if (i >= 0) return { mes: i + 1, ano: m[2].length === 2 ? 2000 + Number(m[2]) : Number(m[2]) }
  }
  // PDF escaneado: o OCR às vezes lê a barra como "1" ("19/0912025" = 19/09/2025)
  const p = /PER[IÍ]ODO\s*:?.{0,40}?\sa\s+(\d{2})[/1]?(\d{2})[/1]?(20\d{2})/i.exec(t)
  if (p && Number(p[2]) >= 1 && Number(p[2]) <= 12) return { mes: Number(p[2]), ano: Number(p[3]) }
  return null
}

/** "2026-11-04 13:27" -> { mes: 11, ano: 2026 }. */
export const mesDaData = d => { const m = /^(\d{4})-(\d{2})/.exec(String(d ?? "")); return m ? { mes: Number(m[2]), ano: Number(m[1]) } : null }

/** Nome final: "BM 003 - OUTUBRO 2026 - Zeev 799999 - Pedido 3699990005 - r01.pdf". */
export function nomeMedicao({ bm, mes, os, pedido, original, ext }) {
  return [
    `BM ${String(bm).padStart(3, "0")}`,
    mes && `${MESES[mes.mes - 1]} ${mes.ano}`,
    `Zeev ${os}`,
    pedido && `Pedido ${pedido}`,
    `${original}${ext && !original.toLowerCase().endsWith(ext.toLowerCase()) ? ext : ""}`,
  ].filter(Boolean).join(" - ")
}

/** O que falta salvar: anexos de evidência das medições autorizadas, por projeto, ainda não registrados. */
export function medicoesParaBaixar(projetos, historico, rcsSap, reg) {
  const out = []
  for (const os of historico) {
    const t12 = autorizacao(os)
    if (!t12) continue
    const anexos = (os.anexos ?? []).filter(a => ONDE_EVIDENCIA.test(a.onde ?? "") && a.url && !/^download$/i.test(a.nome ?? ""))
    if (!anexos.length) continue
    for (const p of projetos) {
      if (!osDoProjeto(os, p, rcsSap)) continue
      const faltam = anexos.filter(a => !reg[p.id]?.[`zeev:${os.id}:${a.nome}`])
      if (faltam.length) out.push({ p, os, t12, anexos: faltam })
    }
  }
  return out
}

// ---- download com os cookies da sessão salva (sem navegador, sem login)

const cookieServe = (c, host) => { const d = String(c.domain ?? "").replace(/^\./, "").toLowerCase(); return host === d || host.endsWith(`.${d}`) }

export async function baixarAnexo(url, cookies) {
  // a url guardada é a de pré-visualização; o arquivo vem pela de download, com o mesmo código
  let atual = url.replace("/document/preview/", "/document/download/")
  for (let salto = 0; salto < 6; salto++) {
    const u = new URL(atual)
    if (/portal-zeev\.azurewebsites\.net/i.test(u.hostname)) throw new Error("sessão do Zeev vencida: rode o login-manual.mjs do MCP do Zeev")
    const r = await fetch(atual, { redirect: "manual", signal: AbortSignal.timeout(120000), headers: { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) CentralProjetos", cookie: cookies.filter(c => cookieServe(c, u.hostname)).map(c => `${c.name}=${c.value}`).join("; ") } })
    if (r.status >= 300 && r.status < 400 && r.headers.get("location")) { atual = new URL(r.headers.get("location"), atual).toString(); continue }
    if (!r.ok) throw new Error(`Zeev respondeu ${r.status}`)
    if (/text\/html/i.test(r.headers.get("content-type") ?? "")) throw new Error("o Zeev devolveu uma página em vez do arquivo (sessão vencida?)")
    const cd = r.headers.get("content-disposition") ?? ""
    const nome = decodeURIComponent(/filename\*=(?:UTF-8'')?([^;]+)/i.exec(cd)?.[1] ?? /filename="?([^";]+)"?/i.exec(cd)?.[1] ?? "")
    return { corpo: Buffer.from(await r.arrayBuffer()), ext: path.extname(nome) || "" }
  }
  throw new Error("redirecionamentos demais")
}

async function main() {
  const ler = async f => JSON.parse(await fs.readFile(path.join(DADOS, "integracoes", f, "ultimo.json"), "utf8").catch(() => "{}"))
  const [zeev, sap] = [await ler("zeev"), await ler("sap")]
  const reg = await lerBaixados(DADOS)
  const fila = medicoesParaBaixar(await projetosComPasta(DADOS), zeev.historico ?? zeev.solicitacoes ?? [], sap.rcs ?? [], reg)
  if (!fila.length) { console.log("Medições do Zeev: nada novo para as pastas dos projetos"); return }
  let cookies
  try { cookies = JSON.parse(await fs.readFile(SESSAO, "utf8")).cookies ?? [] } catch { console.log("ALERTA: medições do Zeev não baixadas: sem a sessão salva (rode o login-manual.mjs do MCP do Zeev)"); return }
  const { extrairTexto } = await import("../server/arquivos-conteudo.mjs")
  let feitos = 0
  for (const { p, os, t12, anexos } of fila) {
    try {
      const sub = await subpastaPadrao(p.pasta, ...PASTA_10)
      const nomesPasta = await fs.readdir(caminhoNoProjeto(p.pasta, sub)).catch(() => [])
      const baixados = []
      for (const a of anexos) baixados.push({ a, ...(await baixarAnexo(a.url, cookies)) })
      // BM e mês valem para a OS inteira (todos os anexos da mesma medição levam o mesmo)
      const bm = anexos.map(a => bmDoNome(a.nome)).find(n => n != null) ?? maiorBm(nomesPasta) + 1
      let mes = null
      for (const b of baixados) {
        if (mes) break
        const tmp = path.join(tmpdir(), `central-medicao-${process.pid}${b.ext || ".bin"}`)
        await fs.writeFile(tmp, b.corpo)
        mes = mesDoTexto(await extrairTexto(tmp).catch(() => ""))
        await fs.rm(tmp, { force: true })
      }
      mes ??= mesDaData(t12.fim)
      for (const b of baixados) {
        const nome = nomeMedicao({ bm, mes, os: os.id, pedido: campo(os, "numeroDoPedidoCriado"), original: b.a.nome, ext: b.ext })
        const rel = await salvarNaPasta(p.pasta, sub, nome, b.corpo)
        reg[p.id] = { ...(reg[p.id] ?? {}), [`zeev:${os.id}:${b.a.nome}`]: { os: os.id, bm, rel, em: new Date().toISOString() } }
        await gravarBaixados(DADOS, reg)
        feitos++
        console.log(`medição Zeev ${os.id} -> ${p.pasta}\\${rel}`)
      }
    } catch (e) {
      console.log(`ALERTA: medição do Zeev ${os.id} não foi para a pasta de ${p.nome}: ${e.message}`)
      if (/sessão do Zeev vencida/.test(e.message)) break
    }
  }
  console.log(`Medições do Zeev: ${feitos} arquivo(s) gravado(s) nas pastas dos projetos`)
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  main().catch(e => console.log(`ALERTA: medições do Zeev não foram para as pastas (${e.message})`)).finally(() => process.exit(0))
}
