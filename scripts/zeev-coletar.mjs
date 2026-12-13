// Coletor direto do Zeev (sem o Claude), refeito em 06/11/2026 sem Chrome: tudo por HTTP com a sessão
// salva (http.mjs do MCP do Zeev, pasta mcps.zeev da configuração). Tarefas pela API (assignments), solicitações pela API do Request
// tracking (instances, que já traz o link do relatório de cada uma) e o relatório pelo HTML que o servidor
// manda, lido sem navegador (lerRelatorioHtml: os valores vêm nos comandos FillValue da página).
// O Chrome só entra para logar quando a sessão vence, e como reserva se a página do relatório mudar.
// Só leitura.
//
// Uso: node scripts/zeev-coletar.mjs <saida.json> [--paginas N]
// Na primeira coleta (sem histórico) lê todas as páginas da lista para montar a memória; depois, até
// achar uma página só de solicitações conhecidas e fechadas. O formulário de cada compra/OS é lido uma vez
// (e as abertas de novo a cada coleta, para etapa, prazo e "com quem" não ficarem velhos).

import fs from "node:fs"
import path from "node:path"
import { execFileSync } from "node:child_process"
import { fileURLToPath, pathToFileURL } from "node:url"
import { processoDeCompra, processoIgnorado } from "../src/regras/zeev.ts"
import { escaparRegex, obterConfig, semAcento } from "../server/config.mjs"
import { medicao } from "./medir.mjs"
import { comLimite } from "./paralelo.mjs"

const AQUI = path.dirname(fileURLToPath(import.meta.url))
// pasta do MCP e endereço do Zeev: da configuração (ZEEV_MCP_DIR troca a pasta)
const dirMcp = () => process.env.ZEEV_MCP_DIR ?? obterConfig().mcps.zeev
const zeev = () => obterConfig().sistemas.zeev.replace(/\/+$/, "")
const DADOS = process.env.CENTRAL_DADOS ?? path.join(AQUI, "..", "dados")
const MAX_DETALHES = Number(process.env.ZEEV_DETALHES ?? 60) // relatórios por rodada (HTTP, ~3 s cada no servidor, 4 ao mesmo tempo)
const PAGINAS_DETALHE = 40 // reserva pelo Chrome: até quantas páginas do "Request tracking" procura a solicitação
const PAGINAS_MAX = 60 // teto da lista (30 por página)
const PARCIAL_A_CADA = 20 // grava o parcial a cada tantos relatórios lidos
// filtro da lista "Request tracking" (minhas solicitações); keyword procura pelo número
const FILTRO_LISTA = { reporttype: "myinstances", taskstatus: "S", operator: "Equal", filterCombo: "", codflowexecute: "", codtask: "", field: "", fieldvaluetext: "", fielddatasource: "", fieldvalue: "", responsible: "", codresponsible: "", requester: "", codrequester: "", flowstatus: "", flowresult: "", startbegin: "", startend: "", endbegin: "", endend: "", keyword: "" }

/** Link direto do relatório da solicitação (guardado na 1ª leitura; vale de uma sessão para outra). */
export const urlDireta = s => (new RegExp(`^${escaparRegex(zeev())}/2\\.0/audit\\?`).test(s?.url ?? "") ? s.url : "")

export const rcDe = texto => /\b(1\d{8})\b/.exec(String(texto ?? ""))?.[1] ?? ""
export const pepDe = texto => /\b\d{3}\s*-\s*[A-Z]\s*\.\s*\d{2}\.\d\.\d{5}(?:\.\d+)*/i.exec(String(texto ?? ""))?.[0].replace(/\s+/g, "") ?? ""
export const ehCompra = processoDeCompra
const dataBR = s => /(\d{2}\/\d{2}\/\d{4})/.exec(String(s ?? ""))?.[1] ?? ""

/**
 * Campos do formulário (texto da tela: rótulo numa linha, valor na seguinte).
 * Na RC CAPEX: "Descrição" (linhas de serviço, pode haver várias) e "Justificativa da solicitação".
 */
/** Versão da leitura do formulário: subiu, os já lidos com a regra antiga são relidos. */
// 3: formulário inteiro pela estrutura da página (blocos, tabelas, anexos) e etapas com quem/quando
export const VERSAO_FORMULARIO = 3

/**
 * Campos do formulário, no formato da tela do Zeev: "Rótulo:<TAB>valor" na mesma
 * linha; valor longo continua nas linhas seguintes (sem TAB). A tabela de itens da
 * RC ("Dados da compra") tem um cabeçalho com várias colunas separadas por TAB.
 */
export function camposDoFormulario(texto) {
  const ls = String(texto ?? "").split(/\r?\n/)
  const campos = new Map()
  let ultimo = null
  let itens = []
  for (let i = 0; i < ls.length; i++) {
    const partes = ls[i].split("\t")
    if (partes.length > 4 && partes.some(p => /^Descri[cç][aã]o$/i.test(p.trim()))) {
      // cabeçalho da tabela de itens: as linhas seguintes, até "Total", são os itens
      const iDesc = partes.findIndex(p => /^Descri[cç][aã]o$/i.test(p.trim()))
      for (let j = i + 1; j < ls.length && !/^Total/i.test(ls[j].trim()); j++) {
        // a linha do item vem com uma coluna a menos que o cabeçalho quando o "Cód. material" está vazio
        const cel = ls[j].split("\t").map(c => c.trim())
        const d = [cel[iDesc], cel[iDesc - 1]].find(c => c && !/^[\d.,\s]+$/.test(c) && !/^\d+\.\d+-/.test(c))
        if (d) itens.push(d)
      }
      ultimo = null
      continue
    }
    if (partes.length > 1) {
      const rotulo = partes[0].replace(/:\s*$/, "").trim()
      if (!campos.has(rotulo)) campos.set(rotulo, partes.slice(1).join(" ").trim())
      ultimo = rotulo
      continue
    }
    const t = ls[i].trim()
    // continuação de um valor longo (frase), não um rótulo sozinho ("Gestor", "Dados do Fornecedor")
    if (ultimo && t && (t.length > 45 || /\S:\s/.test(t))) campos.set(ultimo, `${campos.get(ultimo)}\n${t}`)
    else ultimo = null
  }
  itens = [...new Set(itens)]
  const campo = re => [...campos].find(([k]) => re.test(k))?.[1] ?? ""
  const justificativa = campo(/^Justificativa da solicita/i)
  const servicoOs = campo(/^Descri[cç][aã]o do servi[cç]o/i)
  const projetoOs = campo(/^Descri[cç][aã]o simplificada do projeto/i)
  const totalRc = campo(/^Total dos servi[cç]os/i) || campo(/^Total materiais/i)
  return {
    // do que se trata: na OS, o serviço a executar; na RC, a 1ª linha da justificativa (ou os itens)
    descritivo: servicoOs || justificativa.split("\n")[0] || itens.join("; ") || projetoOs,
    justificativa: servicoOs ? projetoOs : justificativa,
    itens: itens.join("; ") || undefined,
    empresa: campo(/^Nome da empresa/i).replace(/^\d+\s*-\s*/, ""),
    estimativa: campo(/^Estimativa de Custo/i) || (totalRc ? `R$ ${totalRc}` : ""),
    rcSap: campo(/^N[ºo°.]* da requisi[cç][aã]o no SAP/i).replace(/\D/g, ""),
    pepForm: campo(/^N[uú]mero do Projeto/i),
  }
}

