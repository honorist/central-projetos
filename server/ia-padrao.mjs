// A IA da Central com o cofre: Groq se a chave estiver gravada, senão o Claude deste PC.
import { criarCofre } from "./cofre.mjs"
import { criarIa } from "./ia.mjs"
import { criarUsoIa } from "./ia-uso.mjs"
import path from "node:path"
import { perguntarClaude } from "./resposta.mjs"

const cofre = criarCofre()
// uso do limite grátis do Groq: um arquivo por PC na pasta de dados (OneDrive); a tela soma os dois
const DADOS = process.env.CENTRAL_DADOS ?? path.join(import.meta.dirname, "..", "dados")
export const usoIa = criarUsoIa({ dir: path.join(DADOS, "integracoes", "ia-uso") })
export const ia = criarIa({ ambiente: id => cofre.ambiente(id), claude: perguntarClaude, uso: usoIa })
/** No lugar de perguntarClaude em todo lugar (atas, resumo do FAST, demandas, texto da diretoria, resposta de e-mail). */
export const perguntarIa = (pedido, limiteMs) => ia.perguntar(pedido, limiteMs)
/** Pela regra da tarefa (ia-regras.mjs, 04/12/2026): devolve só o texto; quem precisa saber o motor usa ia.perguntarTarefa. */
export const perguntarTarefa = async (tarefa, pedido, limiteMs, opcoes) => (await ia.perguntarTarefa(tarefa, pedido, limiteMs, opcoes)).texto
