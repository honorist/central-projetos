// Nova compra no Zeev pela Central da nuvem (03/12/2026): o MCP do Zeev, a sessão e o Chrome só existem no PC do
// trabalho. Gerar (IA da Central) roda aqui mesmo; validar e preencher vão pela ponte e o PC faz com o
// criarZeevCompra de sempre. A janela do Zeev abre no PC, nunca no aparelho de quem pediu.

import { LIMITE_CARGA } from "./ponte.mjs"

/** Validar lê o formulário ao vivo; preencher abre o Chrome e preenche: até uns 3 min. */
export const ESPERA_ZEEV_MS = 200000
export const PC_NAO_ABRIU = "O PC do trabalho não respondeu a tempo. Nada foi aberto no Zeev."
/** O PC já pegou o pedido (a ponte só devolve null aí): ele pode estar preenchendo o Chrome agora. */
export const PC_AINDA_ABRINDO = "O PC do trabalho ainda está abrindo o Zeev: confira o Chrome do PC antes de tentar de novo"

export function criarZeevCompraPelaPonte({ ponte, local, espera = ESPERA_ZEEV_MS }) {
  async function pedir(tarefa, rc, seDemorar) {
    if (!ponte?.temChave()) throw new Error("A ponte com o PC não está configurada: a compra no Zeev só abre pela Central do PC do trabalho")
    const carga = { rc }
    if (JSON.stringify(carga).length > LIMITE_CARGA) throw new Error("A compra ficou grande demais para a ponte: encurte a justificativa")
    const { id } = ponte.pedirAcao(tarefa, carga)
    const r = await ponte.aguardar(id, espera)
    if (!r) throw new Error(seDemorar)
    if (r.situacao !== "ok") throw new Error(r.erro || "a ação falhou no PC")
    return r.resultado
  }
  return {
    gerar: pedido => local.gerar(pedido),
    conferir: (rc, ctx) => local.conferir(rc, ctx),
    validar: rc => pedir("zeev:validar", rc, PC_NAO_ABRIU),
    preencher: rc => pedir("zeev:preencher", rc, PC_AINDA_ABRINDO),
  }
}

/** Lado do PC: só as duas ações da compra; o resto é recusado. */
export function atenderAcaoZeevCompra({ zeevCompra }) {
  return async (tarefa, carga) => {
    if (tarefa === "zeev:validar") return zeevCompra.validar(carga?.rc)
    if (tarefa === "zeev:preencher") return zeevCompra.preencher(carga?.rc)
    throw new Error(`ação desconhecida: ${tarefa}`)
  }
}
