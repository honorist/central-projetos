// Coletor direto do Rainbow Tec (gestão de terceiros), sem o Claude: para cada contrato
// acompanhado na aba Contratos, as empresas do contrato (a contratada e as subcontratadas,
// que no Rainbow são empresas próprias com o mesmo código), os prestadores de cada uma e os
// documentos de segurança faltando, vencidos ou a vencer em até 60 dias. Usa os módulos do
// MCP do Rainbow (pasta mcps.rainbow da configuração; Playwright headless, login pelo .env do MCP). Só leitura. Os contratos de cada
// empresa ficam num mapa entre coletas (ver "mapa contrato -> empresas" abaixo).
//
// Uso: node scripts/rainbow-coletar.mjs <saida.json> [--dias N]
// Nada de CPF na saída, e o MCP é chamado com exportar:false (senão grava Excel com CPF).

import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { execFileSync } from "node:child_process"
import { fileURLToPath, pathToFileURL } from "node:url"
import { lerContratosArquivoSync } from "../server/contratos-acompanhados.mjs"
import { obterConfig } from "../server/config.mjs"

const AQUI = path.dirname(fileURLToPath(import.meta.url))
const dirMcp = () => process.env.RAINBOW_MCP_DIR ?? obterConfig().mcps.rainbow
const DADOS = process.env.CENTRAL_DADOS ?? path.join(AQUI, "..", "dados")
export const DIAS_PADRAO = 60

/** "4699990001" -> "004699990001" (o Rainbow guarda o código do SAP com 12 dígitos). */
export const codigoRainbow = c => String(c ?? "").replace(/\D/g, "").padStart(12, "0")
const semZeros = c => String(c ?? "").replace(/\D/g, "").replace(/^0+/, "")

/** Nome compacto para comparar: sem o prefixo "504 ", sem acento, só letras e dígitos. */
export const normalizarEmpresa = s => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
  .replace(/^\s*\d+\s+/, "").replace(/[^a-z0-9]/g, "")

const prefixoComum = (a, b) => { let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++; return i }

/**
 * Qual das empresas do contrato é a contratada (fornecedor do SAP): a de maior começo de nome
 * em comum ("504 FORNECEDORA" x "FORNECEDORA ENGENHARIA S/A"). Menos de 3 letras em comum = nenhuma.
 * Devolve o índice ou -1.
 */
export function ehPrincipal(empresas, fornecedor) {
  const alvo = normalizarEmpresa(fornecedor)
  if (!alvo) return -1
  let melhor = -1, nota = 2
  empresas.forEach((e, i) => { const n = prefixoComum(normalizarEmpresa(e.nome ?? e.empresa), alvo); if (n > nota) { nota = n; melhor = i } })
  return melhor
}

/**
 * "Vencido" | "Falta" | "A vencer" | "Vence em N dias" -> nível usado na tela. Vale a data: o Rainbow
 * deixa "A vencer" documento com a validade já passada (05/11/2026: 17 de 78, ex.: ASO, PCMSO e as
 * obrigações mensais "I-..."); validade passada (dias < 0) é vencido.
 */
export const nivel = (situacao, dias) => (/vencido/i.test(situacao) ? "vencido" : /falta/i.test(situacao) ? "falta"
  : typeof dias === "number" && dias < 0 ? "vencido" : "avencer")

/** Situação e nível da pendência; quando a data desmente o Rainbow, fica "Vencido" e guarda o que ele disse. */
const situacaoDe = l => {
  const n = nivel(l.situacao, l.dias_para_vencer ?? undefined)
  const desmente = n === "vencido" && !/vencido/i.test(l.situacao)
  return { situacao: desmente ? "Vencido" : l.situacao, nivel: n, ...(desmente ? { situacaoRainbow: l.situacao } : {}) }
}

