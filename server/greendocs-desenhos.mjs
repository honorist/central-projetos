// Botão "Trazer do GreenDocs" da aba Arquivos: desenhos [DE] e documentos [DOC] na revisão atual (desde 02/12/2026 em
// qualquer etapa, não só os liberados; pedido do usuário) dos projetos do
// GreenDocs do projeto vão para "05 – Desenhos e Projetos\<Disciplina>" (a subpasta da disciplina é criada se
// faltar). Primeiro a prévia (o que é novo, o que tem revisão nova, o que já foi baixado); só baixa o que o
// usuário confirmar. Revisão nova: o arquivo da revisão anterior (se ainda estiver onde foi gravado) vai para
// "Superados" ao lado. Baixa mesmo que já exista cópia salva à mão (decisão do usuário, 26/11/2026).

import fs from "node:fs/promises"
import path from "node:path"
import { gravarBaixados, lerBaixados } from "./baixados.mjs"
import { marcarNaPasta, nomesNaPasta, normalizarNome } from "./conferir-pasta.mjs"
import { pastaNoIndice } from "./arquivos-indice.mjs"
import { caminhoPasta } from "./ata-implantacao.mjs"
import { caminhoNoProjeto, moverParaSuperados, salvarNaPasta, subpastaComNome, subpastaPadrao } from "./arquivos-projeto.mjs"

