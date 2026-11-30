// Glossário das siglas que aparecem na Central: o mouse em cima mostra o que é (componente ComSiglas).
// Só o que o próprio sistema usa; a explicação diz para que serve aqui, não só a expansão.

export const SIGLAS: Record<string, string> = {
  PEP: "Elemento PEP do SAP: o código do projeto no orçamento. Saldo, RCs e pedidos vêm dele e dos PEPs filhos.",
  RC: "Requisição de compra no SAP. Passa pelas liberações (GE, GC, GT, DC) e depois vira pedido.",
  FAST: "O pedido do estudo/projeto no portal da Engenharia (EngV10); o número liga o projeto ao portal.",
  TAP: "Termo de abertura do projeto (GreenDocs).",
  TRP: "Termo de recebimento do projeto (GreenDocs).",
  TRD: "Termo de recebimento do projeto (GreenDocs).",
  TEP: "Termo de encerramento do projeto (GreenDocs).",
  CFE: "Custo final estimado: quanto o projeto deve custar no fim. Over run = CFE ÷ orçamento − 1.",
  KOM: "Kick-off meeting: a reunião de partida (ex.: o KOM interno de passagem para a implantação).",
  OS: "Ordem de serviço (Zeev): o pedido de serviço para a contratada, que gera a RC.",
  FEL: "Front-End Loading: as fases de maturação do projeto antes da execução (FEL 1, 2 e 3).",
  CC: "Centro de custo: usado nas RCs pagas por CC (Zeev), fora do PEP.",
}

const RE = new RegExp(`\\b(${Object.keys(SIGLAS).join("|")})s?\\b`, "g")

/** Divide o texto em pedaços: texto comum e siglas do glossário ("RCs" conta como RC). Puro, para teste. */
export function partesComSiglas(texto: string): { texto: string; sigla?: string }[] {
  const out: { texto: string; sigla?: string }[] = []
  let ultimo = 0
  for (const m of texto.matchAll(RE)) {
    if (m.index > ultimo) out.push({ texto: texto.slice(ultimo, m.index) })
    out.push({ texto: m[0], sigla: m[1] })
    ultimo = m.index + m[0].length
  }
  if (ultimo < texto.length) out.push({ texto: texto.slice(ultimo) })
  return out
}
