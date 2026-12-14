// Protocolo dos ajudantes Node do servidor em Rust (servidor-rs/src/ajudante.rs): o pedido chega em JSON pelo
// stdin, a resposta sai em JSON pelo stdout, uma vez só. { ok: true, r } quando deu certo; { ok: false, erro,
// classes } quando o código de server/ lançou: erro é o e.message que o Node responderia e classes é a cadeia de
// classes do erro (ErroValidacao, ErroConflito, SyntaxError...), para o Rust dar o mesmo status do `tratar`.
// O ajudante que pergunta à IA pode juntar `uso` (o que contou do limite do Groq; ver uso-ia.mjs) nos dois casos.

// o stdout é só da resposta: console.log de qualquer código importado vai para o stderr
console.log = console.info = console.debug = (...a) => console.error(...a)

const lerTudo = async () => {
  const partes = []
  for await (const p of process.stdin) partes.push(p)
  return Buffer.concat(partes).toString("utf8")
}

/** A cadeia de classes do erro (ErroSessaoCloudflare, ErroValidacao...). */
export function classesDoErro(e) {
  const nomes = []
  for (let p = Object.getPrototypeOf(e ?? {}); p && p !== Object.prototype; p = Object.getPrototypeOf(p)) {
    if (p.constructor?.name) nomes.push(p.constructor.name)
  }
  return nomes
}

// quem conta o uso da IA (ajudante/uso-ia.mjs) deixa aqui como ler o que contou; vai em `uso`, ao lado do r
let lerUso = null
/** `f` devolve o uso da IA deste pedido (ou null); a resposta leva o resultado em `uso`, dê certo ou não. */
export function anexarUso(f) {
  lerUso = f
}

/** Roda `fazer(pedido)` e escreve a resposta; o processo sai logo depois (nada fica rodando). */
export async function atender(fazer) {
  let saida
  try {
    saida = { ok: true, r: (await fazer(JSON.parse(await lerTudo()))) ?? null }
  } catch (e) {
    saida = { ok: false, erro: String(e?.message ?? e), classes: classesDoErro(e) }
  }
  // contar uso nunca derruba a resposta (o .catch do registrar do Node)
  const uso = lerUso ? await lerUso().catch(() => null) : null
  if (uso) saida.uso = uso
  process.stdout.write(JSON.stringify(saida), () => process.exit(0))
}
