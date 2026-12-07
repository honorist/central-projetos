// Esquema das coleções que o servidor confere antes de gravar: campo desconhecido ou tipo errado
// vira 400 com o nome do campo, em vez de ir para o disco. Espelha src/lib/tipos.ts (o front é
// TypeScript, mas o servidor é quem grava: scripts, outro PC e chamadas à mão passam por aqui).
// Valor null é aceito em qualquer campo: é como o cliente diz "apague este campo".

import { validarOrientacao, validarVisita } from "./orientacoes.mjs"

export const ETAPAS_NORMA = ["Estudo", "Planejamento", "Suprimentos", "Engenharia", "Implantação", "Comissionamento", "Encerramento"]
export const FASES = ["Ideia", "FEL 1", "FEL 2", "FEL 3", "Execução", "Comissionamento", "Encerrado"]
export const STATUS_PROJETO = ["Planejado", "Em andamento", "Atenção", "Parado", "Concluído", "Cancelado"]
export const PRIORIDADES = ["Alta", "Média", "Baixa"]
export const AREAS_EQUIPE = ["Engenharia", "Operação", "Manutenção", "Segurança"]
export const TIPOS_MARCO = ["fase", "implantacao", "report", "cronograma", "outro"]
export const TIPOS_TERMO_LIGADO = ["TAP", "TRP", "TRD", "TEP", "SM"]

const DATA = /^\d{4}-\d{2}-\d{2}$/

/** Regra por campo: tipo simples, "data" (AAAA-MM-DD), "string[]" ou a lista de valores aceitos. */
const PROJETO = {
  id: "string", criadoEm: "string", atualizadoEm: "string",
  nome: "string", codigo: "string", fast: "number", pep: "string", pepsFilhos: "string[]",
  // etapa da norma de gestão e as pastas da norma que o projeto não precisa ter (04/12/2026)
  etapaNorma: ETAPAS_NORMA, pastasNaoSeAplica: "string[]",
  // tags e materiais pedidos ao técnico de materiais: { itens: [{ id, tipo, aba, tagPai, campos, situacao, ... }] }
  materiais: "objeto",
  fase: FASES, status: STATUS_PROJETO, prioridade: PRIORIDADES,
  responsavel: "string", area: "string", budget: "number", inicio: "data", fim: "data",
  tags: "string[]", descricao: "string", objetivos: "string", greendocsChaves: "string[]",
  // GreenDocs sem PEP no nome ligado/recusado pelo usuário e pessoas tiradas do organograma (29/11/2026)
  greendocsProjetos: "string[]", greendocsRecusados: "string[]", equipeRecusados: "string[]",
  alocadosIds: "string[]", centrosCusto: "string[]",
  // solicitações do Zeev ligadas à mão (o PEP no Zeev ainda é outro)
  zeevVinculados: "string[]",
  // termos do GreenDocs ligados à mão (os antigos, sem o PEP ou de outro tipo de item): [{ tipo, docId, item, rev?, etapa?, concluido?, comQuem?, desde? }]
  termosLigados: "termos",
  // report mensal: cliente que recebe e o cronograma (.mpp) do projeto
  clienteId: "string", cronograma: "string", pasta: "string", passagemImplantacao: "data",
  // arquivos da pasta do projeto fixados no Resumo (caminho relativo à pasta)
  arquivosFixos: "string[]",
  // arquivos da pasta ligados (ou recusados) a mão a cada pedido do SAP: { "<pedido>": { ligados, recusados } }
  arquivosPedidos: "objeto",
  // organograma do projeto: [{ pessoaId, funcao?, area, reportaA? }]
  equipe: "equipe",
  // posição dos cartões no organograma do projeto (ajuste, ordemManual...), por pessoaId
  organogramaAjustes: "objeto",
  // marcos gravados na linha do tempo: [{ data: AAAA-MM-DD, tipo, texto }] (mudança de fase, ata, report, cronograma)
  marcos: "marcos",
  // checklist do gate marcado à mão: { "<gate>:<item>": true }
  checklist: "objeto",
  // notionUrl e chaveImportacao vieram da migração do Notion: a tela não os mostra, mas os registros importados ainda os têm.
  notionUrl: "string", chaveImportacao: "string", arquivado: "boolean",
}

