// Nome de pessoa que veio de um sistema (GreenDocs, SAP, Zeev...): passando o mouse mostra quem é no
// cadastro (cargo, área, empresa, e-mail e os projetos em que está). Sem cadastro, aparece
// sublinhado e, quando "cadastravel", um clique cadastra (fora de botões: não dá botão dentro de botão).
// Com cadastro, o clique abre a página da pessoa (#/pessoa/<id>).

import { useMemo } from "react"
import { toast } from "sonner"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useCentral } from "@/store/useCentral"
import { useShallow } from "zustand/react/shallow"
import { acharPessoa, limparNome } from "@/lib/pessoas"
import { cn } from "@/lib/utils"
import { ir } from "@/lib/rota"
import { rotaPessoa } from "@/lib/links"

export function NomePessoa({ nome, className, cadastravel = true }: { nome: string; className?: string; cadastravel?: boolean }) {
  const { pessoas, projetos, criar } = useCentral(useShallow(s => ({ pessoas: s.pessoas, projetos: s.projetos, criar: s.criar })))
  const pessoa = useMemo(() => acharPessoa(nome, pessoas), [nome, pessoas])
  const naEquipe = useMemo(() => (pessoa ? projetos.filter(p => !p.arquivado && p.equipe?.some(m => m.pessoaId === pessoa.id)) : []), [pessoa, projetos])
  const limpo = limparNome(nome)
  if (!limpo) return <span className={className}>{nome}</span>

  if (!pessoa) {
    const pode = cadastravel && limpo.split(" ").length >= 2
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <span className={cn("underline decoration-dotted decoration-muted-foreground/60 underline-offset-2", pode && "cursor-pointer", className)}
            onClick={pode ? e => { e.stopPropagation(); criar("pessoas", { nome: limpo, origem: "greendocs" }).then(r => r && toast.success(`${limpo} cadastrado(a) em Projetos → Pessoas`)) } : undefined}>
            {nome}
          </span>
        </TooltipTrigger>
        <TooltipContent>{pode ? "Sem cadastro: clique para cadastrar" : "Sem cadastro (Projetos → Pessoas)"}</TooltipContent>
      </Tooltip>
    )
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span role="link" tabIndex={0} className={cn("cursor-pointer underline decoration-[var(--marca-verde-escuro)]/40 underline-offset-2 hover:text-primary", className)}
          onClick={e => { e.stopPropagation(); e.preventDefault(); ir(rotaPessoa(pessoa.id)) }}
          onKeyDown={e => { if (e.key === "Enter") { e.stopPropagation(); e.preventDefault(); ir(rotaPessoa(pessoa.id)) } }}>{nome}</span>
      </TooltipTrigger>
      <TooltipContent className="max-w-72 text-left">
        <p className="font-bold">{pessoa.nome}</p>
        {(pessoa.cargo || pessoa.empresa) && <p>{[pessoa.cargo, pessoa.empresa].filter(Boolean).join(" · ")}</p>}
        {pessoa.area && <p>Área: {pessoa.area}</p>}
        {pessoa.email && <p>{pessoa.email}</p>}
        {naEquipe.length > 0 && <p className="mt-1">Equipe de: {naEquipe.map(p => p.nome).join(", ")}</p>}
        <p className="mt-1 opacity-80">Clique para ver tudo desta pessoa</p>
      </TooltipContent>
    </Tooltip>
  )
}