/**
 * Roda no navegador, na página do relatório da solicitação: o formulário pela estrutura
 * (rótulo e valor em células próprias; valor longo inteiro, com as quebras de linha),
 * as tabelas com todas as colunas e as etapas com quem, quando e o resultado. O texto
 * da tela não serve: linha de continuação, campo vazio e título de bloco ficam iguais.
 * Precisa ser autocontida (vai para o page.evaluate). Também roda fora do navegador (06/11/2026):
 * lerRelatorioHtml passa o documento lido pelo linkedom, sem innerText (aí o texto vem do textContent,
 * com os espaços da indentação do HTML, que são limpos aqui).
 */
export function lerRelatorioNaPagina(doc = document, foraDoNavegador = false) {
  const txt = el => ((foraDoNavegador ? el?.textContent : el?.innerText ?? el?.textContent) ?? "").replace(/\r/g, "").replace(/[ \t]+\n/g, "\n").replace(/\n[ \t]+/g, "\n").replace(/[ \t]{2,}/g, " ").replace(/\n{3,}/g, "\n\n").trim()
  const valorDe = cel => {
    const arquivos = [...cel.querySelectorAll("a[href]")].map(a => ({ nome: (a.getAttribute("title") || a.textContent || "").trim(), url: (foraDoNavegador ? a.getAttribute("href") : a.href) || a.getAttribute("href") })).filter(a => a.nome)
    if (arquivos.length) return { valor: "", arquivos }
    // o input oculto tem o valor escolhido; o texto de um SELECT sem escolha lista todas as opções
    const inp = cel.querySelector("input[type=hidden][xname]")
    const div = cel.querySelector("div[xid]")
    const v = div && div.getAttribute("xtype") === "TEXTAREA" ? txt(div) : inp ? inp.value : txt(div ?? cel)
    return { valor: String(v ?? "").replace(/\r/g, "").trim() }
  }
  const raiz = doc.querySelector("#FormExecute") ?? doc
  const blocos = []
  const tabelas = []
  for (const t of raiz.querySelectorAll("table.form, table.form-custom")) {
    if (t.classList.contains("form-custom")) {
      const colunas = [...t.querySelectorAll("tr.header > td")].map(td => ({ chave: (td.getAttribute("column-name") ?? "").replace(/^col/, ""), rotulo: txt(td) }))
      // tabela padrão: célula pela coluna (column-name); tabela montada à mão (LPU da OS): pela posição
      const linhas = [...t.querySelectorAll("tr:not(.header)")].map(tr => colunas.map((c, i) => {
        const cel = c.chave ? [...tr.children].find(td => td.getAttribute("column-name") === `col${c.chave}`) : tr.children[i]
        return cel ? valorDe(cel) : { valor: "" }
      }))
      tabelas.push({ bloco: txt(t.querySelector("caption")), colunas, linhas })
    } else {
      const campos = [...t.querySelectorAll("tr[codgroup]")].map(tr => {
        const c0 = tr.querySelector("td.col0")
        const c1 = tr.querySelector("td.col1")
        if (!c0 || !c1) return null
        return { chave: (c1.querySelector("div[xid]")?.getAttribute("xid") ?? "").replace(/^div/, ""), rotulo: txt(c0).replace(/:\s*$/, ""), ...valorDe(c1) }
      }).filter(Boolean)
      blocos.push({ bloco: txt(t.querySelector("tr.group")), campos })
    }
  }
  // etapas: linha com o nome da tarefa (strong[title]) e o ícone de situação
  // (o subprocesso, SP02, vem com o nome dentro de um link)
  const etapas = [...doc.querySelectorAll("tr")].filter(tr => tr.children.length >= 6 && tr.children[0]?.tagName === "TD" && tr.children[0].querySelector("strong[title]")).map(tr => {
    const td = [...tr.children]
    const quando = cel => { const ds = cel?.querySelectorAll("div") ?? []; const d = [...ds].map(x => txt(x)).filter(Boolean); return d.length ? d.slice(-2).join(" ") : "" }
    const resultado = txt(td[4]?.querySelector("strong"))
    return {
      etapa: txt(td[0].querySelector("strong[title]")),
      inicio: quando(td[1]), fim: quando(td[2]),
      // em andamento: sem ícone de concluída e "Ongoing"; aí a 2ª data é o prazo
      concluida: /completed/i.test(td[3]?.querySelector("img")?.getAttribute("title") ?? "") || (!!resultado && !/ongoing|andamento|pendente/i.test(resultado)),
      atrasada: tr.classList.contains("text-error"),
      resultado, obs: txt(td[4]?.querySelector("span.muted")),
      pessoas: [...(td[5]?.querySelectorAll(".user-content") ?? [])].map(u => ({ nome: txt(u.querySelector("strong")), email: txt(u.querySelectorAll(".small")[0]), papel: txt(u.querySelectorAll(".small")[1]).split("\n")[0] })),
      resumo: txt(td[0].querySelector("#SubprocessResume")),
    }
  })
  return { blocos, tabelas, etapas }
}

/** Texto de uma string JavaScript entre aspas simples ('a\'b\nc' -> a'b + quebra + c; & -> &). */
export const desescapar = s => s.replace(/\\(u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|.)/g, (_, c) =>
  /^[ux]/.test(c) && c.length > 1 ? String.fromCharCode(parseInt(c.slice(1), 16)) : ({ n: "\n", r: "\r", t: "\t" })[c] ?? c)

