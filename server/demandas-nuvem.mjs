// Sistema de demandas na Central da nuvem (02/12/2026): o MCP e a sessão da Cloudflare só existem no PC do trabalho,
// e criar demanda pelo site dava "Cannot find module .../cliente.mjs". Aqui as mesmas funções do criarDemandas
// (server/demandas.mjs) vão pela ponte: a nuvem manda os campos, o PC faz e devolve a resposta, e as telas não mudam.
// Vínculos e "melhorar" (Claude) continuam daqui mesmo. Entrar (janela de login) só no PC.

/** Quanto a tela espera o PC: criar pode renovar a Cloudflare pelo Outlook (até ~3 min). */
export const ESPERA_ACAO_MS = 200000
export const PC_NAO_RESPONDEU = "O PC do trabalho não respondeu a tempo. Se era uma demanda nova, ela pode ter sido criada mesmo assim: confira a lista antes de tentar de novo"

export function criarDemandasPelaPonte({ ponte, local, espera = ESPERA_ACAO_MS }) {
  async function pedir(tarefa, carga) {
    if (!ponte?.temChave()) throw new Error("A ponte com o PC não está configurada: o sistema de demandas só abre na Central do PC do trabalho")
    const { id } = ponte.pedirAcao(tarefa, carga)
    const r = await ponte.aguardar(id, espera)
    if (!r) throw new Error(PC_NAO_RESPONDEU)
    if (r.situacao !== "ok") throw new Error(r.erro || "a ação falhou no PC")
    return r.resultado
  }
  return {
    entrar: () => { throw new Error("O login da Cloudflare abre uma janela no PC: use \"Entrar\" na Central do PC do trabalho") },
    sessao: () => pedir("demandas:sessao", {}),
    testar: () => pedir("demandas:sessao", {}).then(s => ({ ok: s?.cloudflare === "ok" && s?.sistema === "ok" ? true : null, mensagem: "Sessão conferida pelo PC do trabalho." })),
    criarDemanda: (_env, campos) => pedir("demandas:criar", campos ?? {}),
    detalhe: (_env, codigo) => pedir("demandas:detalhe", { codigo: String(codigo) }),
    editarDemanda: (_env, codigo, campos) => pedir("demandas:editar", { ...(campos ?? {}), codigo: String(codigo) }),
    melhorar: campos => local.melhorar(campos),
    lerVinculos: () => local.lerVinculos(),
    gravarVinculo: (d, p) => local.gravarVinculo(d, p),
    aberto: () => false,
  }
}

/**
 * Lado do PC: a ação que chegou da nuvem roda no criarDemandas de sempre, com a senha do cofre deste PC.
 * Só as quatro ações conhecidas; o resto é recusado.
 */
export function atenderAcaoDemandas({ demandas, ambiente }) {
  return async (tarefa, carga) => {
    const env = await ambiente()
    if (tarefa === "demandas:sessao") return demandas.sessao(env)
    if (tarefa === "demandas:criar") return demandas.criarDemanda(env, carga)
    const codigo = String(carga?.codigo ?? "")
    if (!/^[\w.-]{1,40}$/.test(codigo)) throw new Error("ação sem o código da demanda")
    if (tarefa === "demandas:detalhe") return demandas.detalhe(env, codigo)
    if (tarefa === "demandas:editar") { const { codigo: _c, ...campos } = carga; return demandas.editarDemanda(env, codigo, campos) }
    throw new Error(`ação desconhecida: ${tarefa}`)
  }
}
