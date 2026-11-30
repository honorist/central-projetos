// Cobrar um documento parado por e-mail (29/11/2026): a mesma janela de todas as cobranças, ao lado do
// ícone de tarefa de cobrança, que continua. Mostra embaixo o histórico (cobrado há N dias / rascunho não enviado).

import { useState } from "react"
import { Mail } from "lucide-react"
import { Button } from "@/components/ui/button"
import { chaveDoc } from "@/lib/cobrados"
import { pessoasDe } from "@/lib/cobranca"
import type { GdItem } from "@/lib/tipos"
import { useHistoricoCobranca } from "@/lib/useHistoricoCobranca"
import { hojeISO } from "@/lib/vinculos"
import { DialogCobranca } from "./Cobranca"
import { HistoricoCobranca } from "./HistoricoCobranca"
import { config, daEmpresa } from "@/lib/configPublica"

export function BotaoCobrarDoc({ d, projeto }: { d: GdItem; projeto?: string }) {
  const [aberto, setAberto] = useState(false)
  const { historico } = useHistoricoCobranca()
  const empresa = d.empresa ?? config().empresa.sigla
  return (
    <span className="inline-flex flex-col items-end">
      <Button variant="ghost" size="sm" className="h-7" title="E-mail de cobrança (ver, copiar ou criar o rascunho; não envia)" onClick={() => setAberto(true)}>
        <Mail className="size-4" />
      </Button>
      <HistoricoCobranca h={historico(chaveDoc(d))} hoje={hojeISO()} />
      {aberto && <DialogCobranca projeto={projeto ?? d.agrupamento ?? d.projeto ?? ""} empresa={empresa} pessoas={daEmpresa(empresa) ? pessoasDe(d.comQuem) : []} docs={[d]} onFechar={() => setAberto(false)} />}
    </span>
  )
}