/** Uma empresa pronta para a tela, sem CPF: prestadores e pendências (documento a documento). */
export function montarEmpresa(e, papel, prestadores, itens) {
  const pendencias = itens.map(l => ({
    tipo: l.tipo === "Prestador" ? "Prestador" : "Empresa",
    ...(l.tipo === "Prestador" ? { prestador: l.prestador, matricula: l.matricula || undefined } : {}),
    grupo: l.grupo, documento: l.documento, ...situacaoDe(l),
    validade: l.validade || undefined, dias: l.dias_para_vencer ?? undefined,
  }))
  const comPendencia = new Set(pendencias.filter(p => p.prestador).map(p => p.prestador))
  return {
    nome: e.nome, cnpj: e.cnpj, papel,
    prestadores: prestadores.map(f => ({
      nome: f.nome, funcao: f.funcao || undefined, matricula: f.matricula || undefined,
      pendente: comPendencia.has(f.nome),
    })).sort((a, b) => Number(b.pendente) - Number(a.pendente) || a.nome.localeCompare(b.nome)),
    pendencias,
  }
}

/** Empresas de um contrato no Rainbow, sem repetir CNPJ, só as do código exato. */
export function empresasDoContrato(linhas, contrato) {
  const vistas = new Map()
  for (const l of linhas) if (semZeros(l.codigo) === semZeros(contrato) && !vistas.has(l.cnpj)) vistas.set(l.cnpj, l)
  return [...vistas.values()]
}

/**
 * Empresas que entram pelo PEDIDO do contrato: no Rainbow muita gente fica no "contrato" de código
 * igual ao pedido (36.../35...), às vezes em outra empresa (05/11/2026: um prestador de outra
 * empresa no pedido 3699990001 do contrato 4699990001). Só pedidos do contrato, só empresas que ainda não
 * estão (pelo CNPJ) e só com gente no pedido. Exportado para teste.
 */
export function empresasPorPedido(contratosRainbow, pedidos, cnpjsJa) {
  const ped = new Set(pedidos.map(semZeros))
  const m = new Map()
  for (const c of contratosRainbow) {
    const cod = semZeros(c.codigo)
    if (!ped.has(cod) || cnpjsJa.has(c.cnpj) || !(c.prestadores > 0)) continue
    const e = m.get(c.cnpj) ?? m.set(c.cnpj, { empresa: c.empresa, cnpj: c.cnpj, pedidos: [], noPedido: 0 }).get(c.cnpj)
    if (!e.pedidos.includes(cod)) e.pedidos.push(cod)
    e.noPedido += c.prestadores
  }
  return [...m.values()]
}

/** O Rainbow não diz quem está no pedido: a lista da empresa só vale se todos os ativos dela cabem nele. */
export const listaCompleta = (ativosDaEmpresa, noPedido) => Number(ativosDaEmpresa) <= Number(noPedido)

/** Pedidos de cada contrato, pelos itens da ME2N que a coleta do SAP guardou. */
function pedidosDoSap(contrato) {
  try {
    const sap = JSON.parse(fs.readFileSync(path.join(DADOS, "integracoes", "sap", "ultimo.json"), "utf8"))
    return [...new Set(((sap.contratos ?? []).find(c => c.contrato === contrato)?.itens ?? []).map(i => String(i.pedido)))]
  } catch { return [] }
}

function fornecedorDoSap(contrato) {
  try {
    const sap = JSON.parse(fs.readFileSync(path.join(DADOS, "integracoes", "sap", "ultimo.json"), "utf8"))
    return (sap.contratos ?? []).find(c => c.contrato === contrato)?.fornecedor
  } catch { return undefined }
}