/**
 * Comandos que a página do relatório roda para preencher o formulário (o HTML vem com os campos vazios):
 * FillValue('campo','valor'), FillValue('campo','código','texto') das listas e
 * fillValueFile('c','nome','arquivo','rótulo',..,'campo') dos anexos, na ordem. Exportado para teste.
 */
export function comandosDePreenchimento(html) {
  const STR = String.raw`'((?:[^'\\]|\\.)*)'`
  const re = new RegExp(String.raw`\b(FillValue|fillValueFile)\(\s*(${STR}(?:\s*,\s*${STR})*)\s*\)`, "g")
  return [...String(html).matchAll(re)].map(m => ({ fn: m[1], args: [...m[2].matchAll(new RegExp(STR, "g"))].map(a => desescapar(a[1])) }))
}

/**
 * Faz no documento o que esses comandos fazem na tela: valor no input oculto (inp<campo>) e o texto no
 * div<campo>. Tabela de várias linhas (mult): o número de linhas sai dos campos que só existem nela
 * (cada chamada é uma linha) e a linha modelo é copiada até lá. Campo que aparece em mais de uma tabela
 * (ex.: "Contrato" nos itens da LPU e nos de fora da LPU) percorre as linhas de uma e depois da outra.
 * Anexo vira o link do nome (/document/preview) e o "Download", como na tela.
 */
function preencher(doc, comandos) {
  const mult = el => { let t = el?.parentElement; while (t && !(t.tagName === "TABLE" && t.hasAttribute("mult"))) t = t.parentElement; return t }
  const chamadas = new Map()
  for (const { fn, args } of comandos) if (fn === "FillValue") chamadas.set(args[0], (chamadas.get(args[0]) ?? 0) + 1)
  // onde cada campo está antes de copiar linhas: o elemento e a tabela múltipla dele (ou nenhuma)
  const ondeEsta = new Map()
  for (const el of doc.querySelectorAll("[id^=div]")) {
    const campo = el.getAttribute("id").slice(3)
    if (!/^\d+$/.test(campo)) continue
    ondeEsta.set(campo, [...(ondeEsta.get(campo) ?? []), { el, tabela: mult(el) }])
  }
  // linhas de cada tabela múltipla
  const tabelas = new Map()
  for (const t of doc.querySelectorAll("table[mult]")) {
    const modelo = [...t.querySelectorAll("tr")].find(tr => !tr.classList.contains("header") && tr.querySelector("[id^=div]"))
    if (!modelo) continue
    const proprios = [...ondeEsta].filter(([, os]) => os.every(o => o.tabela === t)).map(([c]) => chamadas.get(c) ?? 0)
    const n = Math.max(1, ...proprios)
    const copia = modelo.cloneNode(true), linhas = [modelo]
    while (linhas.length < n) { const nova = copia.cloneNode(true); linhas.at(-1).after(nova); linhas.push(nova) }
    tabelas.set(t, linhas)
  }
  // células de cada campo, na ordem em que as chamadas as preenchem
  const celulas = new Map()
  const celulasDe = campo => {
    if (!celulas.has(campo)) celulas.set(campo, (ondeEsta.get(campo) ?? []).flatMap(({ el, tabela }) => tabela && tabelas.has(tabela)
      ? tabelas.get(tabela).map(tr => tr.querySelector(`[id="div${campo}"]`)?.closest("td")).filter(Boolean)
      : [el.closest("td") ?? el.parentElement]))
    return celulas.get(campo)
  }
  // contagem por tipo de comando: o FillValue e o fillValueFile do mesmo campo vão para a mesma linha;
  // campo fora de tabela chamado de novo escreve por cima (fica na última célula), como na tela
  const vezes = { FillValue: new Map(), fillValueFile: new Map() }
  const alvo = (campo, fn) => {
    const cs = celulasDe(campo)
    const n = vezes[fn].get(campo) ?? 0
    vezes[fn].set(campo, n + 1)
    return cs[Math.min(n, cs.length - 1)] ?? null
  }
  for (const { fn, args } of comandos) {
    if (fn === "FillValue") {
      const [campo, valor = "", texto] = args
      const td = alvo(campo, fn)
      if (!td) continue
      const inp = td.querySelector(`input[name="inp${campo}"]`)
      if (inp) { inp.setAttribute("value", valor); inp.value = valor }
      const div = td.querySelector(`[id="div${campo}"]`)
      // campo de arquivo: o link vem do fillValueFile; o FillValue só traz o caminho no servidor
      if (div && div.getAttribute("xtype") !== "FILE") div.textContent = texto ?? valor
    } else {
      const campo = args.at(-1), [c, nome, , rotulo = "Download"] = args
      const div = alvo(campo, fn)?.querySelector(`[id="div${campo}"]`)
      if (!div) continue
      const a = doc.createElement("a")
      a.setAttribute("href", `/document/preview/${nome}?c=${c}`)
      a.setAttribute("title", nome)
      a.textContent = nome
      const baixar = doc.createElement("a")
      baixar.setAttribute("href", `/document/download/${nome}?c=${c}`)
      baixar.textContent = rotulo
      div.append(a, baixar)
    }
  }
}

/**
 * O mesmo relatório, lido do HTML que o servidor manda (sem Chrome): o linkedom monta o documento e a
 * regra é a de lerRelatorioNaPagina. <br> vira quebra de linha (textContent não tem innerText) e o link
 * de anexo relativo fica completo. Também devolve o texto "da tela" (para o extrairDetalhe do MCP).
 */
