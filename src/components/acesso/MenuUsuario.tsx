// Menu do topo com o nome de quem está logado (29/11/2026): trocar senha e sair.

import { useState } from "react"
import { KeyRound, LogOut, MonitorSmartphone, Sparkles, UserRound } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { sair, sairDeTodos } from "@/lib/api"
import { confirmar } from "@/lib/confirmar"
import { ROTULO_PAPEL, type Usuario } from "@/lib/acesso"
import { VERSAO } from "@/lib/versao"
import { OQueMudou } from "@/components/OQueMudou"
import { useNotasDeVersao } from "@/lib/useNotasDeVersao"
import { DialogoTrocarSenha } from "./TrocarSenha"

/** Sem a sessão, a página volta para a tela de login (recarregar limpa o store). */
const paraOLogin = () => window.location.reload()

export function MenuUsuario({ usuario }: { usuario: Usuario }) {
  const [trocar, setTrocar] = useState(false)
  const [mudou, setMudou] = useState(false)
  const notas = useNotasDeVersao()
  const temNovidade = notas.novas.length > 0
  return (
    <>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="sm" title={`${usuario.email}${VERSAO ? ` · Central ${VERSAO}` : ""}`} className="max-w-56 gap-1.5">
            <UserRound className="size-4 shrink-0" /><span className="hidden truncate sm:inline">{usuario.nome}</span>
            {usuario.papel === "leitor" && <span className="rounded-full bg-muted px-1.5 py-0.5 text-2xs font-bold text-muted-foreground">Só leitura</span>}
            {/* versão desta compilação (02/12/2026): sobe a cada atualização */}
            {VERSAO && <span className="text-2xs font-normal tabular-nums text-muted-foreground">{VERSAO}</span>}
            {/* nota de versão ainda não lida (04/12/2026) */}
            {temNovidade && <span className="size-1.5 shrink-0 rounded-full bg-primary" title="Há novidades nesta versão" />}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-60">
          <DropdownMenuLabel className="font-normal">
            <span className="block font-semibold">{usuario.nome}</span>
            <span className="block text-xs text-muted-foreground">{usuario.email} · {ROTULO_PAPEL[usuario.papel]}</span>
            {VERSAO && <span className="block text-xs text-muted-foreground">Central {VERSAO}</span>}
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem className="gap-2" onSelect={() => setMudou(true)}><Sparkles className="size-4" />O que mudou{temNovidade && <span className="ml-auto size-1.5 rounded-full bg-primary" />}</DropdownMenuItem>
          <DropdownMenuItem className="gap-2" onSelect={() => setTrocar(true)}><KeyRound className="size-4" />Trocar senha</DropdownMenuItem>
          <DropdownMenuItem className="gap-2" onSelect={async () => {
            try { await sair(); paraOLogin() } catch (e) { toast.error((e as Error).message) }
          }}><LogOut className="size-4" />Sair deste aparelho</DropdownMenuItem>
          <DropdownMenuItem className="gap-2" onSelect={async () => {
            const sim = await confirmar({ titulo: "Sair de todos os aparelhos?", texto: "Todos os navegadores em que você entrou, inclusive este, vão pedir a senha de novo.", acao: "Sair de todos", perigo: true })
            if (!sim) return
            try { await sairDeTodos(); paraOLogin() } catch (e) { toast.error((e as Error).message) }
          }}><MonitorSmartphone className="size-4" />Sair de todos os aparelhos</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <DialogoTrocarSenha aberto={trocar} onFechar={() => setTrocar(false)} />
      <OQueMudou aberto={mudou} novas={notas.novas} aoFechar={() => { setMudou(false); notas.marcarVistas() }} />
    </>
  )
}
