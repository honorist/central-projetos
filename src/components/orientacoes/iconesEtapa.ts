// Ícones que o editor oferece para cada etapa do passo a passo das Orientações (07/12/2026).

import { BadgeCheck, Building2, CalendarClock, Car, ClipboardCheck, ClipboardList, FileText, GraduationCap, HardHat, IdCard, MapPin, Stethoscope, Workflow } from "lucide-react"

/** Ícones que o editor oferece para cada etapa do passo a passo. */
export const ICONES_ETAPA: Record<string, { rotulo: string; Icone: typeof IdCard }> = {
  credencial: { rotulo: "Credenciamento", Icone: IdCard },
  saude: { rotulo: "Saúde e exames", Icone: Stethoscope },
  integracao: { rotulo: "Integração / curso", Icone: GraduationCap },
  documento: { rotulo: "Documento", Icone: FileText },
  epi: { rotulo: "EPI", Icone: HardHat },
  formulario: { rotulo: "Formulário", Icone: ClipboardList },
  aprovacao: { rotulo: "Aprovação", Icone: BadgeCheck },
  medicao: { rotulo: "Medição", Icone: ClipboardCheck },
  zeev: { rotulo: "Zeev", Icone: Workflow },
  local: { rotulo: "Local", Icone: MapPin },
  veiculo: { rotulo: "Veículo", Icone: Car },
  empresa: { rotulo: "Empresa", Icone: Building2 },
  agenda: { rotulo: "Data e hora", Icone: CalendarClock },
}