export async function lerRelatorioHtml(html) {
  const { parseHTML } = await import("linkedom")
  // os valores vêm em comandos no fim da página (FillValue...), lidos do HTML original (antes de mexer nos espaços)
  const comandos = comandosDePreenchimento(html)
  // como o navegador: quebra de linha no código do HTML é só espaço; quem quebra a linha é o <br>
  // (só no texto entre as tags: o valor de um input oculto fica como veio)
  const { document } = parseHTML(String(html).replace(/>([^<]*)</g, (_, t) => `>${t.replace(/\s+/g, " ")}<`).replace(/<br\s*\/?>/gi, "\n"))
  preencher(document, comandos)
  const relatorio = lerRelatorioNaPagina(document, true)
  const abs = u => (u && u.startsWith("/") ? `${zeev()}${u}` : u)
  for (const x of [...relatorio.blocos.flatMap(b => b.campos), ...relatorio.tabelas.flatMap(t => t.linhas.flat())]) for (const a of x.arquivos ?? []) a.url = abs(a.url)
  // texto "da tela": um bloco por linha, células separadas por TAB
  for (const s of document.querySelectorAll("script, style, noscript")) s.remove()
  for (const el of document.querySelectorAll("div, p, tr, li, h1, h2, h3, h4, table, caption")) { el.before(document.createTextNode("\n")); el.append(document.createTextNode("\n")) }
  for (const el of document.querySelectorAll("td, th")) el.append(document.createTextNode("\t"))
  const texto = (document.body?.textContent ?? "").split("\n").map(l => l.replace(/[ \t]+/g, " ").trim()).filter(Boolean).join("\n")
  // número da solicitação no título ("Instance Report # 764424"): confere que é o relatório certo
  const numero = Number(/Instance Report #\s*(\d+)/.exec(String(html))?.[1]) || undefined
  return { relatorio, texto, numero }
}

const vazioOuZero = s => !s || /^[\s0.,]*$/.test(s)
const ehNumero = s => /^[\d.,\s]+$/.test(s ?? "")
const textoCel = c => c.valor || (c.arquivos ?? []).map(a => a.nome).join(", ")

/**
 * Formato guardado do formulário: sem o bloco interno "Variáveis", sem campo vazio,
 * sem linha vazia (ou só com zeros) e sem coluna vazia ou repetida. Arquivos viram a
 * lista de anexos.
 */
export function formularioGuardado({ blocos = [], tabelas = [] } = {}) {
  const anexos = []
  const anexar = (a, onde) => { if (!/^download$/i.test(a.nome) && !anexos.some(x => x.nome === a.nome)) anexos.push({ ...a, onde }) }
  const formulario = blocos.filter(b => !/^vari[aá]veis$/i.test(b.bloco)).map(b => {
    for (const c of b.campos) for (const a of c.arquivos ?? []) anexar(a, c.rotulo || b.bloco)
    return { bloco: b.bloco, campos: b.campos.filter(c => c.valor).map(({ chave, rotulo, valor }) => ({ chave, rotulo, valor })) }
  }).filter(b => b.campos.length)
  const saida = []
  for (const t of tabelas) {
    for (const l of t.linhas) for (const c of l) for (const a of c.arquivos ?? []) anexar(a, t.bloco || "Anexos")
    // tabela só de arquivo (Anexos Opcionais) já entrou nos anexos
    if (t.linhas.every(l => l.every(c => c.arquivos?.length || !c.valor))) continue
    let linhas = t.linhas.map(l => l.map(textoCel)).filter(l => l.some(v => !vazioOuZero(v)))
    // tabela de itens: linha sem nenhum número diferente de zero é a linha em branco do modelo
    // (a de "itens fora da LPU" guarda a lista de opções inteira como valor)
    const temValor = l => l.some(v => ehNumero(v) && !vazioOuZero(v))
    if (linhas.some(l => l.some(ehNumero))) linhas = linhas.filter(temValor)
    if (!linhas.length) continue
    // coluna vazia, ou repetida (Qtde de material e de serviço com o mesmo valor), sai
    const usadas = t.colunas.map((c, i) => linhas.some(l => l[i])
      && !t.colunas.some((d, j) => j < i && d.rotulo === c.rotulo && linhas.every(l => l[j] === l[i])))
    saida.push({ bloco: t.bloco, colunas: t.colunas.filter((_, i) => usadas[i]), linhas: linhas.map(l => l.filter((_, i) => usadas[i])) })
  }
  return { formulario, tabelas: saida, anexos }
}

/** "10/14/2026 4:41:48 PM" (relatório em en-US) -> "2026-10-14 16:41"; sem AM/PM, dia/mês. */
export function dataHoraEtapa(s) {
  const m = /(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::\d{2})?\s*([AP]M)?)?/i.exec(String(s ?? ""))
  if (!m) return ""
  const [, a, b, ano, h, min, ap] = m
  const [mes, dia] = ap || !h ? [a, b] : [b, a]
  let hora = Number(h ?? 0)
  if (ap) hora = (hora % 12) + (/pm/i.test(ap) ? 12 : 0)
  return `${ano}-${mes.padStart(2, "0")}-${dia.padStart(2, "0")}${h ? ` ${String(hora).padStart(2, "0")}:${min}` : ""}`
}

/** Etapas guardadas: datas em aaaa-mm-dd hh:mm; na etapa aberta a 2ª data é o prazo. */
export const etapasGuardadas = etapas => (etapas ?? []).map(e => ({
  etapa: e.etapa, inicio: dataHoraEtapa(e.inicio) || undefined,
  ...(e.concluida ? { fim: dataHoraEtapa(e.fim) || undefined } : { prazo: dataHoraEtapa(e.fim) || undefined, aberta: true }),
  ...(e.atrasada ? { atrasada: true } : {}),
  resultado: e.resultado || undefined, obs: e.obs || undefined,
  quem: (e.pessoas ?? []).map(p => p.nome).filter(Boolean).join(", ") || undefined,
  // e-mail de quem está na etapa: a cobrança da OS parada vai direto para ele
  emails: (e.pessoas ?? []).map(p => p.email).filter(m => /@/.test(m ?? "")).join("; ") || undefined,
  papel: [...new Set((e.pessoas ?? []).map(p => p.papel).filter(Boolean))].join(", ") || undefined,
  resumo: e.resumo || undefined,
}))

/** Campos derivados do formulário estruturado (os mesmos de camposDoFormulario, sem corte). */
export function resumoDoFormulario({ formulario = [], tabelas = [] }) {
  const campos = formulario.flatMap(b => b.campos)
  const campo = re => campos.find(c => re.test(c.rotulo) && c.valor)?.valor ?? ""
  const tabItens = tabelas.find(t => t.colunas.some(c => /^Descri[cç][aã]o$/i.test(c.rotulo))) ?? tabelas.find(t => /itens da lpu/i.test(t.bloco))
  const iDesc = tabItens ? tabItens.colunas.findIndex(c => /^(Descri[cç][aã]o|Item)$/i.test(c.rotulo)) : -1
  const itens = iDesc >= 0 ? [...new Set(tabItens.linhas.map(l => l[iDesc]).filter(Boolean))] : []
  const justificativa = campo(/^Justificativa da solicita/i)
  const servicoOs = campo(/^Descri[cç][aã]o do servi[cç]o/i)
  const projetoOs = campo(/^Descri[cç][aã]o simplificada do projeto/i)
  const totalRc = campo(/^Total dos servi[cç]os/i) || campo(/^Total materiais/i)
  return {
    descritivo: servicoOs || justificativa.split("\n")[0] || itens.join("; ") || projetoOs,
    justificativa: servicoOs ? projetoOs : justificativa,
    itens: itens.join("; ") || undefined,
    empresa: campo(/^Nome da empresa/i).replace(/^\d+\s*-\s*/, ""),
    estimativa: campo(/^Estimativa de Custo/i) || (totalRc ? `R$ ${totalRc}` : ""),
    rcSap: (campo(/^N[ºo°.]* da requisi[cç][aã]o no SAP/i) || campo(/^N[uú]mero da RC/i)).replace(/\D/g, ""),
    pepForm: campo(/^N[uú]mero do Projeto/i),
  }
}