function checar(campo, valor, regra) {
  if (Array.isArray(regra)) return regra.includes(valor) ? null : `${campo}: "${valor}" não é um dos valores aceitos (${regra.join(", ")})`
  switch (regra) {
    case "string": return typeof valor === "string" ? null : `${campo}: esperado texto`
    case "number": return typeof valor === "number" && Number.isFinite(valor) ? null : `${campo}: esperado número`
    case "boolean": return typeof valor === "boolean" ? null : `${campo}: esperado verdadeiro ou falso`
    case "data": return typeof valor === "string" && DATA.test(valor) ? null : `${campo}: esperado data AAAA-MM-DD`
    case "string[]": return Array.isArray(valor) && valor.every(x => typeof x === "string") ? null : `${campo}: esperado lista de textos`
    case "objeto": return valor && typeof valor === "object" && !Array.isArray(valor) ? null : `${campo}: esperado um objeto`
    case "equipe": {
      if (!Array.isArray(valor)) return `${campo}: esperado lista de pessoas`
      for (const m of valor) {
        if (!m || typeof m !== "object" || typeof m.pessoaId !== "string" || !m.pessoaId) return `${campo}: cada pessoa precisa de pessoaId`
        // área é antiga (a divisão agora é do cadastro): pode faltar, mas se vier tem de ser válida
        if (m.area !== undefined && m.area !== null && !AREAS_EQUIPE.includes(m.area)) return `${campo}: área "${m.area}" não é uma de ${AREAS_EQUIPE.join(", ")}`
        for (const k of Object.keys(m)) if (!["pessoaId", "funcao", "area", "reportaA", "origem"].includes(k)) return `${campo}: campo desconhecido ${k}`
        if (m.origem !== undefined && m.origem !== null && m.origem !== "greendocs") return `${campo}: origem só pode ser greendocs`
        if ((m.funcao !== undefined && typeof m.funcao !== "string") || (m.reportaA !== undefined && m.reportaA !== null && typeof m.reportaA !== "string")) return `${campo}: funcao e reportaA são texto`
      }
      return null
    }
    case "marcos": {
      if (!Array.isArray(valor)) return `${campo}: esperado lista de marcos`
      for (const m of valor) {
        if (!m || typeof m !== "object" || !DATA.test(m.data ?? "") || !TIPOS_MARCO.includes(m.tipo) || typeof m.texto !== "string" || !m.texto) return `${campo}: cada marco precisa de data AAAA-MM-DD, tipo (${TIPOS_MARCO.join(", ")}) e texto`
        for (const k of Object.keys(m)) if (!["data", "tipo", "texto"].includes(k)) return `${campo}: campo desconhecido ${k}`
      }
      return null
    }
    case "termos": {
      if (!Array.isArray(valor)) return `${campo}: esperado lista de termos`
      for (const t of valor) {
        if (!t || typeof t !== "object" || !TIPOS_TERMO_LIGADO.includes(t.tipo) || !Number.isInteger(t.docId) || typeof t.item !== "string" || !t.item) return `${campo}: cada termo precisa de tipo (${TIPOS_TERMO_LIGADO.join(", ")}), docId e item`
        for (const k of Object.keys(t)) if (!["tipo", "docId", "item", "rev", "etapa", "concluido", "comQuem", "desde", "proximo", "proximaEtapa", "proximoFim"].includes(k)) return `${campo}: campo desconhecido ${k}`
      }
      return null
    }
    default: return null
  }
}

/** Confere um objeto contra o esquema: devolve a mensagem do primeiro problema, ou null se está tudo certo. */
export function validar(esquema, dados, { nomeObrigatorio = "nome" } = {}) {
  if (!dados || typeof dados !== "object" || Array.isArray(dados)) return "esperado um objeto"
  for (const [campo, valor] of Object.entries(dados)) {
    if (valor === undefined || valor === null) continue
    const regra = esquema[campo]
    if (!regra) return `campo desconhecido: ${campo}`
    const erro = checar(campo, valor, regra)
    if (erro) return erro
  }
  if (nomeObrigatorio && nomeObrigatorio in dados && !String(dados[nomeObrigatorio] ?? "").trim()) return `${nomeObrigatorio} não pode ficar vazio`
  return null
}

export const validarProjeto = dados => validar(PROJETO, dados)

/** Validador por coleção; coleção sem validador grava como antes. */
// o segundo argumento é o id da rota (PUT); no POST vem undefined
export const VALIDADORES = { projetos: validarProjeto, orientacoes: validarOrientacao, visitas: validarVisita }
