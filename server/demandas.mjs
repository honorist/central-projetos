// Sistema de demandas do contrato fixo (nome em demandas.nome, endereço em sistemas.demandas) na Central:
// renovação automática da Cloudflare pelo Outlook (cloudflare-auto.mjs do MCP, na coleta e na criação);
// botão "Entrar" como plano B (abre o login-manual.mjs do MCP numa janela visível: o usuário digita
// e-mail, código da Cloudflare e a senha do sistema), estado da sessão, teste da senha do cofre,
// criação de demanda (só pela tela, depois da confirmação) e vínculo demanda -> projeto da Central.
// O cliente da API é o do MCP de demandas (mcps.demandas; um cliente só para o MCP e para a Central).

import { spawn } from "node:child_process"
import fs from "node:fs/promises"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { gravarAtomico } from "./armazem.mjs"
import { obterConfig } from "./config.mjs"

/**
 * Pasta do cliente do MCP de demandas: DEMANDAS_MCP_DIR; na nuvem, sem ela, <CENTRAL_LOCAL>/mcp-demandas (o mesmo
 * padrão do servidor em Rust); no PC, mcps.demandas da configuração.
 */
export function pastaMcpDemandas(env = process.env, plataforma = process.platform) {
  if (env.DEMANDAS_MCP_DIR) return env.DEMANDAS_MCP_DIR
  if (plataforma !== "win32" && env.CENTRAL_LOCAL) return path.join(env.CENTRAL_LOCAL, "mcp-demandas")
  return obterConfig().mcps.demandas
}
export const DIR_MCP_DEMANDAS = pastaMcpDemandas()
/** Fora do Windows (nuvem) o cliente não renova a Cloudflare pelo Outlook do PC: a tarefa do Outlook na nuvem renova. */
const semRenovar = (plataforma = process.platform) => (plataforma === "win32" ? {} : { renovar: false })
const nomeDemandas = () => obterConfig().demandas.nome

const importarPadrao = async () => {
  const [cliente, demandas] = await Promise.all([
    import(pathToFileURL(path.join(DIR_MCP_DEMANDAS, "cliente.mjs")).href),
    import(pathToFileURL(path.join(DIR_MCP_DEMANDAS, "demandas.mjs")).href),
  ])
  return { ...cliente, ...demandas }
}

/** Credencial do cofre (cofre.ambiente("demandas"), que o servidor passa em cada chamada). */
const credDe = env => () => (env?.DEMANDAS_USER && env?.DEMANDAS_PASS ? { usuario: env.DEMANDAS_USER, senha: env.DEMANDAS_PASS } : {})

/** Pedido ao Claude (sem ferramentas) para reescrever o escopo de uma demanda de automação. Só texto. */
export function pedidoMelhorar({ titulo, tipo, sistema, descricao, informacoes = [], projeto = "" }) {
  const { empresa, demandas } = obterConfig()
  const fabrica = empresa.local ? `fábrica de celulose de ${empresa.local}` : "fábrica de celulose"
  return [
    `Reescreva a DESCRIÇÃO de uma demanda de automação industrial para a ${demandas.nomeCompleto || demandas.nome} (contrato fixo da ${empresa.nome}, ${fabrica}), para que ela consiga orçar as horas e executar sem precisar perguntar de novo.`,
    "Regras:",
    "- Português do Brasil, tom técnico, formal e objetivo. Texto puro (o campo do sistema não tem formatação): títulos de seção em MAIÚSCULAS, itens com '-' ou numerados.",
    `- Seções, nesta ordem: OBJETIVO; ESCOPO (itens numerados, cada um com o que fazer e o resultado esperado); DADOS E ENTRADAS FORNECIDOS PELA ${empresa.nome.toUpperCase()}; ENTREGÁVEIS; FORA DO ESCOPO; PREMISSAS E PONTOS A CONFIRMAR.`,
    `- Use só os fatos do texto abaixo. NÃO invente quantidades, tags, faixas, cartões, datas, nomes ou valores; o que faltar escreva como '[a informar pela ${empresa.nome}]'.`,
    "- Nunca cite valores financeiros. Não use travessão nem emoji. No máximo 7000 caracteres.",
    "- Devolva só a descrição nova, sem comentários antes ou depois.",
    "",
    `Título: ${titulo ?? ""}`,
    `Tipo: ${tipo ?? ""}`,
    `Sistema/TAG: ${sistema ?? ""}`,
    projeto ? `Projeto na ${empresa.nome}: ${projeto}` : "",
    "",
    "Descrição atual (ou rascunho do usuário):",
    String(descricao ?? "").slice(0, 8000),
    informacoes.length ? `\nInformações já registradas pela ${demandas.nome} na demanda:` : "",
    ...informacoes.map(i => `- ${i.texto}`),
  ].filter(l => l !== "").join("\n")
}

