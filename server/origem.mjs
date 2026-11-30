// De onde a Central aceita pedidos e onde escuta.
// No PC: só 127.0.0.1, e o Host e o Origin têm de ser locais (contra DNS rebinding e sites de fora).
// No servidor (Railway): CENTRAL_HOST=0.0.0.0 para escutar na rede do contêiner e CENTRAL_HOSTS com o
// domínio público (separados por vírgula), aceito no Host e no Origin. Escutando fora do loopback, o
// Origin só vale do domínio público (um "localhost" no Origin não vem de quem usa o servidor). O que é
// só do próprio PC (criar o master, token interno) continua no pedidoLocal das rotas de acesso:
// loopback e sem X-Forwarded-For.

const LOCAIS = ["127.0.0.1", "localhost", "[::1]"]
const NOME_VALIDO = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/

/** Tira ponto final e passa a minúsculas (o Host "exemplo.app." é o mesmo nome). */
const normalizarNome = h => h.toLowerCase().replace(/\.$/, "")

/**
 * CENTRAL_HOSTS lido: cada entrada sem esquema, porta, caminho e ponto final, em minúsculas.
 * `invalidos` = o que não virou um nome de host (para um aviso só, na subida).
 */
export function lerHosts(env = process.env) {
  const extras = new Set()
  const invalidos = []
  for (const bruto of String(env.CENTRAL_HOSTS ?? "").split(",").map(h => h.trim()).filter(Boolean)) {
    const nome = normalizarNome(bruto.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "").replace(/[/?#].*$/, "").replace(/:\d*$/, ""))
    if (NOME_VALIDO.test(nome)) extras.add(nome)
    else invalidos.push(bruto)
  }
  return { extras, invalidos }
}

/** Nomes aceitos no Host: os locais e os de CENTRAL_HOSTS. */
export function hostsAceitos(env = process.env) {
  return new Set([...LOCAIS, ...lerHosts(env).extras])
}

/** Nomes aceitos no Origin: no PC (loopback) os mesmos do Host; escutando fora dele, só os de CENTRAL_HOSTS. */
export function origensAceitas(env = process.env) {
  return ehLoopback(enderecoDeEscuta(env)) ? hostsAceitos(env) : lerHosts(env).extras
}

/** Host do endereço entre os aceitos, e o Origin (quando vier) entre as origens aceitas. */
export function origemPermitida(req, url, hosts, origens = hosts) {
  if (!hosts.has(normalizarNome(url.hostname))) return false
  const origin = req.headers.origin
  if (!origin) return true
  try { return origens.has(normalizarNome(new URL(origin).hostname)) } catch { return false }
}

/** Endereço em que o servidor escuta: CENTRAL_HOST ou 127.0.0.1. */
export const enderecoDeEscuta = (env = process.env) => String(env.CENTRAL_HOST ?? "").trim() || "127.0.0.1"

/** Endereço de loopback (só aí faz sentido a segunda escuta em ::1). */
export const ehLoopback = host => ["127.0.0.1", "localhost", "::1"].includes(host)