/**
 * Data da última movimentação do processo: a mais recente das etapas do relatório
 * (navegador em en-US: "10/7/2026" = 7 de outubro). Devolve aaaa-mm-dd ou "".
 */
const datasEtapas = etapas => (etapas ?? []).flatMap(e =>
  [...String(e.texto ?? "").matchAll(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/g)].map(([, m, d, a]) => `${a}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`)).sort()
export const ultimaDataEtapas = etapas => datasEtapas(etapas).at(-1) ?? ""
/** Abertura = início da primeira etapa ("Realizar solicitação"), em dd/mm/aaaa como a do cartão. */
export const primeiraDataEtapas = etapas => { const p = datasEtapas(etapas)[0]; return p ? p.split("-").reverse().join("/") : "" }

/** Processos que a aba Zeev não mostra (pedido do usuário): não vale abrir o relatório deles. */
export const ignorado = processoIgnorado

/**
 * Fora da coleta (pedido do usuário, 23/10/2026): as OS das empresas de zeev.empresasFora da configuração,
 * seja como contratada (formulário) ou com a etapa com ela (cartão). Não são lidas nem guardadas.
 */
let fora = { chave: null, re: null }
function empresasFora() {
  const lista = obterConfig().zeev?.empresasFora ?? []
  const chave = lista.join("|")
  if (fora.chave !== chave) fora = { chave, re: lista.length ? new RegExp(lista.map(n => escaparRegex(semAcento(n))).join("|"), "i") : null }
  return fora.re
}
export const foraDaColeta = s => !!empresasFora()?.test(semAcento([s?.comQuem, s?.empresa, ...Object.values(s?.dados ?? {}),
  ...(s?.formulario ?? []).flatMap(b => b.campos.map(c => c.valor))].join(" ")))

/** Processos cujo formulário a coleta lê (uma vez por solicitação): compras e OS. */
export const temFormulario = processo => ehCompra(processo) || /ordem de servi[cç]o|\bOS\b/i.test(processo ?? "")

/**
 * "11/9/2026" (M/D/AAAA da API em en-US) -> "09/11/2026"; vazio fica vazio. A API segue o idioma do
 * pedido: se a 1ª parte passa de 12 a data já veio dia/mês (sessão em português) e fica como está.
 */
export const dataDaApi = s => {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(String(s ?? ""))
  if (!m) return ""
  const [d, mes] = Number(m[1]) > 12 ? [m[1], m[2]] : [m[2], m[1]]
  return `${d.padStart(2, "0")}/${mes.padStart(2, "0")}/${m[3]}`
}

/**
 * Lista do Request tracking página a página: continua enquanto a página tiver solicitação nova, aberta
 * ou que mudou de situação desde a coleta anterior (as 3 primeiras sempre). Sem histórico, lê tudo.
 * Exportado para teste.
 */
export function continuarLista(pagina, numeroDaPagina, conhecidas, temHistorico) {
  if (!temHistorico || numeroDaPagina <= 3) return true
  return pagina.some(c => {
    const h = conhecidas.get(String(c.numero))
    return !h || /ongoing|andamento/i.test(c.situacao ?? "") || (h.situacao ?? "") !== (c.situacao ?? "")
  })
}

/**
 * Item da API do Request tracking (/api/internal/bpms/1.0/instances) no formato do cartão que a tela
 * dava (extrairSolicitacoes): a tela mostra o processo em maiúsculas e sem a versão; os "Campo: valor"
 * vêm do resume (HTML). Traz também o link direto do relatório. Exportado para teste.
 */
export function cartaoDaApi(i) {
  const [, nome = i.serviceorflowname ?? "", versao = ""] = /^(.*?)\s+v\.\s*(\d+)\s*$/i.exec(i.serviceorflowname ?? "") ?? []
  const dados = {}
  for (const parte of String(i.resume ?? "").split(/<\/?br\s*\/?>/i)) {
    const t = parte.replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").trim()
    const m = /^([^:]{2,40}):\s*(.*)$/.exec(t)
    if (m) dados[m[1].trim()] = m[2].trim()
  }
  return {
    numero: Number(i.c), processo: nome.trim().toLocaleUpperCase("pt-BR"), versao, dados,
    // a API às vezes responde em português ("Em andamento"); a tela (e o histórico gravado) é "Ongoing"
    situacao: /^em andamento$/i.test(i.status ?? "") ? "Ongoing" : i.status || i.flowresult || "", atividade: i.tasktitle || "",
    // vários responsáveis: a tela mostrava "NOME , +N"
    responsavel: (i.taskresponsible || "") + (Number(i.taskcountresponsible) > 1 ? ` , +${Number(i.taskcountresponsible) - 1}` : ""),
    prazo: dataDaApi(i.taskexpires), link: i.link || "",
  }
}

/**
 * Teto de solicitações da memória conferidas por rodada (08/12/2026): cada uma custa uma busca pelo
 * número na API da lista (a mesma do peloHtml), então no máximo 30 por coleta, a mais antiga primeiro;
 * as que sobram ficam para a rodada seguinte.
 */
export const MAX_CONFERIR = 30

/**
 * Da memória, as que precisam ter a situação conferida nesta rodada (08/12/2026): em andamento (ou de
 * situação desconhecida) e que não vieram nas páginas lidas da lista, a vista há mais tempo primeiro.
 * Sem isso a solicitação aberta antiga, que já saiu das páginas recentes, ficava "Ongoing" para sempre.
 * Os processos que a aba Zeev esconde (OPA) entram também: a busca é barata e eles contam em outras telas.
 * As de situação desconhecida vão depois das em andamento (a que nunca é achada não toma o teto das outras)
 * e deixam de ser procuradas depois de DIAS_PROCURAR_DESCONHECIDA dias assim.
 */
