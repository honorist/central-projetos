// Tela Usuários em Integrações (29/11/2026), só para o master: criar, redefinir senha, desativar e reativar.
// 03/12/2026: papel (Edita tudo ou Só lê), telas liberadas e "Pode montar compras no Zeev".

import { useCallback, useEffect, useMemo, useState } from "react"
import { Loader2, UserPlus } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Secao } from "@/components/comum"
import { acessoEu, alterarUsuario, criarUsuario, listarUsuarios } from "@/lib/api"
import { confirmar } from "@/lib/confirmar"
import { eMaster, problemaDaSenha, ROTULO_PAPEL, TELAS_MENU, type Usuario } from "@/lib/acesso"
import type { ColunaTabela } from "@/lib/tabela"
import { cn } from "@/lib/utils"
import { Tabela } from "@/components/tabela/Tabela"
import { CampoAcesso, ErroAcesso } from "./TelaLogin"

const AVISO_SENHA = "Passe a senha inicial para a pessoa. No primeiro acesso ela troca."
const quando = (iso?: string) => iso ? new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "nunca"

/** O que o master escolhe para cada usuário (fora o master). */
interface Permissao { papel: "editor" | "leitor"; todas: boolean; abas: string[]; compra: boolean }
const permissaoDe = (u?: Usuario): Permissao => ({
  papel: u?.papel === "leitor" ? "leitor" : "editor",
  todas: !u?.abas,
  abas: u?.abas ?? TELAS_MENU.map(t => t.id),
  compra: u?.podeComprarZeev === true,
})
/** Para a API: "todas" vira null (alterar) ou fica de fora (criar). */
const paraApi = (p: Permissao) => ({ papel: p.papel, abas: p.todas ? null : p.abas, podeComprarZeev: p.compra })
const GRUPOS_TELAS = [...new Set(TELAS_MENU.map(t => t.grupo))]

/** Papel, telas liberadas (por grupo do menu) e compra no Zeev. */
function CamposPermissao({ valor, muda }: { valor: Permissao; muda: (p: Permissao) => void }) {
  const marcar = (id: string, sim: boolean) => muda({ ...valor, abas: sim ? [...valor.abas, id] : valor.abas.filter(x => x !== id) })
  return (
    <div className="space-y-3 text-sm">
      <fieldset className="space-y-1">
        <legend className="mb-1 text-xs font-bold uppercase text-muted-foreground">Papel</legend>
        {(["editor", "leitor"] as const).map(p => (
          <label key={p} className="flex items-center gap-2">
            <input type="radio" name="papel" checked={valor.papel === p} onChange={() => muda({ ...valor, papel: p })} />
            <span><b>{ROTULO_PAPEL[p]}</b> <span className="text-muted-foreground">{p === "leitor" ? "vê, mas não grava nada" : "vê e edita"}</span></span>
          </label>
        ))}
      </fieldset>
      <fieldset className="space-y-1">
        <legend className="mb-1 text-xs font-bold uppercase text-muted-foreground">Telas que ele vê</legend>
        <label className="flex items-center gap-2"><input type="checkbox" checked={valor.todas} onChange={e => muda({ ...valor, todas: e.target.checked })} /><b>Todas</b></label>
        {!valor.todas && (
          <div className="grid gap-x-4 gap-y-2 pl-1 sm:grid-cols-2">
            {GRUPOS_TELAS.map(g => (
              <div key={g}>
                <p className="text-2xs font-bold uppercase text-muted-foreground">{g}</p>
                {TELAS_MENU.filter(t => t.grupo === g).map(t => (
                  <label key={t.id} className="flex items-center gap-2"><input type="checkbox" checked={valor.abas.includes(t.id)} onChange={e => marcar(t.id, e.target.checked)} />{t.rotulo}</label>
                ))}
              </div>
            ))}
          </div>
        )}
      </fieldset>
      <label className="flex items-center gap-2"><input type="checkbox" checked={valor.compra} disabled={valor.papel === "leitor"} onChange={e => muda({ ...valor, compra: e.target.checked })} />Pode montar compras no Zeev</label>
      <p className="text-xs text-muted-foreground">Esconder uma tela tira ela do menu desta pessoa. O "Só lê" é garantido pelo servidor: nada que ela fizer grava.</p>
    </div>
  )
}

/** Problema na permissão escolhida ("" quando pode gravar). */
const problemaDaPermissao = (p: Permissao) => (!p.todas && !p.abas.length ? "Escolha pelo menos uma tela" : "")

