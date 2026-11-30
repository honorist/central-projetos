// Texto com as siglas do glossário (lib/siglas) sublinhadas em pontilhado: o mouse em cima explica.

import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import { SIGLAS, partesComSiglas } from "@/lib/siglas"

export function ComSiglas({ texto }: { texto: string }) {
  const partes = partesComSiglas(texto)
  if (!partes.some(p => p.sigla)) return <>{texto}</>
  // provider próprio: o app Status (status-app) usa peças de comum.tsx sem o TooltipProvider da Central
  return (
    <TooltipProvider delayDuration={200}>
      {partes.map((p, i) => (p.sigla ? (
        <Tooltip key={i}>
          <TooltipTrigger asChild>
            <abbr className="cursor-help underline decoration-dotted underline-offset-2" title="">{p.texto}</abbr>
          </TooltipTrigger>
          <TooltipContent className="max-w-xs normal-case tracking-normal">{SIGLAS[p.sigla]}</TooltipContent>
        </Tooltip>
      ) : <span key={i}>{p.texto}</span>))}
    </TooltipProvider>
  )
}
