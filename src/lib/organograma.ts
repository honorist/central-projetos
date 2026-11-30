// Organograma do projeto: a árvore de cada coluna (Engenharia, Operação, Manutenção, Segurança) e
// um layout simples em pixels, o mesmo para a tela, o PNG (SVG) e o slide PPTX. Cores por empresa
// iguais às do app Organograma (a empresa verde, pessoas.empresasEngenharia verde-claro, a contratada e PJ azul).

import { AREAS_EQUIPE, type AreaEquipe, type MembroEquipe, type Pessoa } from "./tipos"
import { config } from "@/lib/configPublica"

export const CORES_EMPRESA = {
  verde: { forte: "#1E6B34", suave: "#E1EFE4" },
  "verde-claro": { forte: "#2E9E48", suave: "#E6F4E4" },
  azul: { forte: "#2E6FB0", suave: "#E6EEF8" },
  cinza: { forte: "#6B7280", suave: "#F1F3F5" },
} as const

/** Cor do cartão pela empresa, como no Organograma; contratada sem cor própria fica cinza. */
export function corDaEmpresa(empresa?: string) {
  const e = String(empresa ?? "").trim().toUpperCase()
  const c = config()
  if (c.pessoas.empresasEngenharia.some(x => x.toUpperCase() === e)) return CORES_EMPRESA["verde-claro"]
  if (e === c.contratada.nome.toUpperCase() || e === "PJ") return CORES_EMPRESA.azul
  if (!e || e === c.empresa.sigla.toUpperCase()) return CORES_EMPRESA.verde
  return CORES_EMPRESA.cinza
}

export type MembroComPessoa = MembroEquipe & { pessoa: Pessoa }
export interface NoArvore { membro: MembroComPessoa; filhos: NoArvore[] }

/**
 * Árvore de uma coluna: topo = quem não responde a ninguém da mesma coluna (ou responde a quem
 * saiu). Laço (A→B→A) é cortado: quem fecharia o laço vira topo.
 */
export function arvoreDaColuna(equipe: MembroComPessoa[], area: AreaEquipe): NoArvore[] {
  const daColuna = equipe.filter(m => m.area === area)
  const ids = new Set(daColuna.map(m => m.pessoaId))
  const usados = new Set<string>()
  const montar = (m: MembroComPessoa, caminho: Set<string>): NoArvore => {
    usados.add(m.pessoaId)
    const proximo = new Set([...caminho, m.pessoaId])
    return { membro: m, filhos: daColuna.filter(f => f.reportaA === m.pessoaId && !proximo.has(f.pessoaId) && !usados.has(f.pessoaId)).map(f => montar(f, proximo)) }
  }
  const topo = daColuna.filter(m => !m.reportaA || !ids.has(m.reportaA) || m.reportaA === m.pessoaId)
  const arvore = topo.map(m => montar(m, new Set()))
  // o que sobrou estava num laço: entra no topo
  for (const m of daColuna) if (!usados.has(m.pessoaId)) arvore.push(montar(m, new Set()))
  return arvore
}

/** Se pôr "pessoaId" abaixo de "chefeId" fecha um laço na coluna (chefe é subordinado dele). */
export function fechaLaco(equipe: MembroEquipe[], pessoaId: string, chefeId: string) {
  let atual: string | undefined = chefeId
  const vistos = new Set<string>()
  while (atual && !vistos.has(atual)) {
    if (atual === pessoaId) return true
    vistos.add(atual)
    atual = equipe.find(m => m.pessoaId === atual)?.reportaA
  }
  return false
}

export interface CaixaLayout { pessoaId?: string; x: number; y: number; w: number; h: number; nome: string; funcao?: string; empresa?: string; cor: { forte: string; suave: string } }
export interface LayoutOrganograma { largura: number; altura: number; colunas: { area: AreaEquipe; x: number; w: number }[]; caixas: CaixaLayout[]; linhas: { x1: number; y1: number; x2: number; y2: number }[] }

export const CARD_W = 196, CARD_H = 62
const HGAP = 16, VGAP = 44, AREA_GAP = 48, CAB_H = 36, TOPO_ARVORE = CAB_H + 24

/**
 * Layout em pixels, árvore de cima para baixo como no app Organograma: o chefe centrado sobre a
 * equipe, os subordinados lado a lado na linha de baixo, ligados por um "pente" (desce do chefe,
 * barra horizontal, desce em cada um). Cada área é uma árvore; as áreas ficam lado a lado.
 */
