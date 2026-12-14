// Coletor direto do sistema de demandas do contrato fixo (demandas.nome), sem o Claude: todas as demandas e
// notas com status, mais tipos, projetos e consultores (para a demanda nova). Usa o cliente do
// MCP de demandas (mcps.demandas; cookie da Cloudflare salvo pelo botão Entrar + senha do cofre). Só leitura.
//
// Uso: node scripts/demandas-coletar.mjs <saida.json>

import fs from "node:fs/promises"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { DIR_MCP_DEMANDAS } from "../server/demandas.mjs"
import { obterConfig } from "../server/config.mjs"
import { marcarVencida } from "../server/demandas-sessao-nuvem.mjs"

const nome = () => obterConfig().demandas.nome

const importarPadrao = async () => ({
  ...(await import(pathToFileURL(path.join(DIR_MCP_DEMANDAS, "cliente.mjs")).href)),
  ...(await import(pathToFileURL(path.join(DIR_MCP_DEMANDAS, "demandas.mjs")).href)),
})

/** Texto do aviso de sessão vencida, com o motivo da renovação automática quando ela falhou. Exportado para teste. */
export function motivoSessaoVencida(msg, sistema) {
  const motivo = /renova[cç][aã]o autom[aá]tica falhou \((.*)\)/s.exec(String(msg ?? ""))?.[1]
  return `Sessão da ${sistema} vencida${motivo ? ` e a renovação automática falhou: ${motivo}.` : ""}: clique em Entrar na ${sistema} (aba ${sistema})`
}

export async function coletar({ importar = importarPadrao, hoje = new Date(), plataforma = process.platform, local = process.env.CENTRAL_LOCAL } = {}) {
  const m = await importar()
  // senha do cofre vem no ambiente (o orquestrador põe DEMANDAS_USER/DEMANDAS_PASS); sem ela o cliente tenta o cofre direto
  const env = process.env
  const credencial = env.DEMANDAS_USER && env.DEMANDAS_PASS ? () => ({ usuario: env.DEMANDAS_USER, senha: env.DEMANDAS_PASS }) : undefined
  // na nuvem (14/12/2026) não há Outlook do PC para ler o código: quem renova é a tarefa do Outlook na nuvem
  const nuvem = plataforma !== "win32"
  let dados
  try {
    dados = await m.criarCliente({ ...(credencial ? { credencial } : {}), ...(nuvem ? { renovar: false } : {}) }).dados()
  } catch (e) {
    // na nuvem a sessão vencida manda as demandas de volta ao PC até a próxima renovação
    if (nuvem && local && e instanceof m.ErroSessaoCloudflare) { try { marcarVencida(local) } catch { /* só a marca */ } }
    // o motivo da renovação automática que falhou (ex.: Outlook offline) vai junto: antes a tela só dizia "vencida"
    if (e instanceof m.ErroSessaoCloudflare) throw new Error(motivoSessaoVencida(e.message, nome()))
    throw e
  }
  return {
    demandas: (dados.itens ?? []).map(i => m.resumirItem(i, dados, hoje)),
    tipos: dados.tipos ?? [],
    // o rótulo "código da empresa ↔ código do fornecedor" é o do próprio MCP (rotuloProjeto)
    projetos: (dados.projetos ?? []).map(p => ({ id: p.id, rotulo: m.rotuloProjeto(p) })),
    consultores: Object.values(dados.usuarios ?? {}).filter(u => u.perfil === "consultor" && u.ativo !== false).map(u => u.nome).sort((a, b) => a.localeCompare(b)),
    sessao: "ok",
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const saida = process.argv[2]
  try {
    const r = await coletar()
    await fs.writeFile(saida, JSON.stringify(r, null, 1), "utf8")
    console.log(`${nome()}: ${r.demandas.length} demandas e notas gravadas em ${saida}`)
  } catch (e) {
    console.log(`ALERTA: ${nome()} não foi lida (${e.message})`)
    console.error(e.message)
    process.exit(1)
  }
}