const PASTA_05 = ["05", "05 – Desenhos e Projetos"]
const semAcentoMin = s => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim()
const limparNome = nome => String(nome ?? "").replace(/[<>:"/\\|?*\x00-\x1f]+/g, "-").trim() || "Sem disciplina"

/** A pasta do projeto lida do disco (PC): a subpasta 05, a da disciplina (existe ou seria criada) e os nomes. */
function vistaDoDisco(p) {
  return {
    separador: path.sep,
    sub05: () => subpastaPadrao(p.pasta, ...PASTA_05, { criar: false }),
    async subpasta(sub05, d) {
      const rel = await subpastaComNome(p.pasta, sub05, d, { criar: false }).catch(() => path.join(sub05, d))
      let existe = false
      try { existe = (await fs.stat(caminhoNoProjeto(p.pasta, rel))).isDirectory() } catch { /* pasta nova */ }
      return { rel, existe }
    },
    nomes: () => nomesNaPasta(caminhoPasta(p.pasta)),
  }
}

/**
 * A mesma vista pelo índice da pasta que o PC manda (nuvem, 14/12/2026): { dirs, arquivos } com caminhos em "\\".
 * Casa a subpasta como no disco: a 05 pelo número, a da disciplina sem diferenciar acento e maiúscula.
 */
export function vistaDoIndice(entrada) {
  const dirs = Array.isArray(entrada?.dirs) ? entrada.dirs : []
  const filhas = pai => dirs.filter(d => d.startsWith(`${pai}\\`) && !d.slice(pai.length + 1).includes("\\"))
  return {
    separador: "\\",
    sub05: () => dirs.find(d => !d.includes("\\") && new RegExp(`^${PASTA_05[0]}\\s*[–-]`).test(d)) ?? PASTA_05[1],
    subpasta(sub05, d) {
      const limpo = limparNome(d)
      const achada = filhas(sub05).find(x => semAcentoMin(x.slice(sub05.length + 1)) === semAcentoMin(limpo))
      return achada ? { rel: achada, existe: true } : { rel: `${sub05}\\${limpo}`, existe: false }
    },
    nomes: () => (Array.isArray(entrada?.arquivos) ? entrada.arquivos : []).map(a => normalizarNome(String(a?.[0] ?? "").split("\\").at(-1))),
  }
}

/**
 * O que já foi baixado precisa voltar? Revisão diferente, ou a mesma revisão que foi baixada em andamento e agora
 * ficou final (02/12/2026: o botão também traz documento com o fluxo aberto). Baixado antes disso = final.
 */
const mudou = (ja, i) => String(ja.rev) !== String(i.rev) || (ja.final === false && i.final !== false)

/** Situação de cada item frente ao que já foi baixado. Exportado para teste. */
export function montarPrevia(itens, reg) {
  return itens.map(i => {
    const ja = reg?.[`gd:${i.docId}`]
    const situacao = !ja ? "novo" : mudou(ja, i) ? "revisao" : "baixado"
    return { ...i, situacao, anterior: ja ? { rev: ja.rev, rel: ja.rel } : undefined }
  }).sort((a, b) => (a.disciplina || "").localeCompare(b.disciplina || "", "pt-BR") || a.item.localeCompare(b.item, "pt-BR", { numeric: true }))
}

export function criarDesenhosGreendocs({ dados, entrar, agora = () => new Date().toISOString() }) {
  // andamento do download por projeto (barra da aba Arquivos, 02/12/2026): só em memória, o último de cada projeto
  const andamentos = new Map()
  /** Andamento do último download do projeto: { situacao: "rodando" | "ok" | "erro", feitos, falhas, total, inicio, fim?, erro? } ou null. */
  const andamento = p => andamentos.get(p.id) ?? null
  /** entrar(): devolve o módulo do GreenDocs já logado (com a senha do cofre). */
  /**
   * indice (nuvem): o snapshot das pastas que o PC manda; a pasta do OneDrive não existe lá. Sem indice, o disco do PC.
   */
  async function previa(p, { indice } = {}) {
    const vista = indice === undefined ? vistaDoDisco(p) : vistaDoIndice(pastaNoIndice(indice, p.pasta))
    const gd = await entrar()
    const itens = await gd.liberadosDoProjeto(p, { todasEtapas: true })
    const reg = await lerBaixados(dados)
    // onde cada um vai cair, sem criar nada: a subpasta da disciplina que já existe (sem diferenciar acento) ou a nova
    const sub05 = await vista.sub05()
    const destinos = new Map()
    for (const d of new Set(itens.map(i => i.disciplina || "Sem disciplina"))) {
      const { rel, existe } = await vista.subpasta(sub05, d)
      destinos.set(d, { destino: rel.split(vista.separador).join(" › "), pastaNova: !existe })
    }
    // já está na pasta (salvo à mão ou baixado antes), pelo código do item no nome de algum arquivo
    const nomes = await vista.nomes()
    const comDestino = montarPrevia(itens, reg[p.id]).map(i => ({ ...i, ...destinos.get(i.disciplina || "Sem disciplina") }))
    return { itens: marcarNaPasta(comDestino, nomes) }
  }

  /** aoProgresso({ feitos, falhas, total }): a cada documento (o PC manda à nuvem pela ponte). */
  async function baixar(p, docIds, { aoProgresso = () => {} } = {}) {
    const estado = { situacao: "rodando", feitos: 0, falhas: 0, total: docIds.length, inicio: agora() }
    andamentos.set(p.id, estado)
    try { return await baixarTudo(p, docIds, estado, aoProgresso) } catch (e) {
      Object.assign(estado, { situacao: "erro", erro: e.message, fim: agora() })
      throw e
    }
  }
  async function baixarTudo(p, docIds, estado, aoProgresso) {
    const gd = await entrar()
    const quero = new Set(docIds.map(Number))
    const itens = (await gd.liberadosDoProjeto(p, { todasEtapas: true })).filter(i => quero.has(Number(i.docId)))
    const reg = await lerBaixados(dados)
    const sub05 = await subpastaPadrao(p.pasta, ...PASTA_05)
    const feitos = [], falhas = []
    estado.total = itens.length
    const avisar = () => { Object.assign(estado, { feitos: feitos.length, falhas: falhas.length }); try { aoProgresso({ feitos: feitos.length, falhas: falhas.length, total: itens.length }) } catch { /* só aviso */ } }
    avisar()
    for (const i of itens) {
      try {
        const dir = await subpastaComNome(p.pasta, sub05, i.disciplina || "Sem disciplina")
        const arqs = await gd.baixarArquivos(i.docId, i.revisionId)
        const anterior = reg[p.id]?.[`gd:${i.docId}`]
        let superado = null
        if (anterior?.rel && mudou(anterior, i)) {
          for (const r of anterior.rels ?? [anterior.rel]) superado = (await moverParaSuperados(p.pasta, r)) ?? superado
        }
        const rels = []
        for (const arq of arqs) rels.push(await salvarNaPasta(p.pasta, dir, arq.nome, arq.corpo))
        const rel = rels[0]
        reg[p.id] = { ...(reg[p.id] ?? {}), [`gd:${i.docId}`]: { tipo: i.tipo, item: i.item, rev: i.rev, final: i.final !== false, etapa: i.etapa, rel, rels, em: new Date().toISOString() } }
        await gravarBaixados(dados, reg)
        feitos.push({ item: i.item, rev: i.rev, rel, superado })
      } catch (e) {
        falhas.push({ item: i.item, erro: e.message })
      }
      avisar()
    }
    Object.assign(estado, { situacao: "ok", fim: agora() })
    return { feitos, falhas, pasta: path.join(p.pasta, sub05) }
  }

  return { previa, baixar, andamento }
}