/** Janela "Permissões" de um usuário que já existe. */
function DialogoPermissoes({ usuario, onFechar, aoGravar }: { usuario: Usuario | null; onFechar: () => void; aoGravar: () => void }) {
  const [valor, setValor] = useState(() => permissaoDe(usuario ?? undefined))
  const [antes, setAntes] = useState(usuario)
  const [erro, setErro] = useState("")
  const [ocupado, setOcupado] = useState(false)
  if (antes !== usuario) { setAntes(usuario); setValor(permissaoDe(usuario ?? undefined)); setErro(""); setOcupado(false) }
  return (
    <Dialog open={!!usuario} onOpenChange={a => !a && onFechar()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Permissões</DialogTitle>
          <DialogDescription>{usuario && <><b>{usuario.nome}</b> ({usuario.email}). </>}Trocar o papel encerra as sessões dele: entra de novo já com o papel novo.</DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={async e => {
          e.preventDefault()
          if (!usuario) return
          const problema = problemaDaPermissao(valor)
          if (problema) { setErro(problema); return }
          setErro(""); setOcupado(true)
          try {
            await alterarUsuario(usuario.id, paraApi({ ...valor, compra: valor.papel === "leitor" ? false : valor.compra }))
            toast.success("Permissões gravadas.")
            aoGravar(); onFechar()
          } catch (x) { setErro((x as Error).message); setOcupado(false) }
        }}>
          <CamposPermissao valor={valor} muda={setValor} />
          <ErroAcesso texto={erro} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onFechar}>Cancelar</Button>
            <Button type="submit" disabled={ocupado}>{ocupado && <Loader2 className="size-4 animate-spin" />}Gravar</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** Janela do "Novo usuário" (com nome e e-mail) ou do "Redefinir senha" (só a senha inicial). */
function DialogoSenhaInicial({ alvo, onFechar, aoGravar }: {
  alvo: { tipo: "novo" } | { tipo: "redefinir"; usuario: Usuario } | null
  onFechar: () => void
  aoGravar: () => void
}) {
  const [nome, setNome] = useState("")
  const [email, setEmail] = useState("")
  const [senha, setSenha] = useState("")
  const [repetir, setRepetir] = useState("")
  const [erro, setErro] = useState("")
  const [ocupado, setOcupado] = useState(false)
  const [permissao, setPermissao] = useState(() => permissaoDe())
  const [antes, setAntes] = useState(alvo)
  // janela aberta de novo: começa vazia (ajuste de estado no render, como o IndicadorGravacao)
  if (antes !== alvo) { setAntes(alvo); setNome(""); setEmail(""); setSenha(""); setRepetir(""); setErro(""); setOcupado(false); setPermissao(permissaoDe()) }
  const novo = alvo?.tipo === "novo"
  return (
    <Dialog open={!!alvo} onOpenChange={a => !a && onFechar()}>
      <DialogContent className={novo ? "max-h-[90vh] overflow-y-auto sm:max-w-md" : "sm:max-w-sm"}>
        <DialogHeader>
          <DialogTitle>{novo ? "Novo usuário" : "Redefinir senha"}</DialogTitle>
          <DialogDescription>{alvo?.tipo === "redefinir" && <><b>{alvo.usuario.nome}</b> ({alvo.usuario.email}). </>}{AVISO_SENHA}</DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={async e => {
          e.preventDefault()
          if (!alvo) return
          const problema = problemaDaSenha(senha, repetir) || (alvo.tipo === "novo" ? problemaDaPermissao(permissao) : "")
          if (problema) { setErro(problema); return }
          setErro(""); setOcupado(true)
          try {
            if (alvo.tipo === "novo") {
              const { abas, ...resto } = paraApi({ ...permissao, compra: permissao.papel === "leitor" ? false : permissao.compra })
              await criarUsuario({ nome, email, senha, ...resto, ...(abas ? { abas } : {}) })
            }
            else await alterarUsuario(alvo.usuario.id, { senhaNova: senha })
            toast.success(alvo.tipo === "novo" ? "Usuário criado." : "Senha redefinida. As sessões dele foram encerradas.")
            aoGravar(); onFechar()
          } catch (x) { setErro((x as Error).message); setOcupado(false) }
        }}>
          {novo && <CampoAcesso id="usuario-nome" rotulo="Nome" autoComplete="off" autoFocus value={nome} onChange={e => setNome(e.target.value)} />}
          {novo && <CampoAcesso id="usuario-email" rotulo="E-mail" type="email" autoComplete="off" inputMode="email" value={email} onChange={e => setEmail(e.target.value)} />}
          <CampoAcesso id="usuario-senha" rotulo="Senha inicial" type="password" autoComplete="new-password" autoFocus={!novo} value={senha} onChange={e => setSenha(e.target.value)} />
          <CampoAcesso id="usuario-repetir" rotulo="Repetir a senha" type="password" autoComplete="new-password" value={repetir} onChange={e => setRepetir(e.target.value)} />
          {novo && <CamposPermissao valor={permissao} muda={setPermissao} />}
          <ErroAcesso texto={erro} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onFechar}>Cancelar</Button>
            <Button type="submit" disabled={ocupado}>{ocupado && <Loader2 className="size-4 animate-spin" />}{novo ? "Criar" : "Redefinir senha"}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function Situacao({ ativo }: { ativo: boolean }) {
  return (
    <span className={cn("rounded-full px-2 py-0.5 text-2xs font-extrabold",
      ativo ? "bg-[var(--marca-verde)]/10 text-[var(--marca-verde-escuro)]" : "bg-muted text-muted-foreground")}>
      {ativo ? "Ativo" : "Desativado"}
    </span>
  )
}

function ListaUsuarios() {
  const [lista, setLista] = useState<Usuario[] | null>(null)
  const [erro, setErro] = useState("")
  const [alvo, setAlvo] = useState<{ tipo: "novo" } | { tipo: "redefinir"; usuario: Usuario } | null>(null)
  const [permissoes, setPermissoes] = useState<Usuario | null>(null)
  const recarregar = useCallback(() => {
    listarUsuarios().then(l => { setLista(l); setErro("") }).catch(e => setErro((e as Error).message))
  }, [])
  useEffect(() => { recarregar() }, [recarregar])
  const mudarAtivo = useCallback(async (u: Usuario, ativo: boolean) => {
    if (!ativo && !await confirmar({ titulo: `Desativar ${u.nome}?`, texto: "A pessoa sai na hora de todos os aparelhos e não entra mais até ser reativada.", acao: "Desativar", perigo: true })) return
    try { await alterarUsuario(u.id, { ativo }); toast.success(ativo ? "Usuário reativado." : "Usuário desativado."); recarregar() } catch (e) { toast.error((e as Error).message) }
  }, [recarregar])
  // as ações da linha dependem das janelas e do recarregar desta tela
  const colunas = useMemo<ColunaTabela<Usuario>[]>(() => [
    { id: "nome", titulo: "Nome", valor: u => u.nome, classe: "font-semibold" },
    { id: "email", titulo: "E-mail", valor: u => u.email },
    {
      id: "papel", titulo: "Papel", valor: u => ROTULO_PAPEL[u.papel], filtro: true, agrupavel: true,
      busca: u => `${ROTULO_PAPEL[u.papel]}${u.podeComprarZeev && !eMaster(u) ? " compra no Zeev" : ""}`,
      exportar: u => [ROTULO_PAPEL[u.papel], u.abas && `${u.abas.length} ${u.abas.length === 1 ? "tela" : "telas"}`, u.podeComprarZeev && !eMaster(u) && "compra no Zeev"].filter(Boolean).join(" · "),
      celula: u => <>{ROTULO_PAPEL[u.papel]}{u.abas && <span className="text-xs text-muted-foreground"> · {u.abas.length} {u.abas.length === 1 ? "tela" : "telas"}</span>}{u.podeComprarZeev && !eMaster(u) && <span className="text-xs text-muted-foreground"> · compra no Zeev</span>}</>,
    },
    { id: "acesso", titulo: "Último acesso", valor: u => u.ultimoAcesso, descPrimeiro: true, classe: "whitespace-nowrap text-xs text-muted-foreground", celula: u => quando(u.ultimoAcesso), exportar: u => quando(u.ultimoAcesso) },
    { id: "situacao", titulo: "Situação", valor: u => (u.ativo ? "Ativo" : "Desativado"), filtro: true, agrupavel: true, celula: u => <Situacao ativo={u.ativo} /> },
    {
      // o master troca a própria senha pelo menu do topo e não pode ser desativado
      id: "acoes", titulo: "Ações", valor: () => null, semOrdem: true, semExcel: true,
      celula: u => !eMaster(u) && (
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" size="sm" onClick={() => setPermissoes(u)}>Permissões</Button>
          <Button variant="outline" size="sm" onClick={() => setAlvo({ tipo: "redefinir", usuario: u })}>Redefinir senha</Button>
          {u.ativo
            ? <Button variant="outline" size="sm" onClick={() => mudarAtivo(u, false)}>Desativar</Button>
            : <Button variant="outline" size="sm" onClick={() => mudarAtivo(u, true)}>Reativar</Button>}
        </div>
      ),
    },
  ], [mudarAtivo])
  return (
    <Secao titulo="Usuários" acao={<Button size="sm" onClick={() => setAlvo({ tipo: "novo" })}><UserPlus className="size-4" />Novo usuário</Button>}>
      {erro && <ErroAcesso texto={erro} />}
      {!lista && !erro && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" />Carregando...</p>}
      {lista && (
        <Tabela id="usuarios" nome="Usuários" linhas={lista} colunas={colunas} chave={u => u.id} />
      )}
      <DialogoSenhaInicial alvo={alvo} onFechar={() => setAlvo(null)} aoGravar={recarregar} />
      <DialogoPermissoes usuario={permissoes} onFechar={() => setPermissoes(null)} aoGravar={recarregar} />
    </Secao>
  )
}

/** Em Integrações: só aparece para o master (o servidor também recusa os outros). */
export function UsuariosPainel() {
  const [master, setMaster] = useState(false)
  useEffect(() => { acessoEu().then(u => setMaster(eMaster(u))).catch(() => setMaster(false)) }, [])
  return master ? <ListaUsuarios /> : null
}
