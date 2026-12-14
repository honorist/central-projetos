// Ajudante do sistema de demandas (server/demandas.mjs): o servidor em Rust roteia e grava os vínculos; aqui roda o
// "Melhorar com Claude" da descrição e, na nuvem com a sessão da Cloudflare em dia (14/12/2026), a sessão, criar,
// detalhe e editar, no mesmo criarDemandas de server/ com a senha do cofre (na nuvem, as variáveis do servidor).
//   { acao: "melhorar", dados, campos }               -> { descricao }
//   { acao: "sessao", dados }                         -> { cloudflare, sistema }
//   { acao: "criar", dados, campos }                  -> o que criarDemanda devolve
//   { acao: "detalhe", dados, codigo }                -> detalhe(codigo)
//   { acao: "editar", dados, codigo, campos }         -> editarDemanda(codigo, campos)
// Sessão da Cloudflare vencida: grava a marca (as demandas voltam ao PC até a próxima renovação) e devolve o erro
// com a classe ErroSessaoCloudflare (ou cloudflare diferente de "ok" na sessão), para o Rust pedir ao PC.

import { atender, classesDoErro } from "./comum.mjs"
import { desviarUso } from "./uso-ia.mjs"

const ACOES_DO_SISTEMA = new Set(["sessao", "criar", "detalhe", "editar"])

await atender(async p => {
  // o cofre e o uso da IA olham CENTRAL_DADOS ao carregar; o Rust passa a pasta que ele usa
  if (p.dados) process.env.CENTRAL_DADOS = p.dados
  if (p.acao === "melhorar") {
    await desviarUso()
    const { perguntarTarefa } = await import("../../server/ia-padrao.mjs")
    const { criarDemandas } = await import("../../server/demandas.mjs")
    // o mesmo perguntar do server/server.mjs (Claude, tarefa demandas, até 5 min)
    const demandas = criarDemandas({ dados: p.dados, perguntar: pedido => perguntarTarefa("demandas", pedido, 300000) })
    return demandas.melhorar(p.campos)
  }
  if (ACOES_DO_SISTEMA.has(p.acao)) {
    const { criarDemandas } = await import("../../server/demandas.mjs")
    const { criarCofre } = await import("../../server/cofre.mjs")
    const { marcarVencida } = await import("../../server/demandas-sessao-nuvem.mjs")
    const vencida = () => { if (process.env.CENTRAL_LOCAL) { try { marcarVencida(process.env.CENTRAL_LOCAL) } catch { /* só a marca */ } } }
    const env = await criarCofre().ambiente("demandas")
    const demandas = criarDemandas({ dados: p.dados })
    try {
      if (p.acao === "sessao") {
        const s = await demandas.sessao(env)
        if (s?.cloudflare !== "ok") vencida()
        return s
      }
      if (p.acao === "criar") return await demandas.criarDemanda(env, p.campos ?? {})
      // o mesmo filtro do código do atenderAcaoDemandas do PC
      const codigo = String(p.codigo ?? "")
      if (!/^[\w.-]{1,40}$/.test(codigo)) throw new Error("ação sem o código da demanda")
      if (p.acao === "detalhe") return await demandas.detalhe(env, codigo)
      return await demandas.editarDemanda(env, codigo, p.campos ?? {})
    } catch (e) {
      if (classesDoErro(e).includes("ErroSessaoCloudflare")) vencida()
      throw e
    }
  }
  throw new Error(`Ação desconhecida: ${p.acao}`)
})
