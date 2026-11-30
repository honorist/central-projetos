// Botão "Excel" das tabelas: baixa o que está na tela (já filtrado) em CSV que o Excel abre direto.

import { FileDown } from "lucide-react"
import { Button } from "@/components/ui/button"
import { baixarCsv, type ColunaExport } from "@/lib/exportar"

export function BotaoExportar<L>({ nome, colunas, linhas, className, rotulo = "Excel" }: { nome: string; colunas: ColunaExport<L>[]; linhas: L[]; className?: string; rotulo?: string }) {
  return (
    <Button size="sm" variant="outline" className={className ?? "h-7 text-xs"} disabled={!linhas.length}
      title={`Baixar ${linhas.length} linha(s) para o Excel (o que está filtrado na tela)`} onClick={() => baixarCsv(nome, colunas, linhas)}>
      <FileDown className="size-3.5" />{rotulo}
    </Button>
  )
}
