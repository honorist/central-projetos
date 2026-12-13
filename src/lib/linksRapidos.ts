// Link rápido (13/12/2026): o nome do ícone da configuração (linksRapidos[].icone) vira um ícone do app.
// Tabela fechada, igual à ICONES_LINK do servidor; nome fora dela cai no ícone de link externo.
import { Calendar, ChartColumn, ExternalLink, FileText, Folder, Globe, Link2, Mail, Sheet, Users, type LucideIcon } from "lucide-react"

export type LinkRapidoCfg = { rotulo: string; url: string; icone?: string; cor?: string }

const ICONES: Record<string, LucideIcon> = {
  mail: Mail, grafico: ChartColumn, documento: FileText, pasta: Folder, site: Globe,
  calendario: Calendar, pessoas: Users, planilha: Sheet, link: Link2,
}

export function iconeDoLink(nome?: string): LucideIcon {
  return (nome && Object.hasOwn(ICONES, nome) ? ICONES[nome] : undefined) ?? ExternalLink
}
