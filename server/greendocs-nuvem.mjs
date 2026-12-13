// "Trazer do GreenDocs" no site da nuvem (02/12/2026; o usuário só usa a nuvem): o botão grava na pasta do OneDrive,
// que só existe no PC. A nuvem pede ao PC pela ponte (prévia e baixar), com os dados do projeto que estão na nuvem;
// o PC faz pelo criarDesenhosGreendocs de sempre e, depois de baixar, manda a lista nova das pastas.

import { PC_NAO_RESPONDEU } from "./demandas-nuvem.mjs"

/** A prévia lê o GreenDocs (segundos). */
export const ESPERA_PREVIA_MS = 3 * 60000
/**
 * Baixar não segura a tela (02/12/2026: 1.167 documentos levam uns 35 min e o Railway corta a chamada aberta com 502):
 * espera só isto; se o PC ainda não terminou, responde "em andamento" e ele segue baixando para a pasta.
 */
export const ESPERA_BAIXAR_MS = 20000
export const MAX_DOCS = 5000

/** Só o que o PC precisa do projeto (a carga da ponte tem limite): achar os projetos do GreenDocs e a pasta. */
export const projetoParaPonte = p => ({
  id: p.id, nome: p.nome, pasta: p.pasta,
  ...(p.pep ? { pep: p.pep } : {}),
  ...(p.pepsFilhos?.length ? { pepsFilhos: p.pepsFilhos } : {}),
  ...(p.greendocsProjetos?.length ? { greendocsProjetos: p.greendocsProjetos } : {}),
})

export function criarDesenhosPelaPonte({ ponte, esperaPrevia = ESPERA_PREVIA_MS, esperaBaixar = ESPERA_BAIXAR_MS }) {
  async function pedir(tarefa, carga, espera, seDemorar) {
    if (!ponte?.temChave()) throw new Error("A ponte com o PC não está configurada: o GreenDocs grava na pasta do OneDrive do PC do trabalho")
    const { id } = ponte.pedirAcao(tarefa, carga)
    const r = await ponte.aguardar(id, espera)
    if (!r && seDemorar) return seDemorar
    if (!r) throw new Error(PC_NAO_RESPONDEU)
    if (r.situacao !== "ok") throw new Error(r.erro || "a ação falhou no PC")
    return r.resultado
  }
  return {
    previa: p => pedir("greendocs:previa", { projeto: projetoParaPonte(p) }, esperaPrevia),
    // o PC pegou e ainda está baixando: a tela fecha e avisa; os arquivos vão chegando na pasta
    /** Barra da aba Arquivos: o andamento que o PC manda pela ponte. */
    andamento: p => ponte?.andamento("greendocs:baixar", p.id) ?? null,
    baixar: (p, docIds) => pedir("greendocs:baixar", { projeto: projetoParaPonte(p), docIds }, esperaBaixar,
      { emAndamento: true, total: docIds.length, feitos: [], falhas: [], pasta: p.pasta }),
  }
}

/**
 * Lado do PC: confere a carga e chama o de sempre; depois de baixar, aoBaixar() (manda a lista nova das pastas).
 * termo e arquivo (servidor da nuvem em Rust, 12/12/2026): a busca do documento pelo número e o arquivo dele, com o
 * GreenDocs logado deste PC; o arquivo volta em base64 (a resposta da ponte é JSON).
 */
export function atenderAcaoGreendocs({ desenhosGd, aoBaixar = () => {}, termo = null, arquivo = null }) {
  return async (tarefa, carga, { progresso = () => {} } = {}) => {
    if (tarefa === "greendocs:termo") {
      if (!termo || typeof carga?.texto !== "string" || !carga.texto.trim()) throw new Error("ação sem o número do documento")
      return termo(carga.texto)
    }
    if (tarefa === "greendocs:arquivo") {
      if (!arquivo || !/^\d+$/.test(String(carga?.docId ?? ""))) throw new Error("ação sem o documento")
      const { nome, tipo, corpo } = await arquivo(Number(carga.docId))
      return { nome, tipo, base64: Buffer.from(corpo).toString("base64") }
    }
    const p = carga?.projeto
    if (!p || typeof p.id !== "string" || typeof p.pasta !== "string" || !p.pasta) throw new Error("ação sem o projeto ou sem a pasta ligada")
    if (tarefa === "greendocs:previa") return desenhosGd.previa(p)
    if (tarefa === "greendocs:baixar") {
      const ids = Array.isArray(carga.docIds) ? carga.docIds.map(Number).filter(Number.isFinite) : []
      if (!ids.length || ids.length > MAX_DOCS) throw new Error("escolha de 1 a 5000 documentos")
      const r = await desenhosGd.baixar(p, ids, { aoProgresso: progresso })
      try { aoBaixar() } catch { /* a lista nova é só conforto: o baixado já está na pasta */ }
      return r
    }
    throw new Error(`ação desconhecida: ${tarefa}`)
  }
}
