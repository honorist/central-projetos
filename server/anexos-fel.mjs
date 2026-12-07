// Anexos da Gestão FEL de um estudo (propostas, apresentações): ficam em dados/gestaofel-anexos/<id>/,
// fora do JSON do estudo (que guarda 20 versões; um PDF dentro dele seria copiado em cada uma).
// Mesmas regras dos arquivos de projeto: nome limpo, nada sobrescrito, programas e scripts recusados.
// Remover move para dados/_lixeira/gestaofel-anexos/<id>/.

import fs from "node:fs/promises"
import path from "node:path"
import { nomeArquivoProjeto, salvarArquivoProjeto } from "./arquivos-projeto.mjs"

const RE_ID = /^fel_f\d+$/

export const criarAnexosFel = dados => criarAnexos(dados, { nome: "gestaofel-anexos", reId: RE_ID, invalido: "Estudo inválido." })
/** Anexos das APPs (evidência da prevenção): dados/apps-anexos/<id da APP>/, com as mesmas regras. */
export const criarAnexosApp = dados => criarAnexos(dados, { nome: "apps-anexos", reId: /^app_[a-z0-9]+$/, invalido: "APP inválida." })

/**
 * Anexos das páginas de orientação (crachá e visita): dados/orientacoes-anexos/<ori_cracha|ori_visita>/.
 * Tudo o que estiver aqui sai sem login na página pública: só arquivos para terceiros.
 */
export const criarAnexosOrientacao = dados => criarAnexos(dados, { nome: "orientacoes-anexos", reId: /^ori_(cracha|visita)$/, invalido: "Página inválida." })

function criarAnexos(dados, { nome: nomePasta, reId, invalido }) {
  const raiz = path.join(dados, nomePasta)

  const pasta = id => {
    if (!reId.test(String(id ?? ""))) throw new Error(invalido)
    return path.join(raiz, id)
  }

  /** Caminho de um anexo; o nome tem de ser exatamente um nome limpo (sem pasta, sem ".."). */
  function caminho(id, nome) {
    const limpo = nomeArquivoProjeto(nome)
    if (limpo !== nome) throw new Error("Anexo inválido.")
    return path.join(pasta(id), limpo)
  }

  async function listar(id) {
    const dir = pasta(id)
    const nomes = await fs.readdir(dir).catch(() => [])
    const out = []
    for (const nome of nomes.sort((a, b) => a.localeCompare(b, "pt-BR"))) {
      const st = await fs.stat(path.join(dir, nome)).catch(() => null)
      if (st?.isFile()) out.push({ nome, tamanho: st.size, modificadoEm: st.mtime.toISOString() })
    }
    return out
  }

  async function salvar(id, nome, base64) {
    await fs.mkdir(pasta(id), { recursive: true })
    const arquivo = await salvarArquivoProjeto({ pasta: id, nome, base64 }, { raiz })
    return path.basename(arquivo)
  }

  async function remover(id, nome) {
    const origem = caminho(id, nome)
    const destinoDir = path.join(dados, "_lixeira", nomePasta, id)
    await fs.mkdir(destinoDir, { recursive: true })
    const carimbo = new Date().toISOString().replace(/[:.]/g, "-")
    await fs.rename(origem, path.join(destinoDir, `${carimbo} ${path.basename(origem)}`))
  }

  return { listar, salvar, remover, caminho }
}
