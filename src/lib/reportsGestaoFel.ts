// Report mensal de um estudo em FEL (Gestão FEL) visto pela tela de Reports da Central. Só leitura:
// os textos são escritos no app da Gestão FEL e ficam em dados/gestaofel/fel_f<numero>.json
// (conteudo.snapshot.gestao.reports, um por mês "aaaa-mm"). Aqui nada é gravado nem calculado.

/** Textos de um mês como o app da Gestão FEL grava. */
interface ReportFelGravado {
  destaque?: string
  entregas?: string[]
  proximos?: string[]
  riscos?: string
  apoio?: string[]
  fotos?: string[]
}

export interface RegistroGestaoFel {
  titulo?: string
  atualizadoEm?: string
  conteudo?: { snapshot?: { gestao?: { reports?: Record<string, ReportFelGravado> } } }
}

export interface ReportFelDoMes {
  mes: string
  destaque: string
  entregas: string[]
  proximos: string[]
  riscos: string[]
  apoio: string[]
  imagens: number
}

// linhas como foram digitadas (o recuo do começo fica), sem as linhas em branco
const linhas = (l?: string[]) => (l ?? []).map(t => String(t ?? "").replace(/\s+$/, "")).filter(t => t.trim())

/** O report escrito para o mês; null quando não há nada escrito (nem imagem). */
export function reportFelDoMes(reg: RegistroGestaoFel | null | undefined, mes: string): ReportFelDoMes | null {
  const r = reg?.conteudo?.snapshot?.gestao?.reports?.[mes]
  if (!r) return null
  const rep: ReportFelDoMes = {
    mes, destaque: (r.destaque ?? "").trim(), entregas: linhas(r.entregas), proximos: linhas(r.proximos),
    riscos: linhas((r.riscos ?? "").split("\n")), apoio: linhas(r.apoio), imagens: (r.fotos ?? []).length,
  }
  const temAlgo = rep.destaque || rep.entregas.length || rep.proximos.length || rep.riscos.length || rep.apoio.length || rep.imagens
  return temAlgo ? rep : null
}

/** Meses que têm report escrito, do mais novo para o mais antigo. */
export function mesesComReportFel(reg: RegistroGestaoFel | null | undefined): string[] {
  return Object.keys(reg?.conteudo?.snapshot?.gestao?.reports ?? {}).filter(m => reportFelDoMes(reg, m)).sort().reverse()
}

/** Lê o registro do estudo na Central; null se o estudo ainda não tem Gestão FEL gravada. */
export async function lerGestaoFel(numero: number): Promise<RegistroGestaoFel | null> {
  const r = await fetch(`/api/gestaofel/fel_f${numero}`, { cache: "no-store", signal: AbortSignal.timeout(60000) })
  if (r.status === 404) return null
  if (!r.ok) throw new Error(`Erro ${r.status}`)
  return r.json()
}
