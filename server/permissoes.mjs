// Permissões por papel (03/12/2026). O leitor ("Só lê") só lê: o portão do server.mjs recusa qualquer escrita
// dele, menos trocar a própria senha e sair. O usuário interno da coleta agendada ({ email: "sistema" }, sem
// papel) grava como sempre. Quem monta compra no Zeev: o master ou quem tem a marca podeComprarZeev.

export const SO_LEITURA = "Seu usuário é só de leitura"
const ESCRITAS_DO_LEITOR = new Set(["/api/acesso/minha-senha", "/api/acesso/sair", "/api/acesso/sair-de-todos"])

/** O usuário pode fazer este pedido? GET sempre; o leitor só as rotas da própria conta. */
export function escritaPermitida(usuario, metodo, caminho) {
  if (metodo === "GET" || metodo === "HEAD") return true
  if (usuario?.papel !== "leitor") return true
  return ESCRITAS_DO_LEITOR.has(caminho)
}

export const podeComprarZeev = usuario => usuario?.papel === "master" || usuario?.podeComprarZeev === true