export function layoutOrganograma(equipe: MembroComPessoa[]): LayoutOrganograma {
  const caixas: CaixaLayout[] = [], linhas: LayoutOrganograma["linhas"] = []
  const colunas: LayoutOrganograma["colunas"] = []
  // largura que cada subárvore ocupa
  const largura = (no: NoArvore): number => (no.filhos.length ? Math.max(CARD_W, no.filhos.reduce((s, f) => s + largura(f), 0) + HGAP * (no.filhos.length - 1)) : CARD_W)
  let altura = TOPO_ARVORE + CARD_H, x0 = 0
  const posicionar = (no: NoArvore, x: number, y: number): CaixaLayout => {
    const w = largura(no)
    const c: CaixaLayout = { pessoaId: no.membro.pessoaId, x: x + (w - CARD_W) / 2, y, w: CARD_W, h: CARD_H, nome: no.membro.pessoa.nome, funcao: no.membro.funcao ?? no.membro.pessoa.cargo, empresa: no.membro.pessoa.empresa, cor: corDaEmpresa(no.membro.pessoa.empresa) }
    caixas.push(c)
    altura = Math.max(altura, y + CARD_H)
    if (!no.filhos.length) return c
    const larguras = no.filhos.map(largura)
    const total = larguras.reduce((s, l) => s + l, 0) + HGAP * (no.filhos.length - 1)
    let xf = x + (w - total) / 2
    const yFilhos = y + CARD_H + VGAP, yBarra = y + CARD_H + VGAP / 2
    const centros = no.filhos.map((f, i) => { const cf = posicionar(f, xf, yFilhos); xf += larguras[i] + HGAP; return cf.x + CARD_W / 2 })
    const meio = c.x + CARD_W / 2
    linhas.push({ x1: meio, y1: y + CARD_H, x2: meio, y2: yBarra })
    if (centros.length > 1) linhas.push({ x1: Math.min(meio, centros[0]), y1: yBarra, x2: Math.max(meio, centros[centros.length - 1]), y2: yBarra })
    else if (centros[0] !== meio) linhas.push({ x1: Math.min(meio, centros[0]), y1: yBarra, x2: Math.max(meio, centros[0]), y2: yBarra })
    for (const cx of centros) linhas.push({ x1: cx, y1: yBarra, x2: cx, y2: yFilhos })
    return c
  }
  for (const area of AREAS_EQUIPE) {
    const arvore = arvoreDaColuna(equipe, area)
    // os topos da área lado a lado (área sem ninguém ainda ocupa um cartão, para o "+ pessoa")
    const larguras = arvore.map(largura)
    const w = Math.max(CARD_W, larguras.reduce((s, l) => s + l, 0) + HGAP * Math.max(0, arvore.length - 1))
    let x = x0 + (w - (larguras.reduce((s, l) => s + l, 0) + HGAP * Math.max(0, arvore.length - 1))) / 2
    arvore.forEach((no, i) => { posicionar(no, x, TOPO_ARVORE); x += larguras[i] + HGAP })
    colunas.push({ area, x: x0, w })
    x0 += w + AREA_GAP
  }
  return { largura: x0 - AREA_GAP, altura: altura + 8, colunas, caixas, linhas }
}

const escXml = (s?: string) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
const cortar = (s: string | undefined, n: number) => { const t = String(s ?? ""); return t.length > n ? `${t.slice(0, n - 1)}…` : t }

/** O organograma como SVG (para baixar em PNG): título, cabeçalho das colunas, linhas e cartões. */
export function svgOrganograma(l: LayoutOrganograma, titulo: string) {
  const TOPO = 56, M = 24, W = l.largura + 2 * M, H = l.altura + TOPO + M
  const partes = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="Lato, Calibri, Arial, sans-serif">`,
    `<rect width="${W}" height="${H}" fill="#FFFFFF"/>`,
    `<text x="${M}" y="36" font-size="22" font-weight="700" fill="#00B050">${escXml(titulo)}</text>`,
    `<g transform="translate(${M},${TOPO})">`,
    ...l.colunas.map(c => `<rect x="${c.x}" y="0" width="${c.w}" height="36" rx="8" fill="#F2F2F2"/><text x="${c.x + c.w / 2}" y="24" font-size="14" font-weight="700" fill="#404040" text-anchor="middle">${escXml(c.area.toUpperCase())}</text>`),
    ...l.linhas.map(s => `<line x1="${s.x1}" y1="${s.y1}" x2="${s.x2}" y2="${s.y2}" stroke="#9CA3AF" stroke-width="1.5"/>`),
    ...l.caixas.map(c => [
      `<rect x="${c.x}" y="${c.y}" width="${c.w}" height="${c.h}" rx="8" fill="#FFFFFF" stroke="#D9D9D9"/>`,
      `<rect x="${c.x}" y="${c.y}" width="5" height="${c.h}" rx="2" fill="${c.cor.forte}"/>`,
      `<rect x="${c.x + 5}" y="${c.y}" width="${c.w - 5}" height="22" fill="${c.cor.suave}"/>`,
      `<text x="${c.x + 14}" y="${c.y + 16}" font-size="12" font-weight="700" fill="${c.cor.forte}">${escXml(cortar(c.funcao ?? "", 28))}</text>`,
      `<text x="${c.x + 14}" y="${c.y + 40}" font-size="14" font-weight="700" fill="#1F1F1F">${escXml(cortar(c.nome, 24))}</text>`,
      `<text x="${c.x + 14}" y="${c.y + 55}" font-size="11" fill="#6B7280">${escXml(c.empresa ?? "")}</text>`,
    ].join("")),
    `</g></svg>`,
  ]
  return partes.join("")
}