export const DIAS_PROCURAR_DESCONHECIDA = 30
export function paraConferir(historico, vistas, max = MAX_CONFERIR, hoje = new Date().toISOString().slice(0, 10)) {
  const corte = new Date(Date.parse(hoje) - DIAS_PROCURAR_DESCONHECIDA * 86400000).toISOString().slice(0, 10)
  const desconhecida = h => !!h.situacaoDesconhecidaDesde
  return (historico ?? [])
    .filter(h => (desconhecida(h) ? h.situacaoDesconhecidaDesde >= corte : h.aberta !== false) && !vistas.has(String(h.id)) && !foraDaColeta(h))
    .sort((a, b) => Number(desconhecida(a)) - Number(desconhecida(b)) || (a.ultimaVez ?? "").localeCompare(b.ultimaVez ?? "") || Number(a.id) - Number(b.id))
    .slice(0, max)
}

/** Situação de hoje (cartão achado pela busca do número) por cima da guardada na memória (08/12/2026). */
export function aplicarSituacao(s, cartao) {
  const n = solicitacao(cartao)
  Object.assign(s, { situacao: n.situacao, aberta: n.aberta, etapa: n.etapa, comQuem: n.comQuem, prazo: n.prazo })
  if (urlDireta(n)) s.url = n.url
  delete s.situacaoDesconhecidaDesde
  delete s.situacaoAnterior
  return s
}

export function solicitacao(s) {
  const dados = s.dados ?? {}
  const texto = Object.values(dados).join(" ")
  // o cartão traz "Solicitante" e "Data da solicitação"; o título é o primeiro campo que não é nenhum dos dois
  const titulo = Object.entries(dados).find(([k]) => !/solicitante|^data/i.test(k))?.[1] ?? ""
  return {
    id: String(s.numero), processo: s.processo, titulo: titulo || s.processo,
    // "Ongoing" é a única situação em andamento; as outras são finais (Concluído, Aprovado, Cancelado...)
    situacao: s.situacao, aberta: /ongoing|andamento/i.test(s.situacao ?? ""),
    etapa: s.atividade || s.situacao, comQuem: s.responsavel, prazo: dataBR(s.prazo),
    aberturaEm: dataBR(Object.entries(dados).find(([k]) => /^data/i.test(k))?.[1] ?? ""),
    rc: rcDe(texto), pep: pepDe(texto), cc: "", dados,
    // link direto do relatório quando veio da API; senão a lista (o link sai da 1ª leitura do relatório)
    url: urlDireta({ url: s.link }) || `${zeev()}/report/my`,
  }
}

function anterior() {
  try { return JSON.parse(fs.readFileSync(path.join(DADOS, "integracoes", "zeev", "ultimo.json"), "utf8")) } catch { return null }
}