export function criarDemandas({ spawnar = spawn, importar = importarPadrao, dirMcp = DIR_MCP_DEMANDAS, dados = null, perguntar = null } = {}) {
  let janela = null

  /** Abre a janela de login (uma de cada vez). */
  function entrar() {
    if (janela) return { jaAberto: true }
    const p = spawnar(process.execPath, [path.join(dirMcp, "login-manual.mjs")], { cwd: dirMcp, stdio: "ignore", windowsHide: false })
    janela = p
    const fechar = () => { if (janela === p) janela = null }
    p.on?.("exit", fechar)
    p.on?.("error", fechar)
    return { iniciado: true }
  }

  async function sessao(env) {
    const m = await importar()
    const temSenha = !!(env?.DEMANDAS_USER && env?.DEMANDAS_PASS)
    if (!m.lerSessaoArquivo()) return { cloudflare: "sem", sistema: temSenha ? "ok" : "sem-senha" }
    try {
      // sem renovar: a tela só mostra o estado; quem renova a Cloudflare (código pelo Outlook) é a coleta e a criação
      await m.criarCliente({ credencial: credDe(env), renovar: false }).sessao()
      return { cloudflare: "ok", sistema: "ok" }
    } catch (e) {
      if (e instanceof m.ErroSessaoCloudflare) return { cloudflare: "vencida", sistema: temSenha ? "ok" : "sem-senha" }
      if (e instanceof m.ErroLogin) return { cloudflare: "ok", sistema: /recus/i.test(e.message) ? "recusada" : "sem-senha" }
      throw e
    }
  }

  async function testar(env) {
    const m = await importar()
    if (!m.lerSessaoArquivo()) return { ok: null, mensagem: `Entre na ${nomeDemandas()} primeiro (código por e-mail).` }
    try {
      await m.criarCliente({ credencial: credDe(env), ...semRenovar() }).testarLogin()
      return { ok: true, mensagem: `Login ok no sistema da ${nomeDemandas()}.` }
    } catch (e) {
      if (e instanceof m.ErroSessaoCloudflare) return { ok: null, mensagem: `Entre na ${nomeDemandas()} primeiro (código por e-mail).` }
      return { ok: false, mensagem: e.message }
    }
  }

  /** Cria a demanda (a tela já confirmou). Recusa duplicada da últimas 2 h, salvo forcar. */
  // trava por título: duplo clique ou duas abas não criam duas vezes enquanto a primeira está gravando
  const criando = new Set()
  async function criarDemanda(env, campos) {
    const m = await importar()
    const chave = m.normalizar(campos.titulo)
    if (chave && criando.has(chave)) return { criada: false, erro: "Esta demanda já está sendo criada; aguarde." }
    if (chave) criando.add(chave)
    try { return await criarDemandaTravada(m, env, campos) } finally { criando.delete(chave) }
  }
  async function criarDemandaTravada(m, env, { forcar = false, ...campos }) {
    const cliente = m.criarCliente({ credencial: credDe(env), ...semRenovar() })
    const atuais = await cliente.dados()
    const v = m.validarNovaDemanda(campos, atuais)
    if (!v.ok) return { criada: false, erro: v.erro }
    const meuId = (await cliente.sessao()).usuario?.id
    const dup = m.duplicada(v.corpo, atuais, meuId)
    if (dup && !forcar) return { criada: false, duplicada: dup }
    await cliente.criarDemanda(v.corpo)
    const depois = await cliente.dados()
    const nova = depois.itens.filter(i => m.normalizar(i.titulo) === m.normalizar(v.corpo.titulo) && String(i.solicitanteId) === String(meuId))
      .sort((a, b) => String(b.criadoEm).localeCompare(String(a.criadoEm)))[0]
    return { criada: true, demanda: nova ? m.resumirItem(nova, depois) : null }
  }

  /** Detalhe para o diálogo de edição: campos atuais, tipos/projetos e se posso editar (regra do site). */
  async function detalhe(env, codigo) {
    const m = await importar()
    const cliente = m.criarCliente({ credencial: credDe(env), ...semRenovar() })
    const [atuais, eu] = [await cliente.dados(), await cliente.sessao()]
    const item = m.acharItem(atuais, codigo)
    if (!item) return { erro: `Não achei ${codigo} na ${nomeDemandas()}.` }
    return {
      demanda: m.resumirItem(item, atuais),
      projetoId: item.projetoId == null ? "" : String(item.projetoId),
      informacoes: item.informacoes ?? [],
      motivoNaoEditar: m.motivoNaoEditar(item, eu),
      tipos: atuais.tipos ?? [],
      projetos: (atuais.projetos ?? []).map(p => ({ id: String(p.id), rotulo: m.rotuloProjeto(p) })),
      limites: m.LIMITES,
    }
  }

  /** Edita a demanda. Sem confirmado só devolve o antes x depois (a tela mostra e pede Confirmar). */
  const editando = new Set()
  async function editarDemanda(env, codigo, { confirmado = false, ...campos } = {}) {
    const m = await importar()
    const cliente = m.criarCliente({ credencial: credDe(env), ...semRenovar() })
    const [atuais, eu] = [await cliente.dados(), await cliente.sessao()]
    const item = m.acharItem(atuais, codigo)
    if (!item) return { editada: false, erro: `Não achei ${codigo} na ${nomeDemandas()}.` }
    const v = m.validarEdicao(item, campos, atuais, eu)
    if (!v.ok) return { editada: false, erro: v.erro }
    if (!v.mudancas.length) return { editada: false, mudancas: [], erro: "Nada mudou." }
    if (!confirmado) return { editada: false, previa: true, mudancas: v.mudancas }
    if (editando.has(item.id)) return { editada: false, erro: "Esta demanda já está sendo gravada; aguarde." }
    editando.add(item.id)
    try {
      await cliente.editarDemanda(item.id, v.corpo)
      const depois = await cliente.dados()
      const novo = m.acharItem(depois, item.codigo)
      const conferido = !!novo && ["titulo", "tipo", "sistema", "descricao"].every(k => String(novo[k] ?? "") === v.corpo[k])
      return { editada: true, conferido, mudancas: v.mudancas, demanda: novo ? m.resumirItem(novo, depois) : null }
    } finally { editando.delete(item.id) }
  }

  /** Sugestão do Claude para a descrição (não grava nada). */
  async function melhorar(campos) {
    if (!perguntar) throw new Error("Claude indisponível nesta Central.")
    if (!String(campos?.titulo ?? "").trim() && !String(campos?.descricao ?? "").trim()) throw new Error("Escreva ao menos o título ou um rascunho da descrição.")
    const texto = await perguntar(pedidoMelhorar(campos))
    return { descricao: texto.replace(/[—–]/g, "-").slice(0, 8000) }
  }

  // vínculo demanda -> projeto da Central: dados/demandas-vinculos.json = { [idDaDemanda]: projetoId }
  const arqVinculos = () => path.join(dados, "demandas-vinculos.json")
  async function lerVinculos() {
    try { return JSON.parse(await fs.readFile(arqVinculos(), "utf8")) } catch { return {} }
  }
  async function gravarVinculo(demandaId, projetoId) {
    if (!/^\d+$/.test(String(demandaId ?? ""))) throw new Error("Vínculo sem o id da demanda.")
    const v = await lerVinculos()
    if (projetoId) v[String(demandaId)] = String(projetoId); else delete v[String(demandaId)]
    await gravarAtomico(arqVinculos(), v)
    return v
  }

  return { entrar, sessao, testar, criarDemanda, detalhe, editarDemanda, melhorar, lerVinculos, gravarVinculo, aberto: () => !!janela }
}