// ---------------------------------------------------------------- mapa contrato -> empresas (06/11/2026)
// Achar as empresas de um contrato pedia os contratos de TODAS as ~2.600 empresas do Rainbow (~6 min por
// coleta). Agora os contratos de cada empresa ficam guardados entre coletas, e a lista de empresas
// (BindEmpresas, uma chamada) é o detector de mudança: relê os contratos de quem é nova ou mudou
// (nome, cadastrados, ativos, situação do contrato), de quem já está num contrato acompanhado (sempre)
// e, por segurança, até SEGURANCA_POR_RODADA das guardadas há mais de 14 dias, as mais velhas primeiro.
/** Mapa de contratos: RAINBOW_MAPA, ou a pasta local da Central (CENTRAL_LOCAL no servidor Linux), ou a do Windows. Exportado para teste. */
export function arquivoMapa(env = process.env) {
  if (env.RAINBOW_MAPA) return env.RAINBOW_MAPA
  const local = env.CENTRAL_LOCAL ?? path.join(env.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local"), "CentralProjetos")
  return path.join(local, "rainbow-contratos.json")
}
const ARQ_MAPA = arquivoMapa()
const VENCE_MS = 14 * 864e5
const SEGURANCA_POR_RODADA = Number(process.env.RAINBOW_SEGURANCA ?? 200)

// O id_emp_terc do Rainbow muda a cada leitura (é um código cifrado): o mapa usa CNPJ + nome. Um CNPJ pode
// ter mais de um cadastro com o mesmo nome (cadastro antigo desligado): os contratos de todos ficam juntos.
export const chaveEmpresa = e => `${e.cgc}|${e.nome}`

/** O que, na lista de empresas, muda quando a empresa ganha contrato ou gente (todos os cadastros da chave). Exportado para teste. */
export const impressao = linhas => JSON.stringify(linhas.map(e => [e.total_cadastrado, e.total_ativo, e.contrato_status]).sort())

/** Cadastros agrupados pela chave (CNPJ + nome), na ordem em que vieram. Exportado para teste. */
export function porChave(empresas) {
  const m = new Map()
  for (const e of empresas) { const k = chaveEmpresa(e); m.set(k, [...(m.get(k) ?? []), e]) }
  return m
}

/**
 * Chaves (CNPJ + nome) cujos contratos precisam ser relidos agora. grupos = porChave(empresas);
 * sempre = chaves que precisam de leitura fresca (as dos contratos acompanhados).
 * Devolve { chaves, novas, mudaram, seguranca }. Exportado para teste.
 */
export function quemReler(grupos, mapa, { agora = Date.now(), sempre = new Set(), maxSeguranca = SEGURANCA_POR_RODADA, venceMs = VENCE_MS } = {}) {
  const chaves = new Set(), conta = { novas: 0, mudaram: 0, seguranca: 0 }
  const velhas = []
  for (const [k, linhas] of grupos) {
    const m = mapa[k]
    if (!m) { chaves.add(k); conta.novas++ }
    else if (m.fp !== impressao(linhas)) { chaves.add(k); conta.mudaram++ }
    else if (sempre.has(k)) chaves.add(k)
    else if (agora - (m.t ?? 0) >= venceMs) velhas.push(k)
  }
  velhas.sort((a, b) => (mapa[a].t ?? 0) - (mapa[b].t ?? 0))
  for (const k of velhas.slice(0, maxSeguranca)) { chaves.add(k); conta.seguranca++ }
  return { chaves: [...chaves], ...conta }
}

/** Chaves que, no mapa, têm contrato com um dos códigos (contratos acompanhados e pedidos deles). */
export function chavesComCodigos(mapa, codigos) {
  const alvo = new Set([...codigos].map(semZeros))
  return new Set(Object.entries(mapa).filter(([, m]) => (m.contratos ?? []).some(c => alvo.has(semZeros(c.codigo)))).map(([k]) => k))
}

/**
 * Chaves das empresas cujo nome casa com o fornecedor de um contrato acompanhado (mesma regra do
 * ehPrincipal). Sem isso, contrato ligado à empresa DEPOIS da última leitura dela nunca aparecia:
 * o código não está no mapa, a impressão não muda e a segurança demora semanas (23/11/2026: o contrato
 * 4699990002 de um fornecedor, mapa de 06/11 sem o contrato, "não encontrado no Rainbow" todo dia). Exportado para teste.
 */
export function chavesDosFornecedores(grupos, fornecedores) {
  const out = new Set()
  const lista = [...grupos].map(([k, linhas]) => ({ k, nome: linhas[0].nome }))
  for (const f of fornecedores) {
    const alvo = normalizarEmpresa(f)
    if (!alvo) continue
    // todas as de melhor nota (pode haver mais de um cadastro com nome parecido)
    let nota = 2, melhores = []
    for (const x of lista) {
      const n = prefixoComum(normalizarEmpresa(x.nome), alvo)
      if (n > nota) { nota = n; melhores = [x.k] } else if (n === nota && n > 2) melhores.push(x.k)
    }
    for (const k of melhores) out.add(k)
  }
  return out
}

function lerMapa() { try { return JSON.parse(fs.readFileSync(ARQ_MAPA, "utf8")) } catch { return {} } }
function gravarMapa(m) { fs.mkdirSync(path.dirname(ARQ_MAPA), { recursive: true }); fs.writeFileSync(ARQ_MAPA, JSON.stringify(m)) }

async function main(saida, args) {
  const posDias = args.indexOf("--dias")
  const dias = posDias >= 0 ? Number(args[posDias + 1]) || DIAS_PADRAO : DIAS_PADRAO
  // os da aba Contratos menos os que o usuário tirou da verificação na tela Terceiros
  const excluidos = new Set(lerContratosArquivoSync(path.join(DADOS, "rainbow-excluidos.json")).map(a => a.contrato))
  const acompanhados = lerContratosArquivoSync(path.join(DADOS, "contratos-acompanhados.json")).filter(a => !excluidos.has(a.contrato))
  // contratos avulsos (tela Terceiros): só verificação; o que já é acompanhado não repete
  const jaTem = new Set(acompanhados.map(a => a.contrato))
  const avulsos = lerContratosArquivoSync(path.join(DADOS, "rainbow-avulsos.json")).filter(a => !jaTem.has(a.contrato)).map(a => ({ ...a, avulso: true }))
  const alvos = [...acompanhados, ...avulsos]
  const imp = f => import(pathToFileURL(path.join(dirMcp(), f)).href)
  let sessao
  const alertas = []
  const alerta = t => { alertas.push(t); console.log(`ALERTA: ${t}`) }
  const t0 = Date.now()
  const seg = () => Math.round((Date.now() - t0) / 1000)
  try {
    const [{ buscarContratos, linhasDeContratos }, { buscarEmpresas, DASH }, { vencimentos }, s] =
      await Promise.all([imp("contratos.mjs"), imp("terceiros.mjs"), imp("vencimentos.mjs"), imp("session.mjs")])
    sessao = s
    if (!alvos.length) alerta("nenhum contrato escolhido na aba Contratos nem avulso na tela Terceiros: nada para ler no Rainbow")
    console.log("PROGRESSO 0/3 lista de empresas")

    // 1) todas as empresas (inclusive desligadas: subcontratada sem o gestor ficava de fora) e o mapa
    const todas = await buscarEmpresas({ nome: "", incluir_desligados: true })
    if (!todas.length) throw new Error("a lista de empresas do Rainbow veio vazia")
    const porCnpj = new Map()
    for (const e of todas) if (!porCnpj.has(e.cgc)) porCnpj.set(e.cgc, e)
    const grupos = porChave(todas)
    console.log(`  ${todas.length} cadastros de empresa, ${grupos.size} empresas (${seg()} s)`)
    const mapa = lerMapa()
    const codigos = alvos.flatMap(a => [a.contrato, ...pedidosDoSap(a.contrato)])
    const fornecedores = alvos.map(a => a.fornecedor || fornecedorDoSap(a.contrato)).filter(Boolean)
    const sempre = new Set([...chavesComCodigos(mapa, codigos), ...chavesDosFornecedores(grupos, fornecedores)])
    const plano = quemReler(grupos, mapa, { sempre })
    console.log(`PROGRESSO 1/3 contratos de ${plano.chaves.length} empresas`)
    const reler = plano.chaves.flatMap(k => grupos.get(k))
    const res = reler.length ? await s.callMany(DASH, "ObterContratos", reler.map(e => ({ id_emp_terc: e.id_emp_terc, status: [1, 2, 3], exibe_contratos_vencidos: true }))) : []
    const lidos = new Map() // chave -> contratos de todos os cadastros (null se um falhou)
    res.forEach((r, i) => {
      const k = chaveEmpresa(reler[i])
      const antes = lidos.has(k) ? lidos.get(k) : []
      lidos.set(k, antes && Array.isArray(r) ? [...antes, ...r] : null)
    })
    let falhas = 0
    for (const [k, contratos] of lidos) {
      if (!contratos) { falhas++; continue } // fica o guardado (se houver)
      mapa[k] = { fp: impressao(grupos.get(k)), t: Date.now(), contratos }
    }
    // empresa que saiu da lista sai do mapa
    for (const k of Object.keys(mapa)) if (!grupos.has(k)) delete mapa[k]
    gravarMapa(mapa)
    const semMapa = [...grupos.keys()].filter(k => !mapa[k]).length
    if (semMapa) alerta(`${semMapa} empresa(s) do Rainbow sem os contratos lidos (falha na leitura); um contrato delas pode faltar`)
    console.log(`  contratos relidos: ${plano.chaves.length - falhas} de ${plano.chaves.length} empresas (${plano.novas} novas, ${plano.mudaram} mudaram, ${plano.seguranca} por segurança, mais as dos contratos acompanhados); ${grupos.size - plano.chaves.length} do mapa guardado (${seg()} s)`)
    // uma linha por empresa (o 1º cadastro da chave), com os contratos de todos os cadastros dela
    const comMapa = [...grupos].filter(([k]) => mapa[k]).map(([k, linhas]) => [linhas[0], mapa[k].contratos])
    const lista = linhasDeContratos(comMapa.map(x => x[0]), comMapa.map(x => x[1]))
    const busca = codigo => buscarContratos({ codigo, incluir_vencidos: true, limite: 1000, exportar: false, lista })

    // 2) empresas de cada contrato (pelo código e pelos pedidos)
    const plano2 = []
    for (const alvo of alvos) {
      const linhas = empresasDoContrato((await busca(alvo.contrato)).contratos, alvo.contrato)
      if (!linhas.length) { alerta(`contrato ${alvo.contrato} não encontrado no Rainbow`); plano2.push({ alvo, linhas, extras: [] }); continue }
      const pedidos = pedidosDoSap(alvo.contrato)
      const doPedido = []
      for (const p of pedidos) doPedido.push(...(await busca(p)).contratos)
      const iAchado = ehPrincipal(linhas, alvo.fornecedor || fornecedorDoSap(alvo.contrato))
      // avulso sem fornecedor informado e com uma empresa só: ela é a contratada
      const iPrincipal = iAchado < 0 && alvo.avulso && linhas.length === 1 ? 0 : iAchado
      plano2.push({ alvo, linhas, iPrincipal, extras: empresasPorPedido(doPedido, pedidos, new Set(linhas.map(l => l.cnpj))) })
    }

    // 3) prestadores e documentos de todas as empresas de uma vez (antes: uma empresa por vez)
    console.log("PROGRESSO 2/3 prestadores e documentos")
    const completas = new Map(), parciais = new Map()
    for (const p of plano2) for (const l of p.linhas) { const e = porCnpj.get(l.cnpj); if (e) completas.set(e.cgc, e) }
    for (const p of plano2) for (const x of p.extras) {
      const e = porCnpj.get(x.cnpj)
      if (e && !completas.has(e.cgc)) (listaCompleta(e.total_ativo, x.noPedido) ? completas : parciais).set(e.cgc, e)
    }
    for (const c of completas.keys()) parciais.delete(c)
    const cc = [...completas.values()]
    const listas = cc.length ? await s.callMany(DASH, "BindFuncionarios", cc.map(e => ({ id_emp_terc: e.id_emp_terc, status: [1, 2, 3], exibe_desligados: false, id_filial: " ", func_cpf: "", nomefuncionario: "", viewMode: 0, modo_cadastro: 0, pagina: 1, itens_per_page: 1000 }))) : []
    const prestadoresDe = new Map(cc.map((e, i) => [e.cgc, Array.isArray(listas[i]) ? listas[i] : null]))
    const opc = { dias, incluir_empresa: true, exportar: false, limite: 100000 }
    const vC = cc.length ? await vencimentos({ ...opc, incluir_prestadores: true, empresas: cc }) : { itens: [] }
    const vP = parciais.size ? await vencimentos({ ...opc, incluir_prestadores: false, empresas: [...parciais.values()] }) : { itens: [] }
    const itensDe = nome => [...vC.itens, ...vP.itens].filter(x => x.empresa === nome)
    console.log(`  ${cc.length + parciais.size} empresas lidas (${seg()} s)`)

    // 4) montagem (a mesma de antes)
    const contratos = []
    for (const { alvo, linhas, iPrincipal, extras } of plano2) {
      const marca = alvo.avulso ? { avulso: true } : {}
      if (!linhas.length) { contratos.push({ contrato: alvo.contrato, codigoRainbow: codigoRainbow(alvo.contrato), encontrado: false, ...marca, empresas: [] }); continue }
      const empresas = []
      for (const [i, l] of linhas.entries()) {
        const papel = i === iPrincipal ? "principal" : "subcontratada"
        const e = porCnpj.get(l.cnpj), lista = e && prestadoresDe.get(e.cgc)
        const erro = !e ? "empresa não abriu no dashboard" : !lista ? "a lista de prestadores não veio" : null
        if (erro) {
          alerta(`contrato ${alvo.contrato}: ${l.empresa} não foi lida (${erro})`)
          empresas.push({ nome: l.empresa, cnpj: l.cnpj, papel, prestadores: [], pendencias: [], erro })
          continue
        }
        empresas.push(montarEmpresa({ nome: l.empresa, cnpj: l.cnpj }, papel, lista, itensDe(l.empresa)))
      }
      for (const x of extras) {
        const via = { viaPedido: x.pedidos, noPedido: x.noPedido }
        const e = porCnpj.get(x.cnpj)
        if (!e) {
          alerta(`contrato ${alvo.contrato}: ${x.empresa} (pedido ${x.pedidos.join(", ")}) não foi lida (empresa não abriu no dashboard)`)
          empresas.push({ nome: x.empresa, cnpj: x.cnpj, papel: "subcontratada", prestadores: [], pendencias: [], erro: "empresa não abriu no dashboard", ...via })
          continue
        }
        const completa = listaCompleta(e.total_ativo, x.noPedido)
        const lista = completa ? prestadoresDe.get(e.cgc) ?? [] : []
        const itens = itensDe(x.empresa).filter(k => completa || k.tipo !== "Prestador")
        empresas.push({ ...montarEmpresa({ nome: x.empresa, cnpj: x.cnpj }, "subcontratada", lista, itens), ...via, ...(completa ? {} : { listaParcial: true, ativosDaEmpresa: e.total_ativo }) })
        if (!completa) alerta(`contrato ${alvo.contrato}: ${x.noPedido} prestador(es) de ${x.empresa} no pedido ${x.pedidos.join(", ")}, mas a empresa tem ${e.total_ativo} ativos e o Rainbow não diz quem: só a contagem`)
      }
      empresas.sort((a, b) => Number(b.papel === "principal") - Number(a.papel === "principal") || a.nome.localeCompare(b.nome))
      const ref = linhas[iPrincipal] ?? linhas[0]
      contratos.push({
        contrato: alvo.contrato, codigoRainbow: ref.codigo, encontrado: true, descricao: ref.descricao || undefined,
        situacao: ref.situacao, fimVigencia: ref.ultimo_aditamento || undefined, diasParaFim: ref.dias_para_fim ?? undefined,
        ...(iPrincipal < 0 ? { semPrincipal: true } : {}), ...marca, empresas,
      })
    }
    fs.writeFileSync(saida, JSON.stringify({ dias, contratos, alertas }, null, 1), "utf8")
    console.log("PROGRESSO 3/3 pronto")
    const pend = contratos.flatMap(c => c.empresas).flatMap(e => e.pendencias)
    console.log(`Rainbow: ${contratos.length} contratos, ${contratos.reduce((n, c) => n + c.empresas.length, 0)} empresas, ${pend.length} pendências (${seg()} s)`)
  } catch (e) {
    console.log(`ALERTA: não foi possível ler o Rainbow (${e.message})`)
    // mantém o último dado bom e marca o alerta na Central
    execFileSync(process.execPath, [path.join(AQUI, "gravar-snapshot.mjs"), "rainbow", "--erro", e.message.slice(0, 120)], { stdio: "inherit" })
    process.exitCode = 1
  } finally {
    await sessao?.close().catch(() => {})
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv[2], process.argv.slice(3))
}