async function main(saida, args) {
  // medição por etapa (C1, 13/12/2026): conta os pedidos do http.mjs do MCP pelo fetch e as esperas pelos timers
  const m = medicao()
  m.envolverFetch()
  m.envolverTimers()
  const ant = anterior()
  const temHistorico = (ant?.historico?.length ?? 0) > 0
  const paginasPedidas = Number(args[args.indexOf("--paginas") + 1]) || 0
  const imp = f => import(pathToFileURL(path.join(dirMcp(), f)).href)
  const [{ normalizarTarefa, ordemDatas }, { extrairDetalhe, regexNumero }, http] = await m.etapa("carregar_mcp", () => Promise.all([imp("tarefas.mjs"), imp("consultas.mjs"), imp("http.mjs")]))
  // Chrome: só como reserva (página do relatório que o leitor de HTML não entendeu)
  let sessao = null
  const chrome = async () => (sessao ??= await m.etapa("chrome_carregar", () => imp("session.mjs")))

  /** Reserva pelo Chrome: o relatório renderizado (o caminho antigo, só para quem o HTML não deu). */
  const pelaTela = async s => m.etapa("relatorio_chrome", async () => {
    const ses = await chrome()
    const p = await ses.novaPagina()
    m.envolverMetodo(p, "waitForTimeout", { tipo: () => "chrome_waitForTimeout", comoEspera: true })
    try {
      const ler = async () => {
        await p.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {})
        await p.locator("#FormExecute, table.form").first().waitFor({ timeout: 10000 }).catch(() => p.waitForTimeout(1500))
        const [texto, relatorio] = await Promise.all([p.locator("body").innerText(), p.evaluate(lerRelatorioNaPagina)])
        return { ...extrairDetalhe(texto), relatorio, url: p.url() }
      }
      if (urlDireta(s)) {
        await ses.irPara(p, urlDireta(s))
        if (await p.getByText(new RegExp(`Instance Report #[ ]*${s.id}(?![0-9])`)).first().waitFor({ timeout: 20000 }).then(() => true, () => false)) return await ler()
      }
      await ses.irPara(p, `${zeev()}/report/my`)
      await p.getByText(/instances found/).first().waitFor({ timeout: 30000 })
      const linha = () => p.getByRole("button", { name: regexNumero(Number(s.id)) }).first()
      for (let k = 0; k < PAGINAS_DETALHE && !(await linha().count()); k++) {
        const mais = p.getByText("Load more", { exact: true }).filter({ visible: true }).first()
        if (!(await mais.count()) || !(await mais.click({ timeout: 10000 }).then(() => true, () => false))) break
        await p.waitForTimeout(1500)
      }
      if (!(await linha().count())) throw new Error(`Solicitação ${s.id} não encontrada em Request tracking`)
      await ses.abrirComRecarga(p, () => linha().click(), "text=Instance Report", /\/2\.0\/audit/)
      return await ler()
    } finally { await p.close().catch(() => {}) }
  })

  /** Relatório pelo HTML (sem Chrome). null quando a página não veio como esperado (aí vai a reserva). */
  /** A API da lista procura pelo número: o item dela (com a situação e o link do relatório) ou undefined. */
  const procurarPeloNumero = async id => m.etapa("busca_pelo_numero", async () => {
    const r = (await http.apiGet("instances", { pagenumber: 1, ...FILTRO_LISTA, keyword: id }))?.success
    return (r?.itens ?? []).find(i => String(i.c) === String(id))
  })
  // solicitações só da memória (fora das páginas lidas)
  const memoria = new Set()
  const tentadas = new Set() // busca pelo número já feita nesta rodada (achada ou não): não repete
  const conferir = async s => {
    tentadas.add(s.id)
    const achada = await procurarPeloNumero(s.id)
    if (achada) aplicarSituacao(s, cartaoDaApi(achada))
    return achada
  }
  const peloHtml = async s => {
    // sem o link guardado (solicitação antiga da memória): a API da lista procura pelo número e devolve o link;
    // da memória e ainda não conferida (08/12/2026): a mesma busca traz também a situação de hoje
    if (!tentadas.has(s.id) && (!urlDireta(s) || memoria.has(s.id))) {
      const achada = memoria.has(s.id) ? await conferir(s) : await procurarPeloNumero(s.id)
      if (achada?.link) s.url = achada.link
    }
    const url = urlDireta(s)
    if (!url) return null
    const pagina = await m.etapa("relatorio_baixar", () => http.html(url))
    const { relatorio, texto, numero } = await m.etapa("relatorio_ler_html", () => lerRelatorioHtml(pagina))
    // a página certa: o número no título (solicitação que nunca andou, como "INSERIDO", não tem etapa nenhuma)
    if (numero !== Number(s.id)) return null
    return { ...extrairDetalhe(texto), relatorio, url }
  }

  let tEtapa = Date.now()
  const etapa = nome => { const ms = Date.now() - tEtapa; console.log(`ETAPA ${nome} ${ms}`); m.marcar(nome, ms); tEtapa = Date.now() } // tempo por etapa (painel de saúde)
  let pelaReserva = 0
  try {
    console.log("PROGRESSO 0/3 tarefas")
    const brutas = []
    for (let pg = 1; pg <= 20; pg++) {
      const r = (await http.apiGet("assignments", { pagenumber: pg, simulation: "N", reporttype: "mytasks", taskstatus: "S", operator: "Equal", sortdirection: "ASC" }))?.success
      brutas.push(...(r?.itens ?? []))
      if (!r?.hasmoreitens) break
    }
    // a ordem dia/mês vale para o lote todo: uma data com dia > 12 decide as ambíguas
    const ordem = ordemDatas(brutas.flatMap(i => [i.dts, i.dte]))
    const tarefas = brutas.map(i => normalizarTarefa(i, ordem))
    etapa("tarefas")

    console.log("PROGRESSO 1/3 solicitações")
    const jaLidas = new Map((ant?.historico ?? []).map(h => [h.id, h]))
    const cartoes = []
    for (let pg = 1; pg <= (paginasPedidas || PAGINAS_MAX); pg++) {
      const r = (await http.apiGet("instances", { pagenumber: pg, ...FILTRO_LISTA }))?.success
      if (!Array.isArray(r?.itens)) throw new Error("a lista de solicitações veio sem itens")
      const pagina = r.itens.map(cartaoDaApi)
      cartoes.push(...pagina)
      if (!r.hasmoreitens || (!paginasPedidas && !continuarLista(pagina, pg, jaLidas, temHistorico))) break
      if (pg % 5 === 0) console.log(`PROGRESSO 1/3 solicitações (${pg} páginas)`)
    }
    if (!cartoes.length) throw new Error("nenhuma solicitação na lista")
    etapa("solicitacoes")

    // o cartão de hoje ou o que já se sabia dela (contratada no formulário) decide o que fica de fora
    const solicitacoes = cartoes.map(solicitacao).filter(s => !foraDaColeta(s) && !foraDaColeta(jaLidas.get(s.id)))
    // o link do relatório que a coleta antiga guardou vale quando a API não trouxe
    for (const s of solicitacoes) if (!urlDireta(s) && urlDireta(jaLidas.get(s.id))) s.url = jaLidas.get(s.id).url
    const falhouDeVez = h => h?.detalheErro && !/fora das p[aá]ginas recentes/.test(h.detalheErro)
    // candidatas: as lidas agora e as que só estão na memória (antigas, fora das páginas desta coleta)
    const lidasAgora = new Set(solicitacoes.map(s => s.id))
    const daMemoria = (ant?.historico ?? []).filter(h => !lidasAgora.has(h.id) && !foraDaColeta(h)).map(h => ({ ...h }))
    for (const h of daMemoria) memoria.add(h.id)
    // em andamento na memória e fora das páginas lidas (08/12/2026): a busca pelo número traz a situação de
    // hoje (até MAX_CONFERIR por rodada, a vista há mais tempo primeiro); a que não der para conferir por
    // 7 dias a memória marca como de situação desconhecida (juntarHistoricoZeev) e ela sai do andamento
    const revistas = []
    const aConferir = paraConferir(daMemoria, lidasAgora)
    const fimConferir = m.inicio("conferir_memoria")
    // 4 ao mesmo tempo, como os relatórios (C2, 13/12/2026: uma por vez eram cerca de 78% da rodada); a ordem fica a da lista
    const conferidas = await comLimite(aConferir, 4, conferir)
    conferidas.forEach((r, i) => {
      const s = aConferir[i]
      if (r.erro) console.log(`  #${s.id}: situação não conferida (${r.erro.message})`)
      else if (r.valor && !foraDaColeta(s)) revistas.push(s)
    })
    fimConferir()
    m.anotar("conferidas_memoria", aConferir.length)
    if (aConferir.length) console.log(`Zeev: ${revistas.length} de ${aConferir.length} solicitação(ões) da memória com a situação conferida (${revistas.filter(s => s.aberta === false).length} já fechada(s))`)
    const faltaForm = s => temFormulario(s.processo) && (jaLidas.get(s.id)?.formularioV ?? 0) < VERSAO_FORMULARIO
    // sem data: lê uma vez; já lida e sem mudar de situação (ex.: nunca andou, sem etapa) não volta a cada coleta
    const faltaData = s => { const h = jaLidas.get(s.id); if (h?.detalheLido && (h.situacao ?? "") === (s.situacao ?? "")) return false; return !h?.ultimaAtualizacao || !(s.aberturaEm || h?.aberturaEm) }
    // compra/OS em andamento: relê a cada coleta (barato sem Chrome) para etapa, prazo e "com quem" do dia
    const emAndamento = s => temFormulario(s.processo) && s.aberta !== false && lidasAgora.has(s.id)
    const prioridade = s => (faltaForm(s) ? 3 : 0) + (emAndamento(s) ? 2 : 0) + (/ordem de servi/i.test(s.processo ?? "") ? 1 : 0)
    const faltam = [...solicitacoes, ...daMemoria]
      .filter(s => !ignorado(s.processo) && (faltaForm(s) || faltaData(s) || emAndamento(s)) && !falhouDeVez(jaLidas.get(s.id)))
      .sort((a, b) => prioridade(b) - prioridade(a) || Number(b.id) - Number(a.id)).slice(0, MAX_DETALHES)
    const daMemoriaLidas = []
    // na saída: as da lista e as da memória lidas ou conferidas nesta rodada (cada uma uma vez)
    const paraGravar = () => [...solicitacoes, ...[...new Set([...revistas, ...daMemoriaLidas])].filter(s => !foraDaColeta(s))]
    const saidaTarefas = tarefas.map(t => ({ id: String(t.numero), processo: t.processo, titulo: t.tarefa, desde: t.inicio, prazo: t.prazo, atrasada: t.atrasada, solicitante: t.solicitante, url: t.link }))
    // grava o que já leu de tempos em tempos: se a coleta cair no meio, nada se perde
    const gravarParcial = () => {
      const fim = m.inicio("gravar_parcial")
      try {
        fs.writeFileSync(saida, JSON.stringify({ solicitacoes: paraGravar(), tarefas: saidaTarefas }, null, 1), "utf8")
        execFileSync(process.execPath, [path.join(AQUI, "gravar-snapshot.mjs"), "zeev", saida], { stdio: "inherit" })
      } finally { fim() }
    }
    console.log(`PROGRESSO 2/3 formulários de compra e OS (${faltam.length})`)
    let feitos = 0
    const lerUma = async s => {
      const fimUma = m.inicio("relatorio_um_inteiro")
      try {
        let d = await peloHtml(s).catch(e => { console.log(`  #${s.id}: HTML não veio (${e.message})`); return null })
        if (!d) { console.log(`  #${s.id}: pelo Chrome (${urlDireta(s) ? "o HTML não trouxe o relatório certo" : "sem o link do relatório"})`); d = await pelaTela(s); pelaReserva++ }
        s.ultimaAtualizacao = ultimaDataEtapas(d.etapas) || undefined
        s.aberturaEm = s.aberturaEm || jaLidas.get(s.id)?.aberturaEm || primeiraDataEtapas(d.etapas)
        if (temFormulario(s.processo)) {
          // formulário pela estrutura da página; se ela não vier (layout mudou), o texto da tela
          const g = formularioGuardado(d.relatorio)
          const f = g.formulario.length ? resumoDoFormulario(g) : camposDoFormulario(d.formulario)
          s.rc = f.rcSap || s.rc || rcDe(d.mensagens) || jaLidas.get(s.id)?.rc || ""
          s.pep = s.pep || f.pepForm || pepDe(d.formulario)
          const { rcSap: _r, pepForm: _p, ...resto } = f
          Object.assign(s, resto)
          if (g.formulario.length) Object.assign(s, g)
          s.etapasZeev = etapasGuardadas(d.relatorio?.etapas)
          s.etapaLida = s.etapa
          s.formularioV = VERSAO_FORMULARIO
        }
        if (/\/2\.0\/audit/.test(d.url ?? "")) s.url = d.url
        s.detalheLido = true
        delete s.detalheErro
        // a contratada só aparece no formulário: se for de quem fica de fora, não entra na saída
        if (foraDaColeta(s)) { const i = solicitacoes.indexOf(s); if (i >= 0) solicitacoes.splice(i, 1) }
        else if (!lidasAgora.has(s.id)) daMemoriaLidas.push(s)
      } catch (e) {
        if (/não encontrada/i.test(e.message)) s.detalheErro = `não achada nas ${PAGINAS_DETALHE} páginas do Zeev`
        console.log(`  formulário #${s.id} não abriu: ${e.message}`)
      }
      fimUma()
      if (++feitos % 5 === 0) console.log(`PROGRESSO 2/3 formulários de compra e OS (${feitos}/${faltam.length})`)
      if (feitos % PARCIAL_A_CADA === 0 && feitos < faltam.length) gravarParcial()
    }
    // 4 ao mesmo tempo (a fila do http.mjs segura o resto); a reserva pelo Chrome é uma de cada vez
    let i = 0
    await Promise.all(Array.from({ length: Math.min(4, faltam.length) }, async () => { while (i < faltam.length) await lerUma(faltam[i++]) }))
    m.anotar("relatorios", feitos)
    m.anotar("relatorios_chrome", pelaReserva)
    m.anotar("solicitacoes_lista", cartoes.length)
    if (pelaReserva) console.log(`ALERTA: Zeev: ${pelaReserva} relatório(s) lido(s) pelo Chrome (a página do relatório pode ter mudado; ver o leitor de HTML)`)
    etapa("formularios")

    fs.writeFileSync(saida, JSON.stringify({ solicitacoes: paraGravar(), tarefas: saidaTarefas }, null, 1), "utf8")
    console.log("PROGRESSO 3/3 pronto")
    console.log(`Zeev: ${saidaTarefas.length} tarefas, ${solicitacoes.length} solicitações lidas (${solicitacoes.filter(s => s.rc).length} com RC), ${feitos} relatórios (${feitos - pelaReserva} sem Chrome)${http.logins ? `, ${http.logins} login(s) pelo Chrome` : ""}`)
  } catch (e) {
    const login = /login|sess[aã]o|token/i.test(e.message)
    console.log(`ALERTA: ${login ? `sessão do Zeev vencida: rode node login-manual.mjs em ${dirMcp()}` : `não foi possível ler o Zeev (${e.message})`}`)
    // mantém o último dado bom e marca o alerta na Central
    execFileSync(process.execPath, [path.join(AQUI, "gravar-snapshot.mjs"), "zeev", "--erro", login ? "sem login" : e.message.slice(0, 120)], { stdio: "inherit" })
    process.exitCode = 1
  } finally {
    // a sessão renovada (cookies novos) volta para o arquivo; o Chrome, se abriu, fecha
    try { http.salvar() } catch { /* fica a antiga */ }
    if (sessao) await m.etapa("chrome_fechar", () => sessao.fechar().catch(() => {}))
    m.anotar("logins_chrome", http.logins)
    m.imprimir()
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv[2], process.argv.slice(3))
}
